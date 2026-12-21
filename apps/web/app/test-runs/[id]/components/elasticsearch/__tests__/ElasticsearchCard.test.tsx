import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'run-1' }),
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock('@/lib/elasticsearch', () => ({
  ...jest.requireActual('@/lib/elasticsearch'),
  fetchEsRunSummary: jest.fn(),
  fetchEsPanelLinks: jest.fn(async () => []),
}));

jest.mock('@/lib/api', () => ({
  ...jest.requireActual('@/lib/api'),
  authenticatedFetch: jest.fn(async () => ({ ok: true, json: async () => [
    { test_run_id: 'run-0', created_at: '2026-11-26T10:00:00Z', start_time: '2026-11-26T10:00:00Z', completed: true },
  ] })),
}));
jest.mock('@/lib/control-group-baseline', () => ({
  ...jest.requireActual('@/lib/control-group-baseline'),
  fetchControlGroup: jest.fn(async () => ({ control_group_id: 'g', test_runs: ['run-a', 'run-b'], n_test_runs: 2, first_datetime: null, last_datetime: null })),
}));

import { fetchEsPanelLinks, fetchEsRunSummary, EsRunSummary } from '@/lib/elasticsearch';
import ElasticsearchCard, { appLevelSeries, appPanelSeries, errorRateTrend, formatPct, isErrorName, scopeOf } from '../ElasticsearchCard';

const mockSummary = fetchEsRunSummary as jest.MockedFunction<typeof fetchEsRunSummary>;
const testRun = { test_run_id: 'run-1' };

const configured: EsRunSummary = {
  configured: true,
  connection: { id: 'c1', label: 'ES prod', levelField: 'level', serviceField: 'service' },
  sources: [{ id: 'm1', level: 'environment', filter: 'kubernetes.namespace:"perf"', labels: [], exploreUrl: 'https://grafana/explore?x=1' }],
  window: { from: '2026-11-27T10:00:00Z', to: '2026-11-27T11:00:00Z' },
  errorRate: { totalLines: 10000, errorLines: 250, errorRatePct: 2.5, baseline: { errorRatePct: 0.5, runs: 4 } },
  panels: [{
    panelId: 1, dashboardLabel: 'Elasticsearch logs', title: 'Log lines by level', aggregation: 'count', splitBy: 'level', unit: 'short',
    isLevelPanel: true, link: 'https://grafana/explore?panel=1',
    series: [{ name: 'info', mean: 162, peak: 300, total: 9750 }, { name: 'error', mean: 4, peak: 40, total: 250 }],
  }],
  patterns: [
    { pattern: '<_> level=error msg="db timeout after <_>"', level: 'error', count: 200, firstSeen: '2026-11-27T10:05:00Z', lastSeen: '2026-11-27T10:50:00Z', source: 'sampled', isNew: true, exploreUrl: 'https://grafana/explore?p=1', service: null },
    { pattern: '<_> level=info msg="GET /health"', level: 'info', count: 9000, firstSeen: null, lastSeen: null, source: 'sampled', isNew: false, exploreUrl: null, service: null },
    { pattern: '<_> level=error msg="card declined <_>"', level: 'error', count: 40, firstSeen: null, lastSeen: null, source: 'sampled', isNew: true, exploreUrl: null, service: 'payments' },
  ],
  patternsSource: 'sampled',
  newPatterns: 1,
  baselineRunCount: 4,
  samples: [
    { time: '2026-11-27T10:50:00Z', level: 'error', line: 'db timeout after 3000ms', labels: { service: 'checkout' }, service: null },
    { time: '2026-11-27T10:51:00Z', level: 'error', line: 'card declined 4242', labels: { service: 'payments' }, service: 'payments' },
  ],
  services: [
    { service: 'checkout', totalLines: 6000, errorLines: 210, warnLines: 10, errorRatePct: 3.5, baseline: { errorRatePct: 0.4, runs: 4 }, isNew: false, newPatterns: 0, exploreUrl: 'https://grafana/explore?svc=checkout' },
    { service: 'payments', totalLines: 4000, errorLines: 40, warnLines: 0, errorRatePct: 1, baseline: null, isNew: true, newPatterns: 1, exploreUrl: null },
    { service: '(none)', totalLines: 0, errorLines: 0, warnLines: 0, errorRatePct: 0, baseline: null, isNew: null, newPatterns: null, exploreUrl: null },
  ],
};

