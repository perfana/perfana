import { BasePipelineTypeORM } from './BasePipelineTypeORM.js';
import { PipelineResult } from '../types/pipeline.js';
import type { Logger } from 'pino';
import type {
  IncrementalMetricsOutput,
} from './helpers/incremental/index.js';
import {
  IncrementalValidator,
  MetricProcessor,
  BatchProcessor,
  GrafanaCollector,
  DynatraceCollector,
  SplunkCollector,
  LokiCollector,
  ElasticsearchCollector,
  PerformanceTestCollector,
} from './helpers/incremental/index.js';

/**
 * Incremental Metrics Pipeline - Orchestrator
 *
 * Fetches metrics from Grafana, Dynatrace, and performance test tables
 * for a specific time range (incremental collection).
 *
 * Purpose:
 * - Supports real-time metric updates during test execution
 * - Enables incremental data collection without full re-processing
 * - Reduces load by fetching only new data since last collection
 *
 * Delegates all processing to specialized helper classes.
 */
export class IncrementalMetricsPipeline extends BasePipelineTypeORM {
  private validator: IncrementalValidator;
  private grafanaCollector: GrafanaCollector;
  private dynatraceCollector: DynatraceCollector;
  private splunkCollector: SplunkCollector;
  private lokiCollector: LokiCollector;
  private elasticsearchCollector: ElasticsearchCollector;
  private perfTestCollector: PerformanceTestCollector;

  constructor(logger: Logger) {
    super(logger);
    this.validator = new IncrementalValidator();

    const metricProcessor = new MetricProcessor(logger, this.db);
    const batchProcessor = new BatchProcessor(logger, metricProcessor);

    this.grafanaCollector = new GrafanaCollector(logger, this.db, batchProcessor);
    this.dynatraceCollector = new DynatraceCollector(logger, this.db, metricProcessor, batchProcessor);
    this.splunkCollector = new SplunkCollector(logger, this.db, batchProcessor);
    this.lokiCollector = new LokiCollector(logger, this.db, batchProcessor);
    this.elasticsearchCollector = new ElasticsearchCollector(logger, this.db, batchProcessor);
    this.perfTestCollector = new PerformanceTestCollector(logger);
  }

