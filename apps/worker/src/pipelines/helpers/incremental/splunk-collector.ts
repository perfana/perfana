/**
 * Splunk collector for the Incremental Metrics Pipeline.
 * Spec: docs/reference/Features/Splunk Log Metrics (spec).md.
 *
 * Each enabled `splunk_queries` row for the run's workload becomes one panel search over the time
 * range (splunkPanelPoints, the Splunk twin of esPanelPoints): `$entities` expanded to the run
 * scope's `splunk_entity_mappings`, the series named per application, capped and zero-filled. The
 * result is shaped as a PanelMetricsDocument and written through BatchProcessor, so the column clamp,
 * the conflict-key dedup and the ramp-up flag are the same code Dynatrace uses.
 */

import type { Logger } from 'pino';
import {
  explainEmptyTimechart,
  splunkPanelPoints,
  timechartTimeRange,
  type ExportStats,
  SplunkError,
  type SplunkConnection,
  type SplunkEntityMappingLike,
} from '@perfana/shared/services/splunk/client';
import { SPLUNK_STARTER_PANEL_TITLES } from '@perfana/shared/constants';
import { safeDecrypt } from '@perfana/shared/utils';
import { DEFAULT_PERFORMANCE_THRESHOLDS } from '../../../constants/performance-metrics.js';
import { WorkerDatabaseService } from '../../../common/database.service.js';
import { resolveFetchProxyDispatcher } from '../../../config/proxy-resolver.js';
import { perfTestBucketSizes } from '../../../utils/time-bucketing.js';
import type { PanelMetricsDocument } from '../../../types/dynatrace/index.js';
import type { CollectionResult } from './types.js';
import type { BatchProcessor } from './batch-processor.js';
import type { TestRunContext } from './metric-processor.js';

/**
 * Re-query this far back on every live tick. Splunk indexing lag is routinely tens of seconds and
 * minutes under load; re-writing overlapping buckets is safe because the ds_metrics write upserts.
 */
// ponytail: fixed 5 min, like DYNATRACE_INGEST_LOOKBACK_MS; an env var when a deployment lags longer.
export const SPLUNK_INGEST_LOOKBACK_MS = 5 * 60 * 1000;

/** Concurrency retries before a range is given up as failed. */
const CONCURRENCY_RETRIES = 3;

interface TestRunData {
  testRunId: string;
  systemUnderTestId: string;
  workload: string;
  testEnvironment: string;
  startTime?: Date;
  endTime?: Date;
  completed?: boolean;
  plannedDuration?: number | null;
  analysisStartOffset?: number;
  analysisEndOffset?: number;
  organizationId?: string | null;
  teamId?: string | null;
}

export interface SplunkQueryRow {
  id: string;
  splunk_config_id: string;
  dashboard_label: string;
  application_dashboard_id: string | null;
  metrics_source_id: string | null;
  dashboard_uid: string | null;
  panel_title: string;
  panel_id: number;
  spl: string;
  split_by: string | null;
  aggregation: string;
  metric_unit: string;
  max_series: number;
}

export interface SplunkConfigRow {
  id: string;
  label: string;
  host: string;
  api_token: string | null;
  username: string | null;
  password: string | null;
  splunk_app: string;
  use_proxy: boolean;
  organization_id: string;
  max_concurrent_searches: number;
  service_field: string | null;
  level_field: string | null;
}

export interface SplunkMappingRow {
  splunk_config_id: string;
  index_name: string;
  sourcetype: string | null;
  host_pattern: string | null;
  event_filter: string | null;
  labels: string[];
}

/**
 * Bucket size: the perf-test ticks' size, from `planned_duration` (60 s without one). It must not
 * come from `end_time`: the keep-alive moves that to "now" on every post, so the size would step up
 * as a live run grows, and since `time` is in the ds_metrics conflict key, buckets of different
 * sizes would pile up rather than overwrite (worker CLAUDE.md, `perfTestBucketSizes`). One size on
 * every path — live tick, gap fill, force refetch — keeps a run on one grid.
 * ponytail: no per-second normalisation, so runs of one workload with different planned durations
 * compare counts per different spans; divide by the bucket if that shows up in ADAPT.
 */
