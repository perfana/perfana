import { Test, TestingModule } from '@nestjs/testing';
import { ComparisonsRenderer } from './comparisons-renderer';
import { ReportUtilsService } from '../services/report-utils.service';
import { CHART_SIZE } from './chart-tokens';
import { ReportDataFetcherService } from '../services/report-data-fetcher.service';
import { ReportSectionConfig, TestRun } from '@perfana/shared';
import { percentDiffScaled } from './comparison-bands';
// The real chart builder: the SVG assertions below are what prove a graph was drawn.
import { ChartSvgService } from './chart-svg.service';
import { JSDOM } from 'jsdom';
import { REPORT_GROUP_FILTER_CSS } from './report-style';
import { REPORT_INTERACTIVITY_SCRIPT } from './report-interactivity';
import { withReportLanguage } from './i18n';

/** Splits a selector list on its top-level commas: one inside `:has(…)` or `:not(…)` belongs to its selector. */
const topLevelSelectors = (list: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of list) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((s) => s.trim()).filter(Boolean);
};

/**
 * What the shipped filter CSS hides in a rendered section, read off the CSS itself.
 *
 * The selectors and the markup are each pinned as strings in their own specs, so a rename
 * on one side alone (a `data-has-*` attribute, a radio value, the chip's direct-child
 * input) leaves both green while the filter hides nothing. This runs one against the other.
 * jsdom's selector engine evaluates these `:has()` rules, except an adjacent-sibling step
 * after a `:not(:has())` scope, so that arm (a row's graph) is resolved by hand.
 */
const hiddenByFilterCss = (doc: Document): Set<Element> => {
  const screen = /@media screen \{([\s\S]*?)\n {4}\}/.exec(REPORT_GROUP_FILTER_CSS)?.[1] ?? '';
  const selectors = [...screen.matchAll(/([^{}]+)\{\s*display: none;\s*\}/g)]
    .flatMap((rule) => topLevelSelectors(rule[1]!));
  expect(selectors.length).toBeGreaterThan(0);
  const hidden = new Set<Element>();
  for (const selector of selectors) {
    const graphRow = / \+ tr:not\(\[data-band\]\)$/.exec(selector);
    if (graphRow) {
      doc.querySelectorAll(selector.slice(0, graphRow.index)).forEach((row) => {
        const next = row.nextElementSibling;
        if (next && !next.hasAttribute('data-band')) hidden.add(next);
      });
    } else {
      doc.querySelectorAll(selector).forEach((el) => hidden.add(el));
    }
  }
  return hidden;
};

/** Tick a filter input the way a click would leave it. */
const tick = (doc: Document, selector: string, checked = true): void => {
  const input = doc.querySelector<HTMLInputElement>(selector);
  expect(input).not.toBeNull();
  input!.checked = checked;
};

const makeSection = (
  overrides?: Partial<ReportSectionConfig>,
): ReportSectionConfig => ({ type: 'comparisons', order: 0, ...overrides });

const makeTestRun = (overrides?: Partial<TestRun>): TestRun =>
  ({
    id: 'uuid-1',
    testRunId: 'run-001',
    testEnvironment: 'staging',
    workload: 'load-test',
    systemUnderTestId: 'system-1',
    ...overrides,
  }) as TestRun;

