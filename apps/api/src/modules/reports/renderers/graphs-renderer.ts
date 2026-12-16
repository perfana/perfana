import { Injectable, Logger } from '@nestjs/common';
import { analysisOffsetsFit } from '@perfana/shared/database/run-window';
import { TestRun, ReportSectionConfig, getSectionText } from '@perfana/shared';
import {
  ReportDataFetcherService,
  ComparePresetSeries,
  GraphPresetPanels,
  MetricsDataPoint,
  MetricsPanelSelector,
  MetricsTimeSeriesPanel,
  TrendsPresetSeries,
} from '../services/report-data-fetcher.service';
import { CHANGE_POINT_WINDOW, trendAnchorOf, trendWindowBounds } from '../services/trend-window';
import type { TrendRun } from '../services/report-data.types';
import { t, reportLocale } from './i18n';
import {
  sectionHeader,
  sectionText,
  emptyState,
  warningState,
  formatInt,
  groupHeader,
} from './report-style';
import {
  ChartSvgService,
  ChartSeries,
  ChartStyle,
  ChartWindow,
  NO_WINDOW,
  chartShapeOf,
} from './chart-svg.service';
import { chartColor } from './chart-tokens';

/**
 * Every Custom Graphs chart is drawn at the high size. The quality picker was removed:
 * an SVG has no raster resolution to trade, and the largest size is the one that reads.
 */
const CHART_SIZE = { width: 1400, height: 460 };

/** Trend presets follow the Trends section's window: since the last change point, the current run and at most this many before it. */
const TREND_PRESET_MAX_RUNS = 10;

/**
 * Renderer for Graphs section
 *
 * Displays custom metric graphs from ds_metrics time-series data as inline SVG charts.
 * Draws only what the section selects: graph, trends and compare presets, or an explicit panel list.
 * Nothing is discovered for it, so a section with no selection draws no charts.
 */
@Injectable()
export class GraphsRenderer {
  private readonly logger = new Logger(GraphsRenderer.name);


  private static readonly AGGREGATED_METRICS: ReadonlyArray<{
    metric: 'transaction_response_time' | 'request_response_time' | 'error_percentage';
    title: string;
    unit: string;
  }> = [
    { metric: 'transaction_response_time', title: 'All aggregated — Transaction response time (avg)', unit: 'ms' },
    { metric: 'request_response_time', title: 'All aggregated — Request response time (avg)', unit: 'ms' },
    { metric: 'error_percentage', title: 'All aggregated — Error percentage', unit: '%' },
  ];

  constructor(
    private readonly dataFetcher: ReportDataFetcherService,
    private readonly chartSvg: ChartSvgService,
  ) {}

