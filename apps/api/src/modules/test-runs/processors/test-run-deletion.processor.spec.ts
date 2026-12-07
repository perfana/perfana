/**
 * Value: protects=retrying a failed test-run deletion actually runs a new job;
 * fails_when=a failed `delete-tr-{id}` job is left holding its key, so BullMQ's add returns
 * it without running anything and the row reads `queued` forever; why_new=no spec covered
 * addJob; seam=the Queue is a hand-built fake; no_claim=does not start Redis or a Worker.
 */
import { TestRunDeletionProcessor } from './test-run-deletion.processor';

function processorWithQueue(existing: { isFailed: () => Promise<boolean>; remove: jest.Mock } | undefined) {
  const queue = {
    getJob: jest.fn().mockResolvedValue(existing),
    add: jest.fn().mockImplementation((_name, _data, opts) => Promise.resolve({ id: opts.jobId })),
  };
  const processor = new TestRunDeletionProcessor({} as any, {} as any, {} as any);
  Object.assign(processor as any, { queue, worker: {}, isRedisAvailable: true });
  return { processor, queue };
}

const ctx = { userId: 'user-1', roles: ['user'] };

describe('TestRunDeletionProcessor.addJob', () => {
  it('removes a failed job holding the key before queueing the retry', async () => {
    const failed = { isFailed: jest.fn().mockResolvedValue(true), remove: jest.fn() };
    const { processor, queue } = processorWithQueue(failed);

    await expect(processor.addJob('r1', ctx)).resolves.toBe('delete-tr-r1');

    expect(queue.getJob).toHaveBeenCalledWith('delete-tr-r1');
    expect(failed.remove).toHaveBeenCalled();
    expect(failed.remove.mock.invocationCallOrder[0]).toBeLessThan(
      queue.add.mock.invocationCallOrder[0],
    );
  });

  it('leaves a job that is still in flight alone', async () => {
    const active = { isFailed: jest.fn().mockResolvedValue(false), remove: jest.fn() };
    const { processor, queue } = processorWithQueue(active);

    await processor.addJob('r1', ctx);

    expect(active.remove).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalled();
  });

  it('queues normally when no job holds the key', async () => {
    const { processor, queue } = processorWithQueue(undefined);

    await processor.addJob('r1', ctx);

    expect(queue.add).toHaveBeenCalledWith(
      'delete-test-run',
      expect.objectContaining({ id: 'r1', userId: 'user-1' }),
      { jobId: 'delete-tr-r1' },
    );
  });
});