  /**
   * Execute incremental metrics collection
   */
  async execute(input: unknown): Promise<PipelineResult> {
    const startTime = Date.now();

    // Validate input
    const validationResult = this.validator.validateInput(input);
    if (!validationResult.valid) {
      return this.createErrorResult(validationResult.error || 'Invalid input', 'INVALID_INPUT');
    }

    const {
      testRunId,
      fromTime,
      toTime,
      grafanaInstanceId,
      applicationDashboardIds,
      metricsSourceIds,
      dynatraceConfigId,
      collectPerformanceTestMetrics = true,
      collectGrafanaMetrics = true,
      collectDynatraceMetrics = true,
      collectSplunkMetrics = false,
      splunkConfigId,
      collectLokiMetrics = false,
      lokiConfigId,
      collectElasticsearchMetrics = false,
      elasticsearchConfigId,
    } = validationResult.input!;

    try {
      this.logger.info(
        `Starting incremental metrics collection for test run: ${testRunId} ` +
        `(${fromTime.toISOString()} -> ${toTime.toISOString()})`
      );

      // Load test run
      const testRun = await this.loadTestRun(testRunId);

      // Initialize results
      const results: IncrementalMetricsOutput = {
        testRunId,
        timeRange: { from: fromTime, to: toTime },
        grafana: this.validator.createDefaultCollectionResult(),
        dynatrace: this.validator.createDefaultCollectionResult(),
        splunk: this.validator.createDefaultCollectionResult(),
        loki: this.validator.createDefaultCollectionResult(),
        elasticsearch: this.validator.createDefaultCollectionResult(),
        performanceTest: this.validator.createDefaultCollectionResult(),
        totalDataPoints: 0,
        totalErrors: 0,
      };

      // Collect Grafana metrics
      if (collectGrafanaMetrics) {
        results.grafana = await this.grafanaCollector.collect(
          testRunId,
          testRun,
          grafanaInstanceId,
          applicationDashboardIds,
          metricsSourceIds,
          fromTime,
          toTime
        );
      }

      // Collect Dynatrace metrics
      if (collectDynatraceMetrics) {
        results.dynatrace = await this.dynatraceCollector.collect(
          testRunId,
          testRun,
          dynatraceConfigId,
          applicationDashboardIds,
          metricsSourceIds,
          fromTime,
          toTime
        );
      }

      // Collect Splunk log metrics
      if (collectSplunkMetrics) {
        results.splunk = await this.splunkCollector.collect(testRunId, testRun, splunkConfigId, fromTime, toTime);
      }

      // Collect Loki log metrics
      if (collectLokiMetrics) {
        results.loki = await this.lokiCollector.collect(testRunId, testRun, lokiConfigId, fromTime, toTime);
      }

      // Collect Elasticsearch log metrics
      if (collectElasticsearchMetrics) {
        results.elasticsearch = await this.elasticsearchCollector.collect(testRunId, testRun, elasticsearchConfigId, fromTime, toTime);
      }

      // Collect performance test metrics
      if (collectPerformanceTestMetrics) {
        results.performanceTest = await this.perfTestCollector.collect(testRunId, fromTime, toTime);
      }

      // Calculate totals
      results.totalDataPoints =
        results.grafana.dataPoints + results.dynatrace.dataPoints + results.splunk.dataPoints + results.loki.dataPoints + results.elasticsearch.dataPoints +
        results.performanceTest.dataPoints;
      results.totalErrors =
        results.grafana.errors.length + results.dynatrace.errors.length + results.splunk.errors.length + results.loki.errors.length + results.elasticsearch.errors.length +
        results.performanceTest.errors.length;

      const duration = Date.now() - startTime;

      // Propagate collector-level failures as a pipeline-level failure so callers
      // (incremental-metrics worker, PipelineOrchestrator.retryCollectionForRange)
      // don't mark the range as collected on a silently-failed upsert.
      //
      // Before this check, a collector that caught an ON CONFLICT / transaction
      // error internally would return { success: false } but the pipeline would
      // still report overall success — leaving ds_metric_collection_status in the
      // "complete with 0 datapoints" state that survives reanalyze.
      const failedSources: string[] = [];
      if (collectGrafanaMetrics && !results.grafana.success) {
        failedSources.push(`grafana (${results.grafana.errors.join('; ') || 'unspecified failure'})`);
      }
      if (collectDynatraceMetrics && !results.dynatrace.success) {
        failedSources.push(`dynatrace (${results.dynatrace.errors.join('; ') || 'unspecified failure'})`);
      }
      if (collectSplunkMetrics && !results.splunk.success) {
        failedSources.push(`splunk (${results.splunk.errors.join('; ') || 'unspecified failure'})`);
      }
      if (collectLokiMetrics && !results.loki.success) {
        failedSources.push(`loki (${results.loki.errors.join('; ') || 'unspecified failure'})`);
      }
      if (collectElasticsearchMetrics && !results.elasticsearch.success) {
        failedSources.push(`elasticsearch (${results.elasticsearch.errors.join('; ') || 'unspecified failure'})`);
      }
      if (collectPerformanceTestMetrics && !results.performanceTest.success) {
        failedSources.push(
          `performance_test (${results.performanceTest.errors.join('; ') || 'unspecified failure'})`,
        );
      }

      if (failedSources.length > 0) {
        this.logger.error(
          `Incremental metrics collection failed: ${failedSources.join(' | ')} ` +
          `(${results.totalDataPoints} data points collected before failure, ${(duration / 1000).toFixed(2)}s)`
        );
        return this.createErrorResult(
          `Incremental collection failed for ${failedSources.length} source(s): ${failedSources.join(' | ')}`,
          'INCREMENTAL_COLLECTOR_FAILED',
          { testRunId, results },
          duration,
        );
      }

      this.logger.info(
        `Incremental metrics collection completed: ${results.totalDataPoints} data points, ` +
        `${results.totalErrors} errors in ${(duration / 1000).toFixed(2)}s`
      );

      return this.createSuccessResult(results, duration);
    } catch (error) {
      const duration = Date.now() - startTime;
      this.logError(error as Error, { testRunId, duration });

      return this.createErrorResult(
        error as Error,
        'INCREMENTAL_METRICS_ERROR',
        { testRunId },
        duration
      );
    }
  }
}