  /**
   * Render Graphs section
   */
  async renderGraphsSection(
    section: ReportSectionConfig,
    testRun: TestRun | null,
    userId: string = '',
    roles: string[] = [],
  ): Promise<string> {
    const config = section.config || {};
    const title = section.title || t('Custom Graphs');
    const text = getSectionText(section);
    // The whole run is charted and the analysis time range is shaded on top of
    // it, the way the Graphs card does it. Trimming the data here would leave
    // nothing to shade.
    const excludeRampUp = false;
    // Quality picks the chart's rendered size — the only dimension an inline SVG
    // has to trade. An explicit chartWidth/chartHeight still wins, so a template
    // that set them keeps its size.
    const chartWidth = (config.chartWidth as number) || CHART_SIZE.width;
    const chartHeight = (config.chartHeight as number) || CHART_SIZE.height;
    const showLegend = config.showLegends !== false;

    if (!testRun) {
      return this.renderNoDataSection(title, text, t('No test run data available for graph rendering.'));
    }

    // Off by default: the whole run with the excluded bands dimmed is the view
    // that matches the Graphs card, and the toggle is a deliberate narrowing.
    const window = this.analysisWindow(testRun, config.analysisRangeOnly === true);
    // On by default, like the Graphs card's events toggle. Trend presets plot one point per
    // run, so they never get them. Read only once a chart is about to be drawn, so an empty
    // section costs no events query.
    const loadEventStyle = async (): Promise<ChartStyle> => {
      const events = config.showEvents === false ? [] : await this.dataFetcher.getRunEvents(testRun);
      return { events: events.map((e) => ({ time: e.time, label: e.title })) };
    };

    // Determine ds_metrics panels to render
    const includeAggregated = config.includeAggregated === true;
    let panels: MetricsPanelSelector[] = [];

    const idsOf = (key: string) => Array.isArray(config[key])
      ? (config[key] as unknown[]).filter((id): id is string => typeof id === 'string' && id !== '')
      : [];
    const presetIds = idsOf('graphPresetIds');
    const trendsPresetIds = idsOf('trendsPresetIds');

    // Trends presets are drawn after whatever the graph side produces: beside graph presets
    // when there are any, beside the listed panels otherwise.
    const trends = await this.dataFetcher.getTrendsPresetSeries(trendsPresetIds, userId, roles);
    const trendsMissing = trendsPresetIds.length - trends.foundIds.length;
    if (trendsMissing > 0) {
      this.logger.warn(`Graphs section: ${trendsMissing} of ${trendsPresetIds.length} trends presets no longer exist`);
    }

    // Compare presets draw one current-vs-baseline chart each, beside the other selections.
    const comparePresetIds = idsOf('comparePresetIds');
    const compare = comparePresetIds.length > 0
      ? await this.dataFetcher.getComparePresetSeries(comparePresetIds, testRun.testRunId, userId, roles)
      : { presets: [] as ComparePresetSeries[], foundIds: [] as string[] };
    const compareMissing = comparePresetIds.length - compare.foundIds.length;
    if (compareMissing > 0) {
      this.logger.warn(`Graphs section: ${compareMissing} of ${comparePresetIds.length} compare presets no longer exist`);
    }
    const compareCharts = compare.presets.length > 0
      ? await this.renderComparePresetCharts(compare.presets, testRun, chartWidth, chartHeight, showLegend, userId, roles, await loadEventStyle())
      : { charts: [] as string[], seriesCount: 0 };

    if (presetIds.length > 0) {
      // Graph presets are the section's primary selection: the same presets the
      // Graphs card saves, re-applied to whichever run is being reported on.
      const { presets, foundIds } = await this.dataFetcher.getGraphPresetPanels(presetIds, userId, roles);
      const wanted = presetIds.length + trendsPresetIds.length + comparePresetIds.length;
      const missing = presetIds.length - foundIds.length;
      if (foundIds.length === 0 && trends.foundIds.length === 0 && compare.foundIds.length === 0) {
        // Every selected preset is gone: say so rather than drawing an empty section.
        return this.renderMissingPresetsSection(title, text, wanted);
      }
      if (missing > 0) {
        this.logger.warn(`Graphs section: ${missing} of ${presetIds.length} graph presets no longer exist`);
      }
      const graphCharts = await this.renderPresetCharts(presets, testRun, excludeRampUp, chartWidth, chartHeight, window, showLegend, userId, roles, await loadEventStyle());
      const trendCharts = await this.renderTrendPresetCharts(trends.presets, presets.length, testRun, chartWidth, chartHeight, showLegend, userId, roles);
      // A compare preset that has nothing to draw still leaves its note on the page, so only an
      // empty compare list, not an empty compare series count, counts as no data here.
      if (graphCharts.seriesCount + trendCharts.seriesCount === 0 && compareCharts.charts.length === 0) {
        return this.renderNoDataSection(title, text, t('No metrics data found for the selected presets.'));
      }
      const count = presets.length + trends.presets.length + compare.presets.length;
      return `
        <section class="graphs-section">
          ${sectionHeader(title, { kicker: count === 1 ? t('{count} preset', { count: formatInt(count) }) : t('{count} presets', { count: formatInt(count) }) })}

          ${sectionText(text)}

          ${[...graphCharts.charts, ...compareCharts.charts, ...trendCharts.charts].join('\n')}
        </section>
      `;
    } else if (Array.isArray(config.panels) && config.panels.length > 0) {
      panels = (config.panels as Array<Record<string, string>>).map((p) => ({
        dashboardLabel: p.dashboardLabel || p.dashboard_label,
        panelTitle: p.panelTitle || p.panel_title,
        metricName: p.metricName || p.metric_name,
      }));
    } else if (trendsPresetIds.length > 0 && trends.foundIds.length === 0) {
      // A trends-only template whose presets are gone: same rule as graph presets, never
      // a silent fall-through to every panel in the run.
      return this.renderMissingPresetsSection(title, text, trendsPresetIds.length);
    }

    let timeSeriesData: MetricsTimeSeriesPanel[] = [];
    if (panels.length > 0) {
      timeSeriesData = await this.dataFetcher.getMetricsTimeSeries(
        testRun.testRunId, panels, excludeRampUp, userId, roles,
      );
    }
    if (includeAggregated) {
      timeSeriesData = [
        ...timeSeriesData,
        ...(await this.buildAggregatedPanels(testRun.testRunId, excludeRampUp, userId, roles)),
      ];
    }

    if (timeSeriesData.length === 0 && trends.presets.length === 0 && compare.presets.length === 0 && comparePresetIds.length > 0) {
      // Compare presets only, and every one of them is gone: say so rather than the
      // generic no-panels message.
      return this.renderMissingPresetsSection(title, text, comparePresetIds.length);
    }
    if (timeSeriesData.length === 0 && trends.presets.length === 0 && compareCharts.charts.length === 0) {
      if (includeAggregated) {
        return this.renderNoDataSection(title, text, t('No aggregated performance-test data found for this test run.'));
      }
      if (panels.length === 0) {
        return this.renderNoDataSection(title, text, t('No charts selected. Choose graph, trends or compare presets in the section configuration.'));
      }
      return this.renderNoDataSection(title, text, t('No metrics data found for the selected panels.'));
    }

    const hostLabels = await this.dataFetcher.getDynatraceHostLabels(testRun);
    const eventStyle = await loadEventStyle();
    const charts = timeSeriesData
      .map((panel, idx) =>
        this.renderPanelChart(panel, idx, chartWidth, chartHeight, window, showLegend, hostLabels, eventStyle));
    const trendCharts = await this.renderTrendPresetCharts(trends.presets, timeSeriesData.length, testRun, chartWidth, chartHeight, showLegend, userId, roles);
    // Trends presets that no longer exist are named beside the listed panels rather than
    // replacing them: on this path the panels are the section's primary content.
    const missingTrends = trendsPresetIds.length > 0 && trends.foundIds.length === 0
      ? warningState(trendsPresetIds.length === 1
        ? t('The trends preset this section selects no longer exists. Re-select presets in the section configuration.')
        : t('The {count} trends presets this section selects no longer exist. Re-select presets in the section configuration.', { count: trendsPresetIds.length }))
      : '';
    const kicker = [
      timeSeriesData.length > 0 || trends.presets.length === 0
        ? (timeSeriesData.length === 1
          ? t('{count} panel', { count: formatInt(timeSeriesData.length) })
          : t('{count} panels', { count: formatInt(timeSeriesData.length) }))
        : '',
      trends.presets.length > 0
        ? (trends.presets.length === 1
          ? t('{count} trend preset', { count: formatInt(trends.presets.length) })
          : t('{count} trend presets', { count: formatInt(trends.presets.length) }))
        : '',
      compare.presets.length > 0
        ? (compare.presets.length === 1
          ? t('{count} compare preset', { count: formatInt(compare.presets.length) })
          : t('{count} compare presets', { count: formatInt(compare.presets.length) }))
        : '',
    ].filter(Boolean).join(', ');
    // Compare presets that no longer exist are named beside the rest, as trends presets are.
    const missingCompare = comparePresetIds.length > 0 && compare.foundIds.length < comparePresetIds.length
      ? warningState(compare.foundIds.length === 0
        ? t('The compare presets this section selects no longer exist. Re-select presets in the section configuration.')
        : t('{count} of the compare presets this section selects no longer exist. Re-select presets in the section configuration.', { count: compareMissing }))
      : '';

    return `
      <section class="graphs-section">
        ${sectionHeader(title, { kicker })}

        ${sectionText(text)}

        ${missingTrends}
        ${missingCompare}
        ${[...charts, ...compareCharts.charts, ...trendCharts.charts].join('\n')}
      </section>
    `;
  }

