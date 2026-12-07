/**
 * Coverage for the third data-collection branch of the orchestrate-reevaluate-batch
 * worker: `recalculateStatistics`.
 *
 * The two pre-existing branches (`refreshMode === 'missing-data'` and `'force'`) both
 * FETCH first and then run StatisticsPipeline only when the fetch returned new rows.
 * Neither covers the case this branch exists for: the DATA is unchanged but the
 * ANALYSIS WINDOW moved, because a user edited test_runs.ramp_up / ramp_down (the
 * "apply to all test runs of this workload" checkbox). The offsets change nothing
 * anyone can see until StatisticsPipeline rebakes ds_metrics.ramp_up and rewrites
 * ds_metric_statistics, so without this branch the checks and ADAPT stages that follow
 * evaluate the PREVIOUS window and the edit silently does nothing.
 *
 * Three properties are load-bearing and asserted here:
 *   1. it enqueues statistics-calculation and waits for it,
 *   2. it is NOT gated on testRunsWithNewData the way the fetch branches are —
 *      nothing was fetched, and there is still work to do,
 *   3. it fires only in the absence of a refreshMode, so it can never double-run
 *      statistics alongside a fetch branch that already schedules it.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Queue, QueueEvents } from 'bullmq';
import IORedis from 'ioredis';

vi.mock('ioredis');
vi.mock('bullmq');

vi.mock('../../../config/environment.js', () => {
  const mod = {
    getConfig: vi.fn(() => ({
      REDIS_HOST: 'localhost',
      REDIS_PORT: 6379,
      REDIS_PASSWORD: '',
      REDIS_DB: 0,
    })),
    redisTarget: vi.fn(() => {
      // Mirrors the real redisTarget() over whatever getConfig is stubbed to return.
      const c = (mod as { getConfig: () => Record<string, unknown> }).getConfig();
      return { host: c.REDIS_HOST, port: c.REDIS_PORT, username: c.REDIS_USERNAME, password: c.REDIS_PASSWORD || undefined, db: c.REDIS_DB };
    }),
  };
  return mod;
});

vi.mock('../../../lib/utils/logger.js', () => ({
  getLogger: vi.fn(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
  })),
}));

const findOne = vi.fn();
const getAllCollectionStatuses = vi.fn().mockResolvedValue([]);
const deletePerfTestMetricsForRun = vi.fn().mockResolvedValue({ deleted: 0, restored: 0 });
vi.mock('../../../common/database-accessor.js', () => ({
  getDatabaseService: vi.fn(() => ({
    testRunRepo: { findOne },
    getAllCollectionStatuses,
    getRunMetricsSourceTypes: vi.fn().mockResolvedValue(['performance_test']),
    deletePerfTestMetricsForRun,
    decompressChunksForRange: vi.fn().mockResolvedValue(undefined),
    resetCollectionStatus: vi.fn().mockResolvedValue(undefined),
    // #563: the force-refetch stage puts back whatever it decompressed before it reports done.
    recompressTouchedChunks: vi.fn().mockResolvedValue(undefined),
  })),
}));

const releaseRedis = vi.fn();
vi.mock('../../../config/redis-pool.js', () => ({
  getRedisPool: vi.fn(() => ({
    acquire: vi.fn().mockResolvedValue({}),
    release: releaseRedis,
  })),
}));

const acquireLock = vi.fn().mockResolvedValue({ acquired: true });
vi.mock('../../../services/JobLockService.js', () => ({
  JobLockService: vi.fn(() => ({
    acquireLock,
    releaseLock: vi.fn().mockResolvedValue(undefined),
    startLockRenewal: vi.fn(() => vi.fn()),
  })),
}));

const startStage = vi.fn().mockResolvedValue(undefined);
vi.mock('../../../services/ProgressReporter.js', () => ({
  ProgressReporter: vi.fn((_redis: unknown, _job: unknown, _info: unknown, _type: unknown, stages: string[]) => {
    declaredStages.push(...stages);
    return {
      startStage,
      completeStage: vi.fn().mockResolvedValue(undefined),
      updateStageProgress: vi.fn().mockResolvedValue(undefined),
      complete: vi.fn().mockResolvedValue(undefined),
      fail: vi.fn().mockResolvedValue(undefined),
      cleanup: vi.fn().mockResolvedValue(undefined),
    };
  }),
}));

// Never reached in these scenarios, but imported at module load.
vi.mock('../../../services/MetricCollectionGapService.js', () => ({
  MetricCollectionGapService: vi.fn(() => ({})),
}));
vi.mock('../../../pipelines/IncrementalMetricsPipeline.js', () => ({
  IncrementalMetricsPipeline: vi.fn(() => ({ execute: vi.fn() })),
}));
vi.mock('../../../pipelines/DynatracePipeline.js', () => ({
  DynatracePipeline: vi.fn(() => ({ execute: vi.fn() })),
}));
vi.mock('../../../pipelines/PanelsPipeline.js', () => ({
  PanelsPipeline: vi.fn(() => ({ execute: vi.fn() })),
}));
const sanityExecute = vi.fn().mockResolvedValue({ status: 'success' });
vi.mock('../../../pipelines/DataSanityCheckPipeline.js', () => ({
  DataSanityCheckPipeline: vi.fn(() => ({ execute: sanityExecute })),
}));

const declaredStages: string[] = [];

const { simpleOrchestrateReevaluateBatchWorker } = await import(
  '../../../workers/simple-orchestrate-reevaluate-batch.js'
);

/** Every job the orchestrator put on the analyze queue, in order. */
let enqueued: Array<{ name: string; data: unknown }>;

