import { NotFoundException } from '@nestjs/common';
import { TempoController } from './tempo.controller';

/**
 * The /tempo routes took the user context and discarded it, so any authenticated user
 * could have the server search, fetch from or probe another organization's Tempo.
 * Each route must check the instance as the caller before touching it.
 */
describe('TempoController instance access', () => {
  const ctx = { userId: 'user-1', roles: ['user'] } as never;
  const build = () => {
    const tempo = {
      assertTracingInstanceAccess: jest.fn().mockRejectedValue(new NotFoundException()),
      searchTraces: jest.fn(),
      getTraceDetails: jest.fn(),
      healthCheck: jest.fn(),
    };
    return { controller: new TempoController(tempo as never), tempo };
  };

  it.each([
    ['search', (c: TempoController) => c.searchTraces({ tracingInstanceId: 'ti-other' } as never, ctx), 'searchTraces'],
    ['trace', (c: TempoController) => c.getTraceDetails('t1', { tracingInstanceId: 'ti-other' } as never, ctx), 'getTraceDetails'],
    ['health', (c: TempoController) => c.healthCheck({ tracingInstanceId: 'ti-other' } as never, ctx), 'healthCheck'],
  ] as const)('%s answers 404 for another organization instance and never queries it', async (_n, call, method) => {
    const { controller, tempo } = build();
    await expect(call(controller)).rejects.toBeInstanceOf(NotFoundException);
    expect(tempo.assertTracingInstanceAccess).toHaveBeenCalledWith('ti-other', 'user-1', ['user']);
    expect(tempo[method]).not.toHaveBeenCalled();
  });
});
