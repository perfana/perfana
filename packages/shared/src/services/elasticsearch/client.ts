/**
 * Elasticsearch client, shared by apps/api (connection test, field discovery, preview, run summary)
 * and apps/worker (collection, pattern and sample-line snapshots). The Elasticsearch twin of
 * `../loki/client.ts`, with the same function shapes so its callers port one for one.
 *
 * Perfana never talks to Elasticsearch directly: every call goes through `POST /api/ds/query` on a
 * Grafana instance Perfana already holds credentials for, to the Elasticsearch datasource on it.
 * That needs `datasources:query` only, which a Viewer service account holds; the datasource's index
 * pattern and time field are applied by Grafana and never read by Perfana (root CLAUDE.md, "The
 * Grafana service account needs Viewer").
 *
 * Queries are Grafana's Elasticsearch query model: a Lucene query string (the mapping's filter ANDed
 * with the panel's own), `metrics` (count, avg, percentiles, logs) and `bucketAggs` (terms per
 * grouping field, a date_histogram last). A date_histogram bucket's key is its START, so unlike Loki
 * no sample has to be moved back by a bucket.
 *
 * Native fetch only, and no imports that would pull a dependency into an app that does not declare
 * it: the web app imports the validators from here too.
 * Spec: docs/reference/Features/Elasticsearch Log Metrics (spec).md.
 */

import {
  NO_LABEL_VALUE,
  clusterLogLines,
  describeFetchError,
  hostForLog,
  isErrorLevel,
  isWarnLevel,
  levelOfLine,
  lineShape,
  lokiAuthHeader,
  normalizeLevel,
  patternKey,
  type LokiLogLine,
  type LokiPattern,
} from '../loki/client';

export {
  NO_LABEL_VALUE, clusterLogLines, describeFetchError, hostForLog, isErrorLevel, isWarnLevel, levelOfLine, lineShape, normalizeLevel, patternKey,
};

export interface EsCredentials {
  apiKey?: string | null;
  username?: string | null;
  password?: string | null;
}

export interface EsConnection extends EsCredentials {
  /** Grafana base URL the server calls: the instance's server_url, else its client_url. */
  baseUrl: string;
  /** Grafana organization (grafana_instances.org_id), sent as X-Grafana-Org-Id when numeric. */
  grafanaOrgId?: string | null;
  /** The Elasticsearch datasource's uid on that Grafana. */
  datasourceUid: string;
  /** The date field the date histogram buckets on (elasticsearch_configs.time_field). */
  timeField?: string | null;
  label?: string | null;
}

/** Same contract as grafanaAuthHeader: a token wins, else username + password, else null. */
export const esAuthHeader = (creds: EsCredentials): string | null => lokiAuthHeader(creds);

export class EsError extends Error {
  constructor(
    message: string,
    /** HTTP status, or undefined for a connection-level failure. */
    readonly status?: number,
    /** True for Grafana/Elasticsearch refusing on load (429, 503, rejected execution): retry. */
    readonly retryable = false,
    /** Raw cause chain, for server-side logs only: it can carry the resolved IP:port. */
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'EsError';
  }
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export const ES_MATCHER_OPS = ['=', '!=', '=~', '!~'] as const;
export type EsMatcherOp = (typeof ES_MATCHER_OPS)[number];

export interface EsMatcher {
  field: string;
  op: EsMatcherOp;
  value: string;
}

export interface EsMappingLike {
  matchers: EsMatcher[];
  /** Perfana tags (`frontend`, `db`) a query can target with `$entities[tag]`. Not ES fields. */
  labels?: string[] | null;
}

/** A field name: letters, digits, `_`, `.`, `@` and `-`, not starting with a digit, dot or dash. */
export const FIELD_NAME_RE = /^[a-zA-Z_@][a-zA-Z0-9_.@-]*$/;

/** A field name inside a Lucene query: `-` and `@` escaped (both are special at a term's start). */
function luceneField(field: string): string {
  return field.replace(/([-@])/g, '\\$1');
}

/** A Lucene phrase literal: double-quoted, backslash and quote escaped. */
export function esQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** A Lucene regex literal (`/.../`, anchored by Elasticsearch): forward slashes escaped. */
function esRegex(value: string): string {
  // Lucene's regex token knows only `\/`, not `\\` pairs, so a literal ending in a backslash is read
  // as an escaped closing slash and the rest spills into raw query syntax. validateMatchers refuses it.
  if (value.endsWith('\\')) throw new EsError('An Elasticsearch regex may not end in a backslash');
  // Keep `\x` escape pairs as written; escape a bare `/` and Lucene's extra operators (`@` any string,
  // `~` complement, `&` intersection, `<n-m>` range, `#` empty, `"` string literal), which JS reads as literals. Escaped,
  // both engines agree, so validateMatchers' empty-match check holds for what Elasticsearch runs.
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === '\\') out += c + value[++i];
    else out += '/@~&<>#"'.includes(c) ? `\\${c}` : c;
  }
  return `/${out}/`;
}

/** True when the pattern matches the empty string. JS regex is close enough to decide that. */
function regexMatchesEmpty(pattern: string): boolean {
  try {
    return new RegExp(`^(?:${pattern})$`).test('');
  } catch {
    return false;
  }
}

/**
 * Validate a mapping's matchers. Returns an error message, or null. A mapping whose every matcher
 * accepts anything would read every document the datasource's index pattern covers, so at least one
 * matcher must select something (`=` with a value, or `=~` with a pattern that rejects '').
 */
export function validateMatchers(matchers: EsMatcher[] | null | undefined): string | null {
  if (!Array.isArray(matchers) || matchers.length === 0) return 'An Elasticsearch mapping needs at least one field matcher';
  if (matchers.length > 20) return 'An Elasticsearch mapping takes at most 20 field matchers';
  for (const m of matchers) {
    if (!m || typeof m !== 'object') return 'Invalid field matcher';
    if (!FIELD_NAME_RE.test(m.field ?? '') || (m.field ?? '').length > 255) return `Invalid Elasticsearch field name: "${m.field ?? ''}"`;
    if (!(ES_MATCHER_OPS as readonly string[]).includes(m.op)) return `Invalid matcher operator: "${m.op}"`;
    if (typeof m.value !== 'string' || m.value.length > 500) return `Invalid value for field "${m.field}"`;
    if (m.op === '=~' || m.op === '!~') {
      try {
        new RegExp(m.value);
      } catch {
        return `The regex for field "${m.field}" is not valid`;
      }
      if (m.value.endsWith('\\')) return `The regex for field "${m.field}" may not end in a backslash`;
    }
  }
  const positive = matchers.some((m) =>
    (m.op === '=' && m.value !== '') || (m.op === '=~' && !regexMatchesEmpty(m.value)));
  if (!positive) {
    return 'At least one matcher must select something: use = with a value, or =~ with a pattern that does not match the empty string';
  }
  return null;
}