export function splunkBucketSeconds(testRun: { startTime?: Date; plannedDuration?: number | null }): number {
  return perfTestBucketSizes({ plannedDuration: testRun.plannedDuration, startTime: testRun.startTime ?? new Date(0) }).tick;
}

/**
 * A config row with credentials decrypted (raw SQL bypasses the entity's encrypted-column transformer).
 * With a system, that system's own log fields (`systems_under_test.splunk_level_field` /
 * `splunk_service_field`, migration 1854) replace the connection's when set, so every reader of the
 * row reads the fields of the run's system.
 */
export async function loadSplunkConfig(db: WorkerDatabaseService, id: string, systemUnderTestId?: string): Promise<SplunkConfigRow | null> {
  const columns = `id, label, host, api_token, username, password, splunk_app, use_proxy, organization_id, max_concurrent_searches`;
  let rows: SplunkConfigRow[];
  try {
    rows = await db.query<SplunkConfigRow>(
      `SELECT ${columns}, service_field, level_field FROM splunk_configs WHERE id = $1`,
      [id],
    );
  } catch (err) {
    // A worker that reaches a database before migration 1852 has no field columns: read the rest and
    // let the readers' `|| 'service'` / `|| 'log_level'` defaults name the fields, as they did before.
    if ((err as { code?: string }).code !== '42703') {throw err;}
    rows = await db.query<SplunkConfigRow>(`SELECT ${columns} FROM splunk_configs WHERE id = $1`, [id]);
  }
  const row = rows[0];
  if (!row) {return null;}
  const own = systemUnderTestId ? await loadSystemLogFields(db, systemUnderTestId) : null;
  return {
    ...row,
    service_field: own?.service_field || row.service_field,
    level_field: own?.level_field || row.level_field,
    api_token: row.api_token ? safeDecrypt(row.api_token) : null,
    password: row.password ? safeDecrypt(row.password) : null,
  };
}

/** The system's own Splunk log fields; null before migration 1854, so the connection's apply. */
async function loadSystemLogFields(
  db: WorkerDatabaseService, systemUnderTestId: string,
): Promise<{ service_field: string | null; level_field: string | null } | null> {
  try {
    const rows = await db.query<{ service_field: string | null; level_field: string | null }>(
      'SELECT splunk_service_field AS service_field, splunk_level_field AS level_field FROM systems_under_test WHERE id = $1',
      [systemUnderTestId],
    );
    return rows[0] ?? null;
  } catch (err) {
    if ((err as { code?: string }).code !== '42703') {throw err;}
    return null;
  }
}

export function splunkConnectionOf(config: SplunkConfigRow): SplunkConnection {
  return {
    host: config.host,
    apiToken: config.api_token,
    username: config.username,
    password: config.password,
    splunkApp: config.splunk_app,
    label: config.label,
  };
}

/** The connection must belong to the run's organization. Fail closed: a run with no organization proves nothing. */
export function splunkConfigBelongsTo(config: Pick<SplunkConfigRow, 'organization_id'>, organizationId: string | null | undefined): boolean {
  return !!organizationId && config.organization_id === organizationId;
}

/** The run scope's mappings: system level, its environment's, its workload's. */
export async function loadSplunkMappings(
  db: WorkerDatabaseService,
  testRun: { systemUnderTestId: string; testEnvironment: string; workload: string },
): Promise<SplunkMappingRow[]> {
  return db.query<SplunkMappingRow>(
    `SELECT splunk_config_id, index_name, sourcetype, host_pattern, event_filter, labels
       FROM splunk_entity_mappings
      WHERE system_under_test_id = $1
        AND (level = 'sut'
             OR (level = 'environment' AND test_environment = $2)
             OR (level = 'workload' AND test_environment = $2 AND workload = $3))`,
    [testRun.systemUnderTestId, testRun.testEnvironment, testRun.workload],
  );
}

