import { renderHook, act, waitFor } from '@testing-library/react';
import { useDynatraceQueries } from '../useDynatraceQueries';

jest.mock('@/lib/dynatrace', () => ({
  fetchDynatraceQueries: jest.fn().mockResolvedValue([]),
  fetchDynatraceQueryById: jest.fn(),
  createDynatraceQuery: jest.fn().mockResolvedValue({ id: 'q' }),
  updateDynatraceQuery: jest.fn(),
  deleteDynatraceQuery: jest.fn(),
}));

const { createDynatraceQuery } = jest.requireMock('@/lib/dynatrace');

// The artificial dashboard id is derived by the server from (system, env, workload, label).
// A client-minted one put queries under one label on different dashboards.
describe('useDynatraceQueries never mints an applicationDashboardId', () => {
  beforeEach(() => createDynatraceQuery.mockClear());

  function setup() {
    return renderHook(() =>
      useDynatraceQueries({
        systemId: 'sut-1',
        systemName: 'Shop',
        selectedEnvironment: 'acc',
        selectedWorkload: 'load',
      }),
    );
  }

  it('imports every tile of a dashboard without an id, under one label', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.handleImportQueries(
        [
          { title: 'CPU', query: 'builtin:host.cpu.usage' },
          { title: 'Memory', query: 'builtin:host.mem.usage' },
        ],
        {},
        'Hosts',
        'percent',
        'cfg-1',
      );
    });

    expect(createDynatraceQuery).toHaveBeenCalledTimes(2);
    for (const [dto] of createDynatraceQuery.mock.calls) {
      expect(dto).not.toHaveProperty('applicationDashboardId');
      expect(dto).toMatchObject({
        dashboardLabel: 'Hosts',
        systemUnderTestId: 'sut-1',
        testEnvironment: 'acc',
        workload: 'load',
      });
    }
  });
});
