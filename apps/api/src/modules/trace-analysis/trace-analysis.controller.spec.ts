import { NotFoundException } from '@nestjs/common';
import { TraceAnalysisController } from './trace-analysis.controller';

/**
 * POST /trace-analysis/compare took no user context and resolved the tracing
 * instance unscoped, so any authenticated user could make the server query another
 * organization's Tempo. The controller must check the instance first and must not
 * reach the analysis on a refusal.
 */
describe('TraceAnalysisController.compareTraces', () => {
  const ctx = { userId: 'user-1', roles: ['user'] } as never;
  const dto = { tracingInstanceId: 'ti-other', currentTestRunId: 'a', baselineTestRunId: 'b' } as never;

  const build = (assert: jest.Mock) => {
    const analysis = { compareTraces: jest.fn().mockResolvedValue({ ok: true }) };
    const tempo = { assertTracingInstanceAccess: assert };
    return { controller: new TraceAnalysisController(analysis as never, tempo as never), analysis };
  };

  it('answers 404 for another organization instance and runs no analysis', async () => {
    const { controller, analysis } = build(jest.fn().mockRejectedValue(new NotFoundException()));
    await expect(controller.compareTraces(dto, ctx)).rejects.toBeInstanceOf(NotFoundException);
    expect(analysis.compareTraces).not.toHaveBeenCalled();
  });

  it('checks the instance as the caller before comparing', async () => {
    const assert = jest.fn().mockResolvedValue(undefined);
    const { controller, analysis } = build(assert);
    await expect(controller.compareTraces(dto, ctx)).resolves.toEqual({ ok: true });
    expect(assert).toHaveBeenCalledWith('ti-other', 'user-1', ['user']);
    expect(analysis.compareTraces).toHaveBeenCalledWith(dto);
  });
});
