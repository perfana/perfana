// Value: protects=the Ignore toggle saves under the test run's own system/environment/workload
// when the page URL carries none of them (a run opened from a plain link), and the card stays
// neutral without a baseline; fails_when=the hook reads only useSearchParams and returns early;
// seam=the fetch is mocked at @/lib/api; no_claim=the comparison rules.
import { act, renderHook, waitFor } from '@testing-library/react';
import { useConfigComparison } from '../useConfigComparison';
import { authenticatedFetch } from '@/lib/api';
import { NO_BASELINE_ACCENT } from '../../utils/comparison-formatters';

jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('') }));
jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));

const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body } as Response);

const testRun = {
  id: 'r',
  created_at: '2026-02-01T00:00:00Z',
  systems_under_test: { name: 'Shop & Co' },
  test_environment: 'acc',
  workload: 'load',
} as never;

beforeEach(() => {
  (authenticatedFetch as jest.Mock).mockReset();
  (authenticatedFetch as jest.Mock).mockImplementation((url: string, init?: RequestInit) => {
    const path = url.split('?')[0];
    if (path === '/test-runs/run/configs') return ok([{ key: 'heap', value: '1g', tags: [] }]);
    if (path === '/test-runs/run/related') return ok([]);
    if (path === '/test-runs/expected-config-changes') return ok(init?.method === 'POST' ? {} : []);
    throw new Error(`unexpected ${url}`);
  });
});

it('saves an ignore rule under the run’s scope with no URL params', async () => {
  const showToast = jest.fn();
  const { result } = renderHook(() => useConfigComparison({ testRun, testRunId: 'run', configExpanded: true, showToast }));
  await waitFor(() => expect(result.current.comparisonReady).toBe(true));

  await act(async () => { await result.current.toggleExpectedConfigChange('heap', false); });

  const post = (authenticatedFetch as jest.Mock).mock.calls.find(([, init]) => init?.method === 'POST');
  expect(post).toBeDefined();
  expect(JSON.parse(post![1].body)).toMatchObject({ system: 'Shop & Co', environment: 'acc', workload: 'load', configKey: 'heap' });
  expect(showToast).toHaveBeenCalledWith(expect.stringContaining('is now ignored'));

  const configsCall = (authenticatedFetch as jest.Mock).mock.calls.find(([u]) => u.startsWith('/test-runs/run/configs'));
  expect(configsCall![0]).toBe('/test-runs/run/configs?system=Shop+%26+Co&environment=acc&workload=load');
});

it('stays neutral without a baseline run', async () => {
  const { result } = renderHook(() => useConfigComparison({ testRun, testRunId: 'run', configExpanded: true, showToast: jest.fn() }));
  await waitFor(() => expect(result.current.comparisonReady).toBe(true));
  expect(result.current.configComparisons.every(c => c.status === 'new')).toBe(true);
  expect(result.current.hasBaseline).toBe(false);
  expect(result.current.accentColor).toBe(NO_BASELINE_ACCENT);
});