it('renders nothing when the workload has no Elasticsearch panels', async () => {
  mockSummary.mockResolvedValue({ configured: false });
  const { container } = render(<ElasticsearchCard testRun={testRun} expanded={false} onExpand={() => {}} />);
  await waitFor(() => expect(mockSummary).toHaveBeenCalled());
  await waitFor(() => expect(container).toBeEmptyDOMElement());
});

it('leads with the error rate and its baseline when collapsed', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<ElasticsearchCard testRun={testRun} expanded={false} onExpand={() => {}} />);
  expect((await screen.findAllByText('2.50%'))[0]).toBeInTheDocument();
  expect(screen.getAllByText(/baseline 0\.50%/)[0]).toBeInTheDocument();
  expect(screen.getAllByText(/new pattern/)[0]).toBeInTheDocument();
});

it('shows error patterns first, flags the new one, and links to Explore', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText('Top log patterns')).toBeInTheDocument();
  const row = screen.getByText(/db timeout after <_>/).closest('tr')!;
  expect(within(row).getByText('NEW')).toBeInTheDocument();
  // The default filter hides the info pattern.
  expect(screen.queryByText(/GET \/health/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(screen.getByText(/GET \/health/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open pattern in Grafana Explore' })).toHaveAttribute('href', 'https://grafana/explore?p=1');
});

it('expands a sample line to show its labels', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: /db timeout after 3000ms/ }));
  expect(screen.getByText('service=checkout')).toBeInTheDocument();
});

it('opens a panel in Graphs, Compare and Trends', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Actions for Log lines by level' }));
  expect(await screen.findByRole('menuitem', { name: 'Open in Graphs' }))
    .toHaveAttribute('href', '/test-runs/run-1?card=graphs&dashboard=Elasticsearch+logs&panel=1');
});

it('judges the error rate against the baseline as a ratio, ignoring sub-0.1-point noise', () => {
  const r = (now: number, was: number | null) => ({ totalLines: 1, errorLines: 0, errorRatePct: now, baseline: was === null ? null : { errorRatePct: was, runs: 3 } });
  expect(errorRateTrend(r(2.5, 0.5))).toBe('worse');
  expect(errorRateTrend(r(0.2, 1))).toBe('better');
  expect(errorRateTrend(r(0.05, 0.01))).toBe('same');
  expect(errorRateTrend(r(1, null))).toBeNull();
  expect(formatPct(0.004)).toBe('<0.01%');
  expect(isErrorName('FATAL')).toBe(true);
  expect(isErrorName('warn')).toBe(false);
});

// Value: protects=an application's tab narrows every panel to that application's own series (`api / error`, or `api` on a panel split by the service label) and falls back to all series for a run collected before per-application series; fails_when=the prefix match leaks another application (`api-gateway` on the `api` tab) or an old run's panel goes blank; why_new=series are per application from this version; seam=none; no_claim=rendering of the rows
it('narrows a panel to one application\'s series by their name, and gives up on a run with no per-application series', () => {
  const s = (name: string) => ({ name, total: 1, mean: null, peak: null });
  const perApp = [s('api / error'), s('api / info'), s('api-gateway / error'), s('checkout / error')];
  expect(appPanelSeries(perApp, 'api', false, null)!.map((x) => x.name)).toEqual(['api / error', 'api / info']);
  expect(appPanelSeries([s('api'), s('checkout')], 'api', false, 'Latency')!.map((x) => x.name)).toEqual(['api']);
  expect(appPanelSeries([s('api'), s('api / x')], 'api', true, null)!.map((x) => x.name)).toEqual(['api']);
  expect(appPanelSeries([s('checkout')], 'api', true, null)).toEqual([]);
  expect(appPanelSeries([s('error'), s('info')], 'api', false, null)).toBeNull();
  expect(appPanelSeries([s('Latency')], 'api', false, 'Latency')).toBeNull();
  // A current run where this application logged nothing on the panel: empty, never the others' rows.
  expect(appPanelSeries([s('checkout / 500')], 'api', false, null)).toEqual([]);
  expect(appPanelSeries([s('checkout')], 'api', false, 'Latency')).toEqual([]);
});

