/**
 * Value: protects=a failed config save starts no re-analysis (it would run on the old config) and reports
 * the failure, while a saved config whose re-analysis fails keeps the save's own summary;
 * fails_when=the save's catch stops returning early or the second catch drops the summary;
 * why_new=no test drove handleConfigSaveDialogChoice; seam=none;
 * no_claim=the job poll and the toast rendering (mocked fetch and showToast; unit only)
 */

import { renderHook, act } from '@testing-library/react';
import { useAnomalyTableHandlers } from '@/app/test-runs/[id]/components/anomaly-detection/components/table-hooks/useAnomalyTableHandlers';
import { authenticatedFetch } from '@/lib/api';

jest.mock('@/lib/api', () => ({
  authenticatedFetch: jest.fn(),
}));

function setup(onConfigSave: () => Promise<string | void>) {
  const showToast = jest.fn();
  const { result } = renderHook(() =>
    useAnomalyTableHandlers({ testRunId: 'run-1', showToast, onConfigSave })
  );
  act(() => { result.current.handleConfigSave('row_0', {}, 'metric'); });
  return { result, showToast };
}

describe('useAnomalyTableHandlers — handleConfigSaveDialogChoice', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('a failed save reports the failure and starts no re-analysis', async () => {
    const { result, showToast } = setup(() => Promise.reject(new Error('panel locked')));

    await act(async () => { await result.current.handleConfigSaveDialogChoice('current'); });

    expect(authenticatedFetch).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('Failed to save configuration: panel locked');
    expect(result.current.configSaveDialogOpen).toBe(false);
  });

  it('a re-analysis that cannot start keeps the save summary in the one toast', async () => {
    (authenticatedFetch as jest.Mock).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    const { result, showToast } = setup(() => Promise.resolve('Configuration saved on 1 of 2 dashboards'));

    await act(async () => { await result.current.handleConfigSaveDialogChoice('current'); });

    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0][0]).toMatch(
      /^Configuration saved on 1 of 2 dashboards, but the re-analysis could not be started: /
    );
  });
});
