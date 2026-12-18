import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PerfanaClient, type AvailablePanel } from './perfana-client.js';
import { capLogSummary, generateCustomReport, getLogAnalysis, resolveSeries, saveComparison, saveGraph } from './view-tools.js';

const originalFetch = globalThis.fetch;
type Call = { url: string; init: { method?: string; body?: string } };

/** Answers each request with the next queued [status, body], keyed by a URL substring. */
function mockFetch(routes: Array<[string, unknown, number?]>) {
  const calls: Call[] = [];
  globalThis.fetch = mock.fn(async (url: string, init: Call['init']) => {
    calls.push({ url, init });
    const i = routes.findIndex(([k]) => url.includes(k));
    assert.notEqual(i, -1, `unexpected request ${url}`);
    const [, body, status = 200] = routes.splice(i, 1)[0]!;
    return { ok: status < 400, status, text: async () => JSON.stringify(body) };
  }) as unknown as typeof fetch;
  return calls;
}

const textOf = (r: { content: Array<{ text: string }> }) => JSON.parse(r.content[0]!.text);
const bodyOf = (c: Call) => JSON.parse(c.init.body ?? '{}');

const PANELS: AvailablePanel[] = [
  {
    dashboard_label: 'JVM', panel_title: 'Heap', panel_id: 7, unit: 'bytes', metric_count: '2',
    metric_names: ['used', 'committed'], application_dashboard_id: 'ad-1', application_dashboard_ids: ['ad-1'],
    source: 'grafana', metrics_source_id: 'ms-1',
  },
  {
    dashboard_label: 'Twin', panel_title: 'CPU', panel_id: 1, unit: '%', metric_count: '1',
    metric_names: ['cpu'], application_dashboard_id: null, application_dashboard_ids: ['ad-2', 'ad-3'],
  },
];

describe('resolveSeries', () => {
  it('maps names to ids, case-insensitively, and expands a whole panel', () => {
    const all = resolveSeries(PANELS, [{ dashboard: 'jvm', panel: 'heap' }]);
    assert.deepEqual(all.map((s) => s.metricName), ['used', 'committed']);
    assert.deepEqual(all[0], {
      dashboardId: 'ad-1', dashboardLabel: 'JVM', panelId: 7, panelTitle: 'Heap', metricName: 'used',
      source: 'grafana', yAxisFormat: 'bytes', metricsSourceId: 'ms-1',
    });
    assert.equal(resolveSeries(PANELS, [{ dashboard: 'JVM', panel: '7', metric: 'USED' }]).length, 1);
  });

  it('refuses what it cannot place, naming what exists', () => {
    assert.throws(() => resolveSeries(PANELS, [{ dashboard: 'Nope', panel: 'x' }]), /Dashboards: JVM \| Twin/);
    assert.throws(() => resolveSeries(PANELS, [{ dashboard: 'JVM', panel: 'Heap', metric: 'max' }]), /Series: used \| committed/);
    assert.throws(() => resolveSeries(PANELS, [{ dashboard: 'Twin', panel: 'CPU' }]), /ambiguous/);
  });

  it('drops a series named twice', () => {
    const s = resolveSeries(PANELS, [{ dashboard: 'JVM', panel: 'Heap' }, { dashboard: 'JVM', panel: 'Heap', metric: 'used' }]);
    assert.equal(s.length, 2);
  });
});

