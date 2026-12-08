/**
 * Elasticsearch pattern and error-line snapshots for the test run page's Elasticsearch card: the
 * twin of `loki-insights.ts`. Spec: docs/reference/Features/Elasticsearch Log Metrics (spec).md.
 *
 * Taken at analysis, not read live by the card: index retention drops the documents long before
 * Perfana drops the run, and a snapshot makes "new since the baseline" a cheap comparison of keys.
 * Elasticsearch has no patterns API, so patterns are always sampled error and warning lines
 * clustered by shape (`source = 'sampled'`).
 *
 * Best-effort by contract: every failure is logged and returned, never thrown, and a snapshot that
 * comes back empty (the index no longer holds the window) leaves the stored one alone.
 */

import type { Logger } from 'pino';
import {
  andQuery,
  buildFilterQuery,
  clusterEsLines,
  errorLinesQuery,
  esLogLines,
  esRangeQuery,
  fieldFilter,
  isErrorLevel,
  levelOfLine,
  normalizeLevel,
  patternKey,
  serviceLevelQuery,
  warnLinesQuery,
  type EsLogLine,
  type EsPattern,
} from '@perfana/shared/services/elasticsearch/client';
import { jsonbSafeText } from '@perfana/shared/constants';
import type { WorkerDatabaseService } from '../../common/database.service.js';
import { resolveFetchProxyDispatcher } from '../../config/proxy-resolver.js';
import { getCollectableElasticsearchConfigIds } from '../../services/collectable-sources.js';
import {
  elasticsearchConfigBelongsTo,
  elasticsearchConnectionOf,
  loadElasticsearchConfig,
  loadElasticsearchMappings,
} from './incremental/elasticsearch-collector.js';
import { mergePatterns, pickServices, selectPatterns, serviceTotalsFrom, type ServiceTotals } from './loki-insights.js';

export const ELASTICSEARCH_SAMPLE_ERRORS = 50;
export const ELASTICSEARCH_SAMPLE_WARNINGS = 20;
const SERVICE_TOP_PATTERNS = 10;
const SERVICE_PROBLEM_PATTERNS = 5;
const SERVICE_SAMPLE_ERRORS = 10;
const SERVICE_SAMPLE_WARNINGS = 5;
/** Error and warning lines each sampled for clustering into patterns (2,000 in all). */
const PATTERN_SAMPLE_LINES = 1000;
const MAX_LINE_LENGTH = 2000;