  private async buildAggregatedPanels(
    testRunId: string,
    excludeRampUp: boolean,
    userId: string,
    roles: string[],
  ): Promise<MetricsTimeSeriesPanel[]> {
    const out: MetricsTimeSeriesPanel[] = [];
    for (const spec of GraphsRenderer.AGGREGATED_METRICS) {
      const series = await this.dataFetcher.getAggregatedSeries(
        testRunId, spec.metric, 'avg', excludeRampUp, userId, roles,
      );
      if (series.length === 0) continue;
      out.push({
        // Translated at use: a module-load t() would always be English.
        panelTitle: t(spec.title),
        dashboardLabel: 'Performance Test Metrics',
        metricName: spec.metric,
        unit: spec.unit,
        dataPoints: series.map((p) => ({ time: p.time, value: p.value })),
      });
    }
    return out;
  }

  /** The preset's synthetic run-wide aggregates, each computed from the raw tables. */
  private async buildPresetAggregatedPanels(
    testRunId: string,
    selectors: MetricsPanelSelector[],
    excludeRampUp: boolean,
    userId: string,
    roles: string[],
  ): Promise<MetricsTimeSeriesPanel[]> {
    const out: MetricsTimeSeriesPanel[] = [];
    for (const sel of selectors) {
      const spec = sel.aggregate;
      if (!spec) continue;
      const series = await this.dataFetcher.getAggregatedSeries(
        testRunId, spec.metric, spec.stat, excludeRampUp, userId, roles,
      );
      if (series.length === 0) continue;
      out.push({
        panelTitle: sel.panelTitle || '',
        dashboardLabel: sel.dashboardLabel || '',
        metricName: sel.metricName || '',
        unit: spec.unit,
        dataPoints: series.map((p) => ({ time: p.time, value: p.value })),
      });
    }
    return out;
  }