describe('view tools', () => {
  const client = new PerfanaClient('http://api', 'key');
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('save_graph posts a run-only preset and links the Graphs card to it', async () => {
    const calls = mockFetch([['/metrics/ds-metrics/available/run-1', PANELS], ['/graph-presets', { id: 'gp-1', name: 'Heap' }]]);
    const out = textOf(await saveGraph(client, 'http://web', { testRunId: 'run-1', name: 'Heap', series: [{ dashboard: 'JVM', panel: 'Heap', metric: 'used' }] }));
    const body = bodyOf(calls[1]!);
    assert.equal(body.testRunId, 'run-1');
    assert.equal(body.isGlobal, false);
    assert.equal(body.seriesConfig[0].colorSlot, 0);
    assert.equal(out.link, 'http://web/test-runs/run-1?card=graphs&preset=gp-1');
  });

  it('save_graph stores a chosen chart type in chartOptions, and leaves it out when none is given', async () => {
    const calls = mockFetch([['/metrics/ds-metrics/available/run-1', PANELS], ['/graph-presets', { id: 'gp-2', name: 'Errors' }]]);
    await saveGraph(client, 'http://web', { testRunId: 'run-1', name: 'Errors', series: [{ dashboard: 'JVM', panel: 'Heap' }], chartType: 'bars' });
    assert.deepEqual(bodyOf(calls[1]!).chartOptions, { chartType: 'bars' });

    const plain = mockFetch([['/metrics/ds-metrics/available/run-1', PANELS], ['/graph-presets', { id: 'gp-3', name: 'Heap' }]]);
    await saveGraph(client, 'http://web', { testRunId: 'run-1', name: 'Heap', series: [{ dashboard: 'JVM', panel: 'Heap' }] });
    assert.equal('chartOptions' in bodyOf(plain[1]!), false);
  });

  it('save_comparison defaults the baseline to the control group', async () => {
    const calls = mockFetch([['/metrics/ds-metrics/available/run-1', PANELS], ['/compare-presets', { id: 'cp-1', name: 'x' }]]);
    await saveComparison(client, 'http://web', { testRunId: 'run-1', name: 'x', series: [{ dashboard: 'JVM', panel: 'Heap' }] });
    const body = bodyOf(calls[1]!);
    assert.equal(body.baseline_test_run_id, 'control-group');
    assert.equal(body.preset_type, 'specific');
    assert.equal(body.created_for_test_run_id, 'run-1');
  });

  it('save_comparison stores a chosen chart type in the full display config, defaults otherwise', async () => {
    const calls = mockFetch([['/metrics/ds-metrics/available/run-1', PANELS], ['/compare-presets', { id: 'cp-2', name: 'x' }]]);
    await saveComparison(client, 'http://web', { testRunId: 'run-1', name: 'x', series: [{ dashboard: 'JVM', panel: 'Heap' }], chartType: 'bars' });
    assert.deepEqual(bodyOf(calls[1]!).display_config, {
      warningThreshold: 10, regressionThreshold: 50, minAbsolute: 0,
      percentiles: { p90: false, p95: true, p99: true }, chartType: 'bars',
    });

    const plain = mockFetch([['/metrics/ds-metrics/available/run-1', PANELS], ['/compare-presets', { id: 'cp-3', name: 'x' }]]);
    await saveComparison(client, 'http://web', { testRunId: 'run-1', name: 'x', series: [{ dashboard: 'JVM', panel: 'Heap' }] });
    assert.equal('chartType' in (bodyOf(plain[1]!).display_config as object), false);
  });

  it('generate_custom_report expands a comparison preset into the section selection', async () => {
    const calls = mockFetch([
      ['/compare-presets/cp-1', {
        id: 'cp-1', name: 'Heap vs baseline', baseline_test_run_id: 'run-0',
        series_config: [{ dashboardLabel: 'JVM', panelId: 7, panelTitle: 'Heap', metricName: 'used', source: 'grafana' }],
      }],
      ['/reports/generate/ad-hoc', { report_id: 'r-1', status: 'pending' }],
      ['/reports/r-1', { id: 'r-1', name: 'R', status: 'html_complete' }],
    ]);
    const out = textOf(await generateCustomReport(client, 'http://web', {
      testRunId: 'run-1', name: 'R',
      sections: [
        { type: 'header' },
        { type: 'text', title: 'Findings', text: '**Heap** grew' },
        { type: 'graphs', graphPresetIds: ['gp-1'] },
        { type: 'comparison', comparePresetId: 'cp-1' },
      ],
    }, async () => {}));
    const sections = bodyOf(calls[1]!).sections;
    assert.deepEqual(sections.map((s: { type: string }) => s.type), ['header', 'text_block', 'graphs', 'comparisons']);
    assert.deepEqual(sections[1].config, { content: '**Heap** grew', markdown: true });
    assert.deepEqual(sections[2].config, { graphPresetIds: ['gp-1'], trendsPresetIds: [] });
    assert.equal(sections[3].title, 'Heap vs baseline');
    assert.deepEqual(sections[3].config.series, [{ dashboardLabel: 'JVM', panelId: 7, metricName: 'used' }]);
    assert.equal(sections[3].config.baselineTestRunId, 'run-0');
    assert.equal(out.status, 'html_complete');
  });

  it('generate_custom_report draws saved comparisons in a graphs section as comparePresetIds', async () => {
    const calls = mockFetch([
      ['/reports/generate/ad-hoc', { report_id: 'r-2', status: 'pending' }],
      ['/reports/r-2', { id: 'r-2', name: 'R', status: 'html_complete' }],
    ]);
    await generateCustomReport(client, 'http://web', {
      testRunId: 'run-1', name: 'R',
      sections: [{ type: 'graphs', comparePresetIds: ['cp-1'] }],
    }, async () => {});
    assert.deepEqual(bodyOf(calls[0]!).sections[0].config, { graphPresetIds: [], trendsPresetIds: [], comparePresetIds: ['cp-1'] });
  });

  it('refuses a graphs section with no presets of any kind, naming save_comparison too', async () => {
    await assert.rejects(
      generateCustomReport(client, 'http://web', { testRunId: 'r', name: 'R', sections: [{ type: 'graphs' }] }),
      /comparePresetIds \(from save_graph \/ save_trends \/ save_comparison\)/,
    );
  });

  it('refuses saveAsTemplate without a name, before writing anything', async () => {
    mockFetch([]);
    await assert.rejects(
      generateCustomReport(client, 'http://web', { testRunId: 'r', name: 'R', sections: [{ type: 'header' }], saveAsTemplate: true }),
      /templateName is required/,
    );
  });

  it('generate_custom_report sends a distributed_tracing section with its request as config', async () => {
    const calls = mockFetch([
      ['/reports/generate/ad-hoc', { report_id: 'r-2', status: 'pending' }],
      ['/reports/r-2', { id: 'r-2', name: 'R', status: 'html_complete' }],
    ]);
    await generateCustomReport(client, 'http://web', {
      testRunId: 'run-1', name: 'R',
      sections: [{
        type: 'distributed_tracing', title: 'Checkout traces',
        tracing: { serviceName: 'checkout', scenario: 'Browse', transaction: 'Checkout', sampler: 'POST /pay', baselineTestRunId: 'run-0' },
      }],
    }, async () => {});
    const adHoc = calls.find((c) => c.url.includes('/reports/generate/ad-hoc'))!;
    const [section] = bodyOf(adHoc).sections;
    assert.equal(section.type, 'distributed_tracing');
    assert.equal(section.title, 'Checkout traces');
    assert.deepEqual(section.config, {
      serviceName: 'checkout', scenario: 'Browse', transaction: 'Checkout', sampler: 'POST /pay', baselineTestRunId: 'run-0',
    });
  });

  it('refuses a distributed_tracing section without its service, scenario and transaction', async () => {
    mockFetch([]);
    await assert.rejects(
      generateCustomReport(client, 'http://web', {
        testRunId: 'r', name: 'R', sections: [{ type: 'distributed_tracing', tracing: { serviceName: 'checkout', scenario: 'Browse', transaction: '' } }],
      }),
      /distributed_tracing section needs tracing/,
    );
  });

  it('get_log_analysis skips unconfigured and absent sources', async () => {
    mockFetch([
      ['/loki/runs/run-1/summary', { configured: true, errorRate: { current: 1.5 } }],
      ['/splunk/runs/run-1/summary', { configured: false }],
      ['/elasticsearch/runs/run-1/summary', { message: 'Not Found' }, 404],
    ]);
    const out = textOf(await getLogAnalysis(client, 'http://web', { testRunId: 'run-1' }));
    assert.deepEqual(Object.keys(out), ['loki']);
    assert.equal(out.loki.link, 'http://web/test-runs/run-1?card=loki');
  });

  it('caps long lists and strings in a log summary', () => {
    const capped = capLogSummary({ lines: Array.from({ length: 40 }, () => 'x'.repeat(1000)) }) as { lines: string[] };
    assert.equal(capped.lines.length, 16);
    assert.match(capped.lines[15]!, /25 more/);
    assert.match(capped.lines[0]!, /1000 chars/);
  });
});
