import { fireEvent, render, screen } from '@testing-library/react';
import type { SystemRunDetail, SystemRunResult, SystemSummary, SystemWorkload } from '@/lib/api';
import { SystemCard } from './SystemCard';
import { arrangeSystems, describeHighlight, summarizeHealth } from './system-summary';

const run = (workload: string, result: SystemRunResult, testRunId = `${workload}-1`): SystemWorkload => ({
  testRunId,
  environment: 'acc',
  workload,
  result,
  createdAt: '2026-12-24T10:00:00.000Z',
  runs: [],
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
  versions: {},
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

  it('links each workload to its filtered test runs', () => {
    renderCard({ workloads: [run('load', 'passed'), run('stress', 'failed')] });
    expect(screen.getByRole('link', { name: 'acc / stress' })).toHaveAttribute(
      'href',
      '/test-runs?system=Web+Shop&environment=acc&workload=stress',
    );
  });

  it('shows what needs attention, and nothing when nothing does', () => {
    renderCard({
      unreviewedFailures: { count: 2, latest: run('stress', 'failed') },
      unreadComments: { count: 1, latest: run('load', 'passed') },
    });
    expect(screen.getByText('2 failed runs to review')).toBeInTheDocument();
    expect(screen.getByText('1 unread comment')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /to review|unread/ })).not.toBeInTheDocument();
  });

  it('highlights the runs behind a badge until it is clicked again', () => {
    const detail = (testRunId: string, over: Partial<SystemRunDetail>) =>
      ({ ...run('load', 'failed', testRunId), version: testRunId, annotations: [], tags: [], reasonsNotValid: [], unreviewed: false, unreadComments: 0, ...over }) as SystemRunDetail;
    renderCard({
      workloads: [{ ...run('load', 'failed'), runs: [detail('a', { unreviewed: true }), detail('b', { unreadComments: 2 })] }],
      unreviewedFailures: { count: 3, latest: run('load', 'failed') },
      unreadComments: { count: 2, latest: run('load', 'failed') },
    });
    const block = (version: string) => screen.getByRole('button', { name: new RegExp(`version ${version},`) });
    const review = screen.getByRole('button', { name: /to review/ });
    const unread = screen.getByRole('button', { name: /unread comments$/ , pressed: false });

    fireEvent.click(review);
    expect(review).toHaveAttribute('aria-pressed', 'true');
    expect(block('a')).toHaveStyle({ opacity: 1 });
    expect(block('b')).toHaveStyle({ opacity: 0.35 });
    expect(screen.getByRole('status')).toHaveTextContent('Highlighted: 1 of 3 failed runs to review. The other 2 are older than the test runs shown');

    fireEvent.click(unread);
    expect(review).toHaveAttribute('aria-pressed', 'false');
    expect(block('a')).toHaveStyle({ opacity: 0.35 });
    expect(block('b')).toHaveStyle({ opacity: 1 });

    fireEvent.click(unread);
    expect(block('a')).toHaveStyle({ opacity: 1 });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('says so when a badge counts only older runs', () => {
    expect(describeHighlight([], 'unreviewed', 2)).toBe('All 2 failed runs to review are older than the test runs shown');
    expect(describeHighlight([], 'unread', 1)).toBe('The unread comment is on test runs older than the ones shown');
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
    renderCard({ testRunCount: 0, lastTestRun: null, workloads: [] });
    expect(screen.getByText('No test runs yet')).toBeInTheDocument();
    expect(screen.queryByText(/passed/)).not.toBeInTheDocument();
  });
});

describe('summarizeHealth', () => {
  const lane = (results: SystemRunResult[]): SystemWorkload => ({
    ...run('load', 'none'),
    runs: results.map((result) => ({ result }) as SystemRunDetail),
  });
  const times = (n: number, result: SystemRunResult) => Array<SystemRunResult>(n).fill(result);

  it.each<[string, SystemRunResult[][], string, string]>([
    ['no runs', [], 'none', 'No test runs yet'],
    ['all passed', [times(2, 'passed'), ['passed']], 'good', '100% of the latest 3 test runs passed'],
    ['80%', [times(4, 'passed'), ['failed']], 'good', '80% of the latest 5 test runs passed'],
    ['just under 80%', [[...times(15, 'passed'), ...times(4, 'failed')]], 'warning', '78% of the latest 19 test runs passed'],
    ['50%', [['passed', 'failed']], 'warning', '50% of the latest 2 test runs passed'],
    ['under 50%', [['passed', 'failed', 'failed']], 'bad', '33% of the latest 3 test runs passed'],
    ['one failure in many', [[...times(299, 'passed'), 'failed']], 'good', '99% of the latest 300 test runs passed'],
    ['runs without a verdict', [['running', 'none', 'invalid', 'passed', 'passed']], 'good', '100% of the latest 2 test runs passed'],
    ['one result', [['failed', 'none']], 'bad', 'The only test run with a result failed'],
    ['no results', [['none', 'invalid']], 'none', 'No results yet'],
    ['first run', [['running']], 'none', 'First run in progress'],
  ])('%s', (_name, lanes, state, text) => {
    expect(summarizeHealth(lanes.map(lane))).toEqual({ state, text });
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
