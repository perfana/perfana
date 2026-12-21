/**
 * Value: protects=DELETE /test-runs/:id and POST /test-runs/bulk-delete authorization order;
 * fails_when=a delete is marked `queued` or handed to BullMQ before test-run:delete is checked,
 * so a refused caller gets a 202 and the row reads queued, then failed; why_new=the check used
 * to run only inside the job, after markQueued; seam=TestRunsService.assertCanDeleteTestRuns;
 * no_claim=the capability rules themselves are pinned in test-runs-mutation.service.spec.ts.
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { TestRunsController } from './test-runs.controller';

describe('TestRunsController delete authorization', () => {
  const ctx = { userId: 'user-1', roles: ['user'], organizationId: undefined, teamId: undefined } as any;

  const makeProcessor = () => ({
    markQueued: jest.fn().mockResolvedValue(undefined),
    isAvailable: jest.fn().mockReturnValue(true),
    addJob: jest.fn().mockResolvedValue('job-1'),
    addBulkJobs: jest.fn().mockResolvedValue(['job-1']),
    processSync: jest.fn(),
  });

  describe.each([
    ['403 without test-run:delete', new ForbiddenException('Only an organization admin can delete this test run')],
    ['404 for a run the caller cannot see', new NotFoundException('Test run not found: uuid-1')],
  ])('refused with %s', (_label, refusal) => {
    it('DELETE /test-runs/:id leaves deletion_status alone and queues nothing', async () => {
      const svc = { assertCanDeleteTestRuns: jest.fn().mockRejectedValue(refusal) };
      const processor = makeProcessor();
      const controller = new TestRunsController(svc as any, processor as any);

      await expect(controller.deleteTestRun('uuid-1', ctx)).rejects.toBe(refusal);

      expect(svc.assertCanDeleteTestRuns).toHaveBeenCalledWith(['uuid-1'], 'user-1', ['user']);
      expect(processor.markQueued).not.toHaveBeenCalled();
      expect(processor.addJob).not.toHaveBeenCalled();
      expect(processor.processSync).not.toHaveBeenCalled();
    });

    it('POST /test-runs/bulk-delete leaves every deletion_status alone and queues nothing', async () => {
      const svc = { assertCanDeleteTestRuns: jest.fn().mockRejectedValue(refusal) };
      const processor = makeProcessor();
      const controller = new TestRunsController(svc as any, processor as any);

      await expect(controller.bulkDelete({ ids: ['uuid-1', 'uuid-2'] } as any, ctx)).rejects.toBe(refusal);

      expect(svc.assertCanDeleteTestRuns).toHaveBeenCalledWith(['uuid-1', 'uuid-2'], 'user-1', ['user']);
      expect(processor.markQueued).not.toHaveBeenCalled();
      expect(processor.addBulkJobs).not.toHaveBeenCalled();
      expect(processor.processSync).not.toHaveBeenCalled();
    });
  });

  it('queues an authorized delete after the check', async () => {
    const order: string[] = [];
    const svc = {
      assertCanDeleteTestRuns: jest.fn().mockImplementation(async () => {
        order.push('check');
        return [{ id: 'uuid-1', deletionStatus: null }];
      }),
    };
    const processor = makeProcessor();
    processor.markQueued.mockImplementation(async () => {
      order.push('markQueued');
    });
    const controller = new TestRunsController(svc as any, processor as any);

    await expect(controller.deleteTestRun('uuid-1', ctx)).resolves.toEqual({
      message: 'Test run deletion queued',
      status: 'queued',
    });
    expect(order).toEqual(['check', 'markQueued']);
  });

  it('bulk-delete skips runs already queued, using the statuses the check returned', async () => {
    const svc = {
      assertCanDeleteTestRuns: jest.fn().mockResolvedValue([
        { id: 'uuid-1', deletionStatus: null },
        { id: 'uuid-2', deletionStatus: 'queued' },
      ]),
    };
    const processor = makeProcessor();
    const controller = new TestRunsController(svc as any, processor as any);

    await controller.bulkDelete({ ids: ['uuid-1', 'uuid-2'] } as any, ctx);

    expect(processor.markQueued).toHaveBeenCalledWith(['uuid-1']);
  });
});
