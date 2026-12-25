import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { SystemRunDetail, SystemWorkload } from '@/lib/api';
import { sameVersion, shortAge, summarizeVersion, visibleWorkloads } from './system-summary';
import { WorkloadLanes } from './WorkloadLanes';

const run = (testRunId: string, over: Partial<SystemRunDetail> = {}): SystemRunDetail => ({
  testRunId,
  environment: 'acc',
  workload: 'load',
  result: 'passed',
  createdAt: '2026-12-24T10:00:00.000Z',
  version: '1.0',
  startTime: '2026-12-24T09:30:00.000Z',
  endTime: '2026-12-24T10:00:00.000Z',
  duration: 1800,
  plannedDuration: 1800,
  slo: true,
  anomalyDetection: null,
  aborted: false,
  abortMessage: null,
  reasonsNotValid: [],
  annotations: [],
  tags: [],
  ciBuildResultsUrl: null,
  unreviewed: false,
  unreadComments: 0,
  ...over,
});

const lane = (workload: string, runs: SystemRunDetail[]): SystemWorkload => ({
  testRunId: runs[0].testRunId,
  environment: 'acc',
  workload,
  result: runs[0].result,
  createdAt: runs[0].createdAt,
  runs: runs.map((r) => ({ ...r, workload })),
});

const failed = run('load-2', {
  result: 'failed',
  version: '1.1',
  slo: false,
  annotations: ['Pool raised'],
  tags: ['nightly'],
  ciBuildResultsUrl: 'https://ci.example.com/42',
});

const renderLanes = (workloads: SystemWorkload[] = [lane('load', [failed, run('load-1')])]) =>
  render(
    <WorkloadLanes workloads={workloads} versions={{ '1.1': { passed: 3, failed: 2 } }} runHref={(r, extra) => `/test-runs/${r.testRunId}${extra ? `?${new URLSearchParams(extra)}` : ''}`} laneHref={() => '/test-runs'} highlight={null} />,
  );

const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
const failedRun = () => screen.getByRole('button', { name: /^Failed, acc \/ load, version 1\.1/ });
const passedRun = () => screen.getByRole('button', { name: /^Passed, acc \/ load, version 1\.0/ });

describe('WorkloadLanes', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('shows the runs oldest first', () => {
    renderLanes();
    const lanes = within(screen.getByRole('group', { name: /^acc \/ load/ }));
    expect(lanes.getAllByRole('button')).toEqual([passedRun(), failedRun()]);
  });

  it('opens the details when the pointer rests on a run, not when it passes over', () => {
    renderLanes();
    fireEvent.mouseEnter(failedRun());
    fireEvent.mouseLeave(failedRun());
    wait(1000);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.mouseEnter(failedRun());
    wait(200);
    const dialog = within(screen.getByRole('dialog', { name: 'Test run load-2' }));
    expect(dialog.getByText('1.1')).toBeInTheDocument();
    expect(dialog.getByText('Pool raised')).toBeInTheDocument();
    expect(dialog.getByText('nightly')).toBeInTheDocument();
    expect(dialog.getByText('2 of 5 runs of this version failed')).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Open test run' })).toHaveAttribute('href', '/test-runs/load-2');
    expect(dialog.getByRole('link', { name: 'CI build' })).toHaveAttribute('href', 'https://ci.example.com/42');
  });

  it('keeps the details open after a click until they are closed', () => {
    renderLanes();
    fireEvent.click(failedRun());
    fireEvent.mouseEnter(passedRun());
    wait(1000);
    expect(screen.getByRole('dialog', { name: 'Test run load-2' })).toBeInTheDocument();

    fireEvent.click(passedRun());
    expect(screen.getByRole('dialog', { name: 'Test run load-1' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close test run details' }));
    wait(1000);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(passedRun()).toHaveFocus();
  });

  it('closes on Escape and on a second click', () => {
    renderLanes();
    fireEvent.click(failedRun());
    fireEvent.keyDown(failedRun(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(failedRun());
    fireEvent.click(failedRun());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not link to a CI address that is not a web address', () => {
    renderLanes([lane('load', [run('load-1', { ciBuildResultsUrl: 'javascript:alert(1)' })])]);
    fireEvent.click(passedRun());
    expect(screen.queryByRole('link', { name: 'CI build' })).not.toBeInTheDocument();
  });

  it('marks failures nobody opened and unread comments, and only those', () => {
    renderLanes([lane('load', [{ ...failed, unreviewed: true, unreadComments: 2 }, run('load-1')])]);
    expect(within(failedRun()).getByTestId('unreviewed-mark')).toBeInTheDocument();
    expect(within(failedRun()).getByTestId('unread-mark')).toBeInTheDocument();
    expect(failedRun()).toHaveAccessibleName(/not reviewed, 2 unread comments$/);
    expect(passedRun()).toBeEmptyDOMElement();

    fireEvent.click(failedRun());
    expect(screen.getByText(/^Not reviewed/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '2 unread comments' })).toHaveAttribute('href', '/test-runs/load-2?comments=next');
  });

  it('shows a tag that is stored twice once', () => {
    renderLanes([lane('load', [run('load-1', { tags: ['k6', 'openshift', 'k6'] })])]);
    fireEvent.click(passedRun());
    expect(screen.getAllByText('k6')).toHaveLength(1);
  });

  it('shows 6 workloads until asked for all', () => {
    renderLanes(Array.from({ length: 8 }, (_, i) => lane(`w${i}`, [run(`w${i}-1`)])));
    expect(screen.getAllByRole('group')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 8 workloads' }));
    expect(screen.getAllByRole('group')).toHaveLength(8);
  });
});

describe('visibleWorkloads', () => {
  it('puts failing workloads first only when some are left out', () => {
    const list = Array.from({ length: 7 }, (_, i) => lane(`w${i}`, [run(`r${i}`, { result: i === 6 ? 'failed' : 'passed' })]));
    expect(visibleWorkloads(list, false).map((w) => w.workload)).toEqual(['w6', 'w0', 'w1', 'w2', 'w3', 'w4']);
    expect(visibleWorkloads(list, true)).toBe(list);
  });
});

describe('sameVersion', () => {
  it('does not group runs without a version', () => {
    expect(sameVersion(run('a'), run('b'))).toBe(true);
    expect(sameVersion(run('a', { version: null }), run('b', { version: null }))).toBe(false);
    expect(sameVersion(run('a', { version: null }), run('a', { version: null }))).toBe(true);
  });
});

describe('summarizeVersion', () => {
  it.each([
    [undefined, ''],
    [{ passed: 0, failed: 0 }, 'No results for this version yet'],
    [{ passed: 0, failed: 1 }, 'The only finished run of this version failed'],
    [{ passed: 4, failed: 0 }, 'All 4 runs of this version passed'],
    [{ passed: 3, failed: 2 }, '2 of 5 runs of this version failed'],
  ])('%j', (result, text) => {
    expect(summarizeVersion(result)).toBe(text);
  });
});

describe('shortAge', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  it.each([
    ['2026-12-24T11:59:40Z', 'just now'],
    ['2026-12-24T11:15:00Z', '45m ago'],
    ['2026-12-23T13:00:00Z', '23h ago'],
    ['2026-12-20T12:00:00Z', '4d ago'],
  ])('%s', (iso, text) => {
    expect(shortAge(iso, now)).toBe(text);
  });
});
