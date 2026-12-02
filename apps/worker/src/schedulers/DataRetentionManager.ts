import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { getDatabaseService } from '../common/database-accessor.js';

/** Matches the floor `perfana_drop_chunks` enforces (migration 1844): CAGGs refresh the last 7 days. */
export const MIN_RETENTION_DAYS = 14;

/** Bounds the wait for the chunk locks; a query holding them (any `test_run_id`-only read) wins and the drop retries tomorrow. */
const DROP_LOCK_TIMEOUT = '30s';

export interface RetentionFamily {
  env: 'SAMPLES_RETENTION_DAYS' | 'METRICS_RETENTION_DAYS';
  column: 'samples_purged_at' | 'metrics_purged_at';
  tables: readonly string[];
}

export const RETENTION_FAMILIES: readonly RetentionFamily[] = [
  { env: 'SAMPLES_RETENTION_DAYS', column: 'samples_purged_at', tables: ['requests_raw', 'transactions', 'requests_error'] },
  { env: 'METRICS_RETENTION_DAYS', column: 'metrics_purged_at', tables: ['ds_metrics'] },
];

/**
 * `null` means off. Unset, empty and `0` are off on purpose, and so is anything invalid or under
 * the 14-day floor: a typo must never widen what is dropped, and off is the one reading of a bad
 * value that loses nothing. Each refusal says so once at boot.
 */
export function parseRetentionDays(name: string, raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '' || raw.trim() === '0') {
    return null;
  }
  const days = Number(raw.trim());
  if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS) {
    new Logger('DataRetentionManager').warn(
      `${name}='${raw}' is not a whole number of days >= ${MIN_RETENTION_DAYS}; retention for it stays OFF`,
    );
    return null;
  }
  return days;
}

/** Hand copy of migration 1845's allowlist; a name it does not know is refused by the wrapper. */
export const AGGREGATE_VIEWS = [
  'requests_raw_5s', 'requests_raw_1m', 'requests_raw_5m', 'requests_raw_passed_5s',
  'transactions_5s', 'transactions_1m', 'transactions_5m', 'transactions_passed_5s',
  'requests_error_5s', 'requests_error_1m', 'requests_error_5m',
] as const;

/** What the native policies migration 1845 removed kept. */
export const DEFAULT_AGGREGATE_RETENTION_DAYS = 90;

/**
 * `AGGREGATE_RETENTION_DAYS`: unset means the default, `0` keeps the aggregates forever, and
 * anything unreadable or under the floor falls back to the default. Unlike the raw families the
 * fallback is not off: off would let the aggregates grow without bound, and the default is what
 * every deploy had before. Never below samples retention, or the 5 s graphs empty out while their
 * raw rows still exist.
 */
export function resolveAggregateRetentionDays(raw: string | undefined, samplesDays: number | null): number | null {
  const logger = new Logger('DataRetentionManager');
  let days: number | null = DEFAULT_AGGREGATE_RETENTION_DAYS;
  if (raw !== undefined && raw.trim() !== '') {
    const n = Number(raw.trim());
    if (n === 0) {
      return null;
    } else if (Number.isInteger(n) && n >= MIN_RETENTION_DAYS) {
      days = n;
    } else {
      logger.warn(
        `AGGREGATE_RETENTION_DAYS='${raw}' is not 0 or a whole number of days >= ${MIN_RETENTION_DAYS}; using ${DEFAULT_AGGREGATE_RETENTION_DAYS}`,
      );
    }
  }
  if (samplesDays !== null && days < samplesDays) {
    logger.warn(`AGGREGATE_RETENTION_DAYS=${days} is below SAMPLES_RETENTION_DAYS=${samplesDays}; raised to ${samplesDays}`);
    days = samplesDays;
  }
  return days;
}

/**
 * Raw data retention (migration 1844). Daily at 05:00 UTC — clear of the 02:00/03:00/04:00
 * compression policies, whose chunk locks a drop would otherwise queue behind (issue #39's shape)
 * — and per family:
 *
 *   1. cutoff = start of today (UTC) minus N days;
 *   2. mark every run that started before the cutoff (`COALESCE(start_time, created_at)`);
 *   3. drop each table's chunks entirely older than the cutoff through `perfana_drop_chunks`.
 *
 * **Mark before drop.** The pipelines that delete a summary and rebuild it from raw data skip a
 * marked run; marking first means no window exists in which a run has lost data but not its mark.
 * A run that straddles the cutoff loses only its head, which is exactly the run those guards exist
 * for. A drop that fails leaves marked runs with their data — conservative, and retried tomorrow.
 *
 * Then the 11 continuous aggregates (migration 1845), dropped through
 * `perfana_drop_aggregate_chunks` at `AGGREGATE_RETENTION_DAYS`, which is on by default (90). They
 * mark nothing, because no pipeline rebuilds a summary from them.
 *
 * No boot run: unlike the audit job this deletes test data, so it waits for its quiet hour.
 * Idempotent, so several worker replicas firing together are harmless.
 */
