import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'run-1' }),
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock('@/lib/splunk', () => ({
  ...jest.requireActual('@/lib/splunk'),
  fetchSplunkRunSummary: jest.fn(),
  fetchSplunkPanelLinks: jest.fn(async () => []),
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

import { fetchSplunkPanelLinks, fetchSplunkRunSummary, SplunkRunSummary } from '@/lib/splunk';
import SplunkCard, { appLevelSeries, appPanelSeries, errorRateTrend, formatPct, isErrorName, scopeOf } from '../SplunkCard';

const mockSummary = fetchSplunkRunSummary as jest.MockedFunction<typeof fetchSplunkRunSummary>;
const testRun = { test_run_id: 'run-1' };

type Configured = Extract<SplunkRunSummary, { configured: true }>;

const configured: Configured = {
  configured: true,
  connection: { id: 'c1', label: 'Splunk prod', levelLabel: 'log_level', serviceLabel: 'host' },
  sources: [{ id: 'm1', level: 'environment', selector: 'index=prod sourcetype=app host=be-*', labels: [], exploreUrl: 'https://splunk.web/search?x=1' }],
  window: { from: '2026-11-27T10:00:00Z', to: '2026-11-27T11:00:00Z' },
  openInSplunk: null,
  exploreUrl: 'https://splunk.web/search?all=1',
  errorRate: { totalLines: 10000, errorLines: 250, errorRatePct: 2.5, baseline: { errorRatePct: 0.5, runs: 4 } },
  panels: [{
    panelId: 1, dashboardLabel: 'Splunk logs', title: 'Log events by level', aggregation: 'count', splitBy: 'log_level', unit: 'short',
    isLevelPanel: true, link: 'https://splunk.web/search?panel=1',
    series: [{ name: 'info', mean: 162, peak: 300, total: 9750 }, { name: 'error', mean: 4, peak: 40, total: 250 }],
  }],
  patterns: [
    { pattern: '<_> log_level=ERROR msg="db timeout after <_>"', level: 'error', count: 200, firstSeen: '2026-11-27T10:05:00Z', lastSeen: '2026-11-27T10:50:00Z', source: 'sampled', isNew: true, exploreUrl: 'https://splunk.web/search?p=1', service: null },
    { pattern: '<_> log_level=INFO msg="GET /health"', level: 'info', count: 9000, firstSeen: null, lastSeen: null, source: 'sampled', isNew: false, exploreUrl: null, service: null },
    { pattern: '<_> log_level=ERROR msg="card declined <_>"', level: 'error', count: 40, firstSeen: null, lastSeen: null, source: 'sampled', isNew: true, exploreUrl: null, service: 'payments' },
  ],
  patternsSource: 'sampled',
  newPatterns: 1,
  baselineRunCount: 4,
  samples: [
    { time: '2026-11-27T10:50:00Z', level: 'error', line: 'db timeout after 3000ms', labels: { host: 'checkout' }, service: null },
    { time: '2026-11-27T10:51:00Z', level: 'error', line: 'card declined 4242', labels: { host: 'payments' }, service: 'payments' },
  ],
  services: [
    { service: 'checkout', totalLines: 6000, errorLines: 210, warnLines: 10, errorRatePct: 3.5, baseline: { errorRatePct: 0.4, runs: 4 }, isNew: false, newPatterns: 0, exploreUrl: 'https://splunk.web/search?svc=checkout' },
    { service: 'payments', totalLines: 4000, errorLines: 40, warnLines: 0, errorRatePct: 1, baseline: null, isNew: true, newPatterns: 1, exploreUrl: null },
    { service: '(none)', totalLines: 0, errorLines: 0, warnLines: 0, errorRatePct: 0, baseline: null, isNew: null, newPatterns: null, exploreUrl: null },
  ],
};

beforeEach(() => {
  mockSummary.mockReset();
});

it('renders nothing when the workload has no Splunk panels', async () => {
  mockSummary.mockResolvedValue({ configured: false });
  const { container } = render(<SplunkCard testRun={testRun} expanded={false} onExpand={() => {}} />);
  await waitFor(() => expect(mockSummary).toHaveBeenCalled());
  await waitFor(() => expect(container).toBeEmptyDOMElement());
});

it('leads with the error events, their baseline and the new patterns when collapsed', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<SplunkCard testRun={testRun} expanded={false} onExpand={() => {}} />);
  expect((await screen.findAllByText('250'))[0]).toBeInTheDocument();
  expect(screen.getAllByText(/baseline 0\.50%/)[0]).toBeInTheDocument();
  expect(screen.getAllByText(/new pattern/)[0]).toBeInTheDocument();
});

it('shows error patterns first, flags the new one, and links to Splunk', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText('Top log patterns')).toBeInTheDocument();
  const row = screen.getByText(/db timeout after <_>/).closest('tr')!;
  expect(within(row).getByText('NEW')).toBeInTheDocument();
  // The default filter hides the info pattern.
  expect(screen.queryByText(/GET \/health/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(screen.getByText(/GET \/health/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open pattern in Splunk' })).toHaveAttribute('href', 'https://splunk.web/search?p=1');
});

it('says the patterns are sampled, since Splunk has no pattern API', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText(/Sampled by Perfana from up to 2,000 error and warning events/)).toBeInTheDocument();
  expect(screen.getByText(/Splunk has no pattern API/)).toBeInTheDocument();
});

it('narrows the patterns to New', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText(/db timeout after <_>/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(screen.getByText(/GET \/health/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'New (1)' }));
  expect(screen.getByText(/db timeout after <_>/)).toBeInTheDocument();
  expect(screen.queryByText(/GET \/health/)).not.toBeInTheDocument();
});

