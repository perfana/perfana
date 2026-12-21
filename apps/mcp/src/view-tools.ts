import type { AvailablePanel, LogSource, PerfanaClient, ReportSectionInput } from './perfana-client.js';
import { awaitReport } from './report-tools.js';

/**
 * Tools that make things a person then looks at: saved Graphs, Compare and Trends views, a report
 * built from sections (which can include those views), and the log cards' analysis. As the agent,
 * the API saves every view run-only and marks it AI; a person widens it.
 */

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });

/** One series, named the way get_available_metrics lists it. */
export interface SeriesSpec {
  dashboard: string;
  panel: string;
  /** A series name from the panel's metric_names; omit for every series of the panel. */
  metric?: string;
}

/**
 * How a saved graph is drawn. Hand copy of `GraphChartType` in apps/web/lib/graph-presets.ts:
 * apps/mcp cannot import the web app, so change both together.
 */
export const GRAPH_CHART_TYPES = ['line', 'step', 'area', 'bars', 'points', 'summary'] as const;
export type GraphChartType = (typeof GRAPH_CHART_TYPES)[number];

export interface ResolvedSeries {
  dashboardId: string;
  dashboardLabel: string;
  panelId: number;
  panelTitle: string;
  metricName: string;
  source: string;
  yAxisFormat?: string;
  metricsSourceId?: string;
}

/** Every series of a panel is capped, so "the whole panel" on a 300-pod panel stays a chart. */
export const MAX_SERIES = 20;

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Map dashboard/panel/metric names to the ids a saved view stores. Throws, naming what is
 * available, on anything it cannot place exactly; a view on a guessed series draws nothing.
 */
export function resolveSeries(panels: AvailablePanel[], specs: SeriesSpec[]): ResolvedSeries[] {
  const out: ResolvedSeries[] = [];
  for (const spec of specs) {
    const onDashboard = panels.filter((p) => norm(p.dashboard_label) === norm(spec.dashboard));
    if (onDashboard.length === 0) {
      const labels = [...new Set(panels.map((p) => p.dashboard_label))].slice(0, 30);
      throw new Error(`No dashboard "${spec.dashboard}" on this run. Dashboards: ${labels.join(' | ')}`);
    }
    // A panel can be split over rows by unit; take every row of it.
    const rows = onDashboard.filter((p) => norm(p.panel_title) === norm(spec.panel) || String(p.panel_id) === spec.panel.trim());
    if (rows.length === 0) {
      const titles = [...new Set(onDashboard.map((p) => p.panel_title))].slice(0, 40);
      throw new Error(`No panel "${spec.panel}" on dashboard "${spec.dashboard}". Panels: ${titles.join(' | ')}`);
    }
    const first = rows[0]!;
    if (!first.application_dashboard_id || !first.source) {
      throw new Error(
        `Dashboard "${first.dashboard_label}" is ambiguous or not linked (${(first.application_dashboard_ids ?? []).length} dashboards carry that label), so a saved view cannot name it.`,
      );
    }
    const names = [...new Set(rows.flatMap((r) => r.metric_names ?? []))];
    let picked: string[];
    if (spec.metric) {
      const hit = names.find((n) => n === spec.metric) ?? names.find((n) => norm(n) === norm(spec.metric!));
      if (!hit) {
        throw new Error(`No series "${spec.metric}" on panel "${first.panel_title}". Series: ${names.slice(0, 40).join(' | ')}`);
      }
      picked = [hit];
    } else {
      picked = names.slice(0, MAX_SERIES);
    }
    for (const metricName of picked) {
      const unit = rows.find((r) => (r.metric_names ?? []).includes(metricName))?.unit;
      out.push({
        dashboardId: first.application_dashboard_id,
        dashboardLabel: first.dashboard_label,
        panelId: Number(first.panel_id),
        panelTitle: first.panel_title,
        metricName,
        source: first.source,
        ...(unit ? { yAxisFormat: unit } : {}),
        ...(first.metrics_source_id ? { metricsSourceId: first.metrics_source_id } : {}),
      });
    }
  }
  // Same series named twice (a panel and one of its series): keep the first.
  const seen = new Set<string>();
  return out.filter((s) => {
    const k = `${s.dashboardId}|${s.panelId}|${s.metricName}`;
    return seen.has(k) ? false : (seen.add(k), true);
  }).slice(0, MAX_SERIES * 2);
}

