// Value: protects=the Compare card learns each panel's direction from its compare config, once per
// panel; fails_when=it asks per series, sends a synthetic dashboard id to the API, or turns a 404 /
// failed request into a direction instead of "unknown"; why_new=the lookup is new; seam=the API
// client is mocked at its module; no_claim=the API's config resolution.
import { authenticatedFetch } from '@/lib/api';
import { directionKeyOf, fetchPanelDirections } from '../compare-direction';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = authenticatedFetch as jest.Mock;

const D1 = '11111111-1111-1111-1111-111111111111';
const D2 = '22222222-2222-2222-2222-222222222222';
const scope = { systemUnderTestId: 'sut', testEnvironment: 'acc', workload: 'load' };
const ok = (configData: unknown) => ({ ok: true, json: async () => ({ configData }) });

beforeEach(() => fetchMock.mockReset());

it('asks once per panel and reads metricClassification.higherIsBetter', async () => {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('panelId=1')) return ok({ metricClassification: { higherIsBetter: true } });
    if (url.includes('panelId=2')) return ok({ metricClassification: { higherIsBetter: false } });
    return { ok: false, status: 404, json: async () => ({}) };
  });
  const out = await fetchPanelDirections(scope, [
    { dashboardId: D1, panelId: 1 }, { dashboardId: D1, panelId: 1 },
    { dashboardId: D1, panelId: 2 }, { dashboardId: D2, panelId: 3 },
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[0]![0]).toContain('/test-runs/ds-compare-config?systemUnderTestId=sut&testEnvironment=acc&workload=load');
  expect(out.get(directionKeyOf(D1, 1))).toBe(true);
  expect(out.get(directionKeyOf(D1, 2))).toBe(false);
  expect(out.get(directionKeyOf(D2, 3))).toBeNull();
});

it('maps a synthetic dashboard id, a thrown request and a missing scope to unknown', async () => {
  fetchMock.mockRejectedValue(new Error('network'));
  const out = await fetchPanelDirections(scope, [{ dashboardId: 'dynatrace-0', panelId: 1 }, { dashboardId: D1, panelId: 9 }]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(out.get(directionKeyOf('dynatrace-0', 1))).toBeNull();
  expect(out.get(directionKeyOf(D1, 9))).toBeNull();

  fetchMock.mockClear();
  const none = await fetchPanelDirections({ systemUnderTestId: 'sut', testEnvironment: 'acc', workload: undefined }, [{ dashboardId: D1, panelId: 1 }]);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(none.get(directionKeyOf(D1, 1))).toBeNull();
});
