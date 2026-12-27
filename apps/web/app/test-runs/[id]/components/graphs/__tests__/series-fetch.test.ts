import { authenticatedFetch } from '@/lib/api';
import { fetchSeriesBatch } from '../utils/series-fetch';
import type { SeriesConfig } from '../types';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = authenticatedFetch as jest.Mock;

const series = (metricName: string, panelId = 1): SeriesConfig => ({
  id: `${panelId}:${metricName}`, dashboardId: 'd', dashboardLabel: 'D', panelId, panelTitle: 'P', metricName, source: 'grafana',
});
const ok = (...names: string[]) => ({
  ok: true, status: 200, json: async () => names.map((metric_name) => ({ metric_name, time: '2026-01-01T00:00:00Z', value: 1 })),
});
const query = (call = 0) => new URLSearchParams(String(fetchMock.mock.calls[call]![0]).split('?')[1]);

beforeEach(() => {
  fetchMock.mockReset();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('fetchSeriesBatch', () => {
  it('reads a miniature by name and budget, once per panel, with no second read for an empty series', async () => {
    fetchMock.mockResolvedValue(ok('a'));
    const got = await fetchSeriesBatch('run', [series('a'), series('b')], null, { pointsPerSeries: 100 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(query().getAll('metricName')).toEqual(['a', 'b']);
    expect(query().get('maxPoints')).toBe('200');
    expect(got.map(([id, p]) => [id, p.length])).toEqual([['1:a', 1], ['1:b', 0]]);
  });

  it('sends neither parameter for a full graph', async () => {
    fetchMock.mockResolvedValue(ok('a'));
    await fetchSeriesBatch('run', [series('a')], null);
    expect(query().has('metricName') || query().has('maxPoints')).toBe(false);
  });

  it('reads the whole panel past the name limit the API accepts', async () => {
    fetchMock.mockResolvedValue(ok('m0'));
    await fetchSeriesBatch('run', Array.from({ length: 51 }, (_, i) => series(`m${i}`)), null, { pointsPerSeries: 100 });
    expect(query().has('metricName')).toBe(false);
  });

  it('reads the whole panel when the names together are too long for an address', async () => {
    fetchMock.mockResolvedValue(ok('m0'));
    const long = Array.from({ length: 40 }, (_, i) => series(`${'x'.repeat(250)}${i}`));
    await fetchSeriesBatch('run', long, null, { pointsPerSeries: 100 });
    expect(query().has('metricName') || query().has('maxPoints')).toBe(false);
  });

  it('reports a run-wide aggregate that could not be read', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, statusText: 'down' });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const onPanelError = jest.fn();
    const got = await fetchSeriesBatch('run', [series('All aggregated — RT', 105)], null, { onPanelError });
    expect(onPanelError).toHaveBeenCalledTimes(1);
    expect(got[0]![1]).toEqual([]);
  });

  it('shares a cached answer, and forgets a failed one', async () => {
    const cache = new Map();
    fetchMock.mockResolvedValue(ok('a'));
    const read = (onPanelError?: () => void) =>
      fetchSeriesBatch('run', [series('a')], null, { pointsPerSeries: 100, cache, onPanelError });
    await read();
    await read();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    cache.clear();
    fetchMock.mockResolvedValue({ ok: false, status: 500, statusText: 'down' });
    const failed = jest.fn();
    await read(failed);
    expect(failed).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValue(ok('a'));
    expect((await read())[0]![1]).toHaveLength(1);
  });

  it('takes a 404 as "no data", not as a failure', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404, statusText: 'none' });
    const failed = jest.fn();
    expect((await fetchSeriesBatch('run', [series('a')], null, { onPanelError: failed }))[0]![1]).toEqual([]);
    expect(failed).not.toHaveBeenCalled();
  });

  it('keeps at most 6 requests in flight across separate calls', async () => {
    let now = 0;
    let most = 0;
    fetchMock.mockImplementation(async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 1));
      now--;
      return ok('a');
    });
    await Promise.all(Array.from({ length: 20 }, (_, i) => fetchSeriesBatch('run', [series('a', i)], null)));
    expect(fetchMock).toHaveBeenCalledTimes(20);
    expect(most).toBe(6);
  });
});