/** The starter panel whose rise is a regression: error lines, lower is better. */
export const SPLUNK_ERROR_PANEL_TITLE: string = SPLUNK_STARTER_PANEL_TITLES[1];
/** The starter panel of each application's error lines as a share of its lines, lower is better. */
export const SPLUNK_ERROR_RATE_PANEL_TITLE: string = SPLUNK_STARTER_PANEL_TITLES[3];
/** The starter panels seedSplunkCompareConfigs classifies. */
export const SPLUNK_ERROR_PANEL_TITLES: readonly string[] = [SPLUNK_ERROR_PANEL_TITLE, SPLUNK_ERROR_RATE_PANEL_TITLE];
/** `config_data.source` of the row seedSplunkCompareConfigs writes. */
export const SPLUNK_STARTER_COMPARE_SOURCE = 'splunk-starter';

/** The error rate panel's config: USE_errors, lower is better, mean, the default thresholds. Same reasoning as Elasticsearch's. */
export const SPLUNK_ERROR_RATE_PANEL_CONFIG = {
  metricClassification: { classification: 'USE_errors', higherIsBetter: false },
  thresholds: {
    aggregation: 'mean',
    percentageThreshold: DEFAULT_PERFORMANCE_THRESHOLDS.percentageThreshold,
    iqrThreshold: DEFAULT_PERFORMANCE_THRESHOLDS.iqrThreshold,
    absoluteThreshold: DEFAULT_PERFORMANCE_THRESHOLDS.absoluteThreshold,
  },
  // No defaultValueIfControlGroupMissing, deliberately: see ELASTICSEARCH_ERROR_RATE_PANEL_CONFIG.
  // The rate panel's series are new, so against a 0 default every application with errors would read
  // as a regression on the first runs; it reads incomparable until its baseline has filled in.
  source: SPLUNK_STARTER_COMPARE_SOURCE,
};

/** The error lines panel's config: the error rate's plus a 0 default for an absent baseline. */
export const SPLUNK_ERROR_PANEL_CONFIG = {
  ...SPLUNK_ERROR_RATE_PANEL_CONFIG,
  // Only an ABSENT baseline takes it (apps/worker/CLAUDE.md, "defaultValueIfControlGroupMissing").
  defaultValueIfControlGroupMissing: 0,
};

/**
 * Classify the two Splunk error starter panels, "Error lines by service" and "Error rate by service",
 * for ADAPT, matched by title, `ON CONFLICT DO NOTHING`, stamped `worker-pipeline`. The same rules
 * as seedElasticsearchCompareConfigs (see there). Best effort: a failure never fails collection.
 */