  /**
   * The series a set of preset-shaped selectors draws for one run. A preset may mix stored
   * metrics with the synthetic run-wide aggregate, which has no ds_metrics rows and is
   * computed from the raw tables instead. Public for the Comments section, whose Graphs
   * markers record the same series shape.
   */
  async fetchPresetSeries(
    panels: MetricsPanelSelector[],
    testRunId: string,
    excludeRampUp: boolean,
    userId: string,
    roles: string[],
  ): Promise<MetricsTimeSeriesPanel[]> {
    const stored = panels.filter((p) => !p.aggregate);
    const aggregated = panels.filter((p) => p.aggregate);
    return [
      ...(stored.length > 0
        ? await this.dataFetcher.getMetricsTimeSeries(testRunId, stored, excludeRampUp, userId, roles)
        : []),
      ...(await this.buildPresetAggregatedPanels(testRunId, aggregated, excludeRampUp, userId, roles)),
    ];
  }

  /**
   * One chart per preset, drawing every series the preset combines.
   *
   * A preset IS a chart — the Graphs card lets an author put series from
   * different panels on one set of axes, and splitting them back into a chart
   * per panel throws that away. Each preset is fetched on its own so its series
   * stay together; presets are a handful, so the extra round trips are cheap
   * next to re-matching a flattened result back onto its preset.
   */
  private async renderPresetCharts(
    presets: GraphPresetPanels[],
    testRun: TestRun,
    excludeRampUp: boolean,
    width: number,
    height: number,
    window: ChartWindow,
    showLegend: boolean,
    userId: string,
    roles: string[],
    style: ChartStyle = {},
  ): Promise<{ charts: string[]; seriesCount: number }> {
    const charts: string[] = [];
    let seriesCount = 0;

    for (const [idx, preset] of presets.entries()) {
      const series = await this.fetchPresetSeries(preset.panels, testRun.testRunId, excludeRampUp, userId, roles);
      if (series.length === 0) {
        charts.push(`
          <div style="margin: 16px 0;">
            ${groupHeader(preset.name)}
            ${emptyState(t('No metrics data found for this preset in this test run.'))}
          </div>
        `);
        continue;
      }
      seriesCount += series.length;
      const shape = chartShapeOf(preset.chartType);
      charts.push(shape === 'summary'
        ? this.chartSvg.renderRunMeanChart(preset.name, series, idx, width, height, window, showLegend)
        : this.chartSvg.renderTimeSeriesChart(preset.name, series, idx, width, height, window, showLegend, {
          ...style,
          shape,
        }));
    }

    return { charts, seriesCount };
  }

