import { renderHook, act } from '@testing-library/react';
import { authenticatedFetch } from '@/lib/api';
import { useConfigurationStatus } from '../useConfigurationStatus';
import type { TestRun } from '@/types/test-runs';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
const mockFetch = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;

const ok = (body: unknown) => ({ ok: true, json: async () => body }) as unknown as Response;

const testRun = {
  system_under_test_id: 'sys-1',
  test_environment: 'acc & test',
  workload: 'load#1',
} as unknown as TestRun;

function respond(mappings: unknown[]) {
  mockFetch.mockImplementation(async (url: string) => {
    if (url.startsWith('/tracing-services')) return ok([]);
    if (url === '/dynatrace') return ok([{ id: 'c1' }]);
    if (url.startsWith('/dynatrace/entities/mappings')) return ok(mappings);
    return ok([]);
  });
}

describe('useConfigurationStatus — Dynatrace', () => {
  beforeEach(() => mockFetch.mockReset());

  it('does not enable "View in Dynatrace" for a workload mapped to hosts only', async () => {
    respond([{ entityType: 'HOST' }]);
    const { result } = renderHook(() => useConfigurationStatus());
    await act(() => result.current.checkConfigurationStatus(testRun));
    expect(result.current.configurationStatus.hasDynatrace).toBe(false);
  });

  it('enables it when a service is mapped', async () => {
    respond([{ entityType: 'HOST' }, { entityType: 'SERVICE' }]);
    const { result } = renderHook(() => useConfigurationStatus());
    await act(() => result.current.checkConfigurationStatus(testRun));
    expect(result.current.configurationStatus.hasDynatrace).toBe(true);
  });

  it('asks for the same encoded workload scope as the card', async () => {
    respond([]);
    const { result } = renderHook(() => useConfigurationStatus());
    await act(() => result.current.checkConfigurationStatus(testRun));
    const call = mockFetch.mock.calls.find(([url]) => String(url).startsWith('/dynatrace/entities/mappings'));
    expect(call).toBeDefined();
    const params = new URLSearchParams(String(call![0]).split('?')[1]);
    expect(params.get('systemId')).toBe('sys-1');
    expect(params.get('environment')).toBe('acc & test');
    expect(params.get('workload')).toBe('load#1');
  });
});
