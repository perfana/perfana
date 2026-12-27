import { authenticatedFetch } from '@/lib/api';
import { CONTROL_GROUP_BASELINE } from '@/lib/control-group-baseline';
import { fetchComparison } from '../compare-fetch';
import type { CompareSeries, RelatedTestRun } from '../../types';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = authenticatedFetch as jest.Mock;

const series = (over: Partial<CompareSeries>) => ({
  id: 's', dashboardId: 'd', dashboardLabel: 'Perf', panelId: 1, panelTitle: 'P', metricName: 'm', source: 'grafana', ...over,
}) as CompareSeries;
const run = { test_run_id: 'r9', systems_under_test: { name: 'shop' } } as never;
const other = { test_run_id: 'r1' } as RelatedTestRun;
const controlGroup = { test_run_id: CONTROL_GROUP_BASELINE, control_group: { test_runs: ['r1'] } } as unknown as RelatedTestRun;

it.each([
  ['All aggregated', '/aggregated-metric-statistic', other, series({ panelId: 105, isAggregated: true })],
  ['per-URL', '/url-metric-statistics', other, series({ panelId: 210 })],
  ['control-group', '/control-group-statistics', controlGroup, series({})],
])('reports %s values that could not be read, and reads them again next time', async (_name, path, baseline, s) => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  let broken = true;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    broken && url.includes(path) ? { ok: false, status: 500 } : { ok: true, status: 200, json: async () => [] });
  const onError = jest.fn();
  const cache = new Map();
  expect(await fetchComparison(run, baseline, [s], { cache, onError })).toEqual([]);
  expect(onError).toHaveBeenCalledTimes(1);
  broken = false;
  expect((await fetchComparison(run, baseline, [s], { cache, onError })).length).toBeGreaterThan(0);
  expect(onError).toHaveBeenCalledTimes(1);
});