it('expands a sample line to show its fields', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: /db timeout after 3000ms/ }));
  expect(screen.getByText('host=checkout')).toBeInTheDocument();
});

it('opens a panel in Graphs, Compare and Trends', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Actions for Log events by level' }));
  expect(await screen.findByRole('menuitem', { name: 'Open in Graphs' }))
    .toHaveAttribute('href', '/test-runs/run-1?card=graphs&dashboard=Splunk+logs&panel=1');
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

it('narrows a panel to one application\'s series by their name, and gives up on a run with no per-application series', () => {
  const s = (name: string) => ({ name, total: 1, mean: null, peak: null });
  const perApp = [s('api / error'), s('api / info'), s('api-gateway / error'), s('checkout / error')];
  expect(appPanelSeries(perApp, 'api', false, null)!.map((x) => x.name)).toEqual(['api / error', 'api / info']);
  expect(appPanelSeries([s('api'), s('checkout')], 'api', false, 'Latency')!.map((x) => x.name)).toEqual(['api']);
  expect(appPanelSeries([s('api'), s('api / x')], 'api', true, null)!.map((x) => x.name)).toEqual(['api']);
  expect(appPanelSeries([s('checkout')], 'api', true, null)).toEqual([]);
  expect(appPanelSeries([s('error'), s('info')], 'api', false, null)).toBeNull();
  expect(appPanelSeries([s('Latency')], 'api', false, 'Latency')).toBeNull();
  expect(appPanelSeries([s('checkout / 500')], 'api', false, null)).toEqual([]);
  expect(appPanelSeries([s('checkout')], 'api', false, 'Latency')).toEqual([]);
});

it('lists the applications, worst first, and flags the one whose error rate rose', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText('Applications')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Show checkout' })).toBeInTheDocument();
  // Every application with events gets a tab, after All.
  expect(screen.getAllByRole('tab').map((t) => t.getAttribute('aria-label') ?? t.textContent)).toEqual(['All applications (2)', 'checkout', 'payments']);
  expect(screen.getByRole('tab', { name: /All applications/ })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('link', { name: 'Open checkout in Splunk' })).toHaveAttribute('href', 'https://splunk.web/search?svc=checkout');
  // An application with no events in the run is left out.
  expect(screen.queryByText(/no host/)).not.toBeInTheDocument();
});

it('narrows patterns and events to the selected application, and clears back to all', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText(/db timeout after <_>/)).toBeInTheDocument();
  expect(screen.queryByText(/card declined <_>/)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: 'payments' }));
  expect(screen.getByRole('tab', { name: 'payments' })).toHaveAttribute('aria-selected', 'true');
  // The overview table belongs to the All tab only.
  expect(screen.queryByText('Applications')).not.toBeInTheDocument();
  expect(screen.getByText(/card declined <_>/)).toBeInTheDocument();
  expect(screen.queryByText(/db timeout after <_>/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /card declined 4242/ })).toBeInTheDocument();
  // The level panel is not split by application: it reads payments' own levels from the snapshot.
  expect(screen.getByText("payments only, from the run's log snapshot")).toBeInTheDocument();
  expect(screen.getByText('other levels')).toBeInTheDocument();
  expect(screen.queryByText(/show all applications/)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: /All applications/ }));
  expect(screen.getByText(/db timeout after <_>/)).toBeInTheDocument();
  // A row of the All table opens that application's tab too.
  fireEvent.click(screen.getByRole('button', { name: 'Show checkout' }));
  expect(screen.getByRole('tab', { name: 'checkout' })).toHaveAttribute('aria-selected', 'true');
});

it('scopes the KPIs to an application, falling back to all-documents events carrying its field', () => {
  const checkout = scopeOf(configured, 'checkout', 'host');
  expect(checkout.rate).toMatchObject({ totalLines: 6000, errorLines: 210, errorRatePct: 3.5 });
  expect(checkout.samples.map((x) => x.line)).toEqual(['db timeout after 3000ms']);
  expect(checkout.patterns).toEqual([]);
  const all = scopeOf(configured, null, 'host');
  expect(all.patterns.every((p) => p.service === null)).toBe(true);
  expect(all.newPatterns).toBe(1);
});

