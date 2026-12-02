import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TransactionStatsRollupPipeline } from '../../../pipelines/TransactionStatsRollupPipeline.js';

const mockLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  trace: vi.fn(),
};

// Single shared query spy — the pipeline issues two INSERT SELECTs then two
// COUNT(*) queries inside one transaction. We capture them all.
const mockManagerQuery = vi.fn();

const mockDb = {
  ensureConnection: vi.fn().mockResolvedValue(undefined),
  getTestRunByTestRunId: vi.fn(),
  transaction: vi.fn(),
};

vi.mock('../../../common/database-accessor.js', () => ({
  getDatabaseService: vi.fn(() => mockDb),
}));

vi.mock('../../../lib/utils/logger.js', () => ({
  getLogger: vi.fn(() => mockLogger),
  logPerformance: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('../../../lib/utils/timing.js', () => ({
  createPerformanceTimer: vi.fn(() => ({ logSummary: vi.fn() })),
}));

function makeTestRun(overrides: Record<string, unknown> = {}) {
  return {
    testRunId: 'run-001',
    systemUnderTestId: 'sut-uuid-1',
    testEnvironment: 'production',
    workload: 'default',
    startTime: new Date('2026-04-10T10:00:00Z'),
    endTime: new Date('2026-04-10T10:10:00Z'),  // 600s duration
    analysisStartOffset: 60,
    analysisEndOffset: 0,  // default: no end exclusion
    completed: true,
    ...overrides,
  };
}

function wireTransaction(counts: { tx: number; sampler: number; parallelGroup?: number }) {
  // Simulate withAnalyticsTransaction → db.transaction → callback(manager)
  mockDb.transaction.mockImplementation(async (cb: any) => {
    mockManagerQuery.mockImplementation(async (sql: string) => {
      if (/SET LOCAL/i.test(sql)) return [];
      if (/FROM test_run_transaction_stats/i.test(sql)) {
        return [{ count: String(counts.tx) }];
      }
      if (/FROM test_run_sampler_stats/i.test(sql)) {
        return [{ count: String(counts.sampler) }];
      }
      if (/FROM test_run_parallel_group_stats/i.test(sql)) {
        return [{ count: String(counts.parallelGroup ?? 0) }];
      }
      // INSERT ... SELECT ... ON CONFLICT
      return [];
    });
    return await cb({ query: mockManagerQuery });
  });
}

describe('TransactionStatsRollupPipeline', () => {
  let pipeline: TransactionStatsRollupPipeline;

  beforeEach(() => {
    vi.clearAllMocks();
    pipeline = new TransactionStatsRollupPipeline(mockLogger as any);
  });

  describe('validateInput', () => {
    it('accepts { testRunId: string }', () => {
      expect(pipeline.validateInput({ testRunId: 'abc' })).toBe(true);
    });

    it('rejects empty or missing testRunId', () => {
      expect(pipeline.validateInput({})).toBe(false);
      expect(pipeline.validateInput({ testRunId: '' })).toBe(false);
      expect(pipeline.validateInput(null)).toBe(false);
      expect(pipeline.validateInput(undefined)).toBe(false);
    });
  });

  /** The two statements that aggregate raw rows: the transaction INSERT...SELECT and the sampler CTAS. */
  const aggregateStatements = () =>
    mockManagerQuery.mock.calls
      .map(([sql]) => sql as string)
      .filter(s => /INSERT INTO test_run_transaction_stats|CREATE TEMP TABLE sampler_rollup_base/i.test(s));

  describe('execute', () => {
    it('returns error when test run does not exist', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(null);

      const result = await pipeline.execute({ testRunId: 'missing' });

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('TEST_RUN_NOT_FOUND');
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('skips (success, no-op) when test run is not completed', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun({ completed: false }));

      const result = await pipeline.execute({ testRunId: 'run-001' });

      expect(result.success).toBe(true);
      expect((result.data as any).skipped).toBe('not-completed');
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    // The rollup deletes before it re-inserts from raw rows; after retention its rows are the only copy.
    it('keeps the existing rollup when retention purged the samples', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun({ samplesPurgedAt: new Date('2026-12-01T05:00:00Z') }));

      const result = await pipeline.execute({ testRunId: 'run-001' });

      expect(result.success).toBe(true);
      expect((result.data as any).skipped).toBe('samples-purged');
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('skips when start_time is missing', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun({ startTime: null }));

      const result = await pipeline.execute({ testRunId: 'run-001' });

      expect(result.success).toBe(true);
      expect((result.data as any).skipped).toBe('no-start-time');
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('runs both rollup inserts inside a single transaction', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 8, sampler: 42 });

      const result = await pipeline.execute({ testRunId: 'run-001' });

      expect(result.success).toBe(true);
      expect(mockDb.transaction).toHaveBeenCalledTimes(1);

      const sqlCalls = mockManagerQuery.mock.calls.map(([sql]) => sql as string);
      expect(sqlCalls.some(s => /SET LOCAL work_mem/i.test(s))).toBe(true);
      expect(sqlCalls.some(s => /INSERT INTO test_run_transaction_stats/i.test(s))).toBe(true);
      expect(sqlCalls.some(s => /INSERT INTO test_run_sampler_stats/i.test(s))).toBe(true);
    });

    /**
     * Every reader of the ramp-excluded rows, the Apdex SLO fast path and the Performance
     * Analysis card among them, comes back empty if a short run writes none. Those rows have to
     * hold exactly what the full-run rows hold, so the cutoffs are the padded read window.
     */
    describe('cutoffs for the ramp-excluded rows', () => {
      // The three rollup statements bind ($1 run, $2 start cutoff, $3 end cutoff, $4/$5 window).
      const cutoffs = () =>
        (mockManagerQuery.mock.calls as [string, unknown[] | undefined][])
          .filter(([, params]) => params?.length === 5 && params[1] instanceof Date)
          .map(([, params]) => [(params![1] as Date).toISOString(), (params![2] as Date).toISOString()]);

      const run = async (analysisStartOffset: number, analysisEndOffset: number) => {
        mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun({ analysisStartOffset, analysisEndOffset }));
        wireTransaction({ tx: 8, sampler: 42 });
        await pipeline.execute({ testRunId: 'run-001' });
        const all = cutoffs();
        expect(all).toHaveLength(3);
        expect(new Set(all.map(String)).size).toBe(1);
        return all[0];
      };

      it('trims both ends when the offsets fit the 600 s run', async () => {
        expect(await run(60, 30)).toEqual(['2026-04-10T10:01:00.000Z', '2026-04-10T10:09:30.000Z']);
      });

      it.each([
        ['together overrun the run', 400, 400],
        ['exactly fill it', 300, 300],
        ['overrun it through the ramp-up alone', 900, 0],
        ['overrun it through the ramp-down alone', 0, 900],
      ])('covers the whole run when the offsets %s', async (_name, up, down) => {
        expect(await run(up, down)).toEqual(['2026-04-10T09:00:00.000Z', '2026-04-10T11:10:00.000Z']);
      });
    });

    it('rolls up parallel-group stats alongside the transaction and sampler rollups', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 8, sampler: 42 });

      await pipeline.execute({ testRunId: 'run-001' });

      const sqlCalls = mockManagerQuery.mock.calls.map(([sql]) => sql as string);
      expect(sqlCalls.some(s => /INSERT INTO test_run_parallel_group_stats/i.test(s))).toBe(true);
      expect(sqlCalls.some(s => /DELETE FROM test_run_parallel_group_stats/i.test(s))).toBe(true);
    });

    it('defines a parallel pass by its id alone, never splitting one across transaction names', async () => {
      // A run cut off mid-transaction leaves some members of a pass attributed to themselves
      // rather than their Transaction Controller. Grouping the pass by transaction_name would
      // split it and make each fragment report its own span as if it were the whole pass.
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const groupSql = mockManagerQuery.mock.calls
        .map(([sql]) => sql as string)
        .find(s => /INSERT INTO test_run_parallel_group_stats/i.test(s));
      expect(groupSql).toBeDefined();

      const passesCte = (groupSql as string).slice(0, (groupSql as string).indexOf('base AS'));
      const groupBy = passesCte.slice(passesCte.lastIndexOf('GROUP BY'));
      expect(groupBy).toMatch(/r\.pc ->> 'execution'/);
      expect(groupBy).not.toMatch(/r\.transaction_name/);
    });

    it('is scoped to the retired runtime metadata, so it no-ops on plan-path runs', async () => {
      // Its replacement records where a request sits in the plan and carries no per-execution
      // identity, so no pass can be reconstructed. The pipeline stays for historical runs and
      // must simply select nothing on newer ones rather than inventing groups from the path.
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const groupSql = mockManagerQuery.mock.calls
        .map(([sql]) => sql as string)
        .find(s => /INSERT INTO test_run_parallel_group_stats/i.test(s)) as string;

      expect(groupSql).toMatch(/r\.parent_controllers IS NOT NULL/);
      expect(groupSql).not.toMatch(/source_element_path/);
    });

    it('picks the innermost Parallel Controller from parent_controllers, by class', async () => {
      // The chain is outermost-first, so `-> -1` is the controller that actually dispatched the
      // request. Matching on name instead would break on a plan that reuses a controller name.
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const groupSql = mockManagerQuery.mock.calls
        .map(([sql]) => sql as string)
        .find(s => /INSERT INTO test_run_parallel_group_stats/i.test(s)) as string;

      expect(groupSql).toMatch(
        /jsonb_path_query_array\(\s*r\.parent_controllers,\s*'\$\[\*\] \? \(@\.class == "org\.apache\.jmeter\.control\.ParallelController"\)'\s*\) -> -1/,
      );
    });

    it('measures a pass as last finish minus first start', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const groupSql = mockManagerQuery.mock.calls
        .map(([sql]) => sql as string)
        .find(s => /INSERT INTO test_run_parallel_group_stats/i.test(s)) as string;

      // MAX(finish) - MIN(start), where start is the stored time minus the response time.
      expect(groupSql).toMatch(/MAX\(r\.time\)\s*-\s*MIN\(r\.time\s*-\s*\(r\.response_time/);
      // The sketch is built over the pass durations, not over per-request response times.
      expect(groupSql).toMatch(/tdigest\(100, elapsed_ms::double precision\)/);
    });

    it('assigns a pass to the ramp-up window by when it STARTED', async () => {
      // Filtering the requests instead would slice passes at the cutoff and invent short
      // durations that never happened.
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const groupSql = mockManagerQuery.mock.calls
        .map(([sql]) => sql as string)
        .find(s => /INSERT INTO test_run_parallel_group_stats/i.test(s)) as string;

      expect(groupSql).toMatch(/FILTER \(WHERE started_at >= \$2 AND started_at < \$3\)/);
    });

    it('sets a 540 s statement_timeout (longer than the live query it replaces, below the pool query_timeout)', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const timeoutCall = mockManagerQuery.mock.calls.find(([sql]) => /set_config/i.test(sql as string));
      expect(timeoutCall?.[1]).toEqual(['statement_timeout', '540000']);
    });

    it('DELETEs stale rows before INSERTing so ramp-up edits cannot leave stale data', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const sqlCalls = mockManagerQuery.mock.calls.map(([sql]) => sql as string);
      const deleteTxIdx = sqlCalls.findIndex(s => /DELETE FROM test_run_transaction_stats/i.test(s));
      const insertTxIdx = sqlCalls.findIndex(s => /INSERT INTO test_run_transaction_stats/i.test(s));
      const deleteSamplerIdx = sqlCalls.findIndex(s => /DELETE FROM test_run_sampler_stats/i.test(s));
      const insertSamplerIdx = sqlCalls.findIndex(s => /INSERT INTO test_run_sampler_stats/i.test(s));

      expect(deleteTxIdx).toBeGreaterThanOrEqual(0);
      expect(insertTxIdx).toBeGreaterThan(deleteTxIdx);
      expect(deleteSamplerIdx).toBeGreaterThanOrEqual(0);
      expect(insertSamplerIdx).toBeGreaterThan(deleteSamplerIdx);
    });

    it('computes cutoff = start_time + analysisStartOffset seconds and passes it as $2', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(
        makeTestRun({
          startTime: new Date('2026-04-10T10:00:00Z'),
          analysisStartOffset: 120,
        }),
      );
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const insertCall = mockManagerQuery.mock.calls.find(([sql]) =>
        /INSERT INTO test_run_transaction_stats/i.test(sql as string),
      );
      expect(insertCall).toBeDefined();
      const params = insertCall![1] as unknown[];
      expect(params[0]).toBe('run-001');
      // 10:00:00Z + 120s = 10:02:00Z
      expect((params[1] as Date).toISOString()).toBe('2026-04-10T10:02:00.000Z');
    });

    it('treats analysisStartOffset = 0 as cutoff = start_time (identical variants)', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(
        makeTestRun({
          startTime: new Date('2026-04-10T10:00:00Z'),
          analysisStartOffset: 0,
        }),
      );
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const insertCall = mockManagerQuery.mock.calls.find(([sql]) =>
        /INSERT INTO test_run_transaction_stats/i.test(sql as string),
      );
      const params = insertCall![1] as unknown[];
      expect((params[1] as Date).toISOString()).toBe('2026-04-10T10:00:00.000Z');
    });

    it('treats null analysisStartOffset the same as 0', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(
        makeTestRun({
          startTime: new Date('2026-04-10T10:00:00Z'),
          analysisStartOffset: null,
        }),
      );
      wireTransaction({ tx: 1, sampler: 1 });

      const result = await pipeline.execute({ testRunId: 'run-001' });

      expect(result.success).toBe(true);
      expect((result.data as any).rampUpSeconds).toBe(0);
    });

    it('reports row counts in the success payload', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 14, sampler: 73, parallelGroup: 5 });

      const result = await pipeline.execute({ testRunId: 'run-001' });

      expect(result.success).toBe(true);
      expect((result.data as any).transactionRows).toBe(14);
      expect((result.data as any).samplerRows).toBe(73);
      expect((result.data as any).parallelGroupRows).toBe(5);
    });

    it('uses tdigest(size, value) for the pct_agg sketch in both rollup INSERTs (issue #278)', async () => {
      // Regression test for #278 + follow-up: the schema columns
      // `test_run_transaction_stats.pct_agg` and `test_run_sampler_stats.pct_agg`
      // are declared `tdigest`. Two ways this has gone wrong before:
      //   1. `percentile_agg(...)` returns `uddsketch` on the toolkit version
      //      we ship, so the INSERT aborts with a type mismatch.
      //   2. Single-arg `tdigest(value)` doesn't exist in toolkit ≥1.22 — the
      //      planner errors with `function tdigest(double precision) does not
      //      exist`. The aggregate signature is `tdigest(size integer, value
      //      double precision)`, so the bucket count is required.
      // Both forms abort the transaction silently → rollup tables stay empty.
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const inserts = aggregateStatements();
      expect(inserts.length).toBe(2);
      for (const sql of inserts) {
        // Must be tdigest(size, value) — bucket count then column.
        expect(sql).toMatch(/tdigest\s*\(\s*\d+\s*,\s*[^)]*response_time/i);
        expect(sql).not.toMatch(/percentile_agg\s*\(\s*[^)]*response_time/i);
      }
    });

    it('writes a success-filtered pct_agg_passed sketch alongside pct_agg (issue #298)', async () => {
      // Regression test for #298: each rollup INSERT must populate the
      // pct_agg_passed column with a tdigest built only over `success = true`
      // rows, so the Apdex fast path can serve includeFailedRequests=false
      // benchmarks without bailing back to the legacy scan when the rollup
      // row carries failures.
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const inserts = mockManagerQuery.mock.calls
        .map(([sql]) => sql as string)
        .filter(s => /INSERT INTO test_run_(transaction|sampler)_stats/i.test(s));
      expect(inserts.length).toBe(2);
      for (const sql of inserts) {
        // The pct_agg_passed column must appear in the INSERT column list and
        // in the ON CONFLICT DO UPDATE branch.
        expect(sql).toMatch(/pct_agg_passed/);
        expect(sql).toMatch(/pct_agg_passed\s*=\s*EXCLUDED\.pct_agg_passed/);
      }
      // And there must be at least one tdigest(...) FILTER (WHERE ... success)
      // in each aggregate feeding those INSERTs.
      for (const sql of aggregateStatements()) {
        expect(sql).toMatch(/tdigest\s*\([^)]*response_time[^)]*\)\s*FILTER\s*\(\s*WHERE[^)]*success/i);
      }
    });

    it('writes a ramp-up-excluded passed sketch in the second UNION row (issue #298)', async () => {
      // The full-window and ramp-up-excluded variants are emitted in the same
      // UNION ALL — both must carry their own pct_agg_passed. Otherwise the
      // Overview-tab fast path (excludeRampUp=true) would always miss when
      // include_failed_requests=false on a workload with failures.
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const txInsert = mockManagerQuery.mock.calls
        .map(([sql]) => sql as string)
        .find(s => /INSERT INTO test_run_transaction_stats/i.test(s))!;
      // Two distinct success-filtered tdigest expressions — one bare, one
      // also gated on `time >= $2` for the ramp-up-excluded variant.
      const passedFullPattern = /tdigest\s*\([^)]*response_time[^)]*\)\s*FILTER\s*\(\s*WHERE\s+t\.success\s*\)/i;
      const passedExclPattern = /tdigest\s*\([^)]*response_time[^)]*\)\s*FILTER\s*\(\s*WHERE\s+t\.success\s+AND\s+t\.time\s*>=\s*\$2/i;
      expect(txInsert).toMatch(passedFullPattern);
      expect(txInsert).toMatch(passedExclPattern);

      const samplerBase = mockManagerQuery.mock.calls
        .map(([sql]) => sql as string)
        .find(s => /CREATE TEMP TABLE sampler_rollup_base/i.test(s))!;
      expect(samplerBase).toMatch(/FILTER\s*\(\s*WHERE\s+r\.success\s*\)/i);
      expect(samplerBase).toMatch(/FILTER\s*\(\s*WHERE\s+r\.success\s+AND\s+r\.time\s*>=\s*\$2/i);
    });

    /**
     * #674: all THREE aggregate reads carry the run window on $4/$5, and that window is a
     * strict SUPERSET of the ramp cutoffs on $2/$3 — padded an hour either side.
     *
     * This is the half of the fix no behavioural test can see and that is easiest to break:
     * binding $4/$5 to startCutoff/endCutoff instead of the padded window would still look
     * "bounded" to every grep and to the assertion above, while silently narrowing the
     * FULL-RUN aggregates (count, avg, the unsuffixed percentiles) to the analysis window.
     * The ramp-excluded columns are the ones that come from the FILTERs on $2/$3, and they
     * must keep doing so.
     */
    it('bounds all three aggregates by the padded run window, a superset of the ramp cutoffs (#674)', async () => {
      // 10:00-10:10, 60s ramp-up, no ramp-down -> cutoffs 10:01/10:10, window 09:00/11:10.
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1, parallelGroup: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const reads = mockManagerQuery.mock.calls.filter(([sql]) =>
        /INSERT INTO test_run_transaction_stats|CREATE TEMP TABLE sampler_rollup_base|INSERT INTO test_run_parallel_group_stats/i.test(
          sql as string,
        ),
      );
      // transaction rollup, sampler CTAS, parallel-group rollup.
      expect(reads).toHaveLength(3);

      for (const [sql, params] of reads as [string, unknown[]][]) {
        // Every one reads a raw hypertable and every one is bounded on $4/$5.
        expect(sql).toMatch(/FROM (?:transactions t|requests_raw r)\b/);
        expect(sql).toMatch(/\btime >= \$4 AND \w+\.time <= \$5/);
        // Never reached off the joined test_runs: a correlated read excludes no chunks.
        expect(sql).not.toMatch(/time\s*(?:>=|<=|>|<|BETWEEN)\s*tr\./i);

        const [, startCutoff, endCutoff, windowStart, windowEnd] = params as [
          string, Date, Date, Date, Date,
        ];
        expect(params).toHaveLength(5);
        expect(startCutoff.toISOString()).toBe('2026-04-10T10:01:00.000Z');
        expect(endCutoff.toISOString()).toBe('2026-04-10T10:10:00.000Z');
        expect(windowStart.toISOString()).toBe('2026-04-10T09:00:00.000Z');
        expect(windowEnd.toISOString()).toBe('2026-04-10T11:10:00.000Z');
        // The point: the WHERE bound cannot narrow what the full-run aggregate sees.
        expect(windowStart.getTime()).toBeLessThan(startCutoff.getTime());
        expect(windowEnd.getTime()).toBeGreaterThan(endCutoff.getTime());
      }

      // And the ramp band is still carved out by the FILTERs, not by the WHERE.
      const [txSql] = reads.find(([sql]) =>
        /INSERT INTO test_run_transaction_stats/i.test(sql as string))! as [string, unknown[]];
      expect(txSql).toMatch(/FILTER\s*\(\s*WHERE\s+t\.time\s*>=\s*\$2/i);
    });

    it('aggregates the sampler rollup into an ON COMMIT DROP temp table and inserts from it (STAT-P1)', async () => {
      // INSERT ... SELECT cannot use parallel workers; as one statement the sampler
      // aggregate sorted every requests_raw row serially and spilled 488 MB at 512MB
      // work_mem. The aggregate must run as CREATE TEMP TABLE ... AS (parallel-capable)
      // inside the same transaction, before the INSERT that reads it.
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const sqlCalls = mockManagerQuery.mock.calls.map(([sql]) => sql as string);
      const ctasIdx = sqlCalls.findIndex(s => /CREATE TEMP TABLE sampler_rollup_base ON COMMIT DROP AS/i.test(s));
      const insertIdx = sqlCalls.findIndex(s => /INSERT INTO test_run_sampler_stats/i.test(s));
      expect(ctasIdx).toBeGreaterThan(-1);
      expect(insertIdx).toBeGreaterThan(ctasIdx);
      expect(sqlCalls[insertIdx]).toMatch(/FROM sampler_rollup_base/);
      // The aggregate reads requests_raw with the run bound; the INSERT reads only the temp table.
      expect(sqlCalls[ctasIdx]).toMatch(/FROM requests_raw r/);
      // $1 test_run_id, $2/$3 ramp cutoffs, $4/$5 the padded run window (#674).
      expect(mockManagerQuery.mock.calls[ctasIdx]![1]).toHaveLength(5);
      expect(sqlCalls[ctasIdx]).toMatch(/r\.time >= \$4 AND r\.time <= \$5/);
      expect(sqlCalls[insertIdx]).not.toMatch(/requests_raw/);
      // last(url_hash, time) replaces the ARRAY_AGG(... ORDER BY time DESC)[1] trick.
      expect(sqlCalls[ctasIdx]).toMatch(/last\(r\.url_hash, r\.time\)/);
      expect(sqlCalls[ctasIdx]).not.toMatch(/ARRAY_AGG/i);
    });

    it('computes endCutoff = end_time - analysisEndOffset seconds and passes it as $3', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(
        makeTestRun({
          startTime: new Date('2026-04-10T10:00:00Z'),
          endTime: new Date('2026-04-10T10:10:00Z'),
          analysisStartOffset: 60,
          analysisEndOffset: 60,
        }),
      );
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const insertCall = mockManagerQuery.mock.calls.find(([sql]) =>
        /INSERT INTO test_run_transaction_stats/i.test(sql as string),
      );
      expect(insertCall).toBeDefined();
      const params = insertCall![1] as unknown[];
      expect(params[0]).toBe('run-001');
      // 10:00:00Z + 60s = 10:01:00Z
      expect((params[1] as Date).toISOString()).toBe('2026-04-10T10:01:00.000Z');
      // 10:10:00Z - 60s = 10:09:00Z
      expect((params[2] as Date).toISOString()).toBe('2026-04-10T10:09:00.000Z');
    });

    it('uses endTime as endCutoff when analysisEndOffset is 0', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(
        makeTestRun({
          startTime: new Date('2026-04-10T10:00:00Z'),
          endTime: new Date('2026-04-10T10:10:00Z'),
          analysisStartOffset: 60,
          analysisEndOffset: 0,
        }),
      );
      wireTransaction({ tx: 1, sampler: 1 });

      await pipeline.execute({ testRunId: 'run-001' });

      const insertCall = mockManagerQuery.mock.calls.find(([sql]) =>
        /INSERT INTO test_run_transaction_stats/i.test(sql as string),
      );
      expect(insertCall).toBeDefined();
      const params = insertCall![1] as unknown[];
      // endCutoff = endTime - 0s = 10:10:00Z
      expect((params[2] as Date).toISOString()).toBe('2026-04-10T10:10:00.000Z');
    });

    it('returns an error result when the database transaction throws', async () => {
      mockDb.getTestRunByTestRunId.mockResolvedValue(makeTestRun());
      mockDb.transaction.mockRejectedValue(new Error('db unavailable'));

      const result = await pipeline.execute({ testRunId: 'run-001' });

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('TRANSACTION_STATS_ROLLUP_FAILED');
      expect(result.error?.message).toContain('db unavailable');
    });
  });
});