export async function seedSplunkCompareConfigs(
  db: WorkerDatabaseService,
  logger: Logger,
  testRun: TestRunData,
  queries: Array<Pick<SplunkQueryRow, 'panel_title' | 'panel_id' | 'application_dashboard_id'>>,
): Promise<void> {
  const targets = queries.filter((q) => SPLUNK_ERROR_PANEL_TITLES.includes(q.panel_title) && q.application_dashboard_id);
  if (targets.length === 0) {return;}
  try {
    await db.query(
      `INSERT INTO ds_compare_config (
          system_under_test_id, test_environment, workload, application_dashboard_id, panel_id,
          metric_name, config_data, organization_id, team_id, created_by, updated_by)
       SELECT $1, $2, $3, t.dashboard_id, t.panel_id, NULL, t.config::jsonb, ad.organization_id, ad.team_id, 'worker-pipeline', 'worker-pipeline'
         FROM unnest($4::uuid[], $5::int[], $6::text[]) AS t(dashboard_id, panel_id, config)
         JOIN application_dashboards ad ON ad.id = t.dashboard_id
       ON CONFLICT DO NOTHING`,
      [
        testRun.systemUnderTestId, testRun.testEnvironment, testRun.workload,
        targets.map((q) => q.application_dashboard_id), targets.map((q) => q.panel_id),
        targets.map((q) => JSON.stringify(q.panel_title === SPLUNK_ERROR_RATE_PANEL_TITLE ? SPLUNK_ERROR_RATE_PANEL_CONFIG : SPLUNK_ERROR_PANEL_CONFIG)),
      ],
    );
  } catch (err) {
    logger.warn(`Splunk: could not classify the error panels for ADAPT: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export class SplunkCollector {
  constructor(
    private logger: Logger,
    private db: WorkerDatabaseService,
    private batchProcessor: BatchProcessor,
  ) {}

  async collect(
    testRunId: string,
    testRun: TestRunData,
    splunkConfigId: string | undefined,
    fromTime: Date,
    toTime: Date,
  ): Promise<CollectionResult> {
    const started = Date.now();
    const errors: string[] = [];
    // Only a connection-level failure (config gone, wrong org, load/write threw) fails the tick.
    // A panel whose search errors keeps its error in errors[] and the rest of the tick stands,
    // exactly like GrafanaCollector: failing the range on one broken panel would re-search the
    // whole run on every tick (worker CLAUDE.md, "Gap-filling a completed run", rule 4).
    let fatal = false;
    let dataPoints = 0;
    let maxDataTimestamp: Date | undefined;

    try {
      const queries = await this.loadQueries(testRun, splunkConfigId);
      if (queries.length === 0) {
        return { success: true, dataPoints: 0, errors: [], duration: Date.now() - started };
      }
      await seedSplunkCompareConfigs(this.db, this.logger, testRun, queries);
      const mappings = await loadSplunkMappings(this.db, testRun);
      const context: TestRunContext = {
        startTime: testRun.startTime,
        endTime: testRun.endTime,
        analysisStartOffset: testRun.analysisStartOffset,
        analysisEndOffset: testRun.analysisEndOffset,
        organizationId: testRun.organizationId ?? null,
        teamId: testRun.teamId ?? null,
      };

      const byConfig = new Map<string, SplunkQueryRow[]>();
      for (const q of queries) {byConfig.set(q.splunk_config_id, [...(byConfig.get(q.splunk_config_id) ?? []), q]);}

      const lookback = testRun.completed ? 0 : SPLUNK_INGEST_LOOKBACK_MS;
      const from = new Date(Math.max(fromTime.getTime() - lookback, testRun.startTime?.getTime() ?? 0));
      const bucketSeconds = splunkBucketSeconds(testRun);

      for (const [configId, configQueries] of byConfig) {
        const config = await loadSplunkConfig(this.db, configId, testRun.systemUnderTestId);
        if (!config) {
          errors.push(`Splunk connection ${configId} not found`);
          fatal = true;
          continue;
        }
        // A query must never read another organization's mapping, nor use another organization's
        // token. Fail closed: a run with no organization cannot prove the connection is its own.
        if (!splunkConfigBelongsTo(config, testRun.organizationId)) {
          errors.push(`Splunk connection ${config.label} belongs to another organization than this run`);
          fatal = true;
          continue;
        }
        const conn = splunkConnectionOf(config);
        const dispatcher = await resolveFetchProxyDispatcher(config.organization_id, config.use_proxy);
        const configMappings = mappings.filter((m) => m.splunk_config_id === configId);
        const documents = await this.runQueries(
          conn, config, configQueries, configMappings, testRunId, from, toTime, bucketSeconds,
          Math.max(1, config.max_concurrent_searches), dispatcher, errors,
        );
        const batch = await this.batchProcessor.processSplunkDocuments(documents, context);
        dataPoints += batch.totalRecords;
        errors.push(...batch.errors);
        if (batch.maxDataTimestamp && (!maxDataTimestamp || batch.maxDataTimestamp > maxDataTimestamp)) {
          maxDataTimestamp = batch.maxDataTimestamp;
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Unknown Splunk collection error');
      fatal = true;
    }

    if (errors.length > 0) {this.logger.error(`Splunk collection for ${testRunId} had errors: ${errors.join(' | ')}`);}
    return { success: !fatal, dataPoints, errors, duration: Date.now() - started, maxDataTimestamp };
  }

  /** Runs at most `concurrency` searches at once per connection (Splunk's per-user search quota). */
  private async runQueries(
    conn: SplunkConnection,
    config: Pick<SplunkConfigRow, 'service_field' | 'level_field'>,
    queries: SplunkQueryRow[],
    mappings: SplunkMappingRow[],
    testRunId: string,
    from: Date,
    to: Date,
    bucketSeconds: number,
    concurrency: number,
    dispatcher: unknown,
    errors: string[],
  ): Promise<PanelMetricsDocument[]> {
    const mappingLikes: SplunkEntityMappingLike[] = mappings.map((m) => ({
      indexName: m.index_name,
      sourcetype: m.sourcetype,
      hostPattern: m.host_pattern,
      eventFilter: m.event_filter,
      labels: m.labels,
    }));
    const serviceField = config.service_field || 'service';
    const levelField = config.level_field || 'log_level';
    const documents: PanelMetricsDocument[] = [];
    const queue = [...queries];

    const worker = async () => {
      for (let q = queue.shift(); q; q = queue.shift()) {
        if (!q.application_dashboard_id || !q.dashboard_uid) {
          errors.push(`Splunk panel "${q.panel_title}" has no dashboard; re-save it in the Splunk tab`);
          continue;
        }
        try {
          let stats: ExportStats | undefined;
          const result = await this.withConcurrencyRetry(() =>
            splunkPanelPoints(
              conn,
              { spl: q.spl, aggregation: q.aggregation, splitBy: q.split_by, maxSeries: q.max_series, serviceField, levelField },
              mappingLikes, from, to, bucketSeconds, testRunId,
              {
                dispatcher,
                // String interpolation only: pino drops a second-argument object.
                onSearch: (search, st, ms) => {
                  stats = st;
                  this.logger.debug(
                    `Splunk panel "${q.panel_title}" search (${ms}ms, ${st.lines} lines, ${st.finalRows} final rows, ${st.previewRows} preview rows${st.usedPreview ? ', used last preview set' : ''}, columns ${st.columns.join(',')}): ${search}`,
                  );
                },
              },
            ),
          );
          if (result.searches.length === 0) {
            // An $entities[label] with no mapping carrying that label: nothing to read, not a failure.
            this.logger.warn(`Splunk panel "${q.panel_title}": no mapped source matches its $entities, skipped`);
            continue;
          }
          if (result.points.length === 0) {
            // The only trace of an empty search: say what was asked, so it can be run in Splunk.
            // The range is what was sent as earliest_time/latest_time, never part of the search text.
            const { earliestTime, latestTime } = timechartTimeRange({ from, to });
            const why = explainEmptyTimechart(stats, q.split_by);
            const line = `Splunk panel "${q.panel_title}" returned no data for ${from.toISOString()}..${to.toISOString()} (earliest_time=${earliestTime} latest_time=${latestTime}): ${result.searches.join(' ; ')}`;
            // Rows without series is a configuration problem worth a warning, not an empty window.
            if (why) {
              this.logger.warn(`${line}. ${why}`);
            } else {
              this.logger.info(line);
            }
          }
          documents.push({
            testRunId,
            applicationDashboardId: q.application_dashboard_id,
            metricsSourceId: q.metrics_source_id ?? undefined,
            dashboardUid: q.dashboard_uid,
            panelId: q.panel_id,
            panelTitle: q.panel_title,
            dashboardLabel: q.dashboard_label,
            // timestep and rampUp are recomputed from the run by the flattener.
            data: result.points.map((p) => ({
              metricName: p.series,
              time: p.time,
              timestep: 0,
              rampUp: false,
              value: p.value,
              unit: q.metric_unit,
            })),
            errors: [],
            benchmarkIds: [],
          });
        } catch (err) {
          if (err instanceof SplunkError && err.detail) {this.logger.warn(`Splunk panel "${q.panel_title}" cause: ${err.detail}`);}
          errors.push(`Splunk panel "${q.panel_title}": ${err instanceof Error ? err.message : 'Unknown error'}`);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, queries.length) }, worker));
    return documents;
  }

  private async withConcurrencyRetry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        if (!(err instanceof SplunkError) || !err.retryable || attempt > CONCURRENCY_RETRIES) {throw err;}
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }

  private async loadQueries(testRun: TestRunData, splunkConfigId?: string): Promise<SplunkQueryRow[]> {
    const params: unknown[] = [testRun.systemUnderTestId, testRun.testEnvironment, testRun.workload];
    let sql = `
      SELECT q.id, q.splunk_config_id, q.dashboard_label, q.application_dashboard_id, q.metrics_source_id,
             ad.dashboard_uid, q.panel_title, q.panel_id, q.spl, q.split_by, q.aggregation, q.metric_unit, q.max_series
        FROM splunk_queries q
        LEFT JOIN application_dashboards ad ON ad.id = q.application_dashboard_id
       WHERE q.system_under_test_id = $1 AND q.test_environment = $2 AND q.workload = $3 AND q.enabled`;
    if (splunkConfigId) {
      params.push(splunkConfigId);
      sql += ` AND q.splunk_config_id = $4`;
    }
    return this.db.query<SplunkQueryRow>(sql + ' ORDER BY q.panel_id', params);
  }
}

/** Anything with a raw query: the worker's database service, or a transaction's EntityManager in a test. */
interface Queryable {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(sql: string, params?: unknown[]): Promise<any>;
}

/**
 * After a successful whole-window Splunk re-fetch, delete the series the re-fetch no longer produces.
 *
 * ds_metrics is written by an upsert, so a series renamed by a changed panel search, split field, level
 * field or service field kept its old rows beside the new ones, and the card drew both (`checkout / (none)`
 * beside `checkout / ERROR`, counting the same lines twice). A force re-fetch never deleted them: it keeps
 * every non-perf-test row, because Perfana keeps a source's metrics after the source has dropped them.
 *
 * So a row goes only when the re-fetch rewrote ITS panel at ITS timestamp and not its series. Where
 * Splunk's retention has dropped part of the window nothing was rewritten, the EXISTS fails, and the old
 * rows stay. `since` is read from the database clock before the re-fetch starts, so it compares against
 * the upsert's own `updated_at = CURRENT_TIMESTAMP`.
 *
 * The DELETE is bounded by the time span of the rows the re-fetch wrote. Those chunks were decompressed
 * before the re-fetch (or by its upsert), so this predicate (not on `test_run_id` alone) reaches no
 * compressed chunk, and the bound keeps the lock set to the run's own chunks.
 */
export async function sweepStaleSplunkSeries(
  db: Queryable,
  args: { testRunId: string; splunkConfigId: string; since: Date; from: Date; to: Date },
): Promise<number> {
  const dashboards: Array<{ id: string }> = await db.query(
    `SELECT DISTINCT application_dashboard_id AS id FROM splunk_queries
      WHERE splunk_config_id = $1 AND application_dashboard_id IS NOT NULL`,
    [args.splunkConfigId],
  );
  if (dashboards.length === 0) {return 0;}
  const ids = dashboards.map((d) => d.id);

  // Buckets sit on the epoch grid, so the first can start before the run: read the fresh span padded an
  // hour each side (the run-window pad), then delete only inside what was actually rewritten.
  const padMs = 60 * 60 * 1000;
  const span: Array<{ lo: Date | null; hi: Date | null }> = await db.query(
    `SELECT MIN(time) AS lo, MAX(time) AS hi FROM ds_metrics
      WHERE test_run_id = $1 AND application_dashboard_id = ANY($2::uuid[])
        AND time >= $3 AND time <= $4 AND updated_at >= $5`,
    [args.testRunId, ids, new Date(args.from.getTime() - padMs), new Date(args.to.getTime() + padMs), args.since],
  );
  const lo = span[0]?.lo;
  const hi = span[0]?.hi;
  if (!lo || !hi) {return 0;}

  const deleted: Array<{ n: number }> = await db.query(
    `WITH d AS (
       DELETE FROM ds_metrics m
        WHERE m.test_run_id = $1 AND m.application_dashboard_id = ANY($2::uuid[])
          AND m.time >= $3 AND m.time <= $4 AND m.updated_at < $5
          AND EXISTS (SELECT 1 FROM ds_metrics f
                       WHERE f.test_run_id = m.test_run_id
                         AND f.application_dashboard_id = m.application_dashboard_id
                         AND f.panel_id = m.panel_id AND f.time = m.time
                         AND f.time >= $3 AND f.time <= $4 AND f.updated_at >= $5)
       RETURNING 1)
     SELECT count(*)::int AS n FROM d`,
    [args.testRunId, ids, lo, hi, args.since],
  );
  return deleted[0]?.n ?? 0;
}
