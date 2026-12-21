/**
 * Splunk pattern and error-line snapshots for the test run page's Splunk card: the twin of
 * `elasticsearch-insights.ts`. Spec: docs/reference/Features/Splunk Log Metrics (spec).md.
 *
 * Taken at analysis, not read live by the card: Splunk index retention drops the events long before
 * Perfana drops the run, and a snapshot makes "new since the baseline" a cheap comparison of keys.
 * Patterns are sampled error and warning lines clustered by shape (`source = 'sampled'`).
 *
 * Best-effort by contract: every failure is logged and returned, never thrown, and a snapshot that
 * comes back empty (the index no longer holds the window) leaves the stored one alone.
 */

import type { Logger } from 'pino';
import {
  buildEntitiesClause,
  isSplunkErrorLevel,
  isSplunkWarnLevel,
  levelOfLine,
  NO_SERVICE,
  normalizeLevel,
  patternKey,
  splunkExport,
  splunkLinesSearch,
  splunkLogLines,
  splunkServiceTotalsSearch,
  timechartTimeRange,
  clusterLogLines,
  type SplunkConnection,
  type SplunkEntityMappingLike,
  type SplunkLogLine,
  type LokiPattern,
} from '@perfana/shared/services/splunk/client';
import { jsonbSafeText } from '@perfana/shared/constants';
import type { WorkerDatabaseService } from '../../common/database.service.js';
import { resolveFetchProxyDispatcher } from '../../config/proxy-resolver.js';
import { getCollectableSplunkConfigIds } from '../../services/collectable-sources.js';
import {
  loadSplunkConfig,
  loadSplunkMappings,
  splunkConfigBelongsTo,
  splunkConnectionOf,
} from './incremental/splunk-collector.js';
import { mergePatterns, pickServices, selectPatterns, type ServiceTotals } from './loki-insights.js';

export const SPLUNK_SAMPLE_ERRORS = 50;
export const SPLUNK_SAMPLE_WARNINGS = 20;
const SERVICE_TOP_PATTERNS = 10;
const SERVICE_PROBLEM_PATTERNS = 5;
const SERVICE_SAMPLE_ERRORS = 10;
const SERVICE_SAMPLE_WARNINGS = 5;
/** Error and warning lines each sampled for clustering into patterns (2,000 in all). */
const PATTERN_SAMPLE_LINES = 1000;
const MAX_LINE_LENGTH = 2000;
const REQUEST_TIMEOUT_MS = 60_000;

export interface SplunkInsightsResult {
  patterns: number;
  samples: number;
  services: number;
  source: 'sampled' | null;
  errors: string[];
}

interface RunForInsights {
  testRunId: string;
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
  startTime?: Date | null;
  endTime?: Date | null;
  organizationId?: string | null;
  teamId?: string | null;
}

type PatternRow = LokiPattern & { configId: string; service: string | null };
type SampleRow = SplunkLogLine & { configId: string; level: string | null; service: string | null };
type ServiceRow = ServiceTotals & { configId: string };

function lineLevel(line: SplunkLogLine, levelField: string): string | null {
  return normalizeLevel(line.labels[levelField]) ?? levelOfLine(line.line);
}

async function inPool<T>(fns: Array<() => Promise<T>>, limit: number): Promise<T[]> {
  const out = new Array<T>(fns.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < fns.length; i = next++) {out[i] = await fns[i]!();}
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, fns.length)) }, worker));
  return out;
}

/**
 * Documents per (application, level) rows of splunkServiceTotalsSearch → per-application totals.
 * The level test is Splunk's own (SPLUNK_ERROR_LEVELS / SPLUNK_WARN_LEVELS), the same words the
 * lines search matches, so a count and a sampled line agree on what an error is.
 */
