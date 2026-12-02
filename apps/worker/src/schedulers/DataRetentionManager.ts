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
 * No boot run: unlike the audit job this deletes test data, so it waits for its quiet hour.
 * Idempotent, so several worker replicas firing together are harmless.
 */
@Injectable()
export class DataRetentionManager {
  private readonly logger = new Logger(DataRetentionManager.name);
  private readonly days = new Map<RetentionFamily['env'], number | null>(
    RETENTION_FAMILIES.map((f) => [f.env, parseRetentionDays(f.env, process.env[f.env])]),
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

    const [{ cutoff }] = await ds.query<{ cutoff: Date }[]>(
      `SELECT (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - make_interval(days => $1) AS cutoff`,
      [days],
    );

    const [{ marked }] = await ds.query<{ marked: number }[]>(
      `WITH m AS (
         UPDATE test_runs SET ${family.column} = now()
         WHERE ${family.column} IS NULL AND COALESCE(start_time, created_at) < $1
         RETURNING 1
       )
       SELECT count(*)::int AS marked FROM m`,
      [cutoff],
    );

    let dropped = 0;
    for (const table of family.tables) {
      try {
        dropped += await ds.transaction(async (m) => {
          await m.query(`SELECT set_config('lock_timeout', $1, true)`, [DROP_LOCK_TIMEOUT]);
          const rows = await m.query<{ dropped: number }[]>(
            `SELECT perfana_drop_chunks($1::regclass, $2) AS dropped`,
            [`public.${table}`, cutoff],
          );
          return rows?.[0]?.dropped ?? 0;
        });
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'unknown';
        this.logger.warn(`could not drop ${table} chunks older than ${cutoff.toISOString()}: ${msg} (retried tomorrow)`);
      }
    }

    this.logger.log(
      `${family.env}=${days}: marked ${marked} run(s), dropped ${dropped} chunk(s) of ${family.tables.join('/')} older than ${cutoff.toISOString()}`,
    );
  }
}