/**
 * Interleaved add/wait log, so a test can tell "enqueued three jobs" from "enqueued
 * three jobs one at a time, waiting for each". The chunking is only useful if it is
 * SEQUENTIAL: three concurrent ADAPT jobs contend for the same analytics pool and the
 * same compressed chunks, which is the cost the chunking exists to avoid.
 */
let timeline: Array<{ kind: 'add' | 'wait'; name?: string; id: string }>;

beforeEach(() => {
  vi.clearAllMocks();
  declaredStages.length = 0;
  enqueued = [];
  timeline = [];

  findOne.mockResolvedValue({
    testRunId: 'run-001',
    systemUnderTestId: 'sut-1',
    testEnvironment: 'acc',
    workload: 'loadTest',
  });
  acquireLock.mockResolvedValue({ acquired: true });
  getAllCollectionStatuses.mockResolvedValue([]);
  sanityExecute.mockResolvedValue({ status: 'success' });

  let seq = 0;
  vi.mocked(Queue).mockImplementation(
    () =>
      ({
        add: vi.fn(async (name: string, data: unknown) => {
          seq += 1;
          enqueued.push({ name, data });
          timeline.push({ kind: 'add', name, id: `job-${seq}` });
          return { id: `job-${seq}` };
        }),
        // waitForJobs resolves off the already-completed state check, so no event
        // plumbing is needed. getState is only reached from waitForJobs, which makes it
        // the honest marker for "the orchestrator waited on this job".
        getJob: vi.fn(async (id: string) => ({
          id,
          getState: vi.fn(async () => {
            timeline.push({ kind: 'wait', id });
            return 'completed';
          }),
        })),
        close: vi.fn().mockResolvedValue(undefined),
      }) as never
  );

  vi.mocked(QueueEvents).mockImplementation(
    () =>
      ({
        waitUntilReady: vi.fn().mockResolvedValue(undefined),
        on: vi.fn(),
        off: vi.fn(),
        close: vi.fn().mockResolvedValue(undefined),
      }) as never
  );

  vi.mocked(IORedis).mockImplementation(() => ({ on: vi.fn(), quit: vi.fn() }) as never);
});

const run = (data: Record<string, unknown>) =>
  simpleOrchestrateReevaluateBatchWorker()({ data, id: 'bull-job-1' });

