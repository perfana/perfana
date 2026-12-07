import { renderHook, act } from '@testing-library/react';
import { useDashboardManagement } from '../useDashboardManagement';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
import { authenticatedFetch } from '@/lib/api';

const mockFetch = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;
const res = (body: unknown, status = 200): Response =>
  ({ ok: status < 400, status, statusText: '', json: () => Promise.resolve(body) }) as unknown as Response;

describe('useDashboardManagement — error reporting', () => {
  beforeEach(() => jest.clearAllMocks());

  it('explains an empty picker when the organization has no Grafana instance', async () => {
    mockFetch.mockResolvedValueOnce(res([]));
    const { result } = renderHook(() => useDashboardManagement());
    await act(async () => {
      await result.current.handleAddDashboard('org-1');
    });
    expect(result.current.addDashboardOpen).toBe(true);
    expect(result.current.availableDashboardsNotice).toMatch(/No Grafana instance is configured/);
  });

  it('names an instance whose dashboards failed to load, keeping the others', async () => {
    mockFetch
      .mockResolvedValueOnce(res([{ id: 'i1', label: 'Prod' }, { id: 'i2', label: 'Dev' }]))
      .mockResolvedValueOnce(res([{ id: 'gd', uid: 'jvm', name: 'JVM' }]))
      .mockResolvedValueOnce(res({}, 500));
    const { result } = renderHook(() => useDashboardManagement());
    await act(async () => {
      await result.current.handleAddDashboard('org-1');
    });
    expect(result.current.availableGrafanaDashboards).toHaveLength(1);
    expect(result.current.availableDashboardsNotice).toMatch(/Dev \(HTTP 500\)/);
  });

  it('reports a failed instance list instead of an unexplained empty dropdown', async () => {
    mockFetch.mockResolvedValueOnce(res({ message: 'Forbidden resource' }, 403));
    const { result } = renderHook(() => useDashboardManagement());
    await act(async () => {
      await result.current.handleAddDashboard('org-1');
    });
    expect(result.current.availableDashboardsNotice).toBe('Forbidden resource');
  });

  it('rejects an add with the API reason (a duplicate label is a 409)', async () => {
    mockFetch
      .mockResolvedValueOnce(res([{ id: 'i1', label: 'Prod' }]))
      .mockResolvedValueOnce(res([{ id: 'gd', uid: 'jvm', name: 'JVM', grafana_instance_id: 'i1' }]));
    const { result } = renderHook(() => useDashboardManagement());
    await act(async () => {
      await result.current.handleAddDashboard('org-1');
    });

    mockFetch.mockResolvedValueOnce(res({ message: 'Same label already configured' }, 409));
    await expect(
      act(() => result.current.handleSubmitDashboard('gd', 'JVM - acc', [], 'sut', 'acc')),
    ).rejects.toThrow('Same label already configured');
    expect(result.current.addDashboardOpen).toBe(true);
  });

  it('rejects a batch delete with the API reason', async () => {
    mockFetch.mockResolvedValueOnce(res({ message: 'Deletion queue unavailable' }, 503));
    const { result } = renderHook(() => useDashboardManagement());
    await expect(
      act(() => result.current.handleBatchDeleteDashboards(['a'], false, 'sut', 'acc')),
    ).rejects.toThrow('Deletion queue unavailable');
  });
});