/** The run page with a card opened on a saved view. */
export function presetLink(webBase: string, testRunId: string, card: 'graphs' | 'compare' | 'trends', presetId: string): string {
  return `${webBase}/test-runs/${encodeURIComponent(testRunId)}?card=${card}&preset=${encodeURIComponent(presetId)}`;
}

const saved = (kind: string, card: 'graphs' | 'compare' | 'trends', webBase: string, testRunId: string, preset: { id: string; name: string }, series: ResolvedSeries[]) => json({
  presetId: preset.id,
  name: preset.name,
  series: series.length,
  link: presetLink(webBase, testRunId, card, preset.id),
  scope: 'This test run only, marked AI. A person can make it global from the card.',
  next: `Give the user the link. To put this ${kind} in a report, pass presetId to generate_custom_report.`,
});

export async function saveGraph(
  client: PerfanaClient,
  webBase: string,
  args: { testRunId: string; name: string; description?: string; series: SeriesSpec[]; chartType?: GraphChartType },
) {
  const series = resolveSeries(await client.getAvailableMetrics(args.testRunId), args.series);
  const preset = await client.createGraphPreset({
    name: args.name,
    ...(args.description ? { description: args.description } : {}),
    testRunId: args.testRunId,
    isGlobal: false,
    seriesConfig: series.map((s, i) => ({ ...s, colorSlot: i })),
    // Absent means a line, which is what the card draws when no type is saved.
    ...(args.chartType ? { chartOptions: { chartType: args.chartType } } : {}),
  });
  return saved('graph', 'graphs', webBase, args.testRunId, preset, series);
}

export async function saveComparison(
  client: PerfanaClient,
  webBase: string,
  args: {
    testRunId: string;
    name: string;
    description?: string;
    baselineTestRunId?: string;
    series: SeriesSpec[];
    chartType?: string;
  },
) {
  const series = resolveSeries(await client.getAvailableMetrics(args.testRunId), args.series);
  const first = series[0]!;
  const preset = await client.createComparePreset({
    name: args.name,
    ...(args.description ? { description: args.description } : {}),
    preset_type: 'specific',
    show_percentiles: true,
    source: first.source,
    dashboard_label: first.dashboardLabel,
    application_dashboard_id: first.dashboardId,
    panel_id: first.panelId,
    panel_title: first.panelTitle,
    // Absent: the card's default, the run's control group.
    baseline_test_run_id: args.baselineTestRunId ?? 'control-group',
    created_for_test_run_id: args.testRunId,
    is_global: false,
    series_config: series.map(({ yAxisFormat: _y, ...s }) => s),
    // The Compare card's whole display config, as it saves one: a partial config breaks the card's
    // threshold and percentile controls. The defaults mirror DEFAULT_DISPLAY_CONFIG in apps/web.
    display_config: {
      warningThreshold: 10,
      regressionThreshold: 50,
      minAbsolute: 0,
      percentiles: { p90: false, p95: true, p99: true },
      ...(args.chartType ? { chartType: args.chartType } : {}),
    },
  });
  return saved('comparison', 'compare', webBase, args.testRunId, preset, series);
}

export async function saveTrends(
  client: PerfanaClient,
  webBase: string,
  args: { testRunId: string; name: string; description?: string; evaluateType?: string; series: SeriesSpec[] },
) {
  const series = resolveSeries(await client.getAvailableMetrics(args.testRunId), args.series);
  const first = series[0]!;
  const preset = await client.createTrendsPreset({
    name: args.name,
    ...(args.description ? { description: args.description } : {}),
    preset_type: 'specific',
    source: first.source,
    dashboard_label: first.dashboardLabel,
    application_dashboard_id: first.dashboardId,
    panel_id: first.panelId,
    panel_title: first.panelTitle,
    evaluate_type: args.evaluateType ?? 'avg',
    created_for_test_run_id: args.testRunId,
    is_global: false,
    series_config: series.map((s, i) => ({ ...s, colorSlot: i })),
  });
  return saved('trend', 'trends', webBase, args.testRunId, preset, series);
}