  /**
   * One chart per compare preset: its series in the current run, solid, over the same series
   * in the run the preset was saved against, dashed in the same colour. Each run starts from
   * its own first point, as the Compare card and the comparisons section draw them, and the
   * current run's events are moved onto that same axis.
   *
   * Pairing is on the position in the preset, sent as each selector's `key` and echoed back,
   * because a perf-test panel's title is shared by four of its transactions' panels.
   */
  private async renderComparePresetCharts(
    presets: ComparePresetSeries[],
    testRun: TestRun,
    width: number,
    height: number,
    showLegend: boolean,
    userId: string,
    roles: string[],
    style: ChartStyle,
  ): Promise<{ charts: string[]; seriesCount: number }> {
    const charts: string[] = [];
    let seriesCount = 0;
    // The earliest point of a run's series: its own start, which the axis counts from.
    const startOf = (panels: MetricsTimeSeriesPanel[]): number =>
      panels.reduce((min, p) => Math.min(min, p.dataPoints[0]?.time.getTime() ?? Infinity), Infinity);
    const rebase = (panel: MetricsTimeSeriesPanel, origin: number): MetricsTimeSeriesPanel => ({
      ...panel,
      dataPoints: panel.dataPoints.map((dp) => ({ ...dp, time: new Date(dp.time.getTime() - origin) })),
    });

    for (const preset of presets) {
      if (!preset.baselineTestRunId) {
        charts.push(`
          <div style="margin: 16px 0;">
            ${groupHeader(preset.name)}
            ${emptyState(t('This compare preset has no run to compare against: it was saved against a control group, or against no run.'))}
          </div>
        `);
        continue;
      }

      const selectors = preset.panels.map((p, i) => ({ ...p, key: String(i) }));
      const [current, baseline] = await Promise.all([
        this.fetchPresetSeries(selectors, testRun.testRunId, false, userId, roles),
        this.fetchPresetSeries(selectors, preset.baselineTestRunId, false, userId, roles),
      ]);
      if (current.length === 0) {
        charts.push(`
          <div style="margin: 16px 0;">
            ${groupHeader(preset.name)}
            ${emptyState(t('No metrics data found for this preset in this test run.'))}
          </div>
        `);
        continue;
      }

      const currentOrigin = startOf(current);
      const baselineOrigin = startOf(baseline);
      const baseBy = new Map(baseline.filter((p) => p.key !== undefined).map((p) => [p.key!, p]));
      const series: ChartSeries[] = [];
      current.forEach((cur, i) => {
        const slot = cur.key !== undefined ? Number(cur.key) : i;
        series.push({ ...rebase(cur, currentOrigin), color: chartColor(slot) });
        const base = cur.key !== undefined ? baseBy.get(cur.key) : undefined;
        if (base) {
          series.push({
            ...rebase(base, baselineOrigin),
            metricName: t('{metric} (baseline)', { metric: base.metricName }),
            color: chartColor(slot),
            dashed: true,
          });
        }
      });
      seriesCount += current.length;

      const events = (style.events ?? []).map((e) => ({ ...e, time: e.time - currentOrigin }));
      const shape = chartShapeOf(preset.chartType);
      // A run mean has no time axis, so the events and the rebased origin do not apply to it.
      const chart = shape === 'summary'
        ? this.chartSvg.renderRunMeanChart(preset.name, series, 0, width, height, NO_WINDOW, showLegend)
        : this.chartSvg.renderTimeSeriesChart(preset.name, series, 0, width, height, NO_WINDOW, showLegend, {
          ...style,
          xLabelOf: (dp: MetricsDataPoint) => `${Math.round(dp.time.getTime() / 60000)}m`,
          events,
          shape,
        });
      // The baseline has nothing on this chart for a series it never recorded. Say so, once, rather than
      // leaving a solid line that reads as a comparison.
      const note = baseline.length === 0
        ? emptyState(t('The baseline run has no series for this preset.'))
        : '';
      charts.push(`<div style="margin: 16px 0;">${note}${chart}</div>`);
    }

    return { charts, seriesCount };
  }