@Injectable()
export class DataRetentionManager {
  private readonly logger = new Logger(DataRetentionManager.name);
  private readonly days = new Map<RetentionFamily['env'], number | null>(
    RETENTION_FAMILIES.map((f) => [f.env, parseRetentionDays(f.env, process.env[f.env])]),
  );
  private readonly aggregateDays = resolveAggregateRetentionDays(
    process.env.AGGREGATE_RETENTION_DAYS,
    this.days.get('SAMPLES_RETENTION_DAYS') ?? null,
  );

  constructor(private readonly dataSourceOverride?: DataSource) {}

  private getDataSource(): DataSource {
    return this.dataSourceOverride ?? getDatabaseService().dataSource;
  }

  @Cron('0 5 * * *', { timeZone: 'UTC' })
  async cron(): Promise<void> {
    for (const family of RETENTION_FAMILIES) {
      const days = this.days.get(family.env) ?? null;
      if (days === null) {
        continue;
      }
      try {
        await this.runFamily(family, days);
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'unknown';
        this.logger.error(`${family.env} retention run failed: ${msg}`);
      }
    }
    if (this.aggregateDays !== null) {
      try {
        await this.runAggregates(this.aggregateDays);
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'unknown';
        this.logger.error(`AGGREGATE_RETENTION_DAYS retention run failed: ${msg}`);
      }
    }
  }

  /** Aggregates mark nothing: no pipeline rebuilds a summary from them. */
  async runAggregates(days: number): Promise<void> {
    const ds = this.getDataSource();
    const [{ callable }] = await ds.query<{ callable: boolean }[]>(
      `SELECT COALESCE(has_function_privilege(to_regprocedure('public.perfana_drop_aggregate_chunks(regclass,timestamptz)'), 'EXECUTE'), false) AS callable`,
    );
    if (!callable) {
      this.logger.error(`AGGREGATE_RETENTION_DAYS=${days}: perfana_drop_aggregate_chunks is missing or not executable by this role (migration 1845); nothing dropped`);
      return;
    }
    const cutoff = await this.cutoff(days);
    const dropped = await this.dropEach(AGGREGATE_VIEWS, 'perfana_drop_aggregate_chunks', cutoff);
    this.logger.log(`AGGREGATE_RETENTION_DAYS=${days}: dropped ${dropped} chunk(s) of the ${AGGREGATE_VIEWS.length} continuous aggregates older than ${cutoff.toISOString()}`);
  }

  private async cutoff(days: number): Promise<Date> {
    const [{ cutoff }] = await this.getDataSource().query<{ cutoff: Date }[]>(
      `SELECT (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - make_interval(days => $1) AS cutoff`,
      [days],
    );
    return cutoff;
  }

  /** One transaction per target, each with a bounded lock wait; a failure is logged and the rest go on. */
  private async dropEach(targets: readonly string[], fn: 'perfana_drop_chunks' | 'perfana_drop_aggregate_chunks', cutoff: Date): Promise<number> {
    let dropped = 0;
    for (const target of targets) {
      try {
        dropped += await this.getDataSource().transaction(async (m) => {
          await m.query(`SELECT set_config('lock_timeout', $1, true)`, [DROP_LOCK_TIMEOUT]);
          const rows = await m.query<{ dropped: number }[]>(`SELECT ${fn}($1::regclass, $2) AS dropped`, [`public.${target}`, cutoff]);
          return rows?.[0]?.dropped ?? 0;
        });
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'unknown';
        this.logger.warn(`could not drop ${target} chunks older than ${cutoff.toISOString()}: ${msg} (retried tomorrow)`);
      }
    }
    return dropped;
  }

  async runFamily(family: RetentionFamily, days: number): Promise<void> {
    const ds = this.getDataSource();

    // A mark disables a run's re-analysis for good, so never mark when no drop can follow:
    // migration 1844 skips the wrapper without TimescaleDB and the grant without perfana_system.
    const [{ callable }] = await ds.query<{ callable: boolean }[]>(
      `SELECT COALESCE(has_function_privilege(to_regprocedure('public.perfana_drop_chunks(regclass,timestamptz)'), 'EXECUTE'), false) AS callable`,
    );
    if (!callable) {
      this.logger.error(`${family.env}=${days}: perfana_drop_chunks is missing or not executable by this role (migration 1844); nothing marked or dropped`);
      return;
    }

    const cutoff = await this.cutoff(days);

    const [{ marked }] = await ds.query<{ marked: number }[]>(
      `WITH m AS (
         UPDATE test_runs SET ${family.column} = now()
         WHERE ${family.column} IS NULL AND COALESCE(start_time, created_at) < $1
         RETURNING 1
       )
       SELECT count(*)::int AS marked FROM m`,
      [cutoff],
    );

    const dropped = await this.dropEach(family.tables, 'perfana_drop_chunks', cutoff);

    this.logger.log(
      `${family.env}=${days}: marked ${marked} run(s), dropped ${dropped} chunk(s) of ${family.tables.join('/')} older than ${cutoff.toISOString()}`,
    );
  }
}