it('opens the system config on the Splunk tab, scoped to the run', async () => {
  mockSummary.mockResolvedValue(configured);
  const open = jest.spyOn(window, 'open').mockImplementation(() => null);
  render(<SplunkCard testRun={{ test_run_id: 'run-1', system_under_test_id: 'sut-1', test_environment: 'acc', workload: 'load' }} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Configure splunk logs' }));
  expect(open).toHaveBeenCalledWith('/systems/sut-1/config?tab=splunk&environment=acc&workload=load&fromTestRun=run-1', '_blank');
  open.mockRestore();
});

it('warns that the level field is on no event instead of showing an error rate', async () => {
  mockSummary.mockResolvedValue({ ...configured, errorRate: null, levelFieldMissing: true });
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText(/No event of this run carries the level field/)).toBeInTheDocument();
  expect(screen.getByText('log_level')).toBeInTheDocument();
});

it('flags the missing level field on the collapsed card', async () => {
  mockSummary.mockResolvedValue({ ...configured, errorRate: null, levelFieldMissing: true });
  render(<SplunkCard testRun={testRun} expanded={false} onExpand={() => {}} />);
  expect(await screen.findByText('No log level on these events')).toBeInTheDocument();
});

it('counts events but no error rate in every scope when the level field is missing', () => {
  const missing = { ...configured, errorRate: null, levelFieldMissing: true };
  expect(scopeOf(missing, null, 'host')).toMatchObject({ rate: null, totalLines: 6000 + (configured.services ?? [])[1]!.totalLines, levelMissing: true });
  expect(scopeOf(missing, 'checkout', 'host')).toMatchObject({ rate: null, totalLines: 6000, levelMissing: true });
});

describe('baseline picker', () => {
  it('shows the control group as the baseline and refetches with a picked run', async () => {
    mockSummary.mockResolvedValue({ ...configured, baseline: { kind: 'control-group', testRunIds: ['run-a', 'run-b'] } });
    render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
    const input = await screen.findByLabelText('Baseline');
    await waitFor(() => expect(input).toHaveValue('Control group (2 runs)'));
    expect(screen.getByText('Error rates vs the whole control group (2 runs); new patterns vs its newest 2 runs')).toHaveAttribute('title', 'Compared with: run-a, run-b');

    fireEvent.mouseDown(input);
    fireEvent.click(await screen.findByText('run-0'));
    await waitFor(() => expect(mockSummary).toHaveBeenLastCalledWith('run-1', 'run-0'));
    expect(mockSummary).toHaveBeenNthCalledWith(1, 'run-1', null);
  });

  it('starts again from the default baseline on another run', async () => {
    mockSummary.mockResolvedValue({ ...configured, baseline: { kind: 'control-group', testRunIds: ['run-a'] } });
    const { rerender } = render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
    fireEvent.mouseDown(await screen.findByLabelText('Baseline'));
    fireEvent.click(await screen.findByText('run-0'));
    await waitFor(() => expect(mockSummary).toHaveBeenLastCalledWith('run-1', 'run-0'));
    rerender(<SplunkCard testRun={{ test_run_id: 'run-2' }} expanded onExpand={() => {}} />);
    await waitFor(() => expect(mockSummary).toHaveBeenLastCalledWith('run-2', null));
    expect(mockSummary).not.toHaveBeenCalledWith('run-2', 'run-0');
  });

  it('says what it compared with when there is no control group', async () => {
    mockSummary.mockResolvedValue({ ...configured, baseline: { kind: 'previous-runs', testRunIds: ['p1', 'p2'] } });
    render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
    expect(await screen.findByText('No control group: compared with the 2 runs before this one')).toHaveAttribute('title', 'Compared with: p1, p2');
  });
});

describe('appLevelSeries', () => {
  it("splits the application's events into error, warn and the rest", () => {
    const svc = { service: 'be', totalLines: 100, errorLines: 3, warnLines: 0, errorRatePct: 3, baseline: null, isNew: null, newPatterns: null, exploreUrl: null };
    expect(appLevelSeries(svc)).toEqual([
      { name: 'error', total: 3, mean: null, peak: null },
      { name: 'other levels', total: 97, mean: null, peak: null },
    ]);
    expect(appLevelSeries(undefined)).toBeNull();
    expect(appLevelSeries({ ...svc, levels: { warn: 0, info: 97, error: 3 } })!.map((r) => [r.name, r.total])).toEqual([['info', 97], ['error', 3]]);
  });
});