function matcherQuery(m: EsMatcher): string {
  const f = luceneField(m.field);
  switch (m.op) {
    case '=': return `${f}:${esQuote(m.value)}`;
    case '!=': return `NOT ${f}:${esQuote(m.value)}`;
    case '=~': return `${f}:${esRegex(m.value)}`;
    case '!~': return `NOT ${f}:${esRegex(m.value)}`;
  }
}

/**
 * `service:"shop" AND namespace:/perf-.*\/`. Values are always escaped literals. A leading NOT is
 * preceded by `*:*` so the query never starts with a negation (which Lucene reads as matching
 * nothing in some parsers).
 */
export function buildFilterQuery(matchers: EsMatcher[]): string {
  const parts = [...matchers].sort((a, b) => Number(a.op.startsWith('!')) - Number(b.op.startsWith('!'))).map(matcherQuery);
  return parts.join(' AND ');
}

/** Human-readable form of a mapping, for series suffixes and the card. */
export function describeMatchers(matchers: EsMatcher[]): string {
  return matchers.map((m) => `${m.field}${m.op}${JSON.stringify(m.value)}`).join(', ');
}

/**
 * A panel query's `$entities` / `$entities[tag]` head. One regex for the tag selector, the validator and
 * the expander: if they stripped different heads, the text Lucene runs would not be the text validated.
 */