it('lists the applications, worst first, and flags the one whose error rate rose', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText('Applications')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Show checkout' })).toBeInTheDocument();
  // Every application with lines gets a tab, after All.
  expect(screen.getAllByRole('tab').map((t) => t.getAttribute('aria-label') ?? t.textContent)).toEqual(['All applications (2)', 'checkout', 'payments']);
  expect(screen.getByRole('tab', { name: /All applications/ })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('link', { name: 'Open checkout in Grafana Explore' })).toHaveAttribute('href', 'https://grafana/explore?svc=checkout');
  // An application with no lines in the run is left out.
  expect(screen.queryByText(/no service/)).not.toBeInTheDocument();
});

it('narrows patterns and lines to the selected application, and clears back to all', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText(/db timeout after <_>/)).toBeInTheDocument();
  expect(screen.queryByText(/card declined <_>/)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: 'payments' }));
  expect(screen.getByRole('tab', { name: 'payments' })).toHaveAttribute('aria-selected', 'true');
  // The overview table belongs to the All tab only.
  expect(screen.queryByText('Applications')).not.toBeInTheDocument();
  expect(screen.getByText(/card declined <_>/)).toBeInTheDocument();
  expect(screen.queryByText(/db timeout after <_>/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /card declined 4242/ })).toBeInTheDocument();
  // The level panel is not split by service: it reads payments' own levels from the snapshot.
  expect(screen.getByText("payments only, from the run's log snapshot")).toBeInTheDocument();
  expect(screen.getByText('other levels')).toBeInTheDocument();
  expect(screen.queryByText(/show all applications/)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: /All applications/ }));
  expect(screen.getByText(/db timeout after <_>/)).toBeInTheDocument();
  // A row of the All table opens that application's tab too.
  fireEvent.click(screen.getByRole('button', { name: 'Show checkout' }));
  expect(screen.getByRole('tab', { name: 'checkout' })).toHaveAttribute('aria-selected', 'true');
});

it('scopes the KPIs to an application, falling back to all-documents lines carrying its label', () => {
  if (!configured.configured) throw new Error('fixture');
  const checkout = scopeOf(configured, 'checkout', 'service');
  expect(checkout.rate).toMatchObject({ totalLines: 6000, errorLines: 210, errorRatePct: 3.5 });
  expect(checkout.samples.map((x) => x.line)).toEqual(['db timeout after 3000ms']);
  expect(checkout.patterns).toEqual([]);
  const all = scopeOf(configured, null, 'service');
  expect(all.patterns.every((p) => p.service === null)).toBe(true);
  expect(all.newPatterns).toBe(1);
});

it('opens the system config on the Elasticsearch tab, scoped to the run', async () => {
  mockSummary.mockResolvedValue(configured);
  const open = jest.spyOn(window, 'open').mockImplementation(() => null);
  render(<ElasticsearchCard testRun={{ test_run_id: 'run-1', system_under_test_id: 'sut-1', test_environment: 'acc', workload: 'load' }} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Configure elasticsearch logs' }));
  expect(open).toHaveBeenCalledWith('/systems/sut-1/config?tab=elasticsearch&environment=acc&workload=load&fromTestRun=run-1', '_blank');
  open.mockRestore();
});

it('warns that the level field is on no line instead of showing an error rate', async () => {
  mockSummary.mockResolvedValue({ ...configured, errorRate: null, levelFieldMissing: true });
  render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText(/No document of this run carries the level field/)).toBeInTheDocument();
});

it('flags the missing level field on the collapsed card', async () => {
  mockSummary.mockResolvedValue({ ...configured, errorRate: null, levelFieldMissing: true });
  render(<ElasticsearchCard testRun={testRun} expanded={false} onExpand={() => {}} />);
  expect(await screen.findByText('No log level on these lines')).toBeInTheDocument();
});

it('counts lines but no error rate in every scope when the level field is missing', () => {
  if (!configured.configured) throw new Error('fixture');
  const missing = { ...configured, errorRate: null, levelFieldMissing: true };
  expect(scopeOf(missing, null, 'service')).toMatchObject({ rate: null, totalLines: 6000 + (configured.services ?? [])[1]!.totalLines, levelMissing: true });
  expect(scopeOf(missing, 'checkout', 'service')).toMatchObject({ rate: null, totalLines: 6000, levelMissing: true });
});