describe('ComparisonsRenderer', () => {
  let renderer: ComparisonsRenderer;
  let dataFetcher: jest.Mocked<ReportDataFetcherService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComparisonsRenderer,
        ChartSvgService,
        ReportUtilsService,
        {
          provide: ReportDataFetcherService,
          useValue: {
            getBaselineRunComparison: jest.fn().mockResolvedValue(null),
            getDynatraceHostLabels: jest.fn().mockResolvedValue({}),
            getRunEvents: jest.fn().mockResolvedValue([]),
            getAggregatedScalars: jest.fn(),
            getPreviousTestRun: jest.fn().mockResolvedValue(null),
            previousRunSloMiss: jest.fn().mockResolvedValue('none'),
            getMetricsTimeSeries: jest.fn().mockResolvedValue([]),
          },
        },
      ],
    }).compile();

    renderer = module.get(ComparisonsRenderer);
    dataFetcher = module.get(ReportDataFetcherService);
  });

  it('renders the request URL as sub-text and lets a long label fold', async () => {
    dataFetcher.getBaselineRunComparison.mockResolvedValue({
      source: 'performance-metrics',
      rows: [{
        group: 'Perf / Request Response Times',
        label: 'checkout.login',
        dashboardLabel: 'Perf',
        panelTitle: 'Request Response Times',
        url: 'https://shop.example.com/api/v1/a-very-long-path-that-would-blow-out-the-column',
        metrics: [{ key: 'avg', current: 110, baseline: 100, diffPercent: 10 }],
      }],
    });
    const html = await renderer.renderComparisonsSection(
      makeSection({ config: { baselineTestRunId: 'base-1', metrics: ['avg'] } }), makeTestRun());
    expect(html).toContain('https://shop.example.com/api/v1/a-very-long-path-that-would-blow-out-the-column');
    // The label column must be able to wrap, or the value columns scroll out of view.
    expect(html).toContain('overflow-wrap:anywhere');
    expect(html).not.toContain('font-weight:600; white-space:nowrap; vertical-align:top;');
  });

  it('should render placeholder when testRun is null', async () => {
    const html = await renderer.renderComparisonsSection(makeSection(), null);

    expect(html).toContain('comparisons-section');
    expect(html).toContain('without a test run');
    expect(dataFetcher.getBaselineRunComparison).not.toHaveBeenCalled();
  });

  it('words its empty state in Dutch inside a Dutch render', async () => {
    const html = await withReportLanguage('nl', () => renderer.renderComparisonsSection(makeSection(), null));

    expect(html).toContain('deze sectie is zonder testrun gegenereerd.');
    expect(html).not.toContain('without a test run');
  });

  it('renders the comparison without a comparisonMode in the config (the mode switch is gone)', async () => {
    dataFetcher.getBaselineRunComparison.mockResolvedValue({
      rows: [{ group: 'default', label: 'checkout', metrics: [{ key: 'avg', current: 60, baseline: 50, diffPercent: 20 }] }],
    } as never);

    const html = await renderer.renderComparisonsSection(
      makeSection({ title: 'Run Comparison', config: { baselineTestRunId: 'base-1' } } as never),
      makeTestRun(),
    );

    expect(html).toContain('Run Comparison');
    expect(html).toContain('checkout');
    expect(dataFetcher.getBaselineRunComparison).toHaveBeenCalledWith(
      'run-001', 'base-1', 'performance-metrics', expect.anything(),
    );
  });

  it('renders baseline_run mode grouped by scenario with band colors', async () => {
    const data = { source: 'performance-metrics', rows: [
      { group: 'checkout', label: 'login', metrics: [
        { key: 'avg', current: 110, baseline: 100, diffPercent: 10 },
        { key: 'p95', current: 220, baseline: 200, diffPercent: 10 },
      ] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        comparisonMode: 'baseline_run', baselineTestRunId: 'base', source: 'performance-metrics',
        metrics: ['avg','p95'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).toContain('checkout');
    expect(html).toContain('login');
    expect(html).toContain('#43a047'); // 10% == good threshold (inclusive) => green band on the magnitude bar
    expect(html).not.toContain('➖');
  });

  it('agrees between deltaChip and bandColor at diffPercent exactly = thresholds.good', async () => {
    // Boundary semantics are inclusive on BOTH paths: ≤ good = good. A diff of
    // exactly 10% with good=10 must render a good delta chip AND a good band bar.
    const data = { source: 'performance-metrics', rows: [
      { group: 'checkout', label: 'login', metrics: [
        { key: 'avg', current: 110, baseline: 100, diffPercent: 10 },
      ] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        comparisonMode: 'baseline_run', baselineTestRunId: 'base', source: 'performance-metrics',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    // deltaChip: good status → good pill fill
    expect(html).toContain('background:#e7f4ea; color:#2e7d32;');
    expect(html).toContain('+10.0%');
    // bandColor: good dot on the magnitude bar + good row accent (band paths agree)
    expect(html).toContain('background:#43a047');
    expect(html).toContain('border-left:3px solid #43a047');
    // Neither band path may disagree with amber/red at the boundary
    expect(html).not.toContain('border-left:3px solid #f59e0b');
    expect(html).not.toContain('background:#fdf0dd; color:#9a5b00;'); // no warn delta chip
    // Row counted as "within range" in the summary chips
    expect(html).toContain('1 within range');
  });

  it('whitelists config.metrics and coerces config.thresholds (hostile config)', async () => {
    const data = { source: 'performance-metrics', rows: [
      { group: 'checkout', label: 'login', metrics: [
        { key: 'avg', current: 110, baseline: 100, diffPercent: 10 },
      ] },
    ] };
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        comparisonMode: 'baseline_run', baselineTestRunId: 'base', source: 'performance-metrics',
        metrics: ['avg', '"><script>alert(1)</script>', 'p95'],
        thresholds: { good: '<img onerror=x>', warning: 50 },
      } } as any,
      { testRunId: 'cur' } as any,
    );
    // Injected metric key never reaches the fetcher or the markup
    expect(spy.mock.calls[0]![3].metrics).toEqual(['avg', 'p95']);
    expect(html).not.toContain('<script>alert(1)</script>');
    // Non-numeric thresholds fall back to the defaults (good=10 → boundary is green)
    expect(html).toContain('&#8804; 10%');
    expect(html).not.toContain('<img onerror');
  });

  it('defaults to avg/p90/p95 when config.metrics has no valid entries', async () => {
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(null);
    await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        comparisonMode: 'baseline_run', baselineTestRunId: 'base', source: 'performance-metrics',
        metrics: ['bogus'],
      } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(spy.mock.calls[0]![3].metrics).toEqual(['avg', 'p90', 'p95']);
  });

  it('renders dynatrace grouped by dashboard: host as chip, id prefix stripped, 2dp values', async () => {
    const data = { source: 'dynatrace', rows: [
      { group: 'HOST-123', dashboardLabel: 'Hosts acc', panelTitle: 'Memory', label: 'HOST-123_afterburner-be_Memory Usage', metrics: [
        { key: 'avg', current: 74.005882, baseline: 70, diffPercent: 5.7 },
      ] },
      { group: 'HOST-123', dashboardLabel: 'Hosts acc', panelTitle: 'CPU', label: 'HOST-123_afterburner-be_CPU Usage', metrics: [
        { key: 'avg', current: 25.5, baseline: 20, diffPercent: 27.5 },
      ] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        comparisonMode: 'baseline_run', baselineTestRunId: 'base', source: 'dynatrace',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).toContain('>Hosts acc</h3>');            // the dashboard heads its own table
    expect(html).toContain('afterburner-be');             // host name shown as a chip
    expect(html).toContain('2 metrics');                  // metric-count chip
    expect(html).toContain('Memory Usage');               // id prefix stripped from the metric
    expect(html).not.toContain('HOST-123_');              // raw entity-id label never shown
    expect(html).toContain('74.01');                      // rounded to 2 dp
    expect(html).toContain('>Memory</h4>');   // the panel heads its own table
    expect(html).toContain('>CPU</h4>');
    expect(html).toContain('>Metric</th>');
    expect(html).not.toContain('>Panel</th>'); // ...so it is not repeated down a column
  });

  it('names the source in the section header — the tables below are headed by dashboard', async () => {
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue({
      source: 'performance-metrics',
      rows: [{ group: 'checkout', label: 'login', metrics: [{ key: 'avg', current: 60, baseline: 50, diffPercent: 20 }] }],
    } as any);

    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'performance-metrics', metrics: ['avg'] } } as any,
      { testRunId: 'cur' } as any,
    );

    expect(html).toContain('>Performance metrics</span>');
  });

  it('compares selected performance-metrics dashboards through the rollups, like every other source', async () => {
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue({
      source: 'performance-metrics',
      rows: [{
        group: 'Performance test metrics Checkout / Response times',
        dashboardLabel: 'Performance test metrics Checkout',
        panelTitle: 'Response times',
        label: 'T05_Order_Confirmation',
        metrics: [{ key: 'avg', current: 110, baseline: 100, diffPercent: 10 }],
      }],
    } as any);

    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'performance-metrics', metrics: ['avg'],
        dashboardLabels: ['Performance test metrics Checkout'],
        panels: [{ id: 1, title: 'Response times', dashboardLabel: 'Performance test metrics Checkout' }],
      } } as any,
      { testRunId: 'cur' } as any,
    );

    // The selection reaches the fetcher exactly as the other sources' does
    expect(spy.mock.calls[0]![3].selections).toEqual([
      { dashboardLabel: 'Performance test metrics Checkout', panelId: 1 },
    ]);
    // ...and the dashboard heads its own table, with the panel as a column
    expect(html).toContain('>Performance test metrics Checkout</h3>');
    expect(html).toContain('>Response times</h4>');
    expect(html).toContain('T05_Order_Confirmation');
    // Not the scenario/transaction layout
    expect(html).not.toContain('>Transaction</th>');
  });

  it('gives each selected dashboard its own table', async () => {
    const data = { source: 'grafana', rows: [
      { group: 'JVM / Heap', dashboardLabel: 'JVM', panelTitle: 'Heap', label: 'used', metrics: [
        { key: 'avg', current: 110, baseline: 100, diffPercent: 10 },
      ] },
      { group: 'Docker / CPU', dashboardLabel: 'Docker', panelTitle: 'CPU', label: 'cpu', metrics: [
        { key: 'avg', current: 30, baseline: 20, diffPercent: 50 },
      ] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'grafana',
        dashboardLabels: ['JVM', 'Docker'],
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).toContain('>JVM</h3>');
    expect(html).toContain('>Docker</h3>');
    // Each dashboard says how many panels it carries, each panel how many metrics
    expect((html.match(/1 panels/g) ?? []).length).toBe(2);
    expect((html.match(/1 metrics/g) ?? []).length).toBe(4); // 2 dashboards + 2 panels
    // The panel heads its own table, so two "CPU" rows are distinguishable
    expect(html).toContain('>Heap</h4>');
    expect(html).toContain('>CPU</h4>');
  });

  it('splits a dashboard into one table per panel', async () => {
    const data = { source: 'grafana', rows: [
      { group: 'JVM / Heap', dashboardLabel: 'JVM', panelTitle: 'Heap', label: 'used', metrics: [
        { key: 'avg', current: 110, baseline: 100, diffPercent: 10 },
      ] },
      { group: 'JVM / Heap', dashboardLabel: 'JVM', panelTitle: 'Heap', label: 'committed', metrics: [
        { key: 'avg', current: 210, baseline: 200, diffPercent: 5 },
      ] },
      { group: 'JVM / GC Pause', dashboardLabel: 'JVM', panelTitle: 'GC Pause', label: 'major', metrics: [
        { key: 'avg', current: 30, baseline: 20, diffPercent: 50 },
      ] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'grafana', dashboardLabels: ['JVM'],
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );

    // One dashboard heading, two panel headings under it
    expect((html.match(/<h3/g) ?? []).length).toBe(1);
    expect(html).toContain('>Heap</h4>');
    expect(html).toContain('>GC Pause</h4>');
    expect(html).toContain('2 panels');
    expect(html).toContain('3 metrics');   // dashboard total
    expect(html).toContain('2 metrics');   // the Heap panel
  });

  it('renders grafana under its dashboard heading with labels as-is', async () => {
    const data = { source: 'grafana', rows: [
      { group: 'JVM / Heap', dashboardLabel: 'JVM', panelTitle: 'Heap', label: 'heap used', metrics: [
        { key: 'avg', current: 1200.456, baseline: 1000, diffPercent: 20 },
      ] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        comparisonMode: 'baseline_run', baselineTestRunId: 'base', source: 'grafana',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).toContain('>JVM</h3>');
    expect(html).toContain('heap used');
    expect(html).toContain('1,200.46'); // thousands-grouped, 2 dp
    expect(html).toContain('1 warnings'); // shared summary chip
  });

  it('prints the unit once in the panel heading, not on every value', async () => {
    const data = { source: 'grafana', rows: [
      { group: 'JVM / Heap', dashboardLabel: 'JVM', panelTitle: 'Heap', label: 'heap used', unit: 'ms',
        metrics: [{ key: 'avg', current: 1200.456, baseline: 1000, diffPercent: 20 }] },
      { group: 'JVM / CPU', dashboardLabel: 'JVM', panelTitle: 'CPU', label: 'cpu', unit: 'percentunit',
        metrics: [{ key: 'avg', current: 0.42, baseline: 0.4, diffPercent: 5 }] },
      { group: 'JVM / Threads', dashboardLabel: 'JVM', panelTitle: 'Threads', label: 'threads', unit: null,
        metrics: [{ key: 'avg', current: 12, baseline: 12, diffPercent: 0 }] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'grafana',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    // Values are bare — the reader gets the unit from the heading above the table.
    expect(html).toContain('>1,200.46<');
    expect(html).toContain('vs 1,000<');
    expect(html).not.toContain('1,200.46 ms');
    expect(html).not.toContain('vs 1,000 ms');
    // ...and it is there exactly once, as a chip beside the Heap panel's metric count.
    expect(html).toContain('>ms</span>');
    expect(html.match(/>ms<\/span>/g)).toHaveLength(1);
    // percentunit is still lifted out of its 0.0-1.0 storage: an unscaled 0.42 under a
    // "%" heading would be off by two orders of magnitude.
    expect(html).toContain('>42<');
    expect(html).not.toContain('0.42');
    expect(html).toContain('>%</span>');
    // A row with no recorded unit gets no chip and keeps its bare number.
    expect(html).toContain('>12<');
  });

  it('withholds the unit chip when the rows under one heading disagree', async () => {
    // A dashboardMap pairs differently-named dashboards, so a same-titled panel can hold an
    // `s` series next to an `ms` one. Picking either would imply the other row shares it.
    const data = { source: 'grafana', rows: [
      { group: 'JVM / Latency', dashboardLabel: 'JVM', panelTitle: 'Latency', label: 'p95 (s)', unit: 's',
        metrics: [{ key: 'avg', current: 1.2, baseline: 1, diffPercent: 20 }] },
      { group: 'JVM / Latency', dashboardLabel: 'JVM', panelTitle: 'Latency', label: 'p95 (ms)', unit: 'ms',
        metrics: [{ key: 'avg', current: 1200, baseline: 1000, diffPercent: 20 }] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'grafana',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).not.toContain('>ms</span>');
    expect(html).not.toContain('>s</span>');
    // The panel heading itself is still there — only the unit chip is withheld.
    expect(html).toContain('Latency');
    expect(html).toContain('2 metrics');
  });

  it('scales the baseline with its OWN unit when the pairing crossed a unit boundary', async () => {
    // Rows pair on dashboard/panel/metric name, which does not include the unit. Scaling a
    // 0.42 percentunit baseline with the current row's `percent` would print it as 0.42
    // beside a 42 — a 99% "improvement" that never happened.
    const data = { source: 'grafana', rows: [
      { group: 'JVM / CPU', dashboardLabel: 'JVM', panelTitle: 'CPU', label: 'cpu',
        unit: 'percent', baselineUnit: 'percentunit',
        metrics: [{ key: 'avg', current: 42, baseline: 0.4, diffPercent: 5 }] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'grafana',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).toContain('>42<');
    expect(html).toContain('vs 40<');
    expect(html).not.toContain('vs 0.4<');
  });

  it('prints a delta chip that agrees with the pair beside it, cross-unit', async () => {
    // The old fixtures hard-coded `diffPercent: 5` — a value the producer would never emit
    // for this pair — which is why no test caught the delta being computed from the raw
    // 42-vs-0.4. Here the chip is produced the way the fetcher produces it, so the assertion
    // ties the number the reader sees to the two numbers it sits beside.
    const diffPercent = percentDiffScaled(42, 0.4, 'percent', 'percentunit');
    expect(diffPercent).toBeCloseTo(5);

    const data = { source: 'grafana', rows: [
      { group: 'JVM / CPU', dashboardLabel: 'JVM', panelTitle: 'CPU', label: 'cpu',
        unit: 'percent', baselineUnit: 'percentunit',
        metrics: [{ key: 'avg', current: 42, baseline: 0.4, diffPercent }] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'grafana',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    // 42 vs 40 is +5%, a "good" band — not the +10400% severe regression the raw pair gave.
    expect(html).toContain('>42<');
    expect(html).toContain('vs 40<');
    expect(html).toContain('+5.0%');
    expect(html).not.toContain('10400');
  });

  it('gates on the change the reader sees, not the stored one', async () => {
    // percentunit stored 0.42/0.40 prints as 42 vs 40 — a change of 2. A minAbsolute of 1
    // must therefore let it through; gating the raw 0.02 suppressed every percentunit row.
    const data = { source: 'grafana', rows: [
      { group: 'JVM / CPU', dashboardLabel: 'JVM', panelTitle: 'CPU', label: 'cpu',
        unit: 'percentunit', baselineUnit: null,
        metrics: [{ key: 'avg', current: 0.42, baseline: 0.4, diffPercent: 5 }] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'grafana',
        metrics: ['avg'], thresholds: { good: 10, warning: 50, minAbsolute: 1 } } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).toContain('+5.0%');
  });

  it('falls back to the row unit when no distinct baseline unit was recorded', async () => {
    // baselineUnit is null on every builder whose two sides share a unit by construction.
    const data = { source: 'grafana', rows: [
      { group: 'JVM / CPU', dashboardLabel: 'JVM', panelTitle: 'CPU', label: 'cpu',
        unit: 'percentunit', baselineUnit: null,
        metrics: [{ key: 'avg', current: 0.42, baseline: 0.4, diffPercent: 5 }] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base', source: 'grafana',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 } } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).toContain('>42<');
    expect(html).toContain('vs 40<');
  });

  it('prints the unit once in the scenario-grouped heading too, not only the dashboard one', async () => {
    // Rows with no dashboardLabel take the other layout branch entirely — the transaction
    // comparison, where the fetcher hard-codes `ms`. It has its own heading and call site.
    dataFetcher.getBaselineRunComparison.mockResolvedValue({
      source: 'performance-metrics',
      rows: [{
        group: 'checkout',
        label: 'login',
        unit: 'ms',
        metrics: [
          { key: 'avg', current: 1200.456, baseline: 1000, diffPercent: 20 },
          { key: 'p95', current: 2400, baseline: 2000, diffPercent: 20 },
        ],
      }],
    } as never);
    const html = await renderer.renderComparisonsSection(
      makeSection({ config: { baselineTestRunId: 'base-1', metrics: ['avg', 'p95'] } }),
      makeTestRun());
    expect(html).toContain('>1,200.46<');
    expect(html).toContain('vs 1,000<');
    expect(html).toContain('>2,400<');
    expect(html).toContain('vs 2,000<');
    expect(html).not.toContain(' ms');
    // One chip in the group heading carries it for all four numbers.
    expect(html.match(/>ms<\/span>/g)).toHaveLength(1);
  });

  it('leaves the em-dash for a missing value alone rather than printing "\u2014 ms"', async () => {
    // A row present in the current run and absent from the baseline has a null baseline.
    dataFetcher.getBaselineRunComparison.mockResolvedValue({
      source: 'performance-metrics',
      rows: [{
        group: 'checkout',
        label: 'login',
        unit: 'ms',
        metrics: [{ key: 'avg', current: 110, baseline: null, diffPercent: null }],
      }],
    } as never);
    const html = await renderer.renderComparisonsSection(
      makeSection({ config: { baselineTestRunId: 'base-1', metrics: ['avg'] } }), makeTestRun());
    expect(html).toContain('>110<');
    expect(html).not.toMatch(/(&mdash;|&#8212;|\u2014|-) ms/);
  });

  it('drops a unit code the panel supplied that the units table does not know', async () => {
    // ds_metric_statistics.unit is whatever the Grafana panel carried, so it is
    // author-supplied text. unitLabel yields '' for anything off the table, so it never
    // reaches the heading at all — nothing to escape, and no raw code shown as a unit.
    dataFetcher.getBaselineRunComparison.mockResolvedValue({
      source: 'grafana',
      rows: [{
        group: 'JVM / Heap', dashboardLabel: 'JVM', panelTitle: 'Heap', label: 'heap',
        unit: '<img src=x onerror=alert(1)>',
        metrics: [{ key: 'avg', current: 5, baseline: 5, diffPercent: 0 }],
      }],
    } as never);
    const html = await renderer.renderComparisonsSection(
      makeSection({ config: { baselineTestRunId: 'base-1', metrics: ['avg'] } }), makeTestRun());
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('&lt;img');
  });

  it('shows a Current → Baseline caption when a dashboard mapping is in effect', async () => {
    const data = { source: 'grafana', rows: [
      { group: 'JVM (acc) / Heap', dashboardLabel: 'JVM (acc)', panelTitle: 'Heap', label: 'heap used', metrics: [
        { key: 'avg', current: 110, baseline: 100, diffPercent: 10 },
      ] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        comparisonMode: 'baseline_run', baselineTestRunId: 'base', source: 'grafana',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 },
        dashboardLabel: 'JVM (acc)',
        dashboardMap: [
          { current: 'JVM (acc)', baseline: 'JVM (prod)' },
          { current: 'Other dash', baseline: 'Other dash prod' }, // not selected — not shown
        ],
      } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).toContain('>Current</span>');
    expect(html).toContain('JVM (acc)');
    expect(html).toContain('>Baseline</span>');
    expect(html).toContain('JVM (prod)');
    expect(html).toContain('&rarr;');
    expect(html).not.toContain('Other dash prod'); // scoped to the selected dashboard's pair
  });

  it('shows no mapping caption without a dashboardMap or for identity pairs', async () => {
    const data = { source: 'dynatrace', rows: [
      { group: 'HOST-123', dashboardLabel: 'Hosts', panelTitle: 'CPU', label: 'HOST-123_afterburner-be_CPU Usage', metrics: [
        { key: 'avg', current: 60, baseline: 50, diffPercent: 20 },
      ] },
    ] };
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(data as any);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        comparisonMode: 'baseline_run', baselineTestRunId: 'base', source: 'dynatrace',
        metrics: ['avg'], thresholds: { good: 10, warning: 50 },
        dashboardMap: [{ current: 'Hosts', baseline: 'Hosts' }], // identity — no caption
      } } as any,
      { testRunId: 'cur' } as any,
    );
    expect(html).not.toContain('>Current</span>');
    expect(html).toContain('>Hosts</h3>');       // dashboard heads the table
    expect(html).toContain('afterburner-be');    // host chip unchanged
  });

  it('shows empty state when baseline data is null, naming the baseline that came back empty', async () => {
    jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(null);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: { comparisonMode: 'baseline_run', baselineTestRunId: 'base', source: 'grafana' } } as any,
      { testRunId: 'cur' } as any);
    expect(html).toContain('No comparison data available');
    expect(html).toContain('baseline run base returned no metrics');
    expect(html).toContain('grafana');
  });

  it('says the section has no baseline configured, rather than blaming the data', async () => {
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison');
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: { comparisonMode: 'baseline_run', source: 'grafana' } } as any,
      { testRunId: 'cur' } as any);
    expect(html).toContain('no baseline run is configured for this section');
    expect(spy).not.toHaveBeenCalled();
  });

  it('says the run is the first in its scope when "previous" resolves to nothing', async () => {
    jest.spyOn(dataFetcher, 'getPreviousTestRun').mockResolvedValue(null as never);
    const html = await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: { comparisonMode: 'baseline_run', baselineTestRunId: 'previous', source: 'grafana' } } as any,
      { testRunId: 'cur' } as any);
    expect(html).toContain('first run for its system, environment and workload');
  });

  it('seam: forwards userId and roles into getBaselineRunComparison opts (regression guard)', async () => {
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(null);
    await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        comparisonMode: 'baseline_run', baselineTestRunId: 'base-99', source: 'performance-metrics',
        metrics: ['avg', 'p95'], thresholds: { good: 5, warning: 20 },
      } } as any,
      { testRunId: 'cur-42' } as any,
      'user-1',
      ['user'],
    );
    expect(spy).toHaveBeenCalledTimes(1);
    const optsArg = spy.mock.calls[0]![3];
    expect(optsArg.userId).toBe('user-1');
    expect(optsArg.roles).toEqual(['user']);
  });

  it('reads a pre-multi-select config as a one-dashboard selection', async () => {
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(null);
    await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base-99', source: 'grafana',
        dashboardLabel: 'JVM Metrics',
        panels: [{ id: 3, title: 'Heap' }, { id: 7, title: 'GC Pause' }],
      } } as any,
      { testRunId: 'cur-42' } as any,
      'user-1',
      ['user'],
    );
    expect(spy.mock.calls[0]![3].selections).toEqual([
      { dashboardLabel: 'JVM Metrics', panelId: 3 },
      { dashboardLabel: 'JVM Metrics', panelId: 7 },
    ]);
  });

  it('forwards a multi-dashboard, multi-panel, multi-series selection', async () => {
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(null);
    await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base-99', source: 'grafana',
        dashboardLabels: ['JVM Metrics', 'Docker Metrics'],
        panels: [
          { id: 3, title: 'Heap', dashboardLabel: 'JVM Metrics' },
          { id: 7, title: 'GC Pause', dashboardLabel: 'JVM Metrics' },
        ],
        series: [
          { dashboardLabel: 'JVM Metrics', panelId: 3, metricName: 'used' },
          { dashboardLabel: 'JVM Metrics', panelId: 3, metricName: 'committed' },
        ],
      } } as any,
      { testRunId: 'cur-42' } as any,
    );
    // Each level is all-or-explicit: picking any panel drops the dashboard nothing was
    // picked on, and picking any series drops the panel nothing was picked on.
    expect(spy.mock.calls[0]![3].selections).toEqual([
      { dashboardLabel: 'JVM Metrics', panelId: 3, metricNames: ['used', 'committed'] },
    ]);
  });

  it('sends no selection at all when no dashboard is picked', async () => {
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(null);
    await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: { baselineTestRunId: 'base-99', source: 'grafana' } } as any,
      { testRunId: 'cur-42' } as any,
    );
    expect(spy.mock.calls[0]![3].selections).toEqual([]);
  });

  it('never widens to the whole run when every pick below the dashboards is orphaned', async () => {
    // An empty selections list means "every metric this run recorded" to the fetcher, so a
    // config whose panels name a dashboard that is no longer picked must fall back to the
    // picked dashboards, not to nothing.
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(null);
    await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base-99', source: 'grafana',
        dashboardLabels: ['JVM Metrics'],
        panels: [{ id: 3, title: 'Heap', dashboardLabel: 'Docker Metrics' }],
      } } as any,
      { testRunId: 'cur-42' } as any,
    );
    expect(spy.mock.calls[0]![3].selections).toEqual([{ dashboardLabel: 'JVM Metrics' }]);
  });

  it('drops a picked panel that has no series once any series is picked', async () => {
    const spy = jest.spyOn(dataFetcher, 'getBaselineRunComparison').mockResolvedValue(null);
    await renderer.renderComparisonsSection(
      { type: 'comparisons', order: 0, config: {
        baselineTestRunId: 'base-99', source: 'grafana',
        dashboardLabels: ['JVM Metrics'],
        panels: [
          { id: 3, title: 'Heap', dashboardLabel: 'JVM Metrics' },
          { id: 7, title: 'GC Pause', dashboardLabel: 'JVM Metrics' },
        ],
        series: [{ dashboardLabel: 'JVM Metrics', panelId: 3, metricName: 'used' }],
      } } as any,
      { testRunId: 'cur-42' } as any,
    );
    expect(spy.mock.calls[0]![3].selections).toEqual([
      { dashboardLabel: 'JVM Metrics', panelId: 3, metricNames: ['used'] },
    ]);
  });

  describe('band markers (what the chip filters bind to)', () => {
    const bandSection = () => makeSection({
      config: {
        source: 'performance-metrics', baselineTestRunId: 'base-1', metrics: ['avg'],
        dashboardLabels: ['Perf'],
        panels: [{ id: 101, title: 'RT', dashboardLabel: 'Perf' }],
        series: [{ dashboardLabel: 'Perf', panelId: 101, metricName: 'a' }],
      },
    });

    it('stamps each row with the band its worst metric falls in', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [
          {
            group: 'Perf / RT', dashboardLabel: 'Perf', panelTitle: 'RT', label: 'bad',
            metrics: [{ key: 'avg', current: 300, baseline: 100, diffPercent: 200 }],
          },
          {
            group: 'Perf / RT', dashboardLabel: 'Perf', panelTitle: 'RT', label: 'warn',
            metrics: [{ key: 'avg', current: 130, baseline: 100, diffPercent: 30 }],
          },
          {
            group: 'Perf / RT', dashboardLabel: 'Perf', panelTitle: 'RT', label: 'fine',
            metrics: [{ key: 'avg', current: 102, baseline: 100, diffPercent: 2 }],
          },
        ],
        metrics: ['avg'],
      } as never);

      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      expect(html).toContain('data-band="regression"');
      expect(html).toContain('data-band="warning"');
      expect(html).toContain('data-band="ok"');
    });

    const oneGroup = (...diffs: number[]) => dataFetcher.getBaselineRunComparison.mockResolvedValue({
      source: 'performance-metrics',
      rows: diffs.map((diffPercent, i) => ({
        group: 'Perf / RT', dashboardLabel: 'Perf', panelTitle: 'RT', label: `T0${i}`,
        metrics: [{ key: 'avg', current: 100 + diffPercent, baseline: 100, diffPercent }],
      })),
      metrics: ['avg'],
    } as never);

    it('puts the band chips inside the group, under its heading, not in it', async () => {
      oneGroup(200, 2);

      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      const summary = /<summary>[\s\S]*?<\/summary>/.exec(html)?.[0] ?? '';
      // The heading keeps the counts, as plain chips: a filter in the toggle opened and
      // filtered a closed group on one double-click.
      expect(summary).toContain('1 regressions');
      expect(summary).toContain('1 within range');
      expect(summary).not.toContain('data-band-filter');
      // The filter controls open the group's content, scoped to it.
      expect(html).toMatch(/<\/summary>\s*<div style="margin-top:14px;">\s*<div class="report-band-filter"[\s\S]*?data-band-filter="regression"[\s\S]*?data-band-filter="ok"[\s\S]*?<table/);
      expect(html).toContain('data-band-scope');
    });

    it('offers a chip only for a band the group holds, and no filter for a single band', async () => {
      oneGroup(30, 2);
      const twoBands = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      expect(twoBands).toContain('data-band-filter="ok"');
      expect(twoBands).toContain('data-band-filter="warning"');
      expect(twoBands).not.toContain('data-band-filter="regression"');

      oneGroup(1, 2);
      const oneBand = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      // Nothing to choose between, so no filter; the heading still says what the rows are.
      expect(oneBand).not.toContain('report-band-filter');
      expect(oneBand).toContain('2 within range');
    });

    const twoDashboards = () => dataFetcher.getBaselineRunComparison.mockResolvedValue({
      source: 'performance-metrics',
      rows: ['ApiChecks', 'Checkout'].map((dashboardLabel) => ({
        group: `${dashboardLabel} / RT`, dashboardLabel, panelTitle: 'RT', label: 'T01',
        metrics: [{ key: 'avg', current: 102, baseline: 100, diffPercent: 2 }],
      })),
      metrics: ['avg'],
    } as never);

    it('renders each group as a collapsed disclosure whose summary is its heading', async () => {
      twoDashboards();

      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      const groups = html.match(/<details class="report-group" data-band-scope[^>]*>/g) ?? [];
      expect(groups).toHaveLength(2);
      // Collapsed: a section of many groups is read by its headings first.
      for (const tag of groups) expect(tag).not.toMatch(/\sopen/);
      // The heading is the summary: a title and chips, and nothing a <summary> may not hold.
      const summary = /<summary>([\s\S]*?)<\/summary>/.exec(html)?.[1] ?? '';
      expect(summary).toMatch(/^<h3[^>]*>ApiChecks<\/h3>/);
      expect(summary).toContain('1 within range');
      expect(summary).not.toContain('<div');
      // The table is inside the disclosure, after the summary.
      expect(html).toMatch(/<\/summary>\s*<div style="margin-top:14px;">[\s\S]*?<table/);
    });

    it('opens a group holding a regression, so its rows are in reach of find and copy', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [
          { dashboardLabel: 'ApiChecks', diffPercent: 2 },
          { dashboardLabel: 'Checkout', diffPercent: 200 },
        ].map(({ dashboardLabel, diffPercent }, i) => ({
          group: `${dashboardLabel} / RT`, dashboardLabel, panelTitle: 'RT', label: `T0${i}`,
          metrics: [{ key: 'avg', current: 100 + diffPercent, baseline: 100, diffPercent }],
        })),
        metrics: ['avg'],
      } as never);

      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      const tags = html.match(/<details class="report-group"[^>]*>/g) ?? [];
      expect(tags[0]).not.toMatch(/\sopen/);
      expect(tags[1]).toMatch(/\sopen/);
    });

    it('stamps each group with the bands it holds, for the Show only filter', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [
          { dashboardLabel: 'ApiChecks', diffPercent: 2 },
          { dashboardLabel: 'Checkout', diffPercent: 200 },
          { dashboardLabel: 'Checkout', diffPercent: 2 },
        ].map(({ dashboardLabel, diffPercent }, i) => ({
          group: `${dashboardLabel} / RT`, dashboardLabel, panelTitle: 'RT', label: `T0${i}`,
          metrics: [{ key: 'avg', current: 100 + diffPercent, baseline: 100, diffPercent }],
        })),
        metrics: ['avg'],
      } as never);

      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      const tags = html.match(/<details class="report-group"[^>]*>/g) ?? [];
      expect(tags[0]).toMatch(/ data-has-ok[ >]/);
      expect(tags[0]).not.toContain('data-has-regression');
      expect(tags[1]).toMatch(/ data-has-regression data-has-ok[ >]/);
    });

    it('offers the Show only filter as radios, counting groups and disabling empty bands', async () => {
      twoDashboards();

      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      const filter = /<div class="report-group-filter"[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
      // Above the groups, so it reads before what it filters.
      expect(html.indexOf('report-group-filter')).toBeLessThan(html.indexOf('class="report-group"'));
      const radios = filter.match(/<input type="radio"[^>]*>/g) ?? [];
      expect(radios).toHaveLength(4);
      // One name for the four, unique to this section: radios group by name document-wide.
      const names = new Set(radios.map((r) => /name="([^"]+)"/.exec(r)![1]));
      expect(names.size).toBe(1);
      expect([...names][0]).toMatch(/^report-group-filter-[0-9a-f-]{36}$/);
      expect(filter).toMatch(/value="all" checked> All 2</);
      expect(filter).toMatch(/value="regression" disabled> Regressions 0</);
      expect(filter).toMatch(/value="warning" disabled> Warnings 0</);
      expect(filter).toMatch(/value="ok"> Within range 2</);

      // Value: protects=each comparisons section gets its own radio name, so two sections' Show only filters never share one radio group; fails_when=the name is hoisted to a module/class constant or fixed string; why_new=the shape check above passes for a constant uuid; seam=none; no_claim=uniqueness across separately compiled reports
      const again = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);
      const againName = /<input type="radio" name="([^"]+)"/.exec(again)?.[1];
      expect(againName).toMatch(/^report-group-filter-[0-9a-f-]{36}$/);
      expect(againName).not.toBe([...names][0]);
    });

    // Value: protects=Show only counts GROUPS holding a band (All = group count) and keeps a band some group holds enabled; fails_when=holding() sums row counts, or All counts rows; why_new=existing fixtures have one row per group, so group and row counts coincide; seam=none; no_claim=that the radios hide anything in a browser (CSS :has)
    it('counts groups rather than rows in the Show only filter', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [
          // ApiChecks: three rows within range and one warning; Checkout: one row within range.
          { dashboardLabel: 'ApiChecks', diffPercent: 2 },
          { dashboardLabel: 'ApiChecks', diffPercent: 3 },
          { dashboardLabel: 'ApiChecks', diffPercent: 4 },
          { dashboardLabel: 'ApiChecks', diffPercent: 30 },
          { dashboardLabel: 'Checkout', diffPercent: 2 },
        ].map(({ dashboardLabel, diffPercent }, i) => ({
          group: `${dashboardLabel} / RT`, dashboardLabel, panelTitle: 'RT', label: `T0${i}`,
          metrics: [{ key: 'avg', current: 100 + diffPercent, baseline: 100, diffPercent }],
        })),
        metrics: ['avg'],
      } as never);

      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      const filter = /<div class="report-group-filter"[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
      // Five rows, two groups: every count is the number of groups a reader would see.
      expect(filter).toMatch(/value="all" checked> All 2</);
      expect(filter).toMatch(/value="regression" disabled> Regressions 0</);
      expect(filter).toMatch(/value="warning"> Warnings 1</);
      expect(filter).toMatch(/value="ok"> Within range 2</);
      // And the group holding the warning is the one the Warnings view keeps.
      const tags = html.match(/<details class="report-group"[^>]*>/g) ?? [];
      expect(tags[0]).toMatch(/ data-has-warning data-has-ok[ >]/);
      expect(tags[1]).not.toContain('data-has-warning');
    });

    // Value: protects=the shipped Show only and chip selectors hide exactly the groups and rows the rendered markup says they should; fails_when=a data-has-*, radio value, chip input or group scope is renamed on one side only; why_new=CSS and markup were only pinned as separate strings; seam=none; no_claim=real-browser :has() support and layout (jsdom selector engine)
    it('hides what the shipped filter CSS says it hides, against the rendered markup', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [
          { dashboardLabel: 'ApiChecks', diffPercent: 2 },
          { dashboardLabel: 'ApiChecks', diffPercent: 3 },
          { dashboardLabel: 'ApiChecks', diffPercent: 30 },
          { dashboardLabel: 'Checkout', diffPercent: 2 },
        ].map(({ dashboardLabel, diffPercent }, i) => ({
          group: `${dashboardLabel} / RT`, dashboardLabel, panelTitle: 'RT', label: `T0${i}`,
          metrics: [{ key: 'avg', current: 100 + diffPercent, baseline: 100, diffPercent }],
        })),
        metrics: ['avg'],
      } as never);
      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);
      const doc = new JSDOM(html).window.document;
      const groups = [...doc.querySelectorAll('.report-group')];
      const title = (el: Element) => el.querySelector('h3')?.textContent;
      const hiddenGroups = () => groups.filter((g) => hiddenByFilterCss(doc).has(g)).map(title);
      const shownRows = (group: Element) => [...group.querySelectorAll('tbody tr')]
        .filter((row) => !hiddenByFilterCss(doc).has(row)).map((row) => row.getAttribute('data-band'));

      // Nothing ticked: nothing hidden.
      expect(hiddenGroups()).toEqual([]);
      expect(shownRows(groups[0]!)).toEqual(['ok', 'ok', 'warning']);

      // Show only Warnings: the group without one goes.
      tick(doc, '.report-group-filter input[value="warning"]');
      expect(hiddenGroups()).toEqual(['Checkout']);
      tick(doc, '.report-group-filter input[value="all"]');
      expect(hiddenGroups()).toEqual([]);

      // A group's warning chip: its other rows go, and the other group's rows stay.
      tick(doc, '.report-group:first-of-type [data-band-filter="warning"] > input');
      expect(shownRows(groups[0]!)).toEqual(['warning']);
      expect(shownRows(groups[1]!)).toEqual(['ok']);
      // Ticking the other band too shows both again.
      tick(doc, '.report-group:first-of-type [data-band-filter="ok"] > input');
      expect(shownRows(groups[0]!)).toEqual(['ok', 'ok', 'warning']);
    });

    it('hides a panel with no ticked-band row whole, heading and header row included', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [
          { panelTitle: 'CPU', label: 'cpu-ok', diffPercent: 2 },
          { panelTitle: 'IO', label: 'io-bad', diffPercent: 200 },
        ].map(({ panelTitle, label, diffPercent }) => ({
          group: `Perf / ${panelTitle}`, dashboardLabel: 'Perf', panelTitle, label,
          metrics: [{ key: 'avg', current: 100 + diffPercent, baseline: 100, diffPercent }],
        })),
        metrics: ['avg'],
      } as never);
      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);
      const doc = new JSDOM(html).window.document;
      const shownPanels = () => [...doc.querySelectorAll('[data-panel-block]')]
        .filter((panel) => !hiddenByFilterCss(doc).has(panel))
        .map((panel) => panel.querySelector('h4')?.textContent);

      expect(shownPanels()).toEqual(['CPU', 'IO']);
      tick(doc, '.report-band-filter [data-band-filter="regression"] > input');
      expect(shownPanels()).toEqual(['IO']);
      tick(doc, '.report-band-filter [data-band-filter="regression"] > input', false);
      tick(doc, '.report-band-filter [data-band-filter="ok"] > input');
      expect(shownPanels()).toEqual(['CPU']);
    });

    it('keeps a panel holding two bands while either of them is ticked', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [
          { panelTitle: 'MIX', label: 'mix-warn', diffPercent: 30 },
          { panelTitle: 'MIX', label: 'mix-ok', diffPercent: 2 },
          { panelTitle: 'IO', label: 'io-bad', diffPercent: 200 },
        ].map(({ panelTitle, label, diffPercent }) => ({
          group: `Perf / ${panelTitle}`, dashboardLabel: 'Perf', panelTitle, label,
          metrics: [{ key: 'avg', current: 100 + diffPercent, baseline: 100, diffPercent }],
        })),
        metrics: ['avg'],
      } as never);
      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);
      const doc = new JSDOM(html).window.document;
      const shownPanels = () => [...doc.querySelectorAll('[data-panel-block]')]
        .filter((panel) => !hiddenByFilterCss(doc).has(panel))
        .map((panel) => panel.querySelector('h4')?.textContent);

      expect(shownPanels()).toEqual(['MIX', 'IO']);
      tick(doc, '.report-band-filter [data-band-filter="warning"] > input');
      expect(shownPanels()).toEqual(['MIX']);
      tick(doc, '.report-band-filter [data-band-filter="warning"] > input', false);
      tick(doc, '.report-band-filter [data-band-filter="regression"] > input');
      expect(shownPanels()).toEqual(['IO']);
      tick(doc, '.report-band-filter [data-band-filter="warning"] > input');
      expect(shownPanels()).toEqual(['MIX', 'IO']);
    });

    it('sorts a Comparisons table by its header in the downloaded file', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [
          { panelTitle: 'CPU', label: 'zeta', diffPercent: 5, current: 2, baseline: 1.9 },
          { panelTitle: 'CPU', label: 'alpha', diffPercent: 40, current: 5.85, baseline: 4.4 },
        ].map(({ panelTitle, label, diffPercent, current, baseline }) => ({
          group: `Perf / ${panelTitle}`, dashboardLabel: 'Perf', panelTitle, label,
          metrics: [{ key: 'avg', current, baseline, diffPercent }],
        })),
        metrics: ['avg'],
      } as never);
      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);
      const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: 'outside-only' });
      // JSDOM parses asynchronously: the script's init waits on DOMContentLoaded, as a browser's does.
      await new Promise<void>((resolve) => {
        if (dom.window.document.readyState !== 'loading') resolve();
        else dom.window.document.addEventListener('DOMContentLoaded', () => resolve());
      });
      dom.window.eval(REPORT_INTERACTIVITY_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, ''));
      const doc = dom.window.document;
      const labels = (): string[] => Array.from(doc.querySelectorAll('.comparisons-section tbody tr'))
        .map((tr) => (tr.textContent ?? '').replace(/\s+/g, ' ').trim());
      expect(labels()[0]).toContain('zeta');
      (doc.querySelectorAll('.comparisons-section thead th')[0] as HTMLElement).click();
      expect(labels()[0]).toContain('alpha');
    });

    it('shows the % change by default and the absolute change once Δ is set to Abs', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [{ panelTitle: 'CPU', label: 'cpu-up', diffPercent: 32.8, current: 5.85, baseline: 4.4 }]
          .map(({ panelTitle, label, diffPercent, current, baseline }) => ({
            group: `Perf / ${panelTitle}`, dashboardLabel: 'Perf', panelTitle, label,
            metrics: [{ key: 'avg', current, baseline, diffPercent }],
          })),
        metrics: ['avg'],
      } as never);
      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);
      const doc = new JSDOM(html).window.document;
      const percent = doc.querySelector('[data-delta="percentage"]')!;
      const absolute = doc.querySelector('[data-delta="absolute"]')!;

      expect(percent.textContent).toContain('+32.8%');
      expect(absolute.textContent).toContain('+1.45');
      expect(hiddenByFilterCss(doc).has(absolute)).toBe(true);
      expect(hiddenByFilterCss(doc).has(percent)).toBe(false);
      tick(doc, '.report-delta-filter input[value="absolute"]');
      expect(hiddenByFilterCss(doc).has(percent)).toBe(true);
      expect(hiddenByFilterCss(doc).has(absolute)).toBe(false);
    });

    it('leaves a section with a single group open', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [{
          group: 'Perf / RT', dashboardLabel: 'Perf', panelTitle: 'RT', label: 'a',
          metrics: [{ key: 'avg', current: 102, baseline: 100, diffPercent: 2 }],
        }],
        metrics: ['avg'],
      } as never);

      const html = await renderer.renderComparisonsSection(bandSection(), makeTestRun(), 'u', ['user']);

      // One collapsed group would hide the whole section behind a click.
      expect(html).toMatch(/<details class="report-group" data-band-scope[^>]*\sopen>/);
      // Nothing to filter between. (The Δ toggle shares the filter styling, so match the
      // Show-only radiogroup's own class attribute, not the bare class name.)
      expect(html).not.toContain('class="report-group-filter"');
    });

    it('collapses the scenario groups of the perf-test fallback the same way', async () => {
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: ['login', 'checkout'].map((group) => ({
          group, label: 'T01', unit: 'ms',
          metrics: [{ key: 'avg', current: 102, baseline: 100, diffPercent: 2 }],
        })),
        metrics: ['avg'],
      } as never);

      const html = await renderer.renderComparisonsSection(
        makeSection({ config: { source: 'performance-metrics', baselineTestRunId: 'base-1', metrics: ['avg'] } }) as never,
        makeTestRun(), 'u', ['user'],
      );

      const groups = html.match(/<details class="report-group" data-band-scope[^>]*>/g) ?? [];
      expect(groups).toHaveLength(2);
      for (const tag of groups) expect(tag).not.toMatch(/\sopen/);

      // Value: protects=the perf-test fallback follows the same group rules: Show only offered for 2+ groups, a lone scenario group open; fails_when=the fallback branch hardcodes open or stops feeding the filter while the dashboard branch passes; why_new=only the dashboard branch pinned these; seam=none; no_claim=fallback group margins
      expect(html).toContain('<div class="report-group-filter"');
      expect(html).toMatch(/value="all" checked> All 2</);

      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [{ group: 'login', label: 'T01', unit: 'ms', metrics: [{ key: 'avg', current: 102, baseline: 100, diffPercent: 2 }] }],
        metrics: ['avg'],
      } as never);
      const single = await renderer.renderComparisonsSection(
        makeSection({ config: { source: 'performance-metrics', baselineTestRunId: 'base-1', metrics: ['avg'] } }) as never,
        makeTestRun(), 'u', ['user'],
      );
      expect(single).toMatch(/<details class="report-group" data-band-scope[^>]*\sopen>/);
      expect(single).not.toContain('class="report-group-filter"');
    });
  });

  describe('All aggregated (performance-metrics baseline)', () => {
    it('renders the aggregate as a series row of its panel, not a section-level extra', async () => {
      // The aggregate is now a series the config form offers inside a panel, so the renderer
      // has nothing special to do: the fetcher hands it back as an ordinary row.
      dataFetcher.getBaselineRunComparison.mockResolvedValue({
        source: 'performance-metrics',
        rows: [
          {
            group: 'Perf / Transaction Response Times',
            dashboardLabel: 'Perf', panelTitle: 'Transaction Response Times',
            label: 'All aggregated',
            metrics: [{ key: 'avg', current: 150, baseline: 120, diffPercent: 25 }],
          },
          {
            group: 'Perf / Transaction Response Times',
            dashboardLabel: 'Perf', panelTitle: 'Transaction Response Times',
            label: 'login',
            metrics: [{ key: 'avg', current: 110, baseline: 100, diffPercent: 10 }],
          },
        ],
      } as any);

      const section = makeSection({
        config: {
          source: 'performance-metrics', baselineTestRunId: 'base-1', metrics: ['avg'],
          dashboardLabels: ['Perf'],
          panels: [{ id: 101, title: 'Transaction Response Times', dashboardLabel: 'Perf' }],
          series: [
            { dashboardLabel: 'Perf', panelId: 101, metricName: 'All aggregated' },
            { dashboardLabel: 'Perf', panelId: 101, metricName: 'login' },
          ],
        },
      });
      const html = await renderer.renderComparisonsSection(section, makeTestRun(), 'u', ['user']);

      // The sentinel travels to the fetcher as any other series would
      expect(dataFetcher.getBaselineRunComparison.mock.calls[0]![3].selections).toEqual([
        { dashboardLabel: 'Perf', panelId: 101, metricNames: ['All aggregated', 'login'] },
      ]);
      expect(html).toContain('All aggregated');
      expect(html).toContain('login');
      // Guard against a percentDiff sign/arg-order regression in the rendered cell
      expect(html).toContain('>150<');
      expect(html).toContain('vs 120');
      // The renderer no longer fetches the aggregate itself
      expect(dataFetcher.getAggregatedScalars).not.toHaveBeenCalled();
    });
  });
});

