import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import type { ManagementSummary, ReleaseWorkload } from '@/lib/api';
import { ManagementSection } from './ManagementSection';
import { describeWorkload, passRate, rankSystems, releaseVerdict, workloadFigures } from './management-summary';

const mockFetch = jest.fn();
jest.mock('@/lib/api', () => ({ fetchManagementSummary: (...args: unknown[]) => mockFetch(...args) }));
jest.mock('@/lib/contexts/organization-context', () => ({ useOrganizationContext: () => ({ currentOrganizationId: 'org1' }) }));

const workload = (over: Partial<ReleaseWorkload> = {}): ReleaseWorkload => ({
  testRunId: 'run-2', environment: 'acc', workload: 'load', startTime: '2026-12-22T10:00:00.000Z', result: 'passed', slo: true,
  regressions: 0, openRegressions: 0, figures: { p95: 440, throughput: 100, errorRate: 0.1 },
  previous: { testRunId: 'run-1', version: '2.3', figures: { p95: 500, throughput: 101, errorRate: 0.2 } }, ...over,
});
const previous = (p95: number, throughput: number | null) => ({ testRunId: 'run-1', version: '2.3', figures: { p95, throughput, errorRate: 0 } });

describe('describeWorkload', () => {
  it.each([
    ['faster', workload(), '12% faster than 2.3 at the same load'],
    ['noise', workload({ previous: previous(450, 100) }), 'As fast as 2.3 at the same load'],
    ['another load', workload({ previous: previous(400, 80) }), '10% slower than 2.3 at 25% more load'],
    ['unknown load', workload({ previous: previous(400, null) }), '10% slower than 2.3'],
    ['problems', workload({ slo: false, regressions: 1, openRegressions: 2 }), '12% faster than 2.3 at the same load · SLO failed · 1 metric regressed · 2 earlier regressions still open'],
    ['no previous version', workload({ previous: null }), 'No earlier version to compare with'],
    ['no figures', workload({ figures: null }), 'No response times to compare with 2.3'],
  ])('%s', (_, input, expected) => expect(describeWorkload(input)).toBe(expected));

  it('gives the numbers behind it', () => {
    expect(workloadFigures(workload())).toBe('95th percentile 440 ms (was 500) · 100 transactions/s (was 101) · 0.1% errors (was 0.2%)');
    expect(workloadFigures(workload({ previous: null }))).toBe('95th percentile 440 ms · 100 transactions/s · 0.1% errors');
  });
});

it('never calls a version passed while one of its workloads failed', () => {
  const release = (...results: ReleaseWorkload['result'][]) => ({ systemId: 's', systemName: 'S', version: '1', untested: [], workloads: results.map((result) => workload({ result })) });
  expect(releaseVerdict(release('passed', 'failed', 'none'))).toEqual({ state: 'bad', text: 'Failed in 1 of 3 workloads' });
  expect(releaseVerdict(release('passed', 'none'))).toEqual({ state: 'good', text: 'Passed in 1 of 2 workloads' });
  expect(releaseVerdict(release('passed'))).toEqual({ state: 'good', text: 'Passed' });
  expect(releaseVerdict(release('none'))).toEqual({ state: 'none', text: 'No result' });
});

it('ranks the worst system first and leaves out systems without runs', () => {
  const system = (name: string, passed: number, failed: number, runs = passed + failed) => ({ id: name, name, weeks: [{ passed, failed, runs }] });
  expect(rankSystems([system('good', 9, 1), system('unjudged', 0, 0, 2), system('idle', 0, 0), system('bad', 0, 3)]).map((s) => s.name)).toEqual(['bad', 'good', 'unjudged']);
  expect(passRate([{ passed: 199, failed: 1 }])).toBe(99);
});

it('shows the release and the heatmap', async () => {
  const data: ManagementSummary = {
    weeks: ['2026-12-14', '2026-12-21'],
    systems: [
      { id: 's1', name: 'Web shop', weeks: [{ passed: 0, failed: 0, runs: 0 }, { passed: 3, failed: 1, runs: 5 }] },
      { id: 's2', name: 'Idle', weeks: [{ passed: 0, failed: 0, runs: 0 }, { passed: 0, failed: 0, runs: 0 }] },
    ],
    releases: [{ systemId: 's1', systemName: 'Web shop', version: '2.4', workloads: [workload({ result: 'failed' })], untested: [{ environment: 'acc', workload: 'soak' }] }],
  };
  mockFetch.mockResolvedValue(data);
  render(<QueryClientProvider client={new QueryClient()}><ManagementSection /></QueryClientProvider>);

  const card = within(await screen.findByRole('article', { name: 'Web shop 2.4' }));
  expect(card.getByText('Failed')).toBeInTheDocument();
  expect(card.getByRole('link', { name: 'acc / load' })).toHaveAttribute('href', '/test-runs/run-2?system=Web+shop&environment=acc&workload=load&organizationId=org1');
  expect(card.getByText('Not tested with this version: acc / soak')).toBeInTheDocument();
  expect(within(screen.getByRole('table')).getAllByText('75%')).toHaveLength(2);
  expect(screen.getByText(/1 system was not tested in these weeks/)).toBeInTheDocument();
  expect(mockFetch).toHaveBeenCalledWith('org1');
});

it('offers a retry when loading failed', async () => {
  mockFetch.mockRejectedValue(new Error('no'));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ManagementSection /></QueryClientProvider>);
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
});