  /**
   * One chart per Trends-card preset: each series' statistic per run, over the same run
   * window the Trends section uses (since ADAPT's last change point, at most
   * TREND_PRESET_MAX_RUNS). Runs are spaced evenly, as the card draws them, and labelled
   * by start time.
   */
  private async renderTrendPresetCharts(
    presets: TrendsPresetSeries[],
    colorOffset: number,
    testRun: TestRun,
    width: number,
    height: number,
    showLegend: boolean,
    userId: string,
    roles: string[],
  ): Promise<{ charts: string[]; seriesCount: number }> {
    const charts: string[] = [];
    let seriesCount = 0;
    if (presets.length === 0) return { charts, seriesCount };

    // A run set is the runs one preset draws over, with the labels and caches that go with
    // them. Presets with no saved range share the last-N window; each saved range gets its
    // own set, so two ranged presets over the same window share one query.
    type RunSet = {
      runIds: string[];
      labelOf: (dp: MetricsDataPoint) => string;
      toPoints: (valuesByRun: Record<string, number | null>) => MetricsDataPoint[];
      aggregateValues: (
        metric: TrendsPresetSeries['aggregates'][number]['metric'],
        stat: TrendsPresetSeries['aggregates'][number]['stat'],
      ) => Promise<Record<string, number | null>>;
    };
    const buildRunSet = (runs: TrendRun[]): RunSet => {
      const runIds = runs.map((r) => r.testRunId);
      // ponytail: x is the run's index, so `time` is a synthetic epoch; the label closes over
      // the run list to render its start time. Real timestamps would cluster ad-hoc runs.
      const labelOf = (dp: MetricsDataPoint) => {
        const run = runs[dp.time.getTime()];
        return run ? run.startTime.toLocaleString(reportLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
      };
      const toPoints = (valuesByRun: Record<string, number | null>) =>
        runIds.map((id, i) => ({ time: new Date(i), value: valuesByRun[id] ?? null }));
      // The run-wide aggregates are per (metric, stat), not per preset: two presets asking for
      // the same one share one query.
      const aggregateCache = new Map<string, Promise<Record<string, number | null>>>();
      const aggregateValues = (metric: TrendsPresetSeries['aggregates'][number]['metric'], stat: TrendsPresetSeries['aggregates'][number]['stat']) => {
        const key = `${metric}|${stat}`;
        let p = aggregateCache.get(key);
        if (!p) {
          p = runIds.length > 0 ? this.dataFetcher.getAggregatedTrendValues(runIds, metric, stat) : Promise.resolve({});
          aggregateCache.set(key, p);
        }
        return p;
      };
      return { runIds, labelOf, toPoints, aggregateValues };
    };
    const runSets = new Map<string, Promise<RunSet>>();
    const runSetFor = (preset: TrendsPresetSeries): Promise<RunSet> => {
      const key = preset.window ? JSON.stringify(preset.window) : 'last-runs';
      let set = runSets.get(key);
      if (!set) {
        const runs = preset.window
          ? this.dataFetcher.getTrendRunsInWindow(testRun, trendWindowBounds(preset.window, trendAnchorOf(testRun)), userId, roles)
          : this.dataFetcher.getTrendRunWindow(testRun, TREND_PRESET_MAX_RUNS, userId, roles, CHANGE_POINT_WINDOW);
        set = runs.then(buildRunSet);
        runSets.set(key, set);
      }
      return set;
    };

    for (const [idx, preset] of presets.entries()) {
      const { runIds, labelOf, toPoints, aggregateValues } = await runSetFor(preset);
      const title = `${preset.name} (${preset.stat})`;
      const trends = runIds.length > 0 && preset.selections.length > 0
        ? await this.dataFetcher.getMetricTrends(runIds, preset.selections, preset.stat)
        : [];
      const aggregated: MetricsTimeSeriesPanel[] = [];
      for (const agg of preset.aggregates) {
        aggregated.push({
          panelTitle: agg.panelTitle,
          dashboardLabel: agg.dashboardLabel,
          metricName: agg.metricName,
          unit: agg.unit,
          dataPoints: toPoints(await aggregateValues(agg.metric, agg.stat)),
        });
      }
      const series: MetricsTimeSeriesPanel[] = [
        ...trends.map((tr) => ({
          panelTitle: tr.panelTitle,
          dashboardLabel: tr.dashboardLabel,
          metricName: tr.metricName,
          unit: tr.unit ?? '',
          dataPoints: toPoints(tr.valuesByRun),
        })),
        ...aggregated,
      ]
        // A series with no value in any run is no series: it would otherwise count as data
        // and draw an empty chart wrapper instead of the preset's own empty state.
        .filter((s) => s.dataPoints.some((dp) => dp.value !== null));
      if (series.length === 0) {
        charts.push(`
          <div style="margin: 16px 0;">
            ${groupHeader(title)}
            ${emptyState(t('No trend data found for this preset in the run window.'))}
          </div>
        `);
        continue;
      }
      seriesCount += series.length;
      charts.push(this.chartSvg.renderTimeSeriesChart(title, series, colorOffset + idx, width, height, NO_WINDOW, showLegend, {
        xLabelOf: labelOf, markers: true, categorical: { pointNoun: t('runs') },
      }));
    }

    return { charts, seriesCount };
  }

  private renderPanelChart(
    panel: MetricsTimeSeriesPanel,
    panelIdx: number,
    width: number,
    height: number,
    window: ChartWindow,
    showLegend: boolean = true,
    hostLabels: Record<string, string[]> = {},
    style: ChartStyle = {},
  ): string {
    // A chart title is plain text, so a host's labels ride along in brackets rather
    // than as chips the way the trends and comparisons group headings render them.
    const labels = panel.dashboardLabel ? hostLabels[panel.dashboardLabel] ?? [] : [];
    const dashboard = labels.length
      ? `${panel.dashboardLabel} [${labels.join(', ')}]`
      : panel.dashboardLabel;
    const chartTitle = panel.dashboardLabel
      ? `${dashboard} — ${panel.panelTitle}`
      : panel.panelTitle;
    return this.chartSvg.renderTimeSeriesChart(chartTitle, [panel], panelIdx, width, height, window, showLegend, style);
  }

  /**
   * The run's analysis time range, in epoch milliseconds.
   *
   * The offsets belong to the test run, not to the section: they are the same
   * `analysisStartOffset` / `analysisEndOffset` (seconds) the Graphs card reads,
   * so the report and the card mark the same band. Without a clock to anchor
   * them to, neither end is marked, and offsets that do not fit the run mark nothing either,
   * because the whole run is what was analysed.
   */
  analysisWindow(testRun: TestRun, only = false): ChartWindow {
    const fits = analysisOffsetsFit({
      start_time: testRun.startTime,
      end_time: testRun.endTime,
      ramp_up: testRun.analysisStartOffset,
      ramp_down: testRun.analysisEndOffset,
    });
    if (!fits) return { from: null, to: null, only };

    const start = testRun.startTime ? new Date(testRun.startTime).getTime() : null;
    const end = testRun.endTime ? new Date(testRun.endTime).getTime() : null;
    return {
      from: start !== null && testRun.analysisStartOffset ? start + testRun.analysisStartOffset * 1000 : null,
      to: end !== null && testRun.analysisEndOffset ? end - testRun.analysisEndOffset * 1000 : null,
      only,
    };
  }

  private renderNoDataSection(title: string, text: string | undefined, message: string): string {
    return `
      <section class="graphs-section">
        ${sectionHeader(title)}
        ${sectionText(text)}
        ${emptyState(message)}
      </section>
    `;
  }

  /**
   * Every preset (graph or trends) this section names is gone. A warning, not the neutral
   * empty state: the report is read long after generation, and "the presets
   * this section was built on no longer exist" must not look like "this run had
   * no metrics".
   */
  private renderMissingPresetsSection(title: string, text: string | undefined, count: number): string {
    this.logger.warn(`Graphs section: all ${count} configured presets are missing`);
    return `
      <section class="graphs-section">
        ${sectionHeader(title)}
        ${sectionText(text)}
        ${warningState(count === 1
          ? t('The preset this section selects no longer exists. Re-select presets in the section configuration.')
          : t('The {count} presets this section selects no longer exist. Re-select presets in the section configuration.', { count }))}
      </section>
    `;
  }
}