const ES_QUERY_HEAD = /^\s*\$entities(?:\[([^\]\s"'`{}$\\|]+)\])?/;

/** The mappings a query's `$entities` / `$entities[tag]` reference selects. */
export function selectMappings<T extends EsMappingLike>(query: string, mappings: T[]): T[] {
  const tag = ES_QUERY_HEAD.exec(query)?.[1];
  return tag ? mappings.filter((m) => m.labels?.includes(tag)) : mappings;
}

/** Several mappings as one Lucene query, for an Explore link: Elasticsearch can OR them. */
export function mergedFilter(mappings: EsMappingLike[]): string {
  if (mappings.length === 1) return buildFilterQuery(mappings[0]!.matchers);
  return mappings.map((m) => `(${buildFilterQuery(m.matchers)})`).join(' OR ');
}

/** The mapping narrowed to one value of a field. */
export function withFieldMatcher(mapping: EsMappingLike, field: string, value: string): EsMappingLike {
  if (!FIELD_NAME_RE.test(field)) throw new EsError(`Invalid Elasticsearch field name: ${field}`);
  return { ...mapping, matchers: [...mapping.matchers.filter((m) => m.field !== field), { field, op: '=', value }] };
}

/** `field:"value"`, for narrowing a query to one application. */
export function fieldFilter(field: string, value: string): string {
  if (!FIELD_NAME_RE.test(field)) throw new EsError(`Invalid Elasticsearch field name: ${field}`);
  return `${luceneField(field)}:${esQuote(value)}`;
}

/** A Lucene query narrowed by more clauses, each parenthesised so none can widen another. */
export function andQuery(...parts: Array<string | null | undefined>): string {
  const kept = parts.map((p) => p?.trim()).filter((p): p is string => !!p);
  return kept.length <= 1 ? kept[0] ?? '*' : kept.map((p) => `(${p})`).join(' AND ');
}

// ---------------------------------------------------------------------------
// The user's query
// ---------------------------------------------------------------------------

/**
 * Validate a panel's query. It must be `$entities` (or `$entities[tag]`), optionally followed by a
 * Lucene query string that narrows the mapped documents (`level:ERROR AND NOT logger:health`).
 * Returns an error message, or null.
 *
 * Perfana ANDs it with the mapping's filter inside parentheses, so the only way out of that group is
 * an unbalanced parenthesis: quotes, `/regex/` literals, parentheses and range brackets must all
 * balance. `$` may appear only as `$testRunId`, which becomes a quoted literal. Quote-aware.
 */
export function validateEsQuery(query: string): string | null {
  if (typeof query !== 'string' || !query.trim()) return 'The query is empty';
  if (query.length > 4000) return 'The query is longer than 4000 characters';
  const head = ES_QUERY_HEAD.exec(query);
  if (!head) return 'An Elasticsearch query must start with $entities (or $entities[tag]): Perfana puts the mapped filter there';
  const rest = query.slice(head[0].length);
  if (rest.startsWith('[')) return 'A $entities[tag] may not contain spaces, quotes or brackets';
  // expandQuery substitutes every `$testRunId` textually; the scan below skips an escaped character, so an
  // escaped `\$testRunId` would pass here yet still become `\"<id>"`, shifting the quote pairing.
  if (rest.includes('\\$')) return 'Use $testRunId unescaped (no backslash before $)';
  const stack: string[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i]!;
    if (ch === '\\') { i++; continue; }
    if (ch === '"') {
      let closed = false;
      for (i++; i < rest.length; i++) {
        const c = rest[i]!;
        if (c === '\\') { i++; continue; }
        if (c === '$' && /^\$(entities|testRunId)\b/.test(rest.slice(i))) return 'Use $entities and $testRunId outside a quoted string';
        if (c === '"') { closed = true; break; }
      }
      if (!closed) return 'Unbalanced double quote';
      continue;
    }
    // A range: Lucene acts on nothing inside it (no regex, no parentheses), so a `/` in a range must not
    // be read as a regex that hides a `)` closing the mapping filter's group early.
    if (ch === '[' || ch === '{') {
      let closed = false;
      for (i++; i < rest.length; i++) {
        const c = rest[i]!;
        // No quotes: without them Lucene's range is exactly the text up to the first `]` or `}` (no
        // escapes, no regex, no parentheses), which is what this scan reads. A quoted range term follows
        // longest-match rules (`\"` continues it, a mid-term `"` is plain text) that a validator cannot
        // mirror safely, so it is refused rather than modelled.
        if (c === '"') return 'Quotes are not supported inside a range';
        // The substituted id is a quoted literal, refused here like any quote. A run id is no range bound anyway.
        if (c === '$') return 'Use $testRunId outside a range';
        if (c === ']' || c === '}') { closed = true; break; }
      }
      if (!closed) return 'Unbalanced parentheses or brackets';
      continue;
    }
    // A regex: `/` is never part of a Lucene term, so any unescaped `/` here starts one. Lucene's REGEXPTERM
    // honours only `\/` and takes the longest match, so a `\\` would let it run past the `/` this scan stops
    // at; with every backslash followed by `/`, skipping the `\/` pair reads it exactly as Lucene does.
    if (ch === '/') {
      let closed = false;
      for (i++; i < rest.length; i++) {
        const c = rest[i]!;
        if (c === '\\') {
          if (rest[i + 1] !== '/') return 'Inside a /regex/, a backslash may only escape /';
          i++;
          continue;
        }
        // Substituted, the id's own `/` would end the regex early.
        if (c === '$' && /^\$(entities|testRunId)\b/.test(rest.slice(i))) return 'Use $entities and $testRunId outside a /regex/';
        if (c === '/') { closed = true; break; }
      }
      if (!closed) return 'Unbalanced regex (/.../)';
      continue;
    }
    if (ch === '$') {
      if (/^\$testRunId\b/.test(rest.slice(i))) { i += '$testRunId'.length - 1; continue; }
      return 'Only $entities (at the start) and $testRunId are placeholders';
    }
    if (ch === '(') stack.push(ch);
    if (ch === ')' || ch === ']' || ch === '}') {
      if (stack.pop() !== pairs[ch]) return 'Unbalanced parentheses or brackets';
    }
  }
  if (stack.length > 0) return 'Unbalanced parentheses or brackets';
  return null;
}

/** The Lucene part of a panel's query with `$testRunId` substituted (always as a quoted literal). */
function expandQuery(query: string, testRunId?: string): string {
  const rest = query.replace(ES_QUERY_HEAD, '').trim();
  return testRunId === undefined ? rest : rest.replace(/\$testRunId\b/g, esQuote(testRunId));
}

/** The full Lucene query for one mapping and a panel: `(<mapping filter>) AND (<panel filter>)`. */
export function buildPanelLucene(mapping: EsMappingLike, query: string, testRunId?: string): string {
  const problem = validateEsQuery(query);
  if (problem) throw new EsError(`Refusing to run the query: ${problem}`);
  const matcherProblem = validateMatchers(mapping.matchers);
  if (matcherProblem) throw new EsError(`Refusing to run the query: ${matcherProblem}`);
  return andQuery(buildFilterQuery(mapping.matchers), expandQuery(query, testRunId));
}

// ---------------------------------------------------------------------------
// Metric queries
// ---------------------------------------------------------------------------

/** count | error_rate | sum(f) | avg(f) | max(f) | min(f) | p50..p99(f). Fields may contain dots. */
const AGGREGATION_RE = /^(count|error_rate|(sum|avg|max|min|p\d{1,2})\(([a-zA-Z_@][a-zA-Z0-9_.@-]*)\))$/;

export interface ParsedAggregation {
  kind: 'count' | 'error_rate' | 'sum' | 'avg' | 'max' | 'min' | 'quantile';
  field?: string;
  /** For `quantile`: the percentile, 1..99. */
  percentile?: number;
  /** How the same series from two mappings combine; null = they cannot, keep them apart. */
  combine: 'sum' | 'max' | 'min' | null;
}

export function parseAggregation(raw: string | null | undefined): ParsedAggregation {
  const agg = raw?.trim() || 'count';
  const m = AGGREGATION_RE.exec(agg);
  if (!m) throw new EsError(`Unsupported aggregation: ${agg}. Use count, error_rate, sum(field), avg(field), max(field), min(field) or p95(field)`);
  if (m[1] === 'count') return { kind: 'count', combine: 'sum' };
  if (m[1] === 'error_rate') return { kind: 'error_rate', combine: null };
  const fn = m[2]!;
  const field = m[3]!;
  if (fn.startsWith('p')) {
    const q = Number(fn.slice(1));
    if (!(q >= 1 && q <= 99)) throw new EsError(`Unsupported percentile: ${fn}`);
    return { kind: 'quantile', field, percentile: q, combine: null };
  }
  const kind = fn as 'sum' | 'avg' | 'max' | 'min';
  return { kind, field, combine: kind === 'sum' ? 'sum' : kind === 'max' ? 'max' : kind === 'min' ? 'min' : null };
}

export interface MetricQuerySpec {
  query: string;
  aggregation?: string | null;
  splitBy?: string | null;
  bucketSeconds: number;
  testRunId?: string;
  /** The connection's service field; joins the grouping so every series carries its application. */
  serviceField?: string | null;
  /** The connection's level field: required by `error_rate`, which groups on it. */
  levelField?: string | null;
}

/** The fields a metric query groups by: the split, the service field, and the level for `error_rate`. */
function groupFields(spec: MetricQuerySpec, agg: ParsedAggregation): string[] {
  const out: string[] = [];
  for (const f of [spec.splitBy, spec.serviceField, agg.kind === 'error_rate' ? spec.levelField : null]) {
    if (f && !out.includes(f)) out.push(f);
  }
  return out;
}

/** Terms per grouping field; a document without the field lands in the `(none)` bucket. */
const TERMS_SIZE = 100;

/** Grafana's Elasticsearch query model, the body of one `/api/ds/query` query. */
export interface EsQueryModel {
  query: string;
  metrics: Array<{ id: string; type: string; field?: string; settings?: Record<string, unknown> }>;
  bucketAggs: Array<{ id: string; type: string; field?: string; settings?: Record<string, unknown> }>;
  timeField?: string;
  /** Series naming; `esRangeQuery` sets it from the terms aggregations, so callers leave it out. */
  alias?: string;
}

/**
 * Grafana's Elasticsearch backend puts the terms values of a series in the frame NAME, not in field
 * labels (`INFO afterburner-be`, space-joined, so ambiguous). An alias of `{{term f}}` per terms
 * field, joined by this control character, makes the name parseable back into labels.
 */
const ALIAS_SEP = '\u001f';
const termFieldsOf = (model: EsQueryModel): string[] =>
  model.bucketAggs.filter((a) => a.type === 'terms' && a.field).map((a) => a.field!);

function termsAggs(fields: string[], startId = 10): EsQueryModel['bucketAggs'] {
  return fields.map((field, i) => ({
    id: String(startId + i),
    type: 'terms',
    field,
    settings: { size: String(TERMS_SIZE), order: 'desc', orderBy: '_count', min_doc_count: '1', missing: NO_LABEL_VALUE },
  }));
}

function dateHistogram(timeField: string, bucketSeconds: number): EsQueryModel['bucketAggs'][number] {
  return { id: '2', type: 'date_histogram', field: timeField, settings: { interval: `${Math.max(1, Math.round(bucketSeconds))}s`, min_doc_count: '0', trimEdges: '0' } };
}

/**
 * The query model Perfana sends for one mapping: the mapping's filter ANDed with the panel's, the
 * metric, terms on every grouping field and a date histogram of `bucketSeconds`. Validates what it
 * builds, so no caller can skip it. `error_rate` counts documents per level; the ratio is taken in
 * `esPanelPoints`, after the counts are pooled.
 */
export function buildMetricQuery(mapping: EsMappingLike, spec: MetricQuerySpec, timeField = '@timestamp'): EsQueryModel {
  for (const [what, f] of [['split-by', spec.splitBy], ['service', spec.serviceField], ['time', timeField]] as const) {
    if (f && !FIELD_NAME_RE.test(f)) throw new EsError(`Invalid ${what} field: ${f}`);
  }
  const agg = parseAggregation(spec.aggregation);
  if (agg.kind === 'error_rate' && !(spec.levelField && FIELD_NAME_RE.test(spec.levelField))) {
    throw new EsError('error_rate needs the connection\'s level field');
  }
  const metric: EsQueryModel['metrics'][number] =
    agg.kind === 'count' || agg.kind === 'error_rate' ? { id: '1', type: 'count' }
      : agg.kind === 'quantile' ? { id: '1', type: 'percentiles', field: agg.field, settings: { percents: [String(agg.percentile)] } }
        : { id: '1', type: agg.kind, field: agg.field };
  return {
    query: buildPanelLucene(mapping, spec.query, spec.testRunId),
    metrics: [metric],
    bucketAggs: [...termsAggs(groupFields(spec, agg)), dateHistogram(timeField, spec.bucketSeconds)],
    timeField,
  };
}

/** Documents per (service, level) over the window, one bucket per `stepSeconds`: the Applications table. */
export function serviceLevelQuery(
  mapping: EsMappingLike, serviceField: string, levelField: string, stepSeconds: number, timeField = '@timestamp',
): EsQueryModel {
  for (const f of [serviceField, levelField, timeField]) {
    if (!FIELD_NAME_RE.test(f)) throw new EsError(`Invalid Elasticsearch field name: ${f}`);
  }
  const problem = validateMatchers(mapping.matchers);
  if (problem) throw new EsError(`Refusing to run the query: ${problem}`);
  return {
    query: buildFilterQuery(mapping.matchers),
    metrics: [{ id: '1', type: 'count' }],
    bucketAggs: [...termsAggs([serviceField, levelField]), dateHistogram(timeField, stepSeconds)],
    timeField,
  };
}

const KNOWN_LEVELS = new Set(['error', 'warn', 'info', 'debug', 'trace']);

/** Field names worth trying when the configured level field carries nothing. */
const LEVEL_FIELD_CANDIDATES = ['level', 'log.level', 'severity', 'loglevel', 'level.keyword', 'log.level.keyword', 'severity.keyword'];

export interface EsLevelSource {
  field: string;
  /** Normalised levels seen in the window, e.g. ['error', 'info']. */
  levels: string[];
  /** Share of the window's documents (0..1) that carry one of those levels. */
  coverage: number;
}

const LEVEL_COVERAGE_TARGET = 0.5;

/**
 * Which field of the documents behind `filter` carries their level, over the last hour: the
 * configured field first, then the usual names. The first on which at least half the documents carry
 * a recognisable level (error, warn, info, debug, trace) wins; otherwise the one covering the most,
 * or null when none finds a level. One small terms query per candidate, each allowed to fail (a text
 * field refuses a terms aggregation; that candidate is skipped).
 */
export async function detectEsLevelField(
  conn: EsConnection,
  filter: string,
  configured: string,
  opts: EsRequestOptions = {},
): Promise<EsLevelSource | null> {
  const candidates = [...new Set([configured, ...LEVEL_FIELD_CANDIDATES])].filter((f) => FIELD_NAME_RE.test(f));
  const to = new Date();
  const from = new Date(to.getTime() - 3600_000);
  let best: EsLevelSource | null = null;
  for (const field of candidates) {
    try {
      const series = await esRangeQuery(conn, {
        query: filter || '*',
        metrics: [{ id: '1', type: 'count' }],
        bucketAggs: [...termsAggs([field]), dateHistogram(timeFieldOf(conn), 3600)],
        timeField: timeFieldOf(conn),
      }, from, to, 3600, { timeoutMs: 15_000, ...opts });
      let all = 0;
      let leveled = 0;
      const levels = new Set<string>();
      for (const s of series) {
        const n = s.points.reduce((a, p) => a + p.value, 0);
        all += n;
        const level = normalizeLevel(s.labels[field]);
        if (n > 0 && level && KNOWN_LEVELS.has(level)) { leveled += n; levels.add(level); }
      }
      if (levels.size === 0 || all === 0) continue;
      const found = { field, levels: [...levels].sort(), coverage: leveled / all };
      if (found.coverage >= LEVEL_COVERAGE_TARGET) return found;
      if (!best || found.coverage > best.coverage) best = found;
    } catch {
      // ponytail: a failed candidate is skipped; a dead connection fails every one and yields null
    }
  }
  return best;
}

export interface EsSeries {
  labels: Record<string, string>;
  points: Array<{ time: Date; value: number }>;
}

export interface EsPoint {
  time: Date;
  series: string;
  value: number;
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

export interface EsRequestOptions {
  timeoutMs?: number;
  /** Override for tests. */
  fetchImpl?: typeof fetch;
  /** undici dispatcher from the org's proxy resolver, when the Grafana instance has use_proxy. */
  dispatcher?: unknown;
  /** Called after each query with the exact Lucene query sent, for debug logs. */
  onQuery?: (query: string, info: { frames: number; ms: number; from: Date; to: Date }) => void;
}

const timeFieldOf = (conn: EsConnection): string => conn.timeField?.trim() || '@timestamp';

function baseUrl(conn: EsConnection): string {
  return conn.baseUrl.replace(/\/+$/, '');
}

function requireAuth(conn: EsConnection): string {
  const header = esAuthHeader(conn);
  if (!header) {
    throw new EsError(`Grafana instance ${conn.label ?? hostForLog(conn.baseUrl)} has no credentials configured: set an API key, or a username and password`);
  }
  return header;
}

const RETRYABLE_RE = /too many requests|rejected execution|es_rejected_execution|circuit_breaking|rate limit|try again|temporarily unavailable|timed out/i;

async function request(conn: EsConnection, path: string, init: RequestInit, opts: EsRequestOptions): Promise<unknown> {
  const doFetch = opts.fetchImpl ?? fetch;
  const authorization = requireAuth(conn);
  const headers: Record<string, string> = { Authorization: authorization, Accept: 'application/json', ...((init.headers as Record<string, string>) ?? {}) };
  if (conn.grafanaOrgId && /^\d+$/.test(String(conn.grafanaOrgId))) headers['X-Grafana-Org-Id'] = String(conn.grafanaOrgId);
  let res: Response;
  try {
    res = await doFetch(`${baseUrl(conn)}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
      // Never follow a redirect: the Authorization header must only ever reach the configured host.
      redirect: 'error',
      ...(opts.dispatcher ? { dispatcher: opts.dispatcher } : {}),
    } as RequestInit);
  } catch (err) {
    throw new EsError(`Could not reach Grafana at ${hostForLog(conn.baseUrl)}: ${describeFetchError(err)}`, undefined, false, causeChain(err));
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const message = extractMessage(body) ?? (text && text.length < 300 ? text.trim() : null);
    if (res.status === 401) throw new EsError('Grafana rejected the credentials (401)', 401);
    if (res.status === 403) throw new EsError(`The Grafana service account may not query this datasource (403)${message ? `: ${message}` : ''}`, 403);
    if (res.status === 404 && /datasource|data source/i.test(message ?? '')) {
      throw new EsError(`Grafana has no Elasticsearch datasource with uid "${conn.datasourceUid}" (404)`, 404);
    }
    throw new EsError(message ? `Grafana/Elasticsearch: ${message}` : `Grafana answered HTTP ${res.status}`, res.status,
      res.status === 429 || res.status === 503 || RETRYABLE_RE.test(message ?? ''));
  }
  if (body === null) throw new EsError('Grafana answered with something that is not JSON', res.status);
  return body;
}

function extractMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.message === 'string' && b.message) return b.message;
  if (typeof b.error === 'string' && b.error) return b.error;
  const results = b.results as Record<string, { error?: string }> | undefined;
  if (results) {
    for (const r of Object.values(results)) if (r?.error) return r.error;
  }
  return null;
}

interface DsQueryFrame {
  schema?: { name?: string; fields?: Array<{ name?: string; type?: string; labels?: Record<string, string>; config?: Record<string, unknown> }> };
  data?: { values?: unknown[][] };
}

async function dsQuery(conn: EsConnection, query: EsQueryModel & Record<string, unknown>, from: Date, to: Date, opts: EsRequestOptions): Promise<DsQueryFrame[]> {
  const started = Date.now();
  const body = (await request(conn, '/api/ds/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      queries: [{ refId: 'A', datasource: { type: 'elasticsearch', uid: conn.datasourceUid }, alias: '', ...query }],
      from: String(from.getTime()),
      to: String(to.getTime()),
    }),
  }, opts)) as { results?: Record<string, { error?: string; status?: number; frames?: DsQueryFrame[] }> };
  const result = body.results?.A;
  if (!result) throw new EsError('Grafana answered without a result for the query');
  if (result.error) {
    throw new EsError(`Elasticsearch: ${result.error}`, result.status, result.status === 429 || result.status === 503 || RETRYABLE_RE.test(result.error));
  }
  const frames = result.frames ?? [];
  opts.onQuery?.(query.query, { frames: frames.length, ms: Date.now() - started, from, to });
  return frames;
}

/**
 * Time buckets per request. Elasticsearch refuses a search over `search.max_buckets` (65,536 by
 * default) across every terms x histogram bucket, and the service field is always a terms layer, so
 * long windows are split, and a chunk Elasticsearch still refuses is halved and retried.
 */
const MAX_BUCKETS_PER_REQUEST = 500;
const TOO_MANY_BUCKETS_RE = /too_many_buckets|too many buckets/i;

/**
 * Run a query model over [from, to) with buckets of `stepSeconds`, splitting the window so no request
 * asks for more than MAX_BUCKETS_PER_REQUEST time buckets. Chunks start on bucket boundaries, so
 * no bucket is split across two requests.
 */
export async function esRangeQuery(
  conn: EsConnection,
  model: EsQueryModel,
  from: Date,
  to: Date,
  stepSeconds: number,
  opts: EsRequestOptions = {},
): Promise<EsSeries[]> {
  const stepMs = Math.max(1, Math.round(stepSeconds)) * 1000;
  let chunkMs = MAX_BUCKETS_PER_REQUEST * stepMs;
  const byKey = new Map<string, EsSeries>();
  const termFields = termFieldsOf(model);
  const alias = termFields.map((f) => `{{term ${f}}}`).join(ALIAS_SEP);
  for (let start = Math.floor(from.getTime() / stepMs) * stepMs; start < to.getTime(); start += chunkMs) {
    const end = Math.min(to.getTime(), start + chunkMs);
    let frames: DsQueryFrame[];
    try {
      frames = await dsQuery(conn, { ...model, alias, intervalMs: stepMs, maxDataPoints: MAX_BUCKETS_PER_REQUEST + 1 }, new Date(Math.max(start, from.getTime())), new Date(end), opts);
    } catch (err) {
      // Many terms values x time buckets: halve the chunk (on a bucket boundary) and retry this start.
      if (chunkMs > stepMs && err instanceof EsError && TOO_MANY_BUCKETS_RE.test(err.message)) {
        chunkMs = Math.max(stepMs, Math.floor(chunkMs / stepMs / 2) * stepMs);
        start -= chunkMs;
        continue;
      }
      throw err;
    }
    for (const s of framesToSeries(frames, termFields)) {
      const key = JSON.stringify(Object.entries(s.labels).sort());
      const existing = byKey.get(key);
      // A histogram's extended bounds can repeat the edge bucket in two chunks: keep the first.
      if (existing) {
        const seen = new Set(existing.points.map((p) => p.time.getTime()));
        existing.points.push(...s.points.filter((p) => !seen.has(p.time.getTime())));
      } else byKey.set(key, s);
    }
  }
  return [...byKey.values()];
}

/**
 * Data frames → series. Grafana's Elasticsearch backend returns one frame per series: a time field
 * and a number field. The terms values come from the frame name, split on ALIAS_SEP in the order of
 * `termFields` (see ALIAS_SEP); field labels, should a Grafana version send them, are kept too.
 */
export function framesToSeries(frames: DsQueryFrame[], termFields: string[] = []): EsSeries[] {
  const out: EsSeries[] = [];
  for (const frame of frames ?? []) {
    const fields = frame.schema?.fields ?? [];
    const values = frame.data?.values ?? [];
    const timeIdx = fields.findIndex((f) => f.type === 'time');
    if (timeIdx < 0) continue;
    const times = values[timeIdx] ?? [];
    fields.forEach((f, idx) => {
      if (idx === timeIdx || f.type !== 'number') return;
      const vals = values[idx] ?? [];
      const points: EsSeries['points'] = [];
      for (let i = 0; i < times.length; i++) {
        const t = Number(times[i]);
        const v = vals[i] === null || vals[i] === undefined ? NaN : Number(vals[i]);
        if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
        points.push({ time: new Date(t), value: v });
      }
      const labels: Record<string, string> = { ...(f.labels ?? {}) };
      if (termFields.length > 0) {
        const parts = (frame.schema?.name ?? '').split(ALIAS_SEP);
        termFields.forEach((tf, i) => { if (parts[i] !== undefined && parts[i] !== '' && labels[tf] === undefined) labels[tf] = parts[i]!; });
      }
      out.push({ labels, points });
    });
  }
  return out;
}

export interface PanelQuery {
  query: string;
  aggregation?: string | null;
  splitBy?: string | null;
  maxSeries?: number | null;
  /** Series name when the panel is not split. */
  panelTitle: string;
  /** The connection's service field (default `service`): what names an application. */
  serviceField?: string | null;
  /** The connection's level field, for `error_rate`. */
  levelField?: string | null;
}

/** Between the application and the rest of a per-application series name: `api / error`. */
export const ES_APP_SEPARATOR = ' / ';

/** The part of a series name after its application: `api / error` → `error`. */
export function esSeriesBase(name: string): string {
  const i = name.lastIndexOf(ES_APP_SEPARATOR);
  return i < 0 ? name : name.slice(i + ES_APP_SEPARATOR.length);
}

/**
 * The application one series of one mapping belongs to: the series' own value of the service field
 * (the query groups by it), else the mapping's own `<service field>="x"` matcher, else the mapping
 * itself, described by its matchers.
 */
export function esApplicationOf(labels: Record<string, string>, mapping: EsMappingLike, serviceField: string): string {
  const own = labels[serviceField];
  if (own && own !== NO_LABEL_VALUE) return own;
  const matcher = mapping.matchers.find((m) => m.field === serviceField && m.op === '=' && m.value);
  return matcher ? matcher.value : describeMatchers(mapping.matchers);
}

function seriesNameOf(app: string | null, base: string, split: boolean): string {
  if (app === null) return base;
  return split ? `${app}${ES_APP_SEPARATOR}${base}` : app;
}

export interface PanelResult {
  points: EsPoint[];
  /** Per-mapping Lucene queries actually sent, for logs and the preview. */
  queries: string[];
  /** Series the split produced before the top-N cap. */
  seriesBeforeCap: number;
}

/**
 * Everything one panel collects for a window, with the semantics of `lokiPanelPoints`: one query per
 * mapping its `$entities` selects, each series named per application, capped at `maxSeries` (the
 * rest summed into OTHER where meaningful, per level on a panel split by the level field),
 * `error_rate` as 100 x error documents / all documents pooled across mappings first, `count`
 * zero-filled over the window. Points sit on epoch-aligned buckets (the date histogram's own keys),
 * so ticks re-querying overlapping windows upsert onto the same ds_metrics keys.
 */
export async function esPanelPoints(
  conn: EsConnection,
  panel: PanelQuery,
  mappings: EsMappingLike[],
  from: Date,
  to: Date,
  bucketSeconds: number,
  testRunId: string | undefined,
  opts: EsRequestOptions = {},
): Promise<PanelResult> {
  const selected = selectMappings(panel.query, mappings);
  const agg = parseAggregation(panel.aggregation);
  const bucket = Math.max(1, Math.round(bucketSeconds));
  const bucketMs = bucket * 1000;
  const firstBucket = Math.floor(from.getTime() / bucketMs) * bucketMs;
  const lastBucket = Math.ceil(to.getTime() / bucketMs) * bucketMs - bucketMs;
  const serviceField = panel.serviceField?.trim() || 'service';
  const splitIsService = panel.splitBy === serviceField;
  const isRate = agg.kind === 'error_rate';
  const levelField = panel.levelField ?? '';
  const queries: string[] = [];
  const combined = new Map<string, Map<number, number>>();
  const errorLines = new Map<string, Map<number, number>>();
  const owner = new Map<string, number>();
  const baseOf = new Map<string, string>();
  const add = (target: Map<string, Map<number, number>>, name: string, t: number, v: number) => {
    let byTime = target.get(name);
    if (!byTime) target.set(name, (byTime = new Map()));
    const prev = byTime.get(t);
    if (prev === undefined) byTime.set(t, v);
    else if (agg.combine === 'max') byTime.set(t, Math.max(prev, v));
    else if (agg.combine === 'min') byTime.set(t, Math.min(prev, v));
    else byTime.set(t, prev + v);
  };
  for (const [index, mapping] of selected.entries()) {
    const model = buildMetricQuery(mapping, {
      query: panel.query, aggregation: panel.aggregation, splitBy: panel.splitBy, bucketSeconds: bucket, testRunId,
      serviceField: splitIsService ? null : serviceField, levelField: panel.levelField,
    }, timeFieldOf(conn));
    queries.push(model.query);
    const series = await esRangeQuery(conn, model, new Date(firstBucket), new Date(lastBucket + bucketMs), bucket, opts);
    for (const s of series) {
      const base = panel.splitBy ? (s.labels[panel.splitBy] ?? NO_LABEL_VALUE) : panel.panelTitle;
      const app = splitIsService ? null : esApplicationOf(s.labels, mapping, serviceField);
      let name = seriesNameOf(app, base, !!panel.splitBy);
      if (agg.combine === null && !isRate) {
        const first = owner.get(name);
        if (first !== undefined && first !== index) {
          const tag = ` [${describeMatchers(mapping.matchers)}]`;
          name = app === null ? `${base}${tag}` : seriesNameOf(`${app}${tag}`, base, !!panel.splitBy);
        }
        if (!owner.has(name)) owner.set(name, index);
      }
      baseOf.set(name, base);
      const isError = isRate && isErrorLevel(s.labels[levelField]);
      for (const p of s.points) {
        const t = p.time.getTime();
        if (t < firstBucket || t > lastBucket) continue;
        // A histogram with min_doc_count 0 has a bucket per step even for a series that is silent
        // there; for non-additive metrics that bucket's value is null and was dropped already.
        add(combined, name, t, p.value);
        if (isRate) add(errorLines, name, t, isError ? p.value : 0);
      }
    }
  }

  const limit = Math.max(1, Math.min(100, panel.maxSeries ?? 20));
  const ranked = [...combined.entries()]
    .map(([name, byTime]) => ({ name, byTime, total: [...byTime.values()].reduce((a, b) => a + Math.abs(b), 0) }))
    .filter((r) => !(agg.kind === 'count' && r.total === 0))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const kept = ranked.slice(0, limit);
  const rest = ranked.slice(limit);
  if (isRate) {
    for (const k of kept) {
      const errors = errorLines.get(k.name);
      const rate = new Map<number, number>();
      for (const [t, lines] of k.byTime) if (lines > 0) rate.set(t, (100 * (errors?.get(t) ?? 0)) / lines);
      k.byTime = rate;
    }
  } else if (rest.length > 0 && agg.combine === 'sum') {
    const perLevel = !!panel.splitBy && panel.splitBy === panel.levelField && !splitIsService;
    const others = new Map<string, Map<number, number>>();
    for (const r of rest) {
      const otherName = perLevel ? `OTHER${ES_APP_SEPARATOR}${baseOf.get(r.name) ?? NO_LABEL_VALUE}` : 'OTHER';
      let other = others.get(otherName);
      if (!other) others.set(otherName, (other = new Map()));
      for (const [t, v] of r.byTime) other.set(t, (other.get(t) ?? 0) + v);
    }
    for (const [otherName, other] of others) {
      const existing = kept.find((k) => k.name === otherName);
      if (existing) for (const [t, v] of other) existing.byTime.set(t, (existing.byTime.get(t) ?? 0) + v);
      else kept.push({ name: otherName, byTime: other, total: 0 });
    }
  }

  const zeroFill = agg.kind === 'count';
  const points: EsPoint[] = [];
  for (const { name, byTime } of kept) {
    if (zeroFill) {
      for (let t = firstBucket; t <= lastBucket; t += bucketMs) points.push({ time: new Date(t), series: name, value: byTime.get(t) ?? 0 });
    } else {
      for (const [t, v] of [...byTime.entries()].sort((a, b) => a[0] - b[0])) points.push({ time: new Date(t), series: name, value: v });
    }
  }
  return { points, queries, seriesBeforeCap: ranked.length };
}

// ---------------------------------------------------------------------------
// Log lines
// ---------------------------------------------------------------------------

export type EsLogLine = LokiLogLine;
export type EsPattern = LokiPattern;

/** Fields of a logs frame that are bookkeeping, not something a line is described by. */
const NON_LABEL_FIELDS = new Set(['_source', '_id', '_index', '_type', 'highlight', 'sort', 'id', '_score']);

/** At most this many fields of a document become its labels (the snapshot stores them as jsonb). */
const MAX_LABELS = 30;

/**
 * Logs frames → lines. Grafana's Elasticsearch backend returns one frame per query with a field per
 * flattened document field (plus `_source`); the message field is the line, every other scalar
 * field a label.
 */
export function framesToLogLines(frames: DsQueryFrame[], messageField = 'message', timeField = '@timestamp'): EsLogLine[] {
  const out: EsLogLine[] = [];
  for (const frame of frames ?? []) {
    const fields = frame.schema?.fields ?? [];
    const values = frame.data?.values ?? [];
    const lineIdx = fields.findIndex((f) => f.name === messageField);
    let timeIdx = fields.findIndex((f) => f.name === timeField);
    if (timeIdx < 0) timeIdx = fields.findIndex((f) => f.type === 'time');
    const sourceIdx = fields.findIndex((f) => f.name === '_source');
    if (timeIdx < 0) continue;
    const rows = (values[timeIdx] ?? []).length;
    for (let i = 0; i < rows; i++) {
      const raw = values[timeIdx]?.[i];
      const t = Number(raw);
      const time = Number.isFinite(t) ? new Date(t) : new Date(String(raw));
      if (Number.isNaN(time.getTime())) continue;
      let line = lineIdx >= 0 ? values[lineIdx]?.[i] : undefined;
      if ((line === undefined || line === null) && sourceIdx >= 0) {
        const src = values[sourceIdx]?.[i];
        const doc = typeof src === 'string' ? safeJson(src) : src;
        line = doc && typeof doc === 'object' ? (doc as Record<string, unknown>)[messageField] : undefined;
      }
      if (line === undefined || line === null) continue;
      const labels: Record<string, string> = {};
      fields.forEach((f, idx) => {
        if (Object.keys(labels).length >= MAX_LABELS) return;
        if (idx === lineIdx || idx === timeIdx || !f.name || NON_LABEL_FIELDS.has(f.name)) return;
        const v = values[idx]?.[i];
        if (v === null || v === undefined || typeof v === 'object') return;
        const s = String(v);
        if (s.length > 0 && s.length <= 500) labels[f.name] = s;
      });
      out.push({ time, line: typeof line === 'string' ? line : JSON.stringify(line), labels });
    }
  }
  return out.sort((a, b) => b.time.getTime() - a.time.getTime());
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}

/** Newest documents matching a Lucene query in the window. */
export async function esLogLines(
  conn: EsConnection,
  query: string,
  from: Date,
  to: Date,
  limit: number,
  messageField = 'message',
  opts: EsRequestOptions = {},
): Promise<EsLogLine[]> {
  const size = Math.max(1, Math.min(5000, limit));
  const frames = await dsQuery(conn, {
    query: query || '*',
    metrics: [{ id: '1', type: 'logs', settings: { limit: String(size) } }],
    bucketAggs: [],
    timeField: timeFieldOf(conn),
  }, from, to, opts);
  return framesToLogLines(frames, messageField, timeFieldOf(conn)).slice(0, limit);
}

/** A logs query narrowed to error documents: the level field matched in every casing, else the message text. */
export function errorLinesQuery(filter: string, levelField: string | null, messageField: string): string {
  return levelLinesQuery(filter, levelField, messageField, ['error', 'err', 'fatal', 'critical', 'crit', 'panic', 'emerg', 'emergency', 'alert', 'severe'], ['error', 'exception', 'fatal', 'panic']);
}

export function warnLinesQuery(filter: string, levelField: string | null, messageField: string): string {
  return levelLinesQuery(filter, levelField, messageField, ['warn', 'warning'], ['warn', 'warning']);
}

function levelLinesQuery(filter: string, levelField: string | null, messageField: string, levels: string[], words: string[]): string {
  if (levelField && FIELD_NAME_RE.test(levelField)) {
    const variants = [...new Set(levels.flatMap((l) => [l, l.toUpperCase(), l[0]!.toUpperCase() + l.slice(1)]))];
    return andQuery(filter, `${luceneField(levelField)}:(${variants.map(esQuote).join(' OR ')})`);
  }
  if (!FIELD_NAME_RE.test(messageField)) throw new EsError(`Invalid Elasticsearch field name: ${messageField}`);
  return andQuery(filter, `${luceneField(messageField)}:(${words.join(' OR ')})`);
}

/**
 * The Lucene clause that finds a sampled pattern's lines: its literal parts as phrases on the message
 * field (a pattern is `lineShape` of a line, so its `<_>` placeholders stand for anything). At most
 * the 6 longest parts, to keep the query small.
 */
export function patternFilter(pattern: string, messageField: string): string {
  if (!FIELD_NAME_RE.test(messageField)) throw new EsError(`Invalid Elasticsearch field name: ${messageField}`);
  const parts = pattern.split('<_>').map((p) => p.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).filter((p) => p.length > 1)
    .sort((a, b) => b.length - a.length).slice(0, 6);
  return parts.map((p) => `${luceneField(messageField)}:${esQuote(p)}`).join(' AND ');
}

/** Fallback-only in Elasticsearch: group sampled lines by shape. Counts are over the sample. */
export function clusterEsLines(lines: EsLogLine[], levelField?: string | null): EsPattern[] {
  return clusterLogLines(lines, levelField);
}

// ---------------------------------------------------------------------------
// Fields and values
// ---------------------------------------------------------------------------

/**
 * Field names seen on the newest documents in the window (default: last hour), optionally behind a
 * filter. Elasticsearch's mapping API needs the index name, which only the datasource config holds,
 * so the fields come from a sample of documents instead.
 */
export async function esFields(conn: EsConnection, from: Date, to: Date, filter?: string, opts: EsRequestOptions = {}): Promise<string[]> {
  const frames = await dsQuery(conn, {
    query: filter || '*',
    metrics: [{ id: '1', type: 'logs', settings: { limit: '50' } }],
    bucketAggs: [],
    timeField: timeFieldOf(conn),
  }, from, to, { timeoutMs: 30_000, ...opts });
  const names = new Set<string>();
  for (const frame of frames) {
    for (const f of frame.schema?.fields ?? []) {
      if (f.name && !NON_LABEL_FIELDS.has(f.name) && FIELD_NAME_RE.test(f.name)) names.add(f.name);
    }
  }
  return [...names].sort();
}

/** Values of one field (a terms aggregation, so it must be a keyword field), optionally behind a filter. */
export async function esFieldValues(
  conn: EsConnection,
  field: string,
  from: Date,
  to: Date,
  filter?: string,
  opts: EsRequestOptions = {},
): Promise<string[]> {
  if (!FIELD_NAME_RE.test(field)) throw new EsError(`Invalid Elasticsearch field name: ${field}`);
  const windowSeconds = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / 1000));
  const series = await esRangeQuery(conn, {
    query: filter || '*',
    metrics: [{ id: '1', type: 'count' }],
    bucketAggs: [
      { id: '10', type: 'terms', field, settings: { size: '200', order: 'desc', orderBy: '_count', min_doc_count: '1' } },
      dateHistogram(timeFieldOf(conn), windowSeconds),
    ],
    timeField: timeFieldOf(conn),
  }, from, to, windowSeconds, { timeoutMs: 30_000, ...opts });
  return [...new Set(series.map((s) => s.labels[field]).filter((v): v is string => !!v))].sort();
}

// ---------------------------------------------------------------------------
// Datasources, connection test, deep links
// ---------------------------------------------------------------------------

export interface GrafanaEsDatasource {
  uid: string;
  name: string;
  isDefault: boolean;
  /** The datasource's time field when Grafana exposes it (`jsonData.timeField`). */
  timeField?: string | null;
}

/**
 * The Elasticsearch datasources on a Grafana instance. `/api/frontend/settings` lists the datasources
 * the caller may query and answers for a Viewer; `/api/datasources` needs `datasources:read` (Admin)
 * and is only the fallback. When both refuse, the UI lets the uid be typed in.
 */
export async function grafanaEsDatasources(
  conn: Omit<EsConnection, 'datasourceUid'>,
  opts: EsRequestOptions = {},
): Promise<GrafanaEsDatasource[]> {
  const c: EsConnection = { ...conn, datasourceUid: '' };
  type Ds = { uid?: string; name?: string; type?: string; isDefault?: boolean; jsonData?: { timeField?: string } };
  const map = (name: string, d: Ds): GrafanaEsDatasource => ({
    uid: String(d.uid), name: d.name ?? name, isDefault: !!d.isDefault, timeField: d.jsonData?.timeField ?? null,
  });
  try {
    const settings = (await request(c, '/api/frontend/settings', { method: 'GET' }, { timeoutMs: 15_000, ...opts })) as { datasources?: Record<string, Ds> };
    const list = Object.entries(settings?.datasources ?? {})
      .filter(([, d]) => d?.type === 'elasticsearch' && d.uid)
      .map(([name, d]) => map(name, d));
    if (list.length > 0) return list.sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    if (err instanceof EsError && err.status === undefined) throw err; // unreachable: no point trying again
  }
  const all = (await request(c, '/api/datasources', { method: 'GET' }, { timeoutMs: 15_000, ...opts })) as Ds[];
  return (Array.isArray(all) ? all : [])
    .filter((d) => d?.type === 'elasticsearch' && d.uid)
    .map((d) => map(String(d.name ?? d.uid), d))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Connection test: the fields of the newest documents over the last hour, through the datasource. */
export async function esTestConnection(conn: EsConnection, opts: EsRequestOptions = {}): Promise<{ fields: string[] }> {
  const to = new Date();
  const from = new Date(to.getTime() - 3600_000);
  return { fields: await esFields(conn, from, to, undefined, { timeoutMs: 15_000, ...opts }) };
}

/** Grafana Explore on the datasource, as a logs query with the Lucene query and window. `clientUrl` is browser-facing. */
export function esExploreUrl(
  clientUrl: string,
  grafanaOrgId: string | null | undefined,
  datasourceUid: string,
  query: string,
  from: Date,
  to: Date,
): string {
  const panes = {
    a: {
      datasource: datasourceUid,
      queries: [{
        refId: 'A', query, alias: '', metrics: [{ id: '1', type: 'logs' }], bucketAggs: [],
        datasource: { type: 'elasticsearch', uid: datasourceUid },
      }],
      range: { from: String(from.getTime()), to: String(to.getTime()) },
    },
  };
  const params = new URLSearchParams({ schemaVersion: '1', panes: JSON.stringify(panes) });
  if (grafanaOrgId && /^\d+$/.test(String(grafanaOrgId))) params.set('orgId', String(grafanaOrgId));
  return `${clientUrl.replace(/\/+$/, '')}/explore?${params.toString()}`;
}

function causeChain(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur && typeof cur === 'object'; i++) {
    const e = cur as { name?: string; code?: string; syscall?: string; hostname?: string; address?: string; port?: number; cause?: unknown; errors?: unknown[] };
    const fields = [e.name, e.code, e.syscall, e.hostname, e.address && `${e.address}${e.port ? `:${e.port}` : ''}`]
      .filter((f): f is string => typeof f === 'string' && /^[\w.:\-[\]]{1,255}$/.test(f));
    parts.push(fields.join(' ') || '?');
    cur = e.cause ?? (Array.isArray(e.errors) ? e.errors[0] : undefined);
  }
  return parts.join(' <- ');
}