export function splunkServiceTotals(rows: Array<Record<string, unknown>>, into = new Map<string, ServiceTotals>()): Map<string, ServiceTotals> {
  for (const row of rows) {
    const service = row.perfana_service === null || row.perfana_service === undefined || String(row.perfana_service) === ''
      ? NO_SERVICE
      : String(row.perfana_service);
    const n = Number(row.count) || 0;
    const rawLevel = row.perfana_level === null || row.perfana_level === undefined ? '' : String(row.perfana_level);
    const t = into.get(service) ?? { service, total: 0, errors: 0, warns: 0, levels: {} };
    t.total += n;
    const level = normalizeLevel(rawLevel) ?? NO_SERVICE;
    t.levels[level] = (t.levels[level] ?? 0) + n;
    if (isSplunkErrorLevel(rawLevel)) {t.errors += n;}
    else if (isSplunkWarnLevel(rawLevel)) {t.warns += n;}
    into.set(service, t);
  }
  return into;
}

/**
 * Snapshot every collectable Splunk connection of the run: over all mapped events, and per
 * application (the connection's service field): lines / errors / warnings per service, and patterns
 * and lines for the busiest `LOKI_MAX_SERVICES` (20). Replaces the run's stored rows only when
 * something was found.
 */
export async function snapshotSplunkInsights(
  db: WorkerDatabaseService,
  logger: Logger,
  run: RunForInsights,
): Promise<SplunkInsightsResult> {
  const result: SplunkInsightsResult = { patterns: 0, samples: 0, services: 0, source: null, errors: [] };
  if (!run.startTime || !run.endTime) {return result;}
  const from = new Date(run.startTime);
  const to = new Date(run.endTime);
  const present = await db.query<{ ok: boolean }>(`SELECT to_regclass('public.splunk_run_patterns') IS NOT NULL AS ok`);
  if (!present[0]?.ok) {return result;}

  const configIds = await getCollectableSplunkConfigIds(db, run);
  if (configIds.length === 0) {return result;}
  const allMappings = await loadSplunkMappings(db, run);

  const patternRows: PatternRow[] = [];
  const sampleRows: SampleRow[] = [];
  const serviceRows: ServiceRow[] = [];
  const byTime = (a: SplunkLogLine, b: SplunkLogLine) => b.time.getTime() - a.time.getTime();
  const errMsg = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');

  for (const configId of configIds) {
    const config = await loadSplunkConfig(db, configId, run.systemUnderTestId);
    if (!config) {
      // Counted as a failure so the other connections' rows do not replace a complete stored snapshot.
      result.errors.push(`Splunk connection ${configId} could not be loaded`);
      continue;
    }
    if (!splunkConfigBelongsTo(config, run.organizationId)) {
      result.errors.push(`Splunk connection ${config.label} belongs to another organization than this run`);
      continue;
    }
    const conn: SplunkConnection = splunkConnectionOf(config);
    const dispatcher = await resolveFetchProxyDispatcher(config.organization_id, config.use_proxy);
    const opts = { dispatcher, timeoutMs: REQUEST_TIMEOUT_MS };
    const mappings: SplunkEntityMappingLike[] = allMappings
      .filter((m) => m.splunk_config_id === configId)
      .map((m) => ({ indexName: m.index_name, sourcetype: m.sourcetype, hostPattern: m.host_pattern, eventFilter: m.event_filter, labels: m.labels }));
    // The mapped sources, OR-ed: the one scope every search of this connection runs under.
    const scoped = buildEntitiesClause(mappings);
    if (scoped === null) {continue;}
    const level = config.level_field || 'log_level';
    const serviceField = config.service_field || 'service';
    const range = { from, to };
    const lines = (search: string) => splunkLogLines(conn, search, from, to, level, serviceField, opts);
    const linesOf = (kind: 'error' | 'warn', limit: number, application?: string) => {
      const base = { scoped, levelField: level, serviceField, kind, limit, application };
      return lines(splunkLinesSearch(base));
    };
    // Error lines by the level field, else (a field that matches nothing) by the usual words in the event.
    const errorLines = async (limit: number, application?: string) => {
      const found = await linesOf('error', limit, application);
      if (found.length > 0) {return found;}
      return lines(splunkLinesSearch({ scoped, levelField: level, serviceField, kind: 'error', words: true, limit, application }));
    };
    const warnLines = async (limit: number, application?: string) => {
      const found = await linesOf('warn', limit, application);
      if (found.length > 0) {return found;}
      return lines(splunkLinesSearch({ scoped, levelField: level, serviceField, kind: 'warn', words: true, limit, application }));
    };

    // 1. Newest error and warning lines, and 2. a larger sample of both, clustered into patterns.
    const errors: SplunkLogLine[] = [];
    const warns: SplunkLogLine[] = [];
    const sampled: SplunkLogLine[] = [];
    try {
      const errSample = await errorLines(PATTERN_SAMPLE_LINES);
      const warnSample = await warnLines(PATTERN_SAMPLE_LINES);
      errors.push(...errSample.slice(0, SPLUNK_SAMPLE_ERRORS));
      warns.push(...warnSample.slice(0, SPLUNK_SAMPLE_WARNINGS));
      sampled.push(...errSample, ...warnSample);
    } catch (err) {
      result.errors.push(`Splunk sample lines: ${errMsg(err)}`);
    }
    for (const l of errors.sort(byTime).slice(0, SPLUNK_SAMPLE_ERRORS)) {sampleRows.push({ ...l, configId, level: lineLevel(l, level) ?? 'error', service: null });}
    for (const l of warns.sort(byTime).slice(0, SPLUNK_SAMPLE_WARNINGS)) {sampleRows.push({ ...l, configId, level: lineLevel(l, level) ?? 'warn', service: null });}
    for (const p of selectPatterns(mergePatterns([clusterLogLines(sampled, level)]))) {patternRows.push({ ...p, configId, service: null });}

    // 3. Per application: events per (service, level) over the window.
    let totals = new Map<string, ServiceTotals>();
    try {
      const rows = await splunkExport(conn, splunkServiceTotalsSearch(scoped, serviceField, level), { ...opts, ...timechartTimeRange(range) });
      totals = splunkServiceTotals(rows);
    } catch (err) {
      result.errors.push(`Splunk events per ${serviceField}: ${errMsg(err)}`);
    }
    for (const t of totals.values()) {serviceRows.push({ ...t, configId });}
    const picked = pickServices([...totals.values()]);
    if (picked.length === 0) {
      if (totals.size > 0) {logger.info(`Splunk snapshot for ${run.testRunId}: no event carries the field "${serviceField}", no per-application patterns`);}
      continue;
    }

    await inPool(picked.map((svc) => async () => {
      const svcErrors: SplunkLogLine[] = [];
      const svcWarns: SplunkLogLine[] = [];
      try {
        svcErrors.push(...await errorLines(SERVICE_SAMPLE_ERRORS, svc.service));
        if (svc.warns > 0) {svcWarns.push(...await warnLines(SERVICE_SAMPLE_WARNINGS, svc.service));}
      } catch (err) {
        result.errors.push(`Splunk lines for ${serviceField}=${svc.service}: ${errMsg(err)}`);
      }
      for (const l of svcErrors.sort(byTime).slice(0, SERVICE_SAMPLE_ERRORS)) {sampleRows.push({ ...l, configId, level: lineLevel(l, level) ?? 'error', service: svc.service });}
      for (const l of svcWarns.sort(byTime).slice(0, SERVICE_SAMPLE_WARNINGS)) {sampleRows.push({ ...l, configId, level: lineLevel(l, level) ?? 'warn', service: svc.service });}
    }), Math.max(1, config.max_concurrent_searches));

    // Patterns per application: the already-sampled lines, clustered per service.
    const wanted = new Set(picked.map((p) => p.service));
    const bySvc = new Map<string, SplunkLogLine[]>();
    for (const l of sampled) {
      const svc = l.labels[serviceField];
      if (svc && wanted.has(svc)) {bySvc.set(svc, [...(bySvc.get(svc) ?? []), l]);}
    }
    for (const [svc, svcLines] of bySvc) {
      for (const p of selectPatterns(clusterLogLines(svcLines, level), SERVICE_TOP_PATTERNS, SERVICE_PROBLEM_PATTERNS)) {
        patternRows.push({ ...p, configId, service: svc });
      }
    }
  }

  if (patternRows.length === 0 && sampleRows.length === 0 && serviceRows.length === 0) {
    if (result.errors.length === 0) {logger.info(`Splunk snapshot for ${run.testRunId}: nothing in the run window, stored snapshot left as it was`);}
    return result;
  }

  const org = run.organizationId;
  if (!org) {
    result.errors.push('Run has no organization; Splunk snapshot not stored');
    return result;
  }
  // A partial failure must not replace what an earlier analysis stored: the window may have aged
  // out of the index since, so the old rows can be the only copy.
  if (result.errors.length > 0) {
    const stored = await db.query<{ present: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM splunk_run_patterns WHERE test_run_id = $1) OR EXISTS (SELECT 1 FROM splunk_run_samples WHERE test_run_id = $1) OR EXISTS (SELECT 1 FROM splunk_run_services WHERE test_run_id = $1) AS present',
      [run.testRunId],
    );
    if (stored[0]?.present) {
      logger.warn(`Splunk snapshot for ${run.testRunId}: ${result.errors.length} part(s) failed, stored snapshot kept rather than replaced with a partial one`);
      return result;
    }
  }
  const cut = (v: string, n: number) => jsonbSafeText(v).slice(0, n);
  const levelOf = (v: string | null) => (v === null ? null : cut(v, 50));
  await db.transaction(async (em) => {
    await em.query('DELETE FROM splunk_run_patterns WHERE test_run_id = $1', [run.testRunId]);
    await em.query('DELETE FROM splunk_run_samples WHERE test_run_id = $1', [run.testRunId]);
    await em.query('DELETE FROM splunk_run_services WHERE test_run_id = $1', [run.testRunId]);
    for (const p of patternRows) {
      await em.query(
        `INSERT INTO splunk_run_patterns (test_run_id, system_under_test_id, splunk_config_id, pattern, pattern_key, level, count, first_seen, last_seen, source, organization_id, team_id, created_by, service)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'sampled', $10, $11, 'worker-pipeline', $12)`,
        [run.testRunId, run.systemUnderTestId, p.configId, cut(p.pattern, MAX_LINE_LENGTH), patternKey(p.pattern).slice(0, MAX_LINE_LENGTH),
          levelOf(p.level), Math.round(p.count), p.firstSeen, p.lastSeen, org, run.teamId ?? null, p.service === null ? null : cut(p.service, 255)],
      );
    }
    for (const s of sampleRows) {
      const labels = Object.fromEntries(Object.entries(s.labels).slice(0, 30).map(([k, v]) => [cut(k, 100), cut(String(v), 300)]));
      await em.query(
        `INSERT INTO splunk_run_samples (test_run_id, system_under_test_id, splunk_config_id, "time", level, line, labels, organization_id, team_id, created_by, service)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, 'worker-pipeline', $10)`,
        [run.testRunId, run.systemUnderTestId, s.configId, s.time, levelOf(s.level), cut(s.line, MAX_LINE_LENGTH), JSON.stringify(labels), org, run.teamId ?? null,
          s.service === null ? null : cut(s.service, 255)],
      );
    }
    for (const t of serviceRows) {
      const levels = Object.fromEntries(Object.entries(t.levels).sort((a, b) => b[1] - a[1]).slice(0, 50).map(([k, v]) => [cut(k, 50), Math.round(v)]));
      await em.query(
        `INSERT INTO splunk_run_services (test_run_id, system_under_test_id, splunk_config_id, service, total_lines, error_lines, warn_lines, organization_id, team_id, created_by, level_lines)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'worker-pipeline', $10::jsonb)`,
        [run.testRunId, run.systemUnderTestId, t.configId, cut(t.service, 255), Math.round(t.total), Math.round(t.errors), Math.round(t.warns), org, run.teamId ?? null, JSON.stringify(levels)],
      );
    }
  });
  result.patterns = patternRows.length;
  result.samples = sampleRows.length;
  result.services = serviceRows.length;
  result.source = patternRows.length > 0 ? 'sampled' : null;
  const errorPatterns = patternRows.filter((p) => isSplunkErrorLevel(p.level)).length;
  logger.info(`Splunk snapshot for ${run.testRunId}: ${result.patterns} patterns (${errorPatterns} error, sampled), ${result.samples} sample lines, ${result.services} applications`);
  return result;
}