describe('ComparisonsRenderer previous-run baseline', () => {
  // A template is generated from for months, so a pinned baseline id is stale the day after it
  // is chosen and every nightly report keeps comparing against the same ageing run.
  let renderer: ComparisonsRenderer;
  let dataFetcher: jest.Mocked<ReportDataFetcherService>;

  const sectionWith = (baselineTestRunId: unknown) =>
    ({ ...makeSection(), config: { baselineTestRunId } }) as never;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComparisonsRenderer,
        ChartSvgService,
        ReportUtilsService,
        {
          provide: ReportDataFetcherService,
          useValue: {
            getBaselineRunComparison: jest.fn().mockResolvedValue(null),
            getDynatraceHostLabels: jest.fn().mockResolvedValue({}),
            getRunEvents: jest.fn().mockResolvedValue([]),
            getAggregatedScalars: jest.fn(),
            getPreviousTestRun: jest
              .fn()
              .mockResolvedValue({ testRunId: 'EA-acc-loadtest-00019' }),
            previousRunSloMiss: jest.fn().mockResolvedValue('all-failed'),
          },
        },
      ],
    }).compile();
    renderer = module.get(ComparisonsRenderer);
    dataFetcher = module.get(ReportDataFetcherService);
  });

  it('resolves "previous" against the run being reported on', async () => {
    await renderer.renderComparisonsSection(sectionWith('previous'), makeTestRun());

    expect(dataFetcher.getPreviousTestRun).toHaveBeenCalled();
    expect(dataFetcher.getBaselineRunComparison).toHaveBeenCalledWith(
      expect.anything(),
      'EA-acc-loadtest-00019',
      expect.anything(),
      expect.anything(),
    );
  });

  it('leaves a pinned baseline exactly as configured', async () => {
    await renderer.renderComparisonsSection(sectionWith('EA-acc-loadtest-00001'), makeTestRun());

    expect(dataFetcher.getPreviousTestRun).not.toHaveBeenCalled();
    expect(dataFetcher.getBaselineRunComparison).toHaveBeenCalledWith(
      expect.anything(),
      'EA-acc-loadtest-00001',
      expect.anything(),
      expect.anything(),
    );
  });

  it('compares against nothing when the run is the first in its scope', async () => {
    // Rather than falling back to comparing a run against itself.
    dataFetcher.getPreviousTestRun.mockResolvedValue(null);

    const html = await renderer.renderComparisonsSection(sectionWith('previous'), makeTestRun());

    expect(dataFetcher.getBaselineRunComparison).not.toHaveBeenCalled();
    expect(html).toContain('first run for its system, environment and workload');
  });

  it('asks for an SLO-passed predecessor when the baseline is "previous-successful"', async () => {
    await renderer.renderComparisonsSection(sectionWith('previous-successful'), makeTestRun());

    expect(dataFetcher.getPreviousTestRun).toHaveBeenCalledWith(
      expect.anything(),
      { sloPassedOnly: true },
    );
    const [, baselineId] = dataFetcher.getBaselineRunComparison.mock.calls[0]!;
    expect(baselineId).toBe('EA-acc-loadtest-00019');
  });

  it('says no earlier run passed its SLOs when they were evaluated and all failed', async () => {
    // Two different facts; the plain-previous wording would send the reader looking
    // for runs that do exist.
    dataFetcher.getPreviousTestRun.mockResolvedValue(null);
    dataFetcher.previousRunSloMiss.mockResolvedValue('all-failed');

    const html = await renderer.renderComparisonsSection(
      sectionWith('previous-successful'), makeTestRun());

    expect(html).toContain('passed its SLOs');
    expect(html).not.toContain('first run for its system');
    expect(html).not.toContain('evaluated');
  });

  it('says the earlier runs were never EVALUATED, rather than that they failed', async () => {
    // `consolidated_result ->> 'meetsRequirement' = 'true'` is NULL for a run whose SLOs
    // were never evaluated, so it is excluded exactly as a failing run is. Reporting that
    // as "none passed" asserts the opposite conclusion, in a document served
    // unauthenticated over a share link.
    dataFetcher.getPreviousTestRun.mockResolvedValue(null);
    dataFetcher.previousRunSloMiss.mockResolvedValue('not-evaluated');

    const html = await renderer.renderComparisonsSection(
      sectionWith('previous-successful'), makeTestRun());

    expect(html).toContain('none of them had its SLOs evaluated');
    expect(html).not.toContain('passed its SLOs');
    expect(html).not.toContain('first run for its system');
  });

  it('falls back to the first-run wording when there is no predecessor at all', async () => {
    // "previous-successful" on the very first run of a system is not an SLO fact.
    dataFetcher.getPreviousTestRun.mockResolvedValue(null);
    dataFetcher.previousRunSloMiss.mockResolvedValue('none');

    const html = await renderer.renderComparisonsSection(
      sectionWith('previous-successful'), makeTestRun());

    expect(html).toContain('first run for its system, environment and workload');
    expect(html).not.toContain('passed its SLOs');
  });

  it('does not ask why the SLO lookup missed when a baseline was actually found', async () => {
    await renderer.renderComparisonsSection(sectionWith('previous-successful'), makeTestRun());

    expect(dataFetcher.previousRunSloMiss).not.toHaveBeenCalled();
  });

  it('never asks the SLO question for a plain "previous" baseline', async () => {
    // Plain "previous" has one empty state, and it is the first-run one.
    dataFetcher.getPreviousTestRun.mockResolvedValue(null);

    const html = await renderer.renderComparisonsSection(sectionWith('previous'), makeTestRun());

    expect(dataFetcher.previousRunSloMiss).not.toHaveBeenCalled();
    expect(html).toContain('first run for its system, environment and workload');
  });

  it('resolves "previous" for a config that still carries the old comparisonMode key', async () => {
    // Sections saved before the mode switch was removed keep the key; it must simply be ignored.
    await renderer.renderComparisonsSection(
      { ...makeSection(), config: { comparisonMode: 'control_group', baselineTestRunId: 'previous' } } as never,
      makeTestRun(),
    );

    expect(dataFetcher.getPreviousTestRun).toHaveBeenCalled();
    const [, baselineId] = dataFetcher.getBaselineRunComparison.mock.calls[0]!;
    expect(baselineId).toBe('EA-acc-loadtest-00019');
  });

  it('treats a non-string baseline as no baseline at all', async () => {
    // Template configs are free-form JSON; a number or null must not reach the query.
    const html = await renderer.renderComparisonsSection(sectionWith(null), makeTestRun());

    expect(dataFetcher.getPreviousTestRun).not.toHaveBeenCalled();
    expect(dataFetcher.getBaselineRunComparison).not.toHaveBeenCalled();
    expect(html).toContain('no baseline run is configured for this section');
  });
});

