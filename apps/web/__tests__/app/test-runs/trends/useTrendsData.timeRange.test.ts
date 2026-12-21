/**
 * The Trends card remembers its time range per browser: a relative pick comes back by label,
 * a custom pick comes back with its dates, and a missing or unknown value falls back to Last week.
 */
import { renderHook, act } from '@testing-library/react';
import { useTrendsData } from '@/app/test-runs/[id]/components/trends/hooks/useTrendsData';

jest.mock('@/lib/api', () => ({
  authenticatedFetch: jest.fn().mockResolvedValue({ ok: true, json: async () => [] }),
}));
jest.mock('@/lib/dynatrace', () => ({
  ...jest.requireActual('@/lib/dynatrace'),
  fetchDynatraceDashboards: jest.fn().mockResolvedValue([]),
}));

const KEY = 'perfana.trends.timeRange';
const testRun = {
  test_run_id: 'run-3', created_at: '2026-09-14T05:00:00Z', system_under_test_id: 'sut-1',
  test_environment: 'acc', workload: 'load', systems_under_test: { name: 'sut' },
} as never;

beforeEach(() => window.localStorage.clear());

describe('useTrendsData time range persistence', () => {
  it('defaults to Last week when nothing is stored', () => {
    const { result } = renderHook(() => useTrendsData({ testRun, testRunId: 'run-3' } as never));
    expect(result.current.timeRange.label).toBe('Last week');
  });

  it('restores a relative pick stored by an earlier visit', () => {
    window.localStorage.setItem(KEY, JSON.stringify({ label: 'Last 3 months' }));
    const { result } = renderHook(() => useTrendsData({ testRun, testRunId: 'run-3' } as never));
    expect(result.current.timeRange.label).toBe('Last 3 months');
  });

  it('restores a custom pick with its dates', () => {
    window.localStorage.setItem(KEY, JSON.stringify({
      label: 'Custom', from: '2026-08-01T00:00:00.000Z', to: '2026-08-08T00:00:00.000Z',
    }));
    const { result } = renderHook(() => useTrendsData({ testRun, testRunId: 'run-3' } as never));
    expect(result.current.timeRange.label).toBe('Custom');
    expect(result.current.customTimeRange.from.toISOString()).toBe('2026-08-01T00:00:00.000Z');
  });

  it('writes the pick back when the range changes', () => {
    const { result } = renderHook(() => useTrendsData({ testRun, testRunId: 'run-3' } as never));
    act(() => result.current.handleTimeRangeChange(
      { label: 'Last day', value: 1, type: 'days' } as never,
    ));
    expect(JSON.parse(window.localStorage.getItem(KEY) as string)).toEqual({ label: 'Last day' });
  });

  it('ignores a stored label that no longer exists', () => {
    window.localStorage.setItem(KEY, JSON.stringify({ label: 'Last decade' }));
    const { result } = renderHook(() => useTrendsData({ testRun, testRunId: 'run-3' } as never));
    expect(result.current.timeRange.label).toBe('Last week');
  });
});

describe('useTrendsData.restoreTimeRange (a preset\'s saved range)', () => {
  it('applies a relative range by its unit and count', () => {
    const { result } = renderHook(() => useTrendsData({ testRun, testRunId: 'run-3' } as never));
    act(() => result.current.restoreTimeRange({
      time_range_unit: 'months', time_range_value: 3, time_range_from: null, time_range_to: null,
    }));
    expect(result.current.timeRange.label).toBe('Last 3 months');
  });

  it('applies a custom range with its dates', () => {
    const { result } = renderHook(() => useTrendsData({ testRun, testRunId: 'run-3' } as never));
    act(() => result.current.restoreTimeRange({
      time_range_unit: 'custom', time_range_value: null,
      time_range_from: '2026-08-01T00:00:00.000Z', time_range_to: '2026-08-08T00:00:00.000Z',
    }));
    expect(result.current.timeRange.label).toBe('Custom');
    expect(result.current.customTimeRange.to.toISOString()).toBe('2026-08-08T00:00:00.000Z');
  });

  it('leaves the card alone for a relative count no option offers', () => {
    const { result } = renderHook(() => useTrendsData({ testRun, testRunId: 'run-3' } as never));
    act(() => result.current.restoreTimeRange({
      time_range_unit: 'days', time_range_value: 5, time_range_from: null, time_range_to: null,
    }));
    expect(result.current.timeRange.label).toBe('Last week');
  });

  it('leaves the card alone for a custom range without both dates', () => {
    const { result } = renderHook(() => useTrendsData({ testRun, testRunId: 'run-3' } as never));
    act(() => result.current.restoreTimeRange({
      time_range_unit: 'custom', time_range_value: null, time_range_from: '2026-08-01T00:00:00.000Z', time_range_to: null,
    }));
    expect(result.current.timeRange.label).toBe('Last week');
  });
});