// ─── Logs ──────────────────────────────────────────────────────────────────

const LOG_SOURCES: LogSource[] = ['loki', 'splunk', 'elasticsearch'];
const MAX_ITEMS = 15;
const MAX_TEXT = 400;

/** Cap every list and long string, so a log card with thousands of patterns stays readable. */
export function capLogSummary(value: unknown): unknown {
  if (typeof value === 'string') return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}… (${value.length} chars)` : value;
  if (Array.isArray(value)) {
    const head = value.slice(0, MAX_ITEMS).map(capLogSummary);
    return value.length > MAX_ITEMS ? [...head, `… ${value.length - MAX_ITEMS} more`] : head;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, capLogSummary(v)]));
  }
  return value;
}

export async function getLogAnalysis(
  client: PerfanaClient,
  webBase: string,
  args: { testRunId: string; source?: LogSource; baseline?: string },
) {
  const sources = args.source ? [args.source] : LOG_SOURCES;
  const results: Record<string, unknown> = {};
  for (const source of sources) {
    try {
      const summary = await client.getLogSummary(source, args.testRunId, args.baseline);
      if (summary.configured === false) continue;
      results[source] = { ...(capLogSummary(summary) as object), link: `${webBase}/test-runs/${encodeURIComponent(args.testRunId)}?card=${source}` };
    } catch (err) {
      // A deploy without that source answers 404; anything else is worth saying.
      const msg = err instanceof Error ? err.message : String(err);
      if (!/ 404 /.test(msg)) results[source] = { error: msg };
    }
  }
  if (Object.keys(results).length === 0) {
    return json({ configured: false, note: `No log source (${sources.join(', ')}) is set up for this run.` });
  }
  return json(results);
}

// ─── Custom report ─────────────────────────────────────────────────────────

/** Built-in report sections the agent can include as they are. */
export const STANDARD_SECTIONS = [
  'header', 'index', 'slo', 'apdex', 'transaction_response_times', 'regressions', 'awr', 'top_10_lists',
  'error_analysis', 'dynatrace_hosts', 'comments', 'loki_logs', 'elasticsearch_logs', 'trends',
] as const;

export interface CustomSection {
  type: (typeof STANDARD_SECTIONS)[number] | 'text' | 'graphs' | 'comparison' | 'distributed_tracing';
  /** For 'distributed_tracing': the request whose traces the section summarises, and what it is compared with. */
  tracing?: TracingSectionInput;
  title?: string;
  /** Text shown under the section title (any type); for type 'text' the Markdown body. */
  text?: string;
  graphPresetIds?: string[];
  trendsPresetIds?: string[];
  /** For 'graphs': saved comparisons, each drawn as a chart of this run against its baseline. */
  comparePresetIds?: string[];
  comparePresetId?: string;
}

export interface TracingSectionInput {
  serviceName: string;
  scenario: string;
  transaction: string;
  sampler?: string;
  baselineTestRunId?: string;
}

const COMPARISON_SOURCES = new Set(['performance-metrics', 'grafana', 'dynatrace']);

async function toReportSection(client: PerfanaClient, s: CustomSection, order: number): Promise<ReportSectionInput> {
  const base = { order, ...(s.title ? { title: s.title } : {}) };
  switch (s.type) {
    case 'text':
      if (!s.text) throw new Error('A text section needs text (Markdown).');
      return { ...base, type: 'text_block', config: { content: s.text, markdown: true } };
    case 'graphs':
      if (!s.graphPresetIds?.length && !s.trendsPresetIds?.length && !s.comparePresetIds?.length) {
        throw new Error('A graphs section needs graphPresetIds, trendsPresetIds and/or comparePresetIds (from save_graph / save_trends / save_comparison).');
      }
      return {
        ...base, type: 'graphs', ...(s.text ? { text: s.text } : {}),
        // comparePresetIds is written only when given, so a section without it keeps the payload it always had.
        config: {
          graphPresetIds: s.graphPresetIds ?? [], trendsPresetIds: s.trendsPresetIds ?? [],
          ...(s.comparePresetIds?.length ? { comparePresetIds: s.comparePresetIds } : {}),
        },
      };
    case 'comparison': {
      if (!s.comparePresetId) throw new Error('A comparison section needs comparePresetId (from save_comparison).');
      // The Comparisons section selects by dashboard/panel/series; a compare preset carries exactly that.
      const preset = await client.getComparePreset(s.comparePresetId);
      const series = preset.series_config ?? [];
      const sources = new Set(series.map((x) => x.source));
      if (series.length === 0) throw new Error(`Compare preset ${s.comparePresetId} has no series.`);
      if (sources.size > 1) throw new Error('A comparison section reads one source; save one comparison per source.');
      const source = series[0]!.source;
      if (!COMPARISON_SOURCES.has(source)) throw new Error(`A report comparison supports ${[...COMPARISON_SOURCES].join(', ')}, not ${source}.`);
      const panels = [...new Map(series.map((x) => [`${x.dashboardLabel}|${x.panelId}`, { id: x.panelId, title: x.panelTitle, dashboardLabel: x.dashboardLabel }])).values()];
      return {
        ...base, type: 'comparisons', ...(base.title ? {} : { title: preset.name }), ...(s.text ? { text: s.text } : {}),
        config: {
          source,
          baselineTestRunId: preset.baseline_test_run_id || 'control-group',
          dashboardLabels: [...new Set(series.map((x) => x.dashboardLabel))],
          panels,
          series: series.map((x) => ({ dashboardLabel: x.dashboardLabel, panelId: x.panelId, metricName: x.metricName })),
          showRowGraphs: true,
        },
      };
    }
    case 'distributed_tracing': {
      const tr = s.tracing;
      if (!tr?.serviceName || !tr.scenario || !tr.transaction) {
        throw new Error('A distributed_tracing section needs tracing with serviceName, scenario and transaction (serviceName from list_connected_sources, scenario and transaction from get_adapt_results).');
      }
      // The API resolves the tracing instance from the run's system and the service name, so none is sent.
      return {
        ...base, type: 'distributed_tracing', ...(s.text ? { text: s.text } : {}),
        config: {
          serviceName: tr.serviceName, scenario: tr.scenario, transaction: tr.transaction,
          ...(tr.sampler ? { sampler: tr.sampler } : {}),
          ...(tr.baselineTestRunId ? { baselineTestRunId: tr.baselineTestRunId } : {}),
        },
      };
    }
    default:
      return { ...base, type: s.type, ...(s.text ? { text: s.text } : {}) };
  }
}

export async function generateCustomReport(
  client: PerfanaClient,
  webBase: string,
  args: {
    testRunId: string;
    name: string;
    sections: CustomSection[];
    saveAsTemplate?: boolean;
    templateName?: string;
    templateDescription?: string;
    language?: 'en' | 'nl';
    waitSeconds?: number;
  },
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
) {
  if (args.saveAsTemplate && !args.templateName) throw new Error('templateName is required with saveAsTemplate.');
  const sections: ReportSectionInput[] = [];
  for (const [i, s] of args.sections.entries()) sections.push(await toReportSection(client, s, i));
  const started = await client.generateAdHocReport({
    test_run_id: args.testRunId,
    name: args.name,
    sections,
    ...(args.saveAsTemplate ? { save_as_template: true, template_name: args.templateName, ...(args.templateDescription ? { template_description: args.templateDescription } : {}) } : {}),
    ...(args.language ? { language: args.language } : {}),
  });
  return awaitReport(client, webBase, args.testRunId, started.report_id, args.waitSeconds, sleep, 'generate_custom_report');
}