describe('baseline picker', () => {
  // Value: protects=the Elasticsearch card names its baseline and refetches against a picked one; fails_when=the pick is not sent, or the default control group is not shown as selected; why_new=the picker is new; seam=none; no_claim=the API's resolution (mocked summary)
  it('shows the control group as the baseline and refetches with a picked run', async () => {
    mockSummary.mockReset();
    mockSummary.mockResolvedValue({ ...configured, baseline: { kind: 'control-group', testRunIds: ['run-a', 'run-b'] } } as EsRunSummary);
    render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
    const input = await screen.findByLabelText('Baseline');
    await waitFor(() => expect(input).toHaveValue('Control group (2 runs)'));
    expect(screen.getByText('Error rates vs the whole control group (2 runs); new patterns vs its newest 2 runs')).toHaveAttribute('title', 'Compared with: run-a, run-b');

    fireEvent.mouseDown(input);
    fireEvent.click(await screen.findByText('run-0'));
    await waitFor(() => expect(mockSummary).toHaveBeenLastCalledWith('run-1', 'run-0'));
    expect(mockSummary).toHaveBeenNthCalledWith(1, 'run-1', null);
  });

  it('starts again from the default baseline on another run', async () => {
    // Value: protects=a baseline picked on one run is not sent for the next; fails_when=the pick survives a run change; why_new=pick reset is new; seam=none; no_claim=page navigation (rerender stands in)
    mockSummary.mockReset();
    mockSummary.mockResolvedValue({ ...configured, baseline: { kind: 'control-group', testRunIds: ['run-a'] } } as EsRunSummary);
    const { rerender } = render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
    fireEvent.mouseDown(await screen.findByLabelText('Baseline'));
    fireEvent.click(await screen.findByText('run-0'));
    await waitFor(() => expect(mockSummary).toHaveBeenLastCalledWith('run-1', 'run-0'));
    rerender(<ElasticsearchCard testRun={{ test_run_id: 'run-2' }} expanded onExpand={() => {}} />);
    await waitFor(() => expect(mockSummary).toHaveBeenLastCalledWith('run-2', null));
    expect(mockSummary).not.toHaveBeenCalledWith('run-2', 'run-0');
  });

  it('says what it compared with when there is no control group', async () => {
    mockSummary.mockReset();
    mockSummary.mockResolvedValue({ ...configured, baseline: { kind: 'previous-runs', testRunIds: ['p1', 'p2'] } } as EsRunSummary);
    render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
    expect(await screen.findByText('No control group: compared with the 2 runs before this one')).toHaveAttribute('title', 'Compared with: p1, p2');
  });
});

describe('appLevelSeries', () => {
  // Value: protects=an application tab shows that application's levels, not every application's; fails_when=the level panel goes back to the whole panel's series; why_new=level panel on an app tab; seam=none; no_claim=rendering
  it("splits the application's lines into error, warn and the rest", () => {
    const svc = { service: 'be', totalLines: 100, errorLines: 3, warnLines: 0, errorRatePct: 3, baseline: null, isNew: null, newPatterns: null, exploreUrl: null };
    expect(appLevelSeries(svc)).toEqual([
      { name: 'error', total: 3, mean: null, peak: null },
      { name: 'other levels', total: 97, mean: null, peak: null },
    ]);
    expect(appLevelSeries(undefined)).toBeNull();
    // A snapshot with per-level counts names every level, busiest first.
    expect(appLevelSeries({ ...svc, levels: { warn: 0, info: 97, error: 3 } })!.map((r) => [r.name, r.total])).toEqual([['info', 97], ['error', 3]]);
  });
});