/**
 * Per-row current-vs-baseline graphs (`showRowGraphs`).
 *
 * Three things here are not obvious from the markup and each has a cost if it breaks:
 * the graphs are opt-in (one inline SVG per row in a document that is stored, shared and
 * printed), they cover only the rows that MOVED, and the baseline series is selected by
 * the baseline's OWN dashboard name — which a `dashboardMap` makes different from the
 * current run's.
 */
describe('ComparisonsRenderer row graphs', () => {
  let renderer: ComparisonsRenderer;
  let dataFetcher: jest.Mocked<ReportDataFetcherService>;

  /** One point a minute, so the rebased x labels are readable minutes. */
  const points = (base: number) =>
    [0, 1, 2].map((i) => ({ time: new Date(1_700_000_000_000 + i * 60_000), value: base + i }));

  const panel = (dashboardLabel: string, panelTitle: string, metricName: string, base: number, key?: string) =>
    ({ dashboardLabel, panelTitle, metricName, unit: 'ms', dataPoints: points(base), key });

  /**
   * Echo the selector's `key` back, exactly as `getMetricsTimeSeries` does.
   *
   * The renderer pairs a returned panel with its table row on this token and nothing else,
   * because the echoed title cannot: `perfPanelTitle` collapses panels 101-104 into one
   * display name. A mock that drops the key either returns no graphs at all or, worse,
   * lets a key built from the echoed fields look like it works.
   */
  const keyed = <T>(panels: { key?: string }[], make: (sel: { key?: string }, i: number) => T) =>
    panels.map((sel, i) => ({ ...make(sel, i), key: sel.key }));

  /** A regression row and a row inside the good band, both chartable. */
  const rows = [
    {
      group: 'JVM / Heap', label: 'used', dashboardLabel: 'JVM', panelId: 3, panelTitle: 'Heap', unit: 'ms',
      metrics: [{ key: 'avg' as const, current: 300, baseline: 100, diffPercent: 200 }],
    },
    {
      group: 'JVM / Heap', label: 'committed', dashboardLabel: 'JVM', panelId: 3, panelTitle: 'Heap', unit: 'ms',
      metrics: [{ key: 'avg' as const, current: 101, baseline: 100, diffPercent: 1 }],
    },
  ];

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComparisonsRenderer,
        ChartSvgService,
        ReportUtilsService,
        {
          provide: ReportDataFetcherService,
          useValue: {
            getBaselineRunComparison: jest.fn().mockResolvedValue({ source: 'grafana', rows }),
            getDynatraceHostLabels: jest.fn().mockResolvedValue({}),
            getRunEvents: jest.fn().mockResolvedValue([]),
            getAggregatedScalars: jest.fn(),
            getPreviousTestRun: jest.fn().mockResolvedValue(null),
            previousRunSloMiss: jest.fn().mockResolvedValue('none'),
            getMetricsTimeSeries: jest.fn().mockImplementation((runId: string, panels: { key?: string; metricName: string }[]) =>
              Promise.resolve(keyed(panels, (sel) =>
                panel('JVM', 'Heap', (sel as { metricName: string }).metricName, runId === 'run-001' ? 300 : 100)))),
          },
        },
      ],
    }).compile();
    renderer = module.get(ComparisonsRenderer);
    dataFetcher = module.get(ReportDataFetcherService);
  });

  const render = (config: Record<string, unknown>) =>
    renderer.renderComparisonsSection(
      makeSection({ config: { baselineTestRunId: 'run-000', source: 'grafana', ...config } }) as never,
      makeTestRun(),
    );

  // Value: protects=a band chip hides a row's graph row together with the row, and leaves a shown row's graph; fails_when=the chart-row CSS arm is dropped or the graph row gains a data-band; why_new=only the arm's selector text was pinned; seam=none; no_claim=real-browser rendering (jsdom selector engine)
  it('hides a row\'s graph with the row when a band chip leaves it out', async () => {
    const doc = new JSDOM(await render({ showRowGraphs: true })).window.document;
    const used = [...doc.querySelectorAll('tr[data-band]')].find((row) => row.textContent?.includes('used'))!;
    const graph = used.nextElementSibling!;
    expect(graph.querySelector('details.report-row-graph')).not.toBeNull();

    tick(doc, '[data-band-filter="ok"] > input');

    const hidden = hiddenByFilterCss(doc);
    expect(hidden.has(used)).toBe(true);
    expect(hidden.has(graph)).toBe(true);
    // The row the chip keeps is untouched, and so is anything after it.
    const committed = [...doc.querySelectorAll('tr[data-band="ok"]')];
    expect(committed.length).toBeGreaterThan(0);
    for (const row of committed) expect(hidden.has(row)).toBe(false);
  });

  it('draws nothing, and asks for no series, unless the author turned it on', async () => {
    const html = await render({});
    expect(html).not.toContain('<details class="report-row-graph"');
    // The cost is the point: no toggle, no queries.
    expect(dataFetcher.getMetricsTimeSeries).not.toHaveBeenCalled();
  });

  it('draws a collapsed disclosure per changed row, with both runs in one SVG', async () => {
    const html = await render({ showRowGraphs: true });
    expect(html).toContain('<details class="report-row-graph"');
    // Collapsed: no `open` attribute. Print CSS is what opens them on paper.
    expect(html).not.toMatch(/<details class="report-row-graph"[^>]*\sopen/);
    expect(html).toContain('<svg');
    // Current solid, baseline dashed — the only thing telling two runs of one metric apart
    // in a greyscale print.
    expect(html).toContain(`stroke-dasharray="${CHART_SIZE.baselineDash}"`);
  });

  it('charts only the rows outside the good band', async () => {
    const html = await render({ showRowGraphs: true });
    // `used` moved 200%; `committed` moved 1% and is not worth a picture. One graph, so
    // one detail row.
    expect(html.match(/<details class="report-row-graph"/g)).toHaveLength(1);
    const selectors = (dataFetcher.getMetricsTimeSeries.mock.calls[0]![1] as unknown[]);
    expect(selectors).toEqual([
      { dashboardLabel: 'JVM', panelId: 3, panelTitle: 'Heap', metricName: 'used', key: 'JVM\u00003\u0000used' },
    ]);
  });

  /**
   * The graph is a DETAIL ROW of the row it describes, which is what makes it survive the
   * report's own table interactivity: `collectUnits` in `report-interactivity.ts` treats a
   * single spanning cell as belonging to the row above, so the graph travels with that row
   * through a sort and hides with it through a band chip or the filter box. Two cells, or a
   * colspan of 1, and a sort scatters it away from its data.
   */
  it('puts the graph in a detail row directly under its own row', async () => {
    const html = await render({ showRowGraphs: true, metrics: ['avg', 'p95'] });

    // Immediately after the data row, and nothing between them.
    expect(html).toMatch(/<\/tr><tr style="background:[^"]*"><td colspan="3"/);
    // colspan spans the label column plus every metric column, and it is the ONLY cell.
    const detail = /<td colspan="3"[^>]*>([\s\S]*?)<\/td><\/tr>/.exec(html);
    expect(detail).not.toBeNull();
    expect(detail![1]).toContain('<details class="report-row-graph"');
    expect(detail![1]).not.toContain('<td');
  });

  it('spans the label column plus however many metric columns there are', async () => {
    const one = await render({ showRowGraphs: true, metrics: ['avg'] });
    const four = await render({ showRowGraphs: true, metrics: ['avg', 'p90', 'p95', 'p99'] });
    expect(one).toContain('colspan="2"');
    expect(four).toContain('colspan="5"');
  });

  it('asks each run once, not once per row', async () => {
    await render({ showRowGraphs: true });
    expect(dataFetcher.getMetricsTimeSeries).toHaveBeenCalledTimes(2);
    expect(dataFetcher.getMetricsTimeSeries.mock.calls.map((c) => c[0])).toEqual(['run-001', 'run-000']);
  });

  it('selects the baseline series by the BASELINE dashboard name when a map renames it', async () => {
    await render({
      showRowGraphs: true,
      dashboardMap: [{ current: 'JVM', baseline: 'JVM (acc)' }],
    });
    const [[, curSel], [, baseSel]] = dataFetcher.getMetricsTimeSeries.mock.calls as unknown as
      [[string, { dashboardLabel: string }[]], [string, { dashboardLabel: string }[]]];
    expect(curSel[0]!.dashboardLabel).toBe('JVM');
    // Asking the baseline run for 'JVM' would return nothing and the graph would show one line.
    expect(baseSel[0]!.dashboardLabel).toBe('JVM (acc)');
  });

  it('still draws the current run when the baseline has no series for that metric', async () => {
    dataFetcher.getMetricsTimeSeries.mockImplementation((runId: string, panels: { key?: string }[]) =>
      Promise.resolve(runId === 'run-001' ? keyed(panels, () => panel('JVM', 'Heap', 'used', 300)) : []));
    const html = await render({ showRowGraphs: true });
    expect(html).toContain('<svg');
    expect(html).toContain('baseline has no series for this metric');
  });

  it('draws no graph block at all when neither run has any series', async () => {
    dataFetcher.getMetricsTimeSeries.mockResolvedValue([]);
    const html = await render({ showRowGraphs: true });
    expect(html).not.toContain('<details class="report-row-graph"');
  });

  it('skips rows that carry no dashboard and panel — they cannot name a series', async () => {
    // The perf-test fallback shape: paired straight out of `transactions`.
    dataFetcher.getBaselineRunComparison.mockResolvedValue({
      source: 'performance-metrics',
      rows: [{
        group: 'default', label: 'T01', unit: 'ms',
        metrics: [{ key: 'avg', current: 300, baseline: 100, diffPercent: 200 }],
      }],
    } as never);
    const html = await render({ showRowGraphs: true, source: 'performance-metrics' });
    expect(html).not.toContain('<details class="report-row-graph"');
    expect(dataFetcher.getMetricsTimeSeries).not.toHaveBeenCalled();
  });
});

