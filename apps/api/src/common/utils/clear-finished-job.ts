import type { Queue } from 'bullmq';

/**
 * Remove a finished job that still holds `jobId`, so the next `queue.add` with that id runs.
 *
 * The deletion queues dedupe on `delete-<kind>-<id>`, and BullMQ's add script returns the
 * existing job without running anything while that key exists. A retained completed job
 * (`removeOnComplete: 100`) therefore swallowed every later delete of the same id — reachable
 * because a SUT import keeps ids, so a deleted system, run or dashboard that is imported again
 * stayed `queued` forever. A failed job left by an older deploy does the same. A job in any
 * other state is a delete in flight: keep it, that is the dedupe working.
 */
export async function clearFinishedJob(queue: Queue, jobId: string): Promise<void> {
  const existing = await queue.getJob(jobId);
  if (!existing) return;
  const state = await existing.getState();
  if (state === 'completed' || state === 'failed') {
    await existing.remove();
  }
}