describe('panel Explore links on an application tab', () => {
  // Value: protects=on an app tab a panel links to that app's query (fetched per tab), none while loading, back to the run link on All; header prefers the all-documents link; fails_when=the tab keeps the all-apps link or shows it while loading; why_new=useAppPanelLinks untested; seam=none; no_claim=the API
  it('swaps the panel link for the application link once it loads', async () => {
    let resolve!: (rows: Array<{ panelId: number; title: string; link: string | null }>) => void;
    (fetchEsPanelLinks as jest.Mock).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    mockSummary.mockResolvedValue({ ...configured, exploreUrl: 'https://grafana/explore?all=1' });
    render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
    const panelLink = () => screen.queryByRole('link', { name: 'Open Log lines by level in Grafana Explore' });
    await waitFor(() => expect(panelLink()).toHaveAttribute('href', 'https://grafana/explore?panel=1'));
    expect(screen.getByRole('link', { name: /Open in Grafana Explore/ })).toHaveAttribute('href', 'https://grafana/explore?all=1');

    fireEvent.click(screen.getByRole('tab', { name: 'payments' }));
    expect(fetchEsPanelLinks).toHaveBeenLastCalledWith('run-1', 'payments');
    expect(panelLink()).not.toBeInTheDocument();
    resolve([{ panelId: 1, title: 'Log lines by level', link: 'https://grafana/explore?panel=1&svc=payments' }]);
    await waitFor(() => expect(panelLink()).toHaveAttribute('href', 'https://grafana/explore?panel=1&svc=payments'));

    fireEvent.click(screen.getByRole('tab', { name: /All applications/ }));
    expect(panelLink()).toHaveAttribute('href', 'https://grafana/explore?panel=1');
  });
});

it('says an application tab has no patterns, rather than that the run has no snapshot', async () => {
  // Value: protects=the KPI caption on an app tab with no patterns of its own reads "No patterns for this application"; fails_when=it falls back to the run-wide "No pattern snapshot for this run"; why_new=caption branch untested; seam=none; no_claim=wording elsewhere
  mockSummary.mockResolvedValue({
    ...configured,
    services: configured.services.map((s) => (s.service === 'checkout' ? { ...s, newPatterns: null } : s)),
  });
  render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'checkout' }));
  expect(screen.getByText('No patterns for this application')).toBeInTheDocument();
  expect(screen.queryByText('No pattern snapshot for this run')).not.toBeInTheDocument();
});

// Value: protects=on an application tab a panel split by another label (level) lists only that application's rows by their split value (no `payments / ` prefix), shares them of the application's own lines, styles the error row as an error, and an error_rate panel's value column reads "Error rate (mean %)"; fails_when=rowName stops stripping the application, the share is taken of the whole panel, isErrorName is fed the prefixed name, or error_rate falls through to "Mean"; why_new=appPanelSeries was only unit-tested, the rendered rows/share/header were not; seam=none; no_claim=the theme's exact error colour (only that the error row differs from the info row) and the chart cards the menu opens
it('renders an application tab\'s split panel rows by their split value, shared of that application\'s lines', async () => {
  mockSummary.mockResolvedValue({
    ...configured,
    panels: [
      {
        panelId: 7, dashboardLabel: 'Elasticsearch logs', title: 'Lines per app and level', aggregation: 'count', splitBy: 'level', unit: 'short',
        isLevelPanel: false, link: null,
        series: [
          { name: 'checkout / info', mean: 10, peak: 20, total: 70 },
          { name: 'checkout / error', mean: 3, peak: 5, total: 30 },
          { name: 'payments / info', mean: 3, peak: 6, total: 30 },
          { name: 'payments / error', mean: 1, peak: 2, total: 10 },
        ],
      },
      {
        panelId: 8, dashboardLabel: 'Elasticsearch logs', title: 'Error rate per app', aggregation: 'error_rate', splitBy: null, unit: 'percent',
        isLevelPanel: false, link: null,
        series: [{ name: 'checkout', mean: 3.5, peak: 9, total: null }, { name: 'payments', mean: 1, peak: 4, total: null }],
      },
    ],
  } as EsRunSummary);
  render(<ElasticsearchCard testRun={testRun} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'payments' }));

  const panel = screen.getByText('Lines per app and level').closest('[data-comment-item]') as HTMLElement;
  const rows = within(panel).getAllByRole('row').slice(1);
  expect(rows.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
    ['info', '30', '75.0%', '6'],
    ['error', '10', '25.0%', '2'],
  ]);
  expect(within(panel).queryByText(/checkout|payments \//)).not.toBeInTheDocument();
  const nameColor = (row: HTMLElement) => getComputedStyle(within(row).getAllByRole('cell')[0]!.querySelector('[aria-hidden]')!).backgroundColor;
  expect(nameColor(rows[1]!)).not.toBe(nameColor(rows[0]!));

  const rate = screen.getByText('Error rate per app').closest('[data-comment-item]') as HTMLElement;
  expect(within(rate).getByRole('columnheader', { name: 'Error rate (mean %)' })).toBeInTheDocument();
  expect(within(rate).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(['payments']);
});