describe('orchestrate-reevaluate-batch — recalculateStatistics branch', () => {
  it('enqueues statistics-calculation for the batch when no data collection is requested', async () => {
    const result = await run({
      testRunIds: ['run-001', 'run-002'],
      batchId: 'reeval-1',
      checks: false,
      adapt: false,
      recalculateStatistics: true,
    });

    expect(result.status).toBe('success');

    const statsJobs = enqueued.filter((job) => job.name === 'statistics-calculation');
    expect(statsJobs).toHaveLength(1);
    // The pipeline takes the whole batch in one job, not one job per run.
    expect(statsJobs[0]!.data).toEqual({ testRunIds: ['run-001', 'run-002'] });

    // Nothing was fetched: no collection job may be scheduled alongside it.
    const collectionNames = enqueued.map((job) => job.name);
    expect(collectionNames).not.toContain('metrics-collection');
    expect(collectionNames).not.toContain('dynatrace-collection');
    expect(collectionNames).not.toContain('panels-processing');
  });

  it('declares statistics-recalculation as a progress stage and starts it', async () => {
    await run({
      testRunIds: ['run-001'],
      batchId: 'reeval-2',
      checks: false,
      adapt: false,
      recalculateStatistics: true,
    });

    // The stage list drives the UI's percentage; omitting it strands the progress bar.
    expect(declaredStages).toContain('statistics-recalculation');
    expect(startStage).toHaveBeenCalledWith('statistics-recalculation');
  });

  it('runs statistics before checks and ADAPT, so both see the new window', async () => {
    await run({
      testRunIds: ['run-001'],
      batchId: 'reeval-3',
      checks: true,
      adapt: true,
      recalculateStatistics: true,
    });

    const names = enqueued.map((job) => job.name);
    const statsIndex = names.indexOf('statistics-calculation');
    const checksIndex = names.indexOf('checks-evaluation');

    expect(statsIndex).toBeGreaterThanOrEqual(0);
    expect(checksIndex).toBeGreaterThan(statsIndex);
    // ADAPT is downstream of both and must be last of the three.
    expect(names.lastIndexOf('adapt-analysis')).toBeGreaterThan(checksIndex);
  });

  it('does not recalculate statistics on a plain re-evaluate', async () => {
    await run({
      testRunIds: ['run-001'],
      batchId: 'reeval-4',
      checks: false,
      adapt: false,
    });

    expect(enqueued.map((job) => job.name)).not.toContain('statistics-calculation');
    expect(declaredStages).not.toContain('statistics-recalculation');
  });

  it('does not double-schedule statistics when a refreshMode branch already owns it', async () => {
    // refreshMode wins the if/else chain. Were the branch an independent `if`, a
    // force refresh asking for recalculation would run StatisticsPipeline twice.
    await run({
      testRunIds: ['run-001'],
      batchId: 'reeval-5',
      checks: false,
      adapt: false,
      refreshMode: 'force',
      recalculateStatistics: true,
    });

    expect(declaredStages.filter((stage) => stage === 'statistics-recalculation')).toHaveLength(1);
  });

  it('rejects when the statistics job fails, rather than evaluating the old window', async () => {
    vi.mocked(Queue).mockImplementation(
      () =>
        ({
          add: vi.fn(async (name: string, data: unknown) => {
            enqueued.push({ name, data });
            return { id: 'job-fail' };
          }),
          getJob: vi.fn(async (id: string) => ({
            id,
            getState: vi.fn().mockResolvedValue('failed'),
          })),
          close: vi.fn().mockResolvedValue(undefined),
        }) as never
    );

    // REJECT, not resolve with {status:'failed'}. simple-workers.ts does
    // `return await processor(job)`, so a returned failure RESOLVES the promise and
    // BullMQ records the job as COMPLETED — `attempts` never fires, nothing lands in the
    // failed set, and an operator has nothing to find. With chunking that is worse still:
    // a mid-chunk failure leaves the earlier chunks' statistics on the new window and the
    // rest on the old one, i.e. a half-applied batch reported as a success.
    await expect(
      run({
        testRunIds: ['run-001'],
        batchId: 'reeval-6',
        checks: false,
        adapt: false,
        recalculateStatistics: true,
      })
    ).rejects.toThrow(/jobs failed/);

    // The data sanity check must not have run past a failed statistics stage.
    expect(sanityExecute).not.toHaveBeenCalled();
  });

  it('rejects when the scope lock is refused, rather than resolving as a success', async () => {
    // `analyze.ts` takes this same sut:env:workload lock after every run of the workload
    // finishes, so a bulk analysis-window edit landing in that window is refused
    // routinely — this is not a rare path. Resolving here left test_runs.ramp_up written
    // while ds_metric_statistics was never recalculated and ADAPT never re-ran:
    // permanently, with a green job and a UI reporting success. Throwing lets BullMQ
    // retry (attempts: 2, 10s fixed backoff), which is usually enough for the blocking
    // job to finish.
    acquireLock.mockResolvedValue({
      acquired: false,
      blockingInfo: { existingJobId: 'analyze-77', reason: 'Another job is processing this scope' },
    });

    await expect(
      run({
        testRunIds: ['run-001'],
        batchId: 'reeval-7',
        checks: false,
        adapt: false,
        recalculateStatistics: true,
      })
    ).rejects.toThrow(/Job blocked/);

    // Refused before any work was scheduled: nothing may reach the analyze queue, or the
    // retry would double-run whatever slipped through.
    expect(enqueued).toEqual([]);
  });
});