describe('panel Splunk links on an application tab', () => {
  it('swaps the panel link for the application link once it loads', async () => {
    let resolve!: (rows: Array<{ panelId: number; title: string; link: string | null }>) => void;
    (fetchSplunkPanelLinks as jest.Mock).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    mockSummary.mockResolvedValue(configured);
    render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
    const panelLink = () => screen.queryByRole('link', { name: 'Open Log events by level in Splunk' });
    await waitFor(() => expect(panelLink()).toHaveAttribute('href', 'https://splunk.web/search?panel=1'));
    expect(screen.getByRole('link', { name: /Open in Splunk/ })).toHaveAttribute('href', 'https://splunk.web/search?all=1');

    fireEvent.click(screen.getByRole('tab', { name: 'payments' }));
    expect(fetchSplunkPanelLinks).toHaveBeenLastCalledWith('run-1', 'payments');
    expect(panelLink()).not.toBeInTheDocument();
    resolve([{ panelId: 1, title: 'Log events by level', link: 'https://splunk.web/search?panel=1&host=payments' }]);
    await waitFor(() => expect(panelLink()).toHaveAttribute('href', 'https://splunk.web/search?panel=1&host=payments'));

    fireEvent.click(screen.getByRole('tab', { name: /All applications/ }));
    expect(panelLink()).toHaveAttribute('href', 'https://splunk.web/search?panel=1');
  });
});

it('says an application tab has no patterns, rather than that the run has no snapshot', async () => {
  mockSummary.mockResolvedValue({
    ...configured,
    services: configured.services!.map((s) => (s.service === 'checkout' ? { ...s, newPatterns: null } : s)),
  });
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'checkout' }));
  expect(screen.getByText('No patterns for this application')).toBeInTheDocument();
  expect(screen.queryByText('No pattern snapshot for this run')).not.toBeInTheDocument();
});

it('renders an application tab\'s split panel rows by their split value, shared of that application\'s events', async () => {
  mockSummary.mockResolvedValue({
    ...configured,
    panels: [
      {
        panelId: 7, dashboardLabel: 'Splunk logs', title: 'Events per app and level', aggregation: 'count', splitBy: 'log_level', unit: 'short',
        isLevelPanel: false, link: null,
        series: [
          { name: 'checkout / info', mean: 10, peak: 20, total: 70 },
          { name: 'checkout / error', mean: 3, peak: 5, total: 30 },
          { name: 'payments / info', mean: 3, peak: 6, total: 30 },
          { name: 'payments / error', mean: 1, peak: 2, total: 10 },
        ],
      },
      {
        panelId: 8, dashboardLabel: 'Splunk logs', title: 'Error rate per app', aggregation: 'error_rate', splitBy: null, unit: 'percent',
        isLevelPanel: false, link: null,
        series: [{ name: 'checkout', mean: 3.5, peak: 9, total: null }, { name: 'payments', mean: 1, peak: 4, total: null }],
      },
    ],
  });
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'payments' }));

  const panel = screen.getByText('Events per app and level').closest('[data-comment-item]') as HTMLElement;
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

it('reads an older API that answers no patterns, applications or rate, and still renders the panels', async () => {
  // An API that predates the summary's lists: every list absent, the rate absent. The card fills them in.
  const older = {
    configured: true,
    connection: { id: 'c1', label: 'Splunk prod' },
    sources: [{ id: 'm1', level: 'environment', selector: 'index=prod', labels: [], exploreUrl: null }],
    openInSplunk: 'https://splunk.web/search?old=1',
    window: null,
    panels: configured.panels,
  } as unknown as SplunkRunSummary;
  mockSummary.mockResolvedValue(older);
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText('Log events by level')).toBeInTheDocument();
  expect(screen.getByText('No pattern snapshot for this run. Patterns are taken when the run is analysed; re-analyse it while Splunk still holds the window.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Open in Splunk/ })).toHaveAttribute('href', 'https://splunk.web/search?old=1');
});

it('hides panels with no data for the run until the switch shows them', async () => {
  const empty = { ...configured.panels[0]!, panelId: 9, title: 'AVO per minuut', isLevelPanel: false, splitBy: null, series: [] };
  mockSummary.mockResolvedValue({ ...configured, panels: [...configured.panels, empty] });
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText('Log events by level')).toBeInTheDocument();
  expect(screen.queryByText('AVO per minuut')).not.toBeInTheDocument();
  const toggle = screen.getByRole('switch', { name: /Show panels without data \(1\)/ });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(screen.getByText('AVO per minuut')).toBeInTheDocument();
});

it('offers no switch when every panel has data', async () => {
  mockSummary.mockResolvedValue(configured);
  render(<SplunkCard testRun={testRun} expanded onExpand={() => {}} />);
  expect(await screen.findByText('Log events by level')).toBeInTheDocument();
  expect(screen.queryByRole('switch', { name: /Show panels without data/ })).not.toBeInTheDocument();
});
