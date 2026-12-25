import { fireEvent, render, screen } from '@testing-library/react';
import type { SystemRunResult, SystemRunSummary, SystemSummary } from '@/lib/api';
import { SystemCard } from './SystemCard';
import { arrangeSystems, summarizeRecentRuns, summarizeWorkloads } from './system-summary';

const run = (workload: string, result: SystemRunResult, testRunId = `${workload}-1`): SystemRunSummary => ({
  testRunId,
  environment: 'acc',
  workload,
  result,
  createdAt: '2026-12-24T10:00:00.000Z',
});

const system = (over: Partial<SystemSummary> = {}): SystemSummary => ({
  id: 's1',
  name: 'Web Shop',
  description: null,
  deletionStatus: null,
  testRunCount: 2,
  lastTestRun: '2026-12-24T10:00:00.000Z',
  passFailRatio: { passed: 1, failed: 1 },
  environmentCount: 1,
  runningCount: 0,
  workloads: [run('load', 'passed')],
  recentRuns: [run('load', 'passed', 'load-2'), run('load', 'failed', 'load-1')],
  unreviewedFailures: { count: 0, latest: null },
  unreadComments: { count: 0, latest: null },
  ...over,
});

const renderCard = (over?: Partial<SystemSummary>, onTogglePin = jest.fn()) => {
  render(<SystemCard system={system(over)} organizationId="org-1" isPinned={false} onTogglePin={onTogglePin} />);
  return onTogglePin;
};

describe('SystemCard', () => {
  it('links to the test runs and the configuration of the system', () => {
    renderCard();
    expect(screen.getByRole('link', { name: 'Test runs' })).toHaveAttribute('href', '/test-runs?system=Web+Shop');
    expect(screen.getByRole('link', { name: 'Configuration' })).toHaveAttribute('href', '/systems/s1/config');
  });

  it('names the failing workloads and links to their latest run', () => {
    renderCard({ workloads: [run('load', 'passed'), run('stress', 'failed')] });
    expect(screen.getByText('Latest run failed in 1 of 2 workloads')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'acc / stress' })).toHaveAttribute(
      'href',
      '/test-runs/stress-1?system=Web+Shop&environment=acc&workload=stress&organizationId=org-1',
    );
  });

  it('shows what needs attention, and nothing when nothing does', () => {
    renderCard({
      unreviewedFailures: { count: 2, latest: run('stress', 'failed') },
      unreadComments: { count: 1, latest: run('load', 'passed') },
    });
    expect(screen.getByRole('link', { name: /2 failed runs to review/ })).toHaveAttribute('href', expect.stringContaining('/test-runs/stress-1?'));
    expect(screen.getByRole('link', { name: /1 unread comment$/ })).toHaveAttribute('href', expect.stringContaining('comments=next'));
  });

  it('hides the attention chips when there is nothing to look at', () => {
    renderCard();
    expect(screen.queryByText(/to review|unread/)).not.toBeInTheDocument();
  });

  it('pins the system', () => {
    const onTogglePin = renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Pin Web Shop' }));
    expect(onTogglePin).toHaveBeenCalledWith('s1');
  });

  it('says that a system is being deleted', () => {
    renderCard({ deletionStatus: 'deleting' });
    expect(screen.getByText('Deleting…')).toBeInTheDocument();
  });

  it('reads as no runs, not as zero percent, before the first run', () => {
    renderCard({ testRunCount: 0, lastTestRun: null, workloads: [], recentRuns: [] });
    expect(screen.getByText('No test runs yet')).toBeInTheDocument();
    expect(screen.queryByText(/passed/)).not.toBeInTheDocument();
  });
});

describe('summarizeWorkloads', () => {
  it.each([
    [['passed', 'passed'], 'passed', 'Latest run passed in all 2 workloads'],
    [['passed', 'none'], 'passed', 'Latest run passed in 1 of 2 workloads'],
    [['none', 'invalid'], 'none', 'Latest runs have no result'],
    [['failed'], 'failed', 'Latest run failed'],
    [['running'], 'none', 'First run in progress'],
  ] as const)('%j', (results, state, text) => {
    expect(summarizeWorkloads(results.map((r, i) => run(`w${i}`, r)))).toEqual({ state, text });
  });
});

describe('summarizeRecentRuns', () => {
  it('does not report runs without a result as zero passed', () => {
    expect(summarizeRecentRuns([run('a', 'none'), run('b', 'invalid')])).toBe('No result in the last 2 runs');
    expect(summarizeRecentRuns([run('a', 'none'), run('b', 'failed')])).toBe('0 of the last 2 runs passed');
    expect(summarizeRecentRuns([run('a', 'passed')])).toBe('1 of 1 run passed');
  });
});

describe('arrangeSystems', () => {
  const list = [
    system({ id: 'old', name: 'Old', lastTestRun: '2026-01-01T00:00:00Z' }),
    system({ id: 'never', name: 'Never', lastTestRun: null, description: 'Billing backend' }),
    system({ id: 'new', name: 'New', lastTestRun: '2026-12-01T00:00:00Z' }),
  ];
  const ids = (l: SystemSummary[]) => l.map((s) => s.id);

  it('puts pinned systems apart and sorts by last run', () => {
    const { pinned, others } = arrangeSystems(list, '', new Set(['old']));
    expect(ids(pinned)).toEqual(['old']);
    expect(ids(others)).toEqual(['new', 'never']);
  });

  it('searches name and description', () => {
    expect(ids(arrangeSystems(list, ' billing ', new Set()).others)).toEqual(['never']);
    expect(ids(arrangeSystems(list, 'NEW', new Set()).others)).toEqual(['new']);
  });
});