/**
 * The bug that shipped first: the perf-test panels are RENAMED for display —
 * `perfPanelTitle` collapses `Transaction RT Avg/P90/P95/P99` into one `Transaction RT` —
 * so selecting the series by the row's title matched no stored `panel_title` and every
 * graph silently vanished. Nothing errored; the section simply had no Graphs block.
 *
 * The row carries the panel id for exactly this reason, and the selector must send it.
 */
describe('ComparisonsRenderer row graphs — a renamed panel', () => {
  let renderer: ComparisonsRenderer;
  let dataFetcher: jest.Mocked<ReportDataFetcherService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComparisonsRenderer,
        ChartSvgService,
        ReportUtilsService,
        {
          provide: ReportDataFetcherService,
          useValue: {
            getBaselineRunComparison: jest.fn().mockResolvedValue({
              source: 'performance-metrics',
              rows: [{
                group: 'Perf / Transaction RT',
                label: 'T03_Search_Products',
                dashboardLabel: 'Perf',
                // 101 is stored as "Transaction RT Avg"; the row shows the collapsed name.
                panelId: 101,
                panelTitle: 'Transaction RT',
                unit: 'ms',
                metrics: [{ key: 'avg', current: 300, baseline: 100, diffPercent: 200 }],
              }],
            }),
            getDynatraceHostLabels: jest.fn().mockResolvedValue({}),
            getRunEvents: jest.fn().mockResolvedValue([]),
            getAggregatedScalars: jest.fn(),
            getPreviousTestRun: jest.fn().mockResolvedValue(null),
            previousRunSloMiss: jest.fn().mockResolvedValue('none'),
            // Answers only a selector that asks by ID — which is what the real query does
            // once `panelId` is set, because a title filter would never match.
            getMetricsTimeSeries: jest.fn().mockImplementation((_run, panels: { panelId?: number; key?: string }[]) =>
              Promise.resolve(panels
                .filter((sel) => sel.panelId === 101)
                .map((sel) => ({
                  dashboardLabel: 'Perf', panelTitle: 'Transaction RT',
                  metricName: 'T03_Search_Products', unit: 'ms',
                  key: sel.key,
                  dataPoints: [0, 1].map((i) => ({ time: new Date(1_700_000_000_000 + i * 60_000), value: 100 + i })),
                })))),
          },
        },
      ],
    }).compile();
    renderer = module.get(ComparisonsRenderer);
    dataFetcher = module.get(ReportDataFetcherService);
  });

  it('finds the series of a panel whose display title is a rename', async () => {
    const html = await renderer.renderComparisonsSection(
      makeSection({
        config: {
          baselineTestRunId: 'run-000', source: 'performance-metrics', showRowGraphs: true,
        },
      }) as never,
      makeTestRun(),
    );

    const selectors = dataFetcher.getMetricsTimeSeries.mock.calls[0]![1] as { panelId?: number }[];
    expect(selectors[0]!.panelId).toBe(101);
    // And the graph is actually there, under the name the table used.
    expect(html).toContain('<details class="report-row-graph"');
    expect(html).toContain('<svg');
  });

  /**
   * Four rows of one transaction share a display title, so the title cannot pair them.
   *
   * `perfPanelTitle` collapses panels 101-104 (`Transaction RT Avg/P90/P95/P99`) to one
   * `Transaction RT`, and `metric_name` is the transaction name on all four — so a
   * (dashboard, title, metric) lookup key is IDENTICAL for the four rows. Keyed that way,
   * `new Map` keeps the last entry and every row drew whichever panel came back last. The
   * selector's `key` is what distinguishes them.
   */
  it('gives each of a transaction\'s four panels its own series, not the last one four times', async () => {
    const panelIds = [101, 102, 103, 104];
    dataFetcher.getBaselineRunComparison.mockResolvedValue({
      source: 'performance-metrics',
      rows: panelIds.map((panelId) => ({
        group: 'Perf / Transaction RT',
        label: 'T03_Search_Products',
        dashboardLabel: 'Perf',
        panelId,
        panelTitle: 'Transaction RT',
        unit: 'ms',
        metrics: [{ key: 'avg', current: 300, baseline: 100, diffPercent: 200 }],
      })),
    } as never);
    // One distinguishable value per panel, so a mis-pairing is visible in the markup.
    dataFetcher.getMetricsTimeSeries.mockImplementation((_run, panels: { panelId?: number; key?: string }[]) =>
      Promise.resolve(panels.map((sel) => ({
        dashboardLabel: 'Perf', panelTitle: 'Transaction RT', metricName: 'T03_Search_Products',
        unit: 'ms', key: sel.key,
        dataPoints: [0, 1].map((i) => ({
          time: new Date(1_700_000_000_000 + i * 60_000),
          value: sel.panelId! * 10 + i,
        })),
      }))) as never);

    const html = await renderer.renderComparisonsSection(
      makeSection({
        config: { baselineTestRunId: 'run-000', source: 'performance-metrics', showRowGraphs: true },
      }) as never,
      makeTestRun(),
    );

    expect(html.match(/<details class="report-row-graph"/g)).toHaveLength(4);
    // Every panel's own maximum is printed on its own chart's axis. Keyed on the title,
    // all four charts carried panel 104's.
    for (const panelId of panelIds) {
      expect(html).toContain(String(panelId * 10 + 1));
    }
  });
});

