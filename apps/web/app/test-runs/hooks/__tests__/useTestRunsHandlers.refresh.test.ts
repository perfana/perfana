/**
 * Tests for the batch Re-fetch action in useTestRunsHandlers.
 *
 * Bug: when the selected runs had no Grafana/Dynatrace/Splunk/Loki/Elasticsearch source, the
 * Re-fetch Missing Data dialog was skipped and a missing-data refresh was posted
 * straight away, so a JMeter- or k6-only run could never be force re-fetched.
 */

import { renderHook, act } from '@testing-library/react';
import { useTestRunsHandlers } from '../useTestRunsHandlers';
import { authenticatedFetch } from '@/lib/api';
import { fetchAvailableSources } from '@/lib/refresh-sources';
import type { TestRun } from '@/types/test-runs';

jest.mock('@/lib/api', () => ({
  authenticatedFetch: jest.fn(),
}));

jest.mock('@/lib/refresh-sources', () => ({
  ...jest.requireActual('@/lib/refresh-sources'),
  fetchAvailableSources: jest.fn(),
}));

const mockFetch = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;
const mockSources = fetchAvailableSources as jest.MockedFunction<typeof fetchAvailableSources>;

const run = {
  id: 'uuid-1',
  test_run_id: 'run-1',
  system_under_test: 'sut',
  test_environment: 'env',
  workload: 'load',
} as unknown as TestRun;

function setup() {
  return renderHook(() =>
    useTestRunsHandlers({
      testRuns: [run],
      onSnackbar: jest.fn(),
      onLoadTestRuns: jest.fn().mockResolvedValue(undefined),
      onMonitorJob: jest.fn().mockResolvedValue(undefined),
      onSetFiltersFromTestRun: jest.fn(),
    })
  );
}

describe('useTestRunsHandlers — batch Re-fetch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('opens the dialog for runs with only performance-test metrics instead of refreshing at once', async () => {
    mockSources.mockResolvedValue({ grafana: false, dynatrace: false, splunk: false, loki: false, elasticsearch: false });
    const { result } = setup();

    act(() => result.current.handleSelectOne('uuid-1'));
    await act(async () => {
      await result.current.handleBatchRefreshClick();
    });

    expect(result.current.refreshDialogOpen).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('passes forceRefetch from the dialog on to the API', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) } as Response);
    const { result } = setup();

    act(() => result.current.handleSelectOne('uuid-1'));
    await act(async () => {
      await result.current.handleBatchRefreshConfirm({
        grafana: false, dynatrace: false, splunk: false, loki: false, elasticsearch: false,
        performanceMetrics: true, forceRefetch: true,
      });
    });

    expect(mockFetch).toHaveBeenCalledWith('/data/refresh/batch', expect.anything());
    const body = JSON.parse(mockFetch.mock.calls[0][1]!.body as string);
    expect(body).toMatchObject({ testRunIds: ['run-1'], forceRefetch: true });
  });
});
