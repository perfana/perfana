// Value: protects=run-vs-run mode draws each run's response times with its own range and sends each run's
// compared window; fails_when=the baseline's chart reads the current run's id, or the compare request sends the
// whole current run for a baseline range; why_new=run mode had no per-run range or chart; seam=none (compareTraces,
// authenticatedFetch, the response-time hook and the plot mocked); no_claim=the traces the backend returns for
// each window
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import TracesDiffTab from '../TracesDiffTab';
import { compareTraces } from '@/lib/trace-analysis-api';
import { useResponseTimeSeries } from '../hooks/useResponseTimeSeries';

jest.mock('@/lib/api', () => ({
  authenticatedFetch: jest.fn(() =>
    Promise.resolve({
      ok: true,
      json: () =>
        Promise.resolve([
          {
            test_run_id: 'Shop-acc-load-00004',
            created_at: '2026-11-20T09:00:00.000Z',
            completed: true,
            start_time: '2026-11-20T09:00:00.000Z',
            end_time: '2026-11-20T09:20:00.000Z',
          },
        ]),
    }),
  ),
}));
jest.mock('@/lib/trace-analysis-api', () => ({ compareTraces: jest.fn() }));
jest.mock('../hooks/useResponseTimeSeries', () => ({ useResponseTimeSeries: jest.fn() }));
jest.mock('@/components/ResponsivePlot', () => ({
  __esModule: true,
  default: () => <div data-testid="plot" />,
}));
jest.mock('../TraceAnalysisReport', () => ({
  __esModule: true,
  default: () => <div data-testid="trace-report">report</div>,
}));

const mockedCompare = compareTraces as jest.MockedFunction<typeof compareTraces>;
const mockedSeries = useResponseTimeSeries as jest.MockedFunction<typeof useResponseTimeSeries>;

// A 30-minute run.
const testRun = {
  id: 'uuid-1',
  test_run_id: 'Shop-acc-load-00009',
  system_under_test_id: 'sut-1',
  start_time: '2026-11-25T10:00:00.000Z',
  end_time: '2026-11-25T10:30:00.000Z',
  test_environment: 'acc',
  workload: 'load',
  systems_under_test: { name: 'Shop' },
};

const renderTab = () =>
  render(
    <TracesDiffTab
      testRun={testRun}
      tracingInstanceId="tracing-1"
      serviceName="orders"
      scenario="Checkout"
      transaction="Pay"
      sampler={null}
    />,
  );

describe('TracesDiffTab run mode', () => {
  beforeEach(() => {
    mockedCompare.mockReset();
    mockedSeries.mockReset();
    mockedSeries.mockReturnValue({ status: 'done', points: [] });
  });

  it('draws the current run and, once a baseline is picked, the baseline run, each on its own response times', async () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Another test run' }));

    expect(await screen.findByText('Current run')).toBeTruthy();
    expect(screen.queryByText('Baseline run')).toBeNull();

    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option'));

    expect(await screen.findByText('Baseline run')).toBeTruthy();
    const testRunIds = mockedSeries.mock.calls.map((c) => c[0]?.testRunId);
    expect(testRunIds).toContain('Shop-acc-load-00009');
    expect(testRunIds).toContain('Shop-acc-load-00004');
  });

  it('compares each run over its own whole run until a range is moved', async () => {
    mockedCompare.mockResolvedValue({ summary: {} } as never);
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Another test run' }));
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option'));
    fireEvent.click(screen.getByRole('button', { name: 'Compare Traces' }));

    await waitFor(() => expect(mockedCompare).toHaveBeenCalledTimes(1));
    expect(mockedCompare.mock.calls[0]![0]).toMatchObject({
      currentTestRunId: 'Shop-acc-load-00009',
      baselineTestRunId: 'Shop-acc-load-00004',
      currentStartTime: '2026-11-25T10:00:00.000Z',
      currentEndTime: '2026-11-25T10:30:00.000Z',
      baselineStartTime: '2026-11-20T09:00:00.000Z',
      baselineEndTime: '2026-11-20T09:20:00.000Z',
    });
  });
});