/**
 * The cap, and the order it keeps.
 *
 * One chart is one inline SVG in a document that is stored in Postgres, served over share
 * links and printed to PDF. Charting all 400 rows of a wide comparison is how a report
 * becomes megabytes, so the section charts the rows a reader would actually look at —
 * outside the good band, worst first — and stops at twenty. Both halves matter: without
 * the sort the twenty are whichever rows the query happened to return first.
 */
describe('ComparisonsRenderer row graphs — the cap', () => {
  let renderer: ComparisonsRenderer;
  let dataFetcher: jest.Mocked<ReportDataFetcherService>;

  /** 25 rows that all moved, by increasing amounts: `m24` is the worst. */
  const rows = Array.from({ length: 25 }, (_, i) => ({
    group: 'JVM / Heap', label: `m${i}`, dashboardLabel: 'JVM', panelId: 3, panelTitle: 'Heap', unit: 'ms',
    metrics: [{ key: 'avg' as const, current: 100 + i * 10, baseline: 100, diffPercent: i * 10 + 10 }],
  }));

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComparisonsRenderer,
        ChartSvgService,
        ReportUtilsService,
        {
          provide: ReportDataFetcherService,
          useValue: {
            getBaselineRunComparison: jest.fn().mockResolvedValue({ source: 'grafana', rows }),
            getDynatraceHostLabels: jest.fn().mockResolvedValue({}),
            getRunEvents: jest.fn().mockResolvedValue([]),
            getAggregatedScalars: jest.fn(),
            getPreviousTestRun: jest.fn().mockResolvedValue(null),
            previousRunSloMiss: jest.fn().mockResolvedValue('none'),
            // Answer every selector it is asked for, so nothing but the cap limits the count.
            getMetricsTimeSeries: jest.fn().mockImplementation((_run, panels: { metricName: string; key?: string }[]) =>
              Promise.resolve(panels.map((p) => ({
                dashboardLabel: 'JVM', panelTitle: 'Heap', metricName: p.metricName, unit: 'ms',
                key: p.key,
                dataPoints: [0, 1].map((i) => ({ time: new Date(1_700_000_000_000 + i * 60_000), value: 100 + i })),
              })))),
          },
        },
      ],
    }).compile();
    renderer = module.get(ComparisonsRenderer);
    dataFetcher = module.get(ReportDataFetcherService);
  });

  it('charts at most twenty rows, however many moved', async () => {
    const html = await renderer.renderComparisonsSection(
      makeSection({ config: { baselineTestRunId: 'run-000', source: 'grafana', showRowGraphs: true } }) as never,
      makeTestRun(),
    );

    expect(html.match(/<details class="report-row-graph"/g)).toHaveLength(20);
    // And it does not ASK for the other five either — the queries are the expensive part.
    const selectors = dataFetcher.getMetricsTimeSeries.mock.calls[0]![1] as unknown[];
    expect(selectors).toHaveLength(20);
  });

  it('keeps the worst rows, not the first twenty the query returned', async () => {
    await renderer.renderComparisonsSection(
      makeSection({ config: { baselineTestRunId: 'run-000', source: 'grafana', showRowGraphs: true } }) as never,
      makeTestRun(),
    );

    const names = (dataFetcher.getMetricsTimeSeries.mock.calls[0]![1] as { metricName: string }[])
      .map((s) => s.metricName);
    // The five smallest movers are the ones dropped.
    for (const dropped of ['m0', 'm1', 'm2', 'm3', 'm4']) expect(names).not.toContain(dropped);
    expect(names).toContain('m24');
  });
});