export interface ElasticsearchInsightsResult {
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

function lineLevel(line: EsLogLine, levelField: string): string | null {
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

type PatternRow = EsPattern & { configId: string; service: string | null };
type SampleRow = EsLogLine & { configId: string; level: string | null; service: string | null };
type ServiceRow = ServiceTotals & { configId: string };

/**
 * Snapshot every collectable Elasticsearch connection of the run: over all mapped documents
 * (service NULL), and per application (the connection's service field): lines / errors / warnings
 * per service, and patterns and lines for the busiest `LOKI_MAX_SERVICES` (20). Replaces the run's
 * stored rows only when something was found.
 */
export async function snapshotElasticsearchInsights(
  db: WorkerDatabaseService,
  logger: Logger,
  run: RunForInsights,
): Promise<ElasticsearchInsightsResult> {
  const result: ElasticsearchInsightsResult = { patterns: 0, samples: 0, services: 0, source: null, errors: [] };
  if (!run.startTime || !run.endTime) {return result;}
  const from = new Date(run.startTime);
  const to = new Date(run.endTime);
  const present = await db.query<{ ok: boolean }>(`SELECT to_regclass('public.elasticsearch_run_patterns') IS NOT NULL AS ok`);
  if (!present[0]?.ok) {return result;}

  const configIds = await getCollectableElasticsearchConfigIds(db, run);
  if (configIds.length === 0) {return result;}
  const allMappings = await loadElasticsearchMappings(db, run);

  const patternRows: PatternRow[] = [];
  const sampleRows: SampleRow[] = [];
  const serviceRows: ServiceRow[] = [];
  const step = Math.max(60, Math.ceil((to.getTime() - from.getTime()) / 1000 / 200));
  const byTime = (a: EsLogLine, b: EsLogLine) => b.time.getTime() - a.time.getTime();
  const errMsg = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');

  for (const configId of configIds) {
    const config = await loadElasticsearchConfig(db, configId);
    if (!config) {
      // Counted as a failure so the other connections' rows do not replace a complete stored snapshot.
      result.errors.push(`Elasticsearch connection ${configId} could not be loaded`);
      continue;
    }
    if (!elasticsearchConfigBelongsTo(config, run.organizationId)) {
      result.errors.push(`Elasticsearch connection ${config.label} belongs to another organization than this run`);
      continue;
    }
    const conn = elasticsearchConnectionOf(config);
    const dispatcher = await resolveFetchProxyDispatcher(config.organization_id, config.use_proxy);
    const opts = { dispatcher, timeoutMs: 60_000 };
    const mappings = allMappings.filter((m) => m.elasticsearch_config_id === configId).map((m) => ({ matchers: m.matchers, labels: m.labels }));
    if (mappings.length === 0) {continue;}
    const level = config.level_field || 'level';
    const serviceField = config.service_field || 'service';
    const message = config.message_field || 'message';
    const lines = (q: string, limit: number) => esLogLines(conn, q, from, to, limit, message, opts);
    // Error lines by the level field, else (a field that matches nothing) by the usual words in the message.
    const errorLines = async (filter: string, limit: number) => {
      const found = await lines(errorLinesQuery(filter, level, message), limit);
      return found.length > 0 ? found : lines(errorLinesQuery(filter, null, message), limit);
    };

    // 1. Newest error and warning lines, and 2. a larger sample of both, clustered into patterns.
    const errors: EsLogLine[] = [];
    const warns: EsLogLine[] = [];
    const sampled: EsLogLine[] = [];
    for (const m of mappings) {
      const filter = buildFilterQuery(m.matchers);
      try {
        const errSample = await errorLines(filter, PATTERN_SAMPLE_LINES);
        const warnSample = await lines(warnLinesQuery(filter, level, message), PATTERN_SAMPLE_LINES);
        errors.push(...errSample.slice(0, ELASTICSEARCH_SAMPLE_ERRORS));
        warns.push(...warnSample.slice(0, ELASTICSEARCH_SAMPLE_WARNINGS));
        sampled.push(...errSample, ...warnSample);
      } catch (err) {
        result.errors.push(`Elasticsearch sample lines for ${filter}: ${errMsg(err)}`);
      }
    }
    for (const l of errors.sort(byTime).slice(0, ELASTICSEARCH_SAMPLE_ERRORS)) {sampleRows.push({ ...l, configId, level: lineLevel(l, level) ?? 'error', service: null });}
    for (const l of warns.sort(byTime).slice(0, ELASTICSEARCH_SAMPLE_WARNINGS)) {sampleRows.push({ ...l, configId, level: lineLevel(l, level) ?? 'warn', service: null });}
    for (const p of selectPatterns(mergePatterns([clusterEsLines(sampled, level)]))) {patternRows.push({ ...p, configId, service: null });}

    // 3. Per application: documents per (service, level) over the window.
    const totals = new Map<string, ServiceTotals>();
    for (const m of mappings) {
      try {
        const series = await esRangeQuery(conn, serviceLevelQuery(m, serviceField, level, step, config.time_field), from, to, step, opts);
        serviceTotalsFrom(series, serviceField, level, totals);
      } catch (err) {
        result.errors.push(`Elasticsearch documents per ${serviceField} for ${buildFilterQuery(m.matchers)}: ${errMsg(err)}`);
      }
    }
    for (const t of totals.values()) {serviceRows.push({ ...t, configId });}
    const picked = pickServices([...totals.values()]);
    if (picked.length === 0) {
      if (totals.size > 0) {logger.info(`Elasticsearch snapshot for ${run.testRunId}: no document carries the field "${serviceField}", no per-application patterns`);}
      continue;
    }

    await inPool(picked.map((svc) => async () => {
      const svcErrors: EsLogLine[] = [];
      const svcWarns: EsLogLine[] = [];
      for (const m of mappings) {
        const filter = andQuery(buildFilterQuery(m.matchers), fieldFilter(serviceField, svc.service));
        try {
          svcErrors.push(...await errorLines(filter, SERVICE_SAMPLE_ERRORS));
          if (svc.warns > 0) {svcWarns.push(...await lines(warnLinesQuery(filter, level, message), SERVICE_SAMPLE_WARNINGS));}
        } catch (err) {
          result.errors.push(`Elasticsearch lines for ${serviceField}=${svc.service}: ${errMsg(err)}`);
        }
      }
      for (const l of svcErrors.sort(byTime).slice(0, SERVICE_SAMPLE_ERRORS)) {sampleRows.push({ ...l, configId, level: lineLevel(l, level) ?? 'error', service: svc.service });}
      for (const l of svcWarns.sort(byTime).slice(0, SERVICE_SAMPLE_WARNINGS)) {sampleRows.push({ ...l, configId, level: lineLevel(l, level) ?? 'warn', service: svc.service });}
    }), Math.max(1, config.max_concurrent_queries));

    // Patterns per application: the already-sampled lines, clustered per service.
    const wanted = new Set(picked.map((p) => p.service));
    const bySvc = new Map<string, EsLogLine[]>();
    for (const l of sampled) {
      const svc = l.labels[serviceField];
      if (svc && wanted.has(svc)) {bySvc.set(svc, [...(bySvc.get(svc) ?? []), l]);}
    }
    for (const [svc, svcLines] of bySvc) {
      for (const p of selectPatterns(clusterEsLines(svcLines, level), SERVICE_TOP_PATTERNS, SERVICE_PROBLEM_PATTERNS)) {
        patternRows.push({ ...p, configId, service: svc });
      }
    }
  }

  if (patternRows.length === 0 && sampleRows.length === 0 && serviceRows.length === 0) {
    if (result.errors.length === 0) {logger.info(`Elasticsearch snapshot for ${run.testRunId}: nothing in the run window, stored snapshot left as it was`);}
    return result;
  }

  const org = run.organizationId;
  if (!org) {
    result.errors.push('Run has no organization; Elasticsearch snapshot not stored');
    return result;
  }
  // A partial failure must not replace what an earlier analysis stored: the window may have aged
  // out of the index since, so the old rows can be the only copy.
  if (result.errors.length > 0) {
    const stored = await db.query<{ present: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM elasticsearch_run_patterns WHERE test_run_id = $1) OR EXISTS (SELECT 1 FROM elasticsearch_run_samples WHERE test_run_id = $1) OR EXISTS (SELECT 1 FROM elasticsearch_run_services WHERE test_run_id = $1) AS present',
      [run.testRunId],
    );
    if (stored[0]?.present) {
      logger.warn(`Elasticsearch snapshot for ${run.testRunId}: ${result.errors.length} part(s) failed, stored snapshot kept rather than replaced with a partial one`);
      return result;
    }
  }
  const cut = (v: string, n: number) => jsonbSafeText(v).slice(0, n);
  const levelOf = (v: string | null) => (v === null ? null : cut(v, 50));
  await db.transaction(async (em) => {
    await em.query('DELETE FROM elasticsearch_run_patterns WHERE test_run_id = $1', [run.testRunId]);
    await em.query('DELETE FROM elasticsearch_run_samples WHERE test_run_id = $1', [run.testRunId]);
    await em.query('DELETE FROM elasticsearch_run_services WHERE test_run_id = $1', [run.testRunId]);
    for (const p of patternRows) {
      await em.query(
        `INSERT INTO elasticsearch_run_patterns (test_run_id, system_under_test_id, elasticsearch_config_id, pattern, pattern_key, level, count, first_seen, last_seen, source, organization_id, team_id, created_by, service)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'sampled', $10, $11, 'worker-pipeline', $12)`,
        [run.testRunId, run.systemUnderTestId, p.configId, cut(p.pattern, MAX_LINE_LENGTH), patternKey(p.pattern).slice(0, MAX_LINE_LENGTH),
          levelOf(p.level), Math.round(p.count), p.firstSeen, p.lastSeen, org, run.teamId ?? null, p.service === null ? null : cut(p.service, 255)],
      );
    }
    for (const s of sampleRows) {
      const labels = Object.fromEntries(Object.entries(s.labels).slice(0, 30).map(([k, v]) => [cut(k, 100), cut(String(v), 300)]));
      await em.query(
        `INSERT INTO elasticsearch_run_samples (test_run_id, system_under_test_id, elasticsearch_config_id, "time", level, line, labels, organization_id, team_id, created_by, service)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, 'worker-pipeline', $10)`,
        [run.testRunId, run.systemUnderTestId, s.configId, s.time, levelOf(s.level), cut(s.line, MAX_LINE_LENGTH), JSON.stringify(labels), org, run.teamId ?? null,
          s.service === null ? null : cut(s.service, 255)],
      );
    }
    for (const t of serviceRows) {
      const levels = Object.fromEntries(Object.entries(t.levels).sort((a, b) => b[1] - a[1]).slice(0, 50).map(([k, v]) => [cut(k, 50), Math.round(v)]));
      await em.query(
        `INSERT INTO elasticsearch_run_services (test_run_id, system_under_test_id, elasticsearch_config_id, service, total_lines, error_lines, warn_lines, organization_id, team_id, created_by, level_lines)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'worker-pipeline', $10::jsonb)`,
        [run.testRunId, run.systemUnderTestId, t.configId, cut(t.service, 255), Math.round(t.total), Math.round(t.errors), Math.round(t.warns), org, run.teamId ?? null, JSON.stringify(levels)],
      );
    }
  });
  result.patterns = patternRows.length;
  result.samples = sampleRows.length;
  result.services = serviceRows.length;
  result.source = patternRows.length > 0 ? 'sampled' : null;
  const errorPatterns = patternRows.filter((p) => isErrorLevel(p.level)).length;
  logger.info(`Elasticsearch snapshot for ${run.testRunId}: ${result.patterns} patterns (${errorPatterns} error, sampled), ${result.samples} sample lines, ${result.services} applications`);
  return result;
}
