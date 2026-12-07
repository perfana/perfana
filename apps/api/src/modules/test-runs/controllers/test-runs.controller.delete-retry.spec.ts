/**
 * Value: protects=DELETE /test-runs/:id and POST /test-runs/bulk-delete re-queueing a run whose
 * deletion failed; fails_when=either route treats `failed` as in flight again, which strands the
 * run (its page says "you can retry", and retrying answers "already queued" for good);
 * why_new=neither route had a spec for its deletion-status guard; seam=processor mocked;
 * no_claim=does not cover the BullMQ job lifecycle (see test-run-deletion.processor.spec.ts).
 */
import { TestRunsController, isDeletionInFlight } from './test-runs.controller';

describe('TestRunsController deletion retry', () => {
  const ctx = { userId: 'user-1', roles: ['user'], organizationId: 'org-1', teamId: undefined } as any;

  function setup(rows: Array<{ id: string; deletionStatus: string | null }>) {
    // The routes authorize through assertCanDeleteTestRuns, which returns the rows it checked.
    const svc = { assertCanDeleteTestRuns: jest.fn().mockResolvedValue(rows) };
    const processor = {
      isAvailable: jest.fn().mockReturnValue(true),
      markQueued: jest.fn().mockResolvedValue(undefined),
      addJob: jest.fn().mockResolvedValue('job'),
      addBulkJobs: jest.fn().mockResolvedValue([]),
      processSync: jest.fn(),
    };
    const controller = new TestRunsController(svc as any, processor as any);
    return { controller, processor };
  }

  it('classifies only queued and deleting as in flight', () => {
    expect(isDeletionInFlight('queued')).toBe(true);
    expect(isDeletionInFlight('deleting')).toBe(true);
    expect(isDeletionInFlight('failed')).toBe(false);
    expect(isDeletionInFlight(null)).toBe(false);
    expect(isDeletionInFlight(undefined)).toBe(false);
  });

  describe('DELETE /test-runs/:id', () => {
    it('re-queues a run whose previous deletion failed', async () => {
      const { controller, processor } = setup([{ id: 'r1', deletionStatus: 'failed' }]);

      const result = await controller.deleteTestRun('r1', ctx);

      expect(processor.markQueued).toHaveBeenCalledWith(['r1']);
      expect(processor.addJob).toHaveBeenCalledWith('r1', expect.objectContaining({ userId: 'user-1' }));
      expect(result).toEqual({ message: 'Test run deletion queued', status: 'queued' });
    });

    it.each(['queued', 'deleting'])('does not queue again while a delete is %s', async (status) => {
      const { controller, processor } = setup([{ id: 'r1', deletionStatus: status }]);

      const result = await controller.deleteTestRun('r1', ctx);

      expect(processor.markQueued).not.toHaveBeenCalled();
      expect(processor.addJob).not.toHaveBeenCalled();
      expect(result).toEqual({ message: 'Test run is already queued for deletion', status });
    });
  });

  describe('POST /test-runs/bulk-delete', () => {
    it('queues failed runs and skips only those in flight', async () => {
      const { controller, processor } = setup([
        { id: 'failed-1', deletionStatus: 'failed' },
        { id: 'queued-1', deletionStatus: 'queued' },
        { id: 'deleting-1', deletionStatus: 'deleting' },
        { id: 'fresh-1', deletionStatus: null },
      ]);

      const result = await controller.bulkDelete(
        { ids: ['failed-1', 'queued-1', 'deleting-1', 'fresh-1'] } as any,
        ctx,
      );

      expect(processor.markQueued).toHaveBeenCalledWith(['failed-1', 'fresh-1']);
      expect(processor.addBulkJobs).toHaveBeenCalledWith(['failed-1', 'fresh-1'], expect.any(Object));
      expect(result).toEqual(
        expect.objectContaining({ queued: 2, skipped: ['queued-1', 'deleting-1'] }),
      );
    });
  });
});