/**
 * Chunking (REEVALUATE_CHUNK_SIZE, default 5).
 *
 * Both downstream pipelines do their work in ONE transaction over every id handed to
 * them, and both have a per-transaction ceiling that scales with the batch:
 *
 *  - AdaptPipeline runs on the 120s ANALYTICS_STATEMENT_TIMEOUT_MS cap at ~13s/run,
 *    so a workload-wide list is a guaranteed cancellation that rolls back ADAPT for
 *    the whole batch — including the run the user actually edited.
 *  - StatisticsPipeline.refreshRampUpFlags issues one UPDATE per run but they share a
 *    single transaction's max_tuples_decompressed_per_dml_transaction (100k), and an
 *    analysis-window edit makes every run's ramp_up flags stale at once.
 *
 * An "apply the analysis window to the whole workload" edit is what makes a batch of
 * this size reachable at all, so the two ship together.
 */
describe('orchestrate-reevaluate-batch — chunking', () => {
  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => `run-${String(i + 1).padStart(3, '0')}`);

  const chunkedIds = (name: string) =>
    enqueued
      .filter((job) => job.name === name)
      .map((job) => (job.data as { testRunIds: string[] }).testRunIds);

  it('splits 12 runs into ADAPT jobs of 5, 5 and 2', async () => {
    const testRunIds = ids(12);

    await run({ testRunIds, batchId: 'chunk-1', checks: false, adapt: true });

    const chunks = chunkedIds('adapt-analysis');
    expect(chunks.map((c) => c.length)).toEqual([5, 5, 2]);
  });

  it('covers every input id exactly once across the ADAPT chunks', async () => {
    const testRunIds = ids(12);

    await run({ testRunIds, batchId: 'chunk-2', checks: false, adapt: true });

    const flat = chunkedIds('adapt-analysis').flat();
    // No id dropped (it would silently keep the previous window's ADAPT verdict) and
    // none duplicated (a second pass would race the first over the same rows).
    expect(flat).toEqual(testRunIds);
    expect(new Set(flat).size).toBe(testRunIds.length);
  });

  it('waits for each ADAPT chunk before enqueuing the next', async () => {
    await run({ testRunIds: ids(12), batchId: 'chunk-3', checks: false, adapt: true });

    const adaptIds = new Set(
      timeline.filter((e) => e.kind === 'add' && e.name === 'adapt-analysis').map((e) => e.id),
    );
    const adaptTimeline = timeline
      .filter((e) => adaptIds.has(e.id))
      .map((e) => e.kind);

    // add, wait, add, wait, add, wait — never add, add, add.
    expect(adaptTimeline).toEqual(['add', 'wait', 'add', 'wait', 'add', 'wait']);
  });

  it('leaves a batch at the chunk size as a single ADAPT job', async () => {
    const testRunIds = ids(5);

    await run({ testRunIds, batchId: 'chunk-4', checks: false, adapt: true });

    expect(chunkedIds('adapt-analysis')).toEqual([testRunIds]);
  });

  it('splits the statistics recalculation the same way', async () => {
    const testRunIds = ids(12);

    await run({
      testRunIds,
      batchId: 'chunk-5',
      checks: false,
      adapt: false,
      recalculateStatistics: true,
    });

    const chunks = chunkedIds('statistics-calculation');
    expect(chunks.map((c) => c.length)).toEqual([5, 5, 2]);
    expect(chunks.flat()).toEqual(testRunIds);
  });

  it('waits for each statistics chunk before enqueuing the next', async () => {
    await run({
      testRunIds: ids(12),
      batchId: 'chunk-6',
      checks: false,
      adapt: false,
      recalculateStatistics: true,
    });

    const statsIds = new Set(
      timeline
        .filter((e) => e.kind === 'add' && e.name === 'statistics-calculation')
        .map((e) => e.id),
    );
    const statsTimeline = timeline.filter((e) => statsIds.has(e.id)).map((e) => e.kind);

    expect(statsTimeline).toEqual(['add', 'wait', 'add', 'wait', 'add', 'wait']);
  });
});

/**
 * refreshMode combined with recalculateStatistics.
 *
 * Both refresh branches gated their statistics stage on `testRunsWithNewData > 0`. A
 * force refresh that collects nothing new — every run's Grafana window has long
 * expired, which is exactly the age of run an analysis-window edit reaches back to —
 * then skipped statistics entirely while the stage list still advertised the stage and
 * the progress reporter marked it complete. The one input the user changed had no
 * effect, silently.
 *
 * The harness's test run has no startTime/endTime, so the force loop skips every run
 * and testRunsWithNewData lands on 0 — the exact condition under test.
 */
describe('orchestrate-reevaluate-batch — refreshMode + recalculateStatistics', () => {
  it('recalculates statistics after a force refresh that collected nothing', async () => {
    await run({
      testRunIds: ['run-001', 'run-002'],
      batchId: 'force-1',
      checks: false,
      adapt: false,
      refreshMode: 'force',
      recalculateStatistics: true,
    });

    const statsJobs = enqueued.filter((job) => job.name === 'statistics-calculation');
    expect(statsJobs).toHaveLength(1);
    expect(statsJobs[0]!.data).toEqual({ testRunIds: ['run-001', 'run-002'] });
  });

  it('still skips statistics after a force refresh that collected nothing and was not asked to', async () => {
    await run({
      testRunIds: ['run-001', 'run-002'],
      batchId: 'force-2',
      checks: false,
      adapt: false,
      refreshMode: 'force',
    });

    expect(enqueued.map((job) => job.name)).not.toContain('statistics-calculation');
  });

  // Retention dropped the run's requests_raw/transactions, so its perf-test ds_metrics
  // cannot be rebuilt. Deleting them for a re-fetch would destroy the only copy left.
  const perfTestRun = (samplesPurgedAt: Date | null, metricsPurgedAt: Date | null = null) => {
    findOne.mockResolvedValue({
      testRunId: 'run-001',
      startTime: new Date('2026-01-01T00:00:00Z'),
      endTime: new Date('2026-01-01T01:00:00Z'),
      samplesPurgedAt,
      metricsPurgedAt,
    });
    getAllCollectionStatuses.mockResolvedValue([
      { source_type: 'performance_test', source_id: '', is_complete: true, collected_ranges: [] },
    ]);
  };

  it('keeps the perf-test metrics of a samples-purged run on a force refresh', async () => {
    perfTestRun(new Date('2026-03-01T05:00:00Z'));
    await run({ testRunIds: ['run-001'], batchId: 'force-3', checks: false, adapt: false, refreshMode: 'force' });
    expect(deletePerfTestMetricsForRun).not.toHaveBeenCalled();
  });

  it('re-fetches nothing for a metrics-purged run', async () => {
    perfTestRun(null, new Date('2026-03-01T05:00:00Z'));
    await run({ testRunIds: ['run-001'], batchId: 'force-5', checks: false, adapt: false, refreshMode: 'force' });
    expect(getAllCollectionStatuses).not.toHaveBeenCalled();
    expect(deletePerfTestMetricsForRun).not.toHaveBeenCalled();
  });

  it('still rebuilds the perf-test metrics of a run whose samples are kept', async () => {
    perfTestRun(null);
    await run({ testRunIds: ['run-001'], batchId: 'force-4', checks: false, adapt: false, refreshMode: 'force' });
    expect(deletePerfTestMetricsForRun).toHaveBeenCalledWith('run-001', ['performance_test']);
  });

  it('recalculates statistics after a missing-data refresh that found no gaps', async () => {
    await run({
      testRunIds: ['run-001'],
      batchId: 'gap-1',
      checks: false,
      adapt: false,
      refreshMode: 'missing-data',
      recalculateStatistics: true,
    });

    expect(enqueued.map((job) => job.name)).toContain('statistics-calculation');
  });

  it('still skips statistics after a missing-data refresh that found no gaps and was not asked to', async () => {
    await run({
      testRunIds: ['run-001'],
      batchId: 'gap-2',
      checks: false,
      adapt: false,
      refreshMode: 'missing-data',
    });

    expect(enqueued.map((job) => job.name)).not.toContain('statistics-calculation');
  });
});
