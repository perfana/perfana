/**
 * Splunk Platform REST client, shared by apps/api (connection test, discovery, preview) and
 * apps/worker (collection). Native fetch only: this module must not pull a dependency into an
 * app that does not declare it. Spec: docs/reference/Features/Splunk Log Metrics (spec).md.
 */

// The level and line helpers are the Loki ones: the Splunk model is Loki's with the nouns changed,
// so the level sets, the line shape and the pattern clustering must not drift between the two.
import {
  clusterLogLines,
  isErrorLevel,
  isWarnLevel,
  levelOfLine,
  levelPairPattern,
  levelWordPattern,
  lineShape,
  normalizeLevel,
  patternKey,
  type LokiLogLine,
  type LokiPattern,
} from '../loki/client';

export { clusterLogLines, isErrorLevel, isWarnLevel, levelOfLine, lineShape, normalizeLevel, patternKey, type LokiLogLine, type LokiPattern };

export interface SplunkCredentials {
  apiToken?: string | null;
  username?: string | null;
  password?: string | null;
}

export interface SplunkConnection extends SplunkCredentials {
  /** Management URL, e.g. https://splunk.example.com:8089 — never Splunk Web's :8000. */
  host: string;
  splunkApp?: string | null;
  label?: string | null;
}

/** Same contract as grafanaAuthHeader: a token wins, else username + password, else null. */
export function splunkAuthHeader(creds: SplunkCredentials): string | null {
  const token = creds?.apiToken?.trim();
  if (token) return `Bearer ${token}`;
  const username = creds?.username?.trim();
  const password = creds?.password; // not trimmed: whitespace can be part of a password
  if (username && password) {
    return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  }
  return null;
}

export class SplunkError extends Error {
  constructor(
    message: string,
    /** HTTP status, or undefined for a connection-level failure. */
    readonly status?: number,
    /** True when Splunk refused the search for its concurrency quota; retry, do not fail the range. */
    readonly retryable = false,
    /** Raw cause chain, for server-side logs only: it can carry the resolved IP:port. */
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'SplunkError';
  }
}

/** Splunk string literal: double-quoted, with backslash and quote escaped. */
export function splQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export interface SplunkEntityMappingLike {
  indexName: string;
  sourcetype?: string | null;
  hostPattern?: string | null;
  /** Search terms AND-ed inside this mapping's clause (validateSplunkEventFilter). */
  eventFilter?: string | null;
  labels?: string[] | null;
}

/**
 * The `$entities` expansion: one parenthesised clause per mapping, OR-ed. `label` keeps only
 * mappings carrying it (`$entities[backend]`). Returns null when nothing is in scope — the caller
 * must then not run the query at all.
 */
export function buildEntitiesClause(mappings: SplunkEntityMappingLike[], label?: string): string | null {
  const selected = label ? mappings.filter((m) => m.labels?.includes(label)) : mappings;
  if (selected.length === 0) return null;
  const clauses = selected.map((m) => {
    const parts = [`index=${splQuote(m.indexName)}`];
    if (m.sourcetype) parts.push(`sourcetype=${splQuote(m.sourcetype)}`);
    // A quoted value keeps Splunk's * wildcard, so host_pattern "app-*" still matches app-01.
    if (m.hostPattern) parts.push(`host=${splQuote(m.hostPattern)}`);
    const eventFilter = m.eventFilter?.trim();
    if (eventFilter) {
      // Re-checked here, not only on save: the clause is the scope every search runs under, and a
      // row written by SQL never met the API's check.
      const problem = validateSplunkEventFilter(eventFilter);
      if (problem) throw new SplunkError(`Splunk source index=${m.indexName} has an unusable event filter: ${problem}`);
      parts.push(`(${eventFilter})`);
    }
    return `(${parts.join(' ')})`;
  });
  return clauses.length === 1 ? clauses[0]! : `(${clauses.join(' OR ')})`;
}

/** Replace `$entities` / `$entities[label]` and `$testRunId`. Returns null if an `$entities` reference resolves to nothing. */
export function expandSplTemplate(
  spl: string,
  mappings: SplunkEntityMappingLike[],
  testRunId?: string,
): string | null {
  let empty = false;
  let out = spl.replace(/\$entities(?:\[([^\]]+)\])?/g, (_m, label?: string) => {
    const clause = buildEntitiesClause(mappings, label);
    if (clause === null) {
      empty = true;
      return '';
    }
    return clause;
  });
  if (testRunId !== undefined) out = out.replace(/\$testRunId/g, splQuote(testRunId));
  return empty ? null : out;
}

/**
 * The search a user filter actually runs as: the mapped sources FIRST, as their own search, and the
 * user's filter piped after it as `| search <filter>`. A later search can only narrow an earlier
 * one, so nothing a user writes — `$entities OR index=_audit` included — can read outside the
 * mapped sources. The outer clause is the union of the mappings every `$entities[...]` reference in
 * the filter names (all mappings for a bare `$entities`). Returns null when that is empty.
 */
export function scopeSplFilter(
  spl: string,
  mappings: SplunkEntityMappingLike[],
  testRunId?: string,
): string | null {
  // undefined = a bare $entities (every mapping); a string = $entities[label].
  const labels: Array<string | undefined> = [...spl.matchAll(/\$entities(?:\[([^\]]+)\])?/g)].map((m) => m[1]);
  if (labels.length === 0) return null;
  const scoped = labels.includes(undefined)
    ? mappings
    : mappings.filter((m) => labels.some((l) => l && m.labels?.includes(l)));
  const outer = buildEntitiesClause(scoped);
  const user = expandSplTemplate(spl, mappings, testRunId);
  if (outer === null || user === null) return null;
  return `${outer} | search ${user}`;
}

/**
 * Commands a Perfana filter may pipe through. An allowlist, because a denylist of "dangerous"
 * commands is always one command short. Everything here is a streaming, read-only transform;
 * Perfana appends `| timechart` itself. The Splunk role behind the token is still the real
 * boundary (read-only, limited indexes) — this check keeps an org member from using the org's
 * token for more than shaping a time series.
 */
export const ALLOWED_SPL_COMMANDS = ['search', 'where', 'rex', 'eval', 'fields', 'rename', 'regex', 'spath', 'fillnull'] as const;

/**
 * Time modifiers a filter may not carry: Perfana sends the run window as earliest_time/latest_time.
 * Checked only when a filter is saved or previewed (`timeModifiers: true`), where the user's terms
 * lead the search. At send time the filter sits after Perfana's own `<sources> | search`, where a
 * modifier cannot widen the window, so a panel that already runs is never refused there.
 * Only search segments (the leading terms and `| search`) count; `| eval endtime=...` is a field.
 * Double-quoted text is skipped; a dotted or `$` name (`json.latest=`) is a field, not a modifier.
 */
const TIME_MODIFIER_RE =
  /(?:^|[^\w.$])_?(?:index_)?(?:earliest|latest)\s*=|(?<![\w.$])(?:starttimeu?|endtimeu?|(?:start|end)?(?:days|hours|minutes|months)ago|searchtimespan(?:days|hours|minutes|months))\s*=/i;

/**
 * Validate a user filter. Returns an error message, or null when it is acceptable.
 * Quote-aware: `|`, `[` and backticks inside a double-quoted string (a rex pattern) are literal.
 */
export function validateSplFilter(spl: string, opts: { timeModifiers?: boolean } = {}): string | null {
  const segments: string[] = [];
  let current = '';
  // Each segment with its double-quoted strings blanked, for the time-modifier check.
  const unquotedSegments: string[] = [];
  let unquoted = '';
  let inQuote = false;
  let inSingle = false;
  for (let i = 0; i < spl.length; i++) {
    const ch = spl[i]!;
    if (inSingle) {
      // eval/where read '...' as a field name. A double quote, pipe, bracket or backtick inside
      // one would desynchronise this tokenizer from Splunk's (`'"' | outputlookup x | '"'` looks
      // like one double-quoted string here), so none of them is allowed in a single-quoted name.
      if (ch === '"' || ch === '|' || ch === '[' || ch === '`' || ch === '$' || ch === '\\') {
        return 'A single-quoted field name may not contain quotes, pipes, brackets, backticks, $ or backslashes';
      }
      current += ch;
      // A single-quoted name is not a literal: a modifier spelled inside one still counts.
      unquoted += ch === "'" ? ' ' : ch;
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inQuote) {
      // A placeholder expands to quoted text, which would close this string and turn the rest of
      // it into SPL. Placeholders belong outside strings.
      if (ch === '$' && /^\$(entities|testRunId)\b/.test(spl.slice(i))) {
        return 'Use $entities and $testRunId outside a quoted string';
      }
      current += ch;
      if (ch === '\\' && i + 1 < spl.length) {
        current += spl[++i];
      } else if (ch === '"') {
        inQuote = false;
      }
      continue;
    }
    if (ch === '\\') {
      // Outside a string Splunk reads \" as an escaped quote, not the start of one; treating it
      // as an opening quote here would hide a following pipe from the allowlist. Refuse instead.
      return 'A backslash is only allowed inside a double-quoted string';
    } else if (ch === '"') {
      inQuote = true;
      current += ch;
      unquoted += ' ';
    } else if (ch === "'") {
      inSingle = true;
      current += ch;
      unquoted += ' ';
    } else if (ch === '$' && /^\$entities\[[^\]\s"'|`[$\\]+\]/.test(spl.slice(i))) {
      // A labelled reference is expanded by Perfana before the search runs; its brackets are not a subsearch.
      const token = /^\$entities\[[^\]\s"'|`[$\\]+\]/.exec(spl.slice(i))![0];
      current += token;
      unquoted += ' ';
      i += token.length - 1;
    } else if (ch === '`') {
      return 'Search macros (backticks) are not allowed';
    } else if (ch === '[') {
      return 'Subsearches ([ ... ]) are not allowed';
    } else if (ch === '|') {
      segments.push(current);
      unquotedSegments.push(unquoted);
      current = '';
      unquoted = '';
    } else {
      current += ch;
      unquoted += ch;
    }
  }
  if (inQuote) return 'Unbalanced double quote';
  if (inSingle) return 'Unbalanced single quote';
  segments.push(current);
  unquotedSegments.push(unquoted);
  if (!segments[0]!.trim()) return 'The filter must start with search terms, not a pipe';
  const searchSegment = (i: number) => i === 0 || /^\s*search\b/i.test(segments[i]!);
  for (let i = 0; opts.timeModifiers && i < unquotedSegments.length; i++) {
    const m = searchSegment(i) ? TIME_MODIFIER_RE.exec(unquotedSegments[i]!) : null;
    if (m) {
      // Name the modifier the filter used: the regex accepts some 25 spellings.
      const name = m[0].replace(/^[^\w]/, '').replace(/\s*=$/, '');
      return `Leave out the time modifier "${name}": Perfana sets the time range from the test run`;
    }
  }
  for (const seg of segments.slice(1)) {
    const cmd = seg.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    if (!(ALLOWED_SPL_COMMANDS as readonly string[]).includes(cmd)) {
      return `The SPL command "${cmd || '(empty)'}" is not allowed. Allowed after a pipe: ${ALLOWED_SPL_COMMANDS.join(', ')}`;
    }
  }
  return null;
}

/**
 * Validate a source's event filter. Returns an error message, or null when it is acceptable (blank
 * included). It is pasted INSIDE the source's parenthesised `$entities` clause, so it may hold search
 * terms only: a pipe would end the source search, and an unbalanced `)` would close the clause and let
 * `) OR (index=_audit` read outside the mapped source. Everything validateSplFilter refuses (macros,
 * subsearches, time modifiers) is refused too.
 */
export function validateSplunkEventFilter(filter: string): string | null {
  const f = filter.trim();
  if (!f) return null;
  if (f.length > 2000) return 'The event filter is longer than 2000 characters';
  if (/\$(entities|testRunId)\b/.test(f)) return 'An event filter cannot use $entities or $testRunId';
  const problem = validateSplFilter(f, { timeModifiers: true });
  if (problem) return problem;
  // Only a double quote quotes in search terms. A single quote is an ordinary character to Splunk
  // here, so treating it as a string would hide `'a) OR (index=_audit'` from the count below.
  let depth = 0;
  let inDouble = false;
  for (let i = 0; i < f.length; i++) {
    const ch = f[i]!;
    if (inDouble) {
      if (ch === '\\') i++;
      else if (ch === '"') inDouble = false;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '|') {
      return 'An event filter holds search terms only, with no pipe: objStore IN ("A", "B")';
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')' && --depth < 0) {
      return 'Unbalanced parentheses';
    }
  }
  return depth === 0 ? null : 'Unbalanced parentheses';
}

export interface TimechartQuery {
  /** Expanded filter (no time bounds, no timechart). */
  filter: string;
  from: Date;
  to: Date;
  bucketSeconds: number;
  /** count | dc(field) | avg(field) | p95(field) ... */
  aggregation?: string | null;
  splitBy?: string | null;
  maxSeries?: number | null;
}

const AGGREGATION_RE = /^(count|(dc|avg|sum|min|max|median|p\d{1,2}|perc\d{1,2})\([A-Za-z_][\w.]*\))$/;
const FIELD_RE = /^[A-Za-z_][\w.]*$/;

/**
 * A field name from a saved connection row, checked before it goes into SPL. The config's
 * service and level fields are user-controlled text, so every builder that interpolates one
 * passes it through here (the panel builders did; the snapshot builders did not until this check).
 */
export function checkField(what: string, f: string): string {
  if (!FIELD_RE.test(f)) throw new SplunkError(`Invalid ${what} field: ${f}`);
  return f;
}

/** The snapshot's scope clause must also pass the filter validator: it is the only text there the user can shape. */
function checkScoped(scoped: string): string {
  const problem = validateSplFilter(`search ${scoped}`);
  if (problem) throw new SplunkError(`Refusing to run the search: ${problem}`);
  return scoped;
}

/**
 * The run window as the export endpoint's `earliest_time` / `latest_time` parameters, epoch seconds.
 * Sent as parameters, never inline in the search: an inline `earliest=<epoch> latest=<epoch>` in a
 * REST export returned no rows from a real Splunk while the same search over the same window, with
 * the range in the time picker ("Open in Splunk"), showed data.
 */
export function timechartTimeRange(q: Pick<TimechartQuery, 'from' | 'to'>): { earliestTime: string; latestTime: string } {
  return {
    earliestTime: String(Math.floor(q.from.getTime() / 1000)),
    latestTime: String(Math.ceil(q.to.getTime() / 1000)),
  };
}

/** Perfana owns the time bounds and bucketing; the user only ever writes `filter`. The bounds travel separately, see timechartTimeRange. */
export function buildTimechartSearch(q: TimechartQuery): string {
  const aggregation = q.aggregation?.trim() || 'count';
  if (!AGGREGATION_RE.test(aggregation)) throw new SplunkError(`Unsupported aggregation: ${aggregation}`);
  if (q.splitBy && !FIELD_RE.test(q.splitBy)) throw new SplunkError(`Invalid split-by field: ${q.splitBy}`);
  const span = Math.max(1, Math.round(q.bucketSeconds));
  const limit = Math.max(1, Math.min(100, q.maxSeries ?? 20));
  const by = q.splitBy ? ` by ${q.splitBy} limit=${limit} useother=t` : '';
  const filter = q.filter.trim().replace(/^search\s+/i, '');
  // Validate what is actually sent, after expansion — not only what was saved.
  const problem = validateSplFilter(filter);
  if (problem) throw new SplunkError(`Refusing to run the search: ${problem}`);
  return `search ${filter} | timechart span=${span}s ${aggregation}${by}`;
}

export interface TimechartPoint {
  time: Date;
  series: string;
  value: number;
}

export interface ExportStats {
  lines: number;
  finalRows: number;
  previewRows: number;
  /** True when Splunk sent no final (preview:false) row and the last preview set was used. */
  usedPreview: boolean;
  /** Rows actually returned, and the columns of the first one (for "rows but no series" diagnosis). */
  rows: number;
  columns: string[];
  /** `_time` of the first row, raw, so an unparseable timestamp can be named in the log. */
  firstTime?: string;
}

/**
 * Rows came back but none carries a value column: a timechart `by <field>` over events that do not
 * have that field returns one row per bucket with only `_time`/`_span`. Say so, naming the field,
 * instead of the bare "no data". Returns null when that is not the case.
 */
export function explainEmptyTimechart(stats: ExportStats | undefined, splitBy?: string | null): string | null {
  if (!stats || stats.rows === 0) return null;
  if (stats.columns.some((k) => !k.startsWith('_'))) {
    // Value columns but no points: every row's _time failed to parse.
    return parseSplunkTime(stats.firstTime) ? null
      : `Splunk returned ${stats.rows} rows with columns ${stats.columns.join(', ')}, but _time "${stats.firstTime ?? ''}" is not a timestamp Perfana can read.`;
  }
  const field = splitBy?.trim();
  return `Splunk returned ${stats.rows} rows with only the columns ${stats.columns.join(', ') || '(none)'}, so there is nothing to plot`
    + (field
      ? `: no event in the window has the field "${field}". Check the field name (the Splunk tab preview lists the fields your events have) or the connection's App, where search-time field extractions live.`
      : '.');
}

/**
 * Parse an export stream body (output_mode=json: one JSON object per line). Throws SplunkError on
 * a FATAL/ERROR message line — a failed search must never read as "collected, 0 points".
 */
export function parseExportStream(body: string): { rows: Array<Record<string, unknown>>; stats: ExportStats } {
  const finals: Array<Record<string, unknown>> = [];
  let previewSet: Array<Record<string, unknown>> = [];
  let lines = 0;
  let previewRows = 0;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    lines++;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      // A truncated last line means the stream was cut — that is a failure, not a short result.
      throw new SplunkError('Splunk export stream ended mid-record');
    }
    const messages = obj.messages as Array<{ type?: string; text?: string }> | undefined;
    const fatal = messages?.find((m) => m.type === 'FATAL' || m.type === 'ERROR');
    if (fatal) throw toSearchError(fatal.text ?? 'Splunk search failed');
    const result = obj.result && typeof obj.result === 'object' ? (obj.result as Record<string, unknown>) : null;
    if (!result) continue;
    if (obj.preview === true) {
      // A transforming search streams interim result sets, each restarting at offset 0; only one
      // set may count, or totals double up.
      previewRows++;
      if (obj.offset === 0 || obj.offset === '0') previewSet = [];
      previewSet.push(result);
    } else {
      finals.push(result);
    }
  }
  // Some Splunk versions mark every row of a reporting search's export as preview, the final set
  // included. Dropping all of them read as "no data" with no error; the last set is the answer.
  const usedPreview = finals.length === 0 && previewSet.length > 0;
  const rows = usedPreview ? previewSet : finals;
  return {
    rows,
    stats: { lines, finalRows: finals.length, previewRows, usedPreview, rows: rows.length, columns: Object.keys(rows[0] ?? {}).slice(0, 25), firstTime: rows[0]?._time === undefined ? undefined : String(rows[0]._time) },
  };
}

export function parseExportLines(body: string): Array<Record<string, unknown>> {
  return parseExportStream(body).rows;
}

/**
 * `_time` as Splunk sends it. The export asks for epoch seconds (`output_time_format=%s`); without
 * that Splunk formats it per the user's locale/prefs (e.g. `2026-11-18 14:05:30.000 CET`), which
 * `Date` cannot parse, and every row was silently dropped. ISO is still accepted.
 */
export function parseSplunkTime(raw: unknown): Date | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim();
  const time = /^\d+(\.\d+)?$/.test(s) ? new Date(Number(s) * 1000) : new Date(s);
  return Number.isNaN(time.getTime()) ? null : time;
}

/** Timechart rows → points. Every non-underscore key is a series; empty/NaN cells are skipped, 0 is kept. */
export function timechartRowsToPoints(rows: Array<Record<string, unknown>>): TimechartPoint[] {
  const points: TimechartPoint[] = [];
  for (const row of rows) {
    const time = parseSplunkTime(row._time);
    if (!time) continue;
    for (const [key, raw] of Object.entries(row)) {
      if (key.startsWith('_')) continue;
      if (raw === null || raw === undefined || raw === '') continue;
      const value = Number(raw);
      if (!Number.isFinite(value)) continue;
      points.push({ time, series: key, value });
    }
  }
  return points;
}

function toSearchError(text: string, status?: number): SplunkError {
  const retryable = /concurrent|quota|maximum number of/i.test(text) || status === 503;
  return new SplunkError(text, status, retryable);
}

export interface SplunkRequestOptions {
  timeoutMs?: number;
  /** Override for tests. */
  fetchImpl?: typeof fetch;
  /** undici dispatcher from the org's proxy resolver, when the config has use_proxy. */
  dispatcher?: unknown;
  /** Search time range, as the export endpoint's earliest_time / latest_time (epoch seconds or relative, e.g. -1h). */
  earliestTime?: string;
  latestTime?: string;
  /** Called after each export with the exact search sent and what came back, for debug logs. */
  onSearch?: (search: string, stats: ExportStats, ms: number) => void;
}

function baseUrl(conn: SplunkConnection): string {
  return conn.host.replace(/\/+$/, '');
}

function requireAuth(conn: SplunkConnection): string {
  const header = splunkAuthHeader(conn);
  if (!header) {
    throw new SplunkError(`Splunk connection ${conn.label ?? conn.host} has neither a token nor a username and password`);
  }
  return header;
}

async function request(
  conn: SplunkConnection,
  path: string,
  init: RequestInit,
  opts: SplunkRequestOptions,
): Promise<string> {
  const doFetch = opts.fetchImpl ?? fetch;
  // Outside the try: missing credentials are a configuration error, not "could not reach".
  const authorization = requireAuth(conn);
  let res: Response;
  try {
    res = await doFetch(`${baseUrl(conn)}${path}`, {
      ...init,
      headers: { Authorization: authorization, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
      // Never follow a redirect: the Authorization header must only ever reach the configured host.
      redirect: 'error',
      ...(opts.dispatcher ? { dispatcher: opts.dispatcher } : {}),
    } as RequestInit);
  } catch (err) {
    throw new SplunkError(`Could not reach Splunk at ${hostForLog(conn.host)}: ${describeFetchError(err)}`, undefined, false, causeChain(err));
  }
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 401) throw new SplunkError('Splunk rejected the credentials (401)', 401);
    if (res.status === 403) throw new SplunkError('The Splunk token lacks permission for this call (403)', 403);
    throw toSearchError(extractMessage(text) ?? `Splunk answered HTTP ${res.status}`, res.status);
  }
  return text;
}

/**
 * undici reports every network failure as "fetch failed" and keeps the reason in `cause`
 * (sometimes nested once more, or as an AggregateError for a dual-stack connect). Surface the code
 * and a hint for it, because "fetch failed" alone sends the operator looking in the wrong place.
 */
export function describeFetchError(err: unknown): string {
  const seen: Array<{ code?: string; message?: string }> = [];
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur && typeof cur === 'object'; i++) {
    const e = cur as { code?: string; message?: string; cause?: unknown; errors?: unknown[] };
    seen.push(e);
    cur = e.cause ?? (Array.isArray(e.errors) ? e.errors[0] : undefined);
  }
  if (seen.length === 0) return 'Unknown error';
  if ((seen[0] as Error).name === 'TimeoutError') return 'no answer within the time limit (timeout)';
  // ponytail: code + fixed hint only. The raw cause message carries the resolved IP:port, which
  // would make this an internal-network oracle for anyone allowed to test a connection.
  const code = seen.map((e) => e.code).find((c) => typeof c === 'string' && /^[A-Z0-9_]{2,64}$/.test(c));
  if (!code) return 'fetch failed';
  const hint = FETCH_ERROR_HINTS[code] ?? (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code) ? FETCH_ERROR_HINTS.CERT : undefined);
  return `${code}${hint ? `. ${hint}` : ''}`;
}

/** A host for logs: scheme, hostname and port, never userinfo, path or query. */
export function hostForLog(host: string): string {
  try { const u = new URL(host); return `${u.protocol}//${u.host}`; } catch { return '[unparseable host]'; }
}

function causeChain(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur && typeof cur === 'object'; i++) {
    // Structured fields only, never message text: a message is free-form and could echo a header.
    const e = cur as { name?: string; code?: string; syscall?: string; hostname?: string; address?: string; port?: number; cause?: unknown; errors?: unknown[] };
    const fields = [e.name, e.code, e.syscall, e.hostname, e.address && `${e.address}${e.port ? `:${e.port}` : ''}`]
      .filter((f): f is string => typeof f === 'string' && /^[\w.:\-[\]]{1,255}$/.test(f));
    parts.push(fields.join(' ') || '?');
    cur = e.cause ?? (Array.isArray(e.errors) ? e.errors[0] : undefined);
  }
  return parts.join(' <- ');
}

const FETCH_ERROR_HINTS: Record<string, string> = {
  ENOTFOUND: 'The hostname does not resolve from the Perfana server; check the name, or the DNS the API and worker containers use',
  EAI_AGAIN: 'DNS lookup failed temporarily; check the DNS the API and worker containers use',
  ECONNREFUSED: 'The host answered but nothing listens on that port; the management port is usually 8089',
  ECONNRESET: 'The connection was cut; often a firewall or proxy in between, or http:// against an https port',
  ETIMEDOUT: 'No answer: a firewall or IP allow list is likely dropping the traffic, or a proxy is needed (enable "Use proxy")',
  UND_ERR_CONNECT_TIMEOUT: 'No answer: a firewall or IP allow list is likely dropping the traffic, or a proxy is needed (enable "Use proxy")',
  EHOSTUNREACH: 'No route to the host from the Perfana server; a proxy may be needed (enable "Use proxy")',
  ENETUNREACH: 'No route to the host from the Perfana server; a proxy may be needed (enable "Use proxy")',
  CERT: 'The TLS certificate is not trusted by the Perfana server. Splunk ships a self-signed certificate on 8089; add the issuing CA through NODE_EXTRA_CA_CERTS on the API and worker',
  ERR_SSL_WRONG_VERSION_NUMBER: 'The port does not speak TLS; try http:// or check the port',
};

function extractMessage(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { messages?: Array<{ text?: string }> };
    return parsed.messages?.[0]?.text ?? null;
  } catch {
    const m = /<msg[^>]*>([^<]+)<\/msg>/.exec(body);
    return m?.[1] ?? null;
  }
}

/** Run a search through the v2 export endpoint and return its result rows. */
export async function splunkExport(
  conn: SplunkConnection,
  search: string,
  opts: SplunkRequestOptions = {},
): Promise<Array<Record<string, unknown>>> {
  const app = encodeURIComponent(conn.splunkApp?.trim() || 'search');
  // Epoch _time regardless of the Splunk user's locale/time-format prefs; see parseSplunkTime.
  const body = new URLSearchParams({ search, output_mode: 'json', output_time_format: '%s' });
  if (opts.earliestTime) body.set('earliest_time', opts.earliestTime);
  if (opts.latestTime) body.set('latest_time', opts.latestTime);
  const started = Date.now();
  const text = await request(
    conn,
    `/servicesNS/-/${app}/search/v2/jobs/export`,
    { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    opts,
  );
  const { rows, stats } = parseExportStream(text);
  const bounds = [opts.earliestTime && `earliest_time=${opts.earliestTime}`, opts.latestTime && `latest_time=${opts.latestTime}`].filter(Boolean);
  const range = bounds.length ? ` [${bounds.join(' ')}]` : '';
  opts.onSearch?.(`${search}${range}`, stats, Date.now() - started);
  return rows;
}

export async function splunkTimechart(
  conn: SplunkConnection,
  q: TimechartQuery,
  opts: SplunkRequestOptions = {},
): Promise<TimechartPoint[]> {
  return timechartRowsToPoints(await splunkExport(conn, buildTimechartSearch(q), { ...opts, ...timechartTimeRange(q) }));
}

export interface SplunkServerInfo {
  serverName?: string;
  version?: string;
}

/** Connection test: GET /services/server/info. */
export async function splunkServerInfo(conn: SplunkConnection, opts: SplunkRequestOptions = {}): Promise<SplunkServerInfo> {
  const text = await request(conn, '/services/server/info?output_mode=json', { method: 'GET' }, { timeoutMs: 10_000, ...opts });
  const content = (JSON.parse(text) as { entry?: Array<{ content?: Record<string, unknown> }> }).entry?.[0]?.content ?? {};
  return { serverName: content.serverName as string | undefined, version: content.version as string | undefined };
}

export interface SplunkDiscoveredSource {
  index: string;
  sourcetype: string;
  host: string;
  count: number;
}

/** One tstats search: index-time metadata only, so it is fast and limited to the role's indexes. */
export async function splunkDiscoverSources(
  conn: SplunkConnection,
  lookbackHours = 24,
  opts: SplunkRequestOptions = {},
): Promise<SplunkDiscoveredSource[]> {
  const hours = Math.max(1, Math.min(24 * 30, Math.round(lookbackHours)));
  const rows = await splunkExport(
    conn,
    `| tstats count where index=* earliest=-${hours}h by index, sourcetype, host | sort 0 - count | head 5000`,
    opts,
  );
  return rows.map((r) => ({
    index: String(r.index ?? ''),
    sourcetype: String(r.sourcetype ?? ''),
    host: String(r.host ?? ''),
    count: Number(r.count ?? 0),
  }));
}

/** Candidate fields for split_by, from a sample of the filter's events. */
export async function splunkFieldSummary(
  conn: SplunkConnection,
  filter: string,
  opts: SplunkRequestOptions = {},
): Promise<Array<{ field: string; distinctCount: number; values: string[] }>> {
  const problem = validateSplFilter(filter);
  if (problem) throw new SplunkError(`Refusing to run the search: ${problem}`);
  const rows = await splunkExport(
    conn,
    `search ${filter} | head 2000 | fieldsummary maxvals=10 | where distinct_count <= 50 | table field distinct_count values`,
    { ...opts, earliestTime: '-1h', latestTime: undefined },
  );
  return rows
    .filter((r) => typeof r.field === 'string' && !String(r.field).startsWith('_'))
    .map((r) => {
      let values: string[] = [];
      try {
        values = (JSON.parse(String(r.values ?? '[]')) as Array<{ value: string }>).map((v) => v.value);
      } catch {
        values = [];
      }
      return { field: String(r.field), distinctCount: Number(r.distinct_count ?? 0), values };
    });
}

// ---------------------------------------------------------------------------
// Per-application panels (the Splunk twin of esPanelPoints / lokiPanelPoints)
// ---------------------------------------------------------------------------

/** Between the application and the rest of a per-application series name: `api / error`. */
export const SPLUNK_APP_SEPARATOR = ' / ';

/** The value a missing or empty field takes in a series name, a pattern and a total. */
export const NO_SERVICE = '(none)';

/** The error set the card counts: the same as Loki's and Elasticsearch's (isErrorLevel). */
export const SPLUNK_ERROR_LEVELS = ['error', 'err', 'fatal', 'critical', 'crit', 'panic', 'emerg', 'emergency', 'alert', 'severe'] as const;
export const SPLUNK_WARN_LEVELS = ['warn', 'warning'] as const;

export function isSplunkErrorLevel(raw: string | null | undefined): boolean {
  return isErrorLevel(raw);
}

export function isSplunkWarnLevel(raw: string | null | undefined): boolean {
  return isWarnLevel(raw);
}

/** The part of a series name after its application: `api / error` → `error`. A plain name is returned as is. */
export function splunkSeriesBase(name: string): string {
  const i = name.lastIndexOf(SPLUNK_APP_SEPARATOR);
  return i < 0 ? name : name.slice(i + SPLUNK_APP_SEPARATOR.length);
}

/** SPL for a field's value with a missing or empty field read as NO_SERVICE. */
function valueOrNone(field: string): string {
  checkField('field', field);
  return `if(isnull(${field}) OR ${field}="", "${NO_SERVICE}", ${field})`;
}

/** The lower-cased level's membership test: the same spellings isErrorLevel / isWarnLevel accept. */
function levelIn(levelField: string, levels: readonly string[]): string {
  checkField('level', levelField);
  return `in(lower(trim(${levelField})), ${levels.map(splQuote).join(', ')})`;
}

/** The field the level-with-text-fallback steps below write. */
const LEVEL_OF_EVENT = 'perfana_level';

/**
 * SPL steps that write LEVEL_OF_EVENT: the level field when an event carries it, else the level read
 * from its text by the same two rules the sampled lines use (levelOfLine), else NO_SERVICE. Without
 * the fallback, logs whose level is only a word in the raw line (`… 14:11:26.302 ERROR …`) count every
 * event as (none), so error panels read zero beside sampled ERROR lines.
 *
 * ponytail: two rex per event over the window; skip them for events with the field if that ever
 * shows in search time.
 */
function levelOfEventSteps(levelField: string): string[] {
  checkField('level', levelField);
  const splRegex = (pattern: string) => pattern.replace(/"/g, '\\"');
  return [
    `rex field=_raw "(?i)${splRegex(levelPairPattern('?<perfana_pair_level>'))}"`,
    `rex field=_raw "${splRegex(levelWordPattern('?<perfana_word_level>'))}"`,
    `eval ${LEVEL_OF_EVENT}=case(`
      + `isnotnull(${levelField}) AND ${levelField}!="", ${levelField}, `
      + 'isnotnull(perfana_pair_level), perfana_pair_level, '
      + 'isnotnull(perfana_word_level), perfana_word_level, '
      + `true(), "${NO_SERVICE}")`,
  ];
}

/**
 * The eval expression of a series name. One per application (the service field, NO_SERVICE when
 * missing); split by another field, `<application> / <split value>`; split by the service field
 * itself, the application alone. The same rule as esSeriesName, in SPL.
 */
export function splunkSeriesExpression(serviceField: string, splitBy?: string | null): string {
  const app = valueOrNone(serviceField);
  if (!splitBy || splitBy === serviceField) return app;
  return `${app} . "${SPLUNK_APP_SEPARATOR}" . ${valueOrNone(splitBy)}`;
}

/** Aggregations a panel may use. `error_rate` is the share of lines at an error level, per series and bucket. */
const PANEL_AGGREGATION_RE = /^(count|error_rate|(dc|avg|sum|min|max|median|p\d{1,2}|perc\d{1,2})\([A-Za-z_][\w.]*\))$/;

/** A panel as stored: the same fields as a `splunk_queries` row, with the connection's field names. */
export interface SplunkPanelQuery {
  /** `$entities` plus the filter, without time bounds or timechart. */
  spl: string;
  aggregation?: string | null;
  splitBy?: string | null;
  maxSeries?: number | null;
  /** The connection's service field (default `service`): what names an application. */
  serviceField?: string | null;
  /** The connection's level field (default `log_level`): read by error_rate and by the per-level OTHER. */
  levelField?: string | null;
}

interface PanelShape {
  aggregation: string;
  serviceField: string;
  levelField: string;
  splitBy: string | null;
  maxSeries: number;
  isRate: boolean;
  /** count and sum: the rest of the series sums into OTHER. */
  additive: boolean;
  zeroFill: boolean;
  /** Additive, split by the level field and not by the service field: OTHER folds per level. */
  perLevel: boolean;
}

function panelShape(panel: SplunkPanelQuery): PanelShape {
  const aggregation = panel.aggregation?.trim() || 'count';
  if (!PANEL_AGGREGATION_RE.test(aggregation)) throw new SplunkError(`Unsupported aggregation: ${aggregation}`);
  const serviceField = panel.serviceField?.trim() || 'service';
  const levelField = panel.levelField?.trim() || 'log_level';
  const splitBy = panel.splitBy?.trim() || null;
  for (const [what, f] of [['service', serviceField], ['level', levelField], ['split-by', splitBy]] as const) {
    if (f && !FIELD_RE.test(f)) throw new SplunkError(`Invalid ${what} field: ${f}`);
  }
  const additive = aggregation === 'count' || aggregation.startsWith('sum(');
  return {
    aggregation,
    serviceField,
    levelField,
    splitBy,
    maxSeries: Math.max(1, Math.min(100, panel.maxSeries ?? 20)),
    isRate: aggregation === 'error_rate',
    additive,
    zeroFill: aggregation === 'count',
    perLevel: additive && !!splitBy && splitBy === levelField && splitBy !== serviceField,
  };
}

/**
 * The first search of one panel: the scoped filter, the series name, then `timechart` by series
 * with Splunk's own cap. `filter` is the result of scopeSplFilter (already validated by the caller).
 * `application` narrows it to one application, for the per-application links.
 *
 * ponytail: error_rate's cap ranks by the average error rate, not by line count as Elasticsearch
 * does. Splunk ranks a timechart's `by` values by the aggregate, and an averaged rate cannot also
 * carry the lines. Per-application error_rate panels have one series per application, so the cap
 * rarely binds; reconsider if a deployment has more applications than max_series.
 */
/** Whether a panel reads the level: error_rate, or a split by the level field. */
function readsLevel(shape: PanelShape): boolean {
  return shape.isRate || (!!shape.splitBy && shape.splitBy === shape.levelField && shape.splitBy !== shape.serviceField);
}

/** The split field as searched: the level-with-fallback in place of the level field itself. */
function seriesSplit(shape: PanelShape): string | null {
  return readsLevel(shape) && shape.splitBy === shape.levelField ? LEVEL_OF_EVENT : shape.splitBy;
}

export function buildSplunkPanelSearch(panel: SplunkPanelQuery, filter: string, bucketSeconds: number, application?: string | null): string {
  const shape = panelShape(panel);
  const span = Math.max(1, Math.round(bucketSeconds));
  const parts = [`search ${filter}`];
  if (application !== undefined && application !== null) parts.push(`search ${shape.serviceField}=${splQuote(application)}`);
  if (readsLevel(shape)) parts.push(...levelOfEventSteps(shape.levelField));
  const splitBy = seriesSplit(shape);
  if (shape.isRate) {
    // 100 for an error-level line, 0 otherwise: the average per bucket is 100 x errors / lines, pooled.
    parts.push(`eval perfana_series=${splunkSeriesExpression(shape.serviceField, splitBy)}, perfana_error=if(${levelIn(LEVEL_OF_EVENT, SPLUNK_ERROR_LEVELS)}, 100, 0)`);
    parts.push(`timechart span=${span}s avg(perfana_error) by perfana_series limit=${shape.maxSeries} useother=f`);
  } else {
    parts.push(`eval perfana_series=${splunkSeriesExpression(shape.serviceField, splitBy)}`);
    // Only an additive aggregation has an OTHER: the rest of a max or an average is not a sum of anything.
    parts.push(`timechart span=${span}s ${shape.aggregation} by perfana_series limit=${shape.maxSeries} useother=${shape.additive ? 't' : 'f'}`);
  }
  return parts.join(' | ');
}

/**
 * The second search, run only when a per-level panel overflowed its cap: the series that were NOT
 * kept, folded per level into `OTHER / <level>`, as Elasticsearch's and Loki's OTHER rule does.
 */
export function buildSplunkOtherSearch(panel: SplunkPanelQuery, filter: string, bucketSeconds: number, keptSeries: readonly string[]): string {
  const shape = panelShape(panel);
  const span = Math.max(1, Math.round(bucketSeconds));
  const splitBy = seriesSplit(shape);
  return [
    `search ${filter}`,
    ...(readsLevel(shape) ? levelOfEventSteps(shape.levelField) : []),
    `eval perfana_series=${splunkSeriesExpression(shape.serviceField, splitBy)}`,
    `where NOT in(perfana_series, ${keptSeries.map(splQuote).join(', ')})`,
    `eval perfana_series="OTHER${SPLUNK_APP_SEPARATOR}" . ${valueOrNone(splitBy ?? shape.levelField)}`,
    `timechart span=${span}s ${shape.aggregation} by perfana_series limit=100 useother=f`,
  ].join(' | ');
}

export interface SplunkPanelResult {
  /** Points with their series names, zero-filled for count over the window. */
  points: TimechartPoint[];
  /** Every search sent, for logs. Empty when no mapped source is in scope for the panel. */
  searches: string[];
}

/**
 * Everything one panel collects for a window, with the semantics of esPanelPoints: the mapped
 * sources and the panel's filter as one search (Splunk ORs the mappings itself, so no mapping
 * suffix is needed), series per application, the cap, OTHER (per level when the panel is split by
 * the level field), error_rate pooled, count zero-filled. Buckets sit on the epoch grid
 * (`timechart`'s span), so ticks re-querying overlapping windows upsert onto the same keys.
 */
export async function splunkPanelPoints(
  conn: SplunkConnection,
  panel: SplunkPanelQuery,
  mappings: SplunkEntityMappingLike[],
  from: Date,
  to: Date,
  bucketSeconds: number,
  testRunId: string | undefined,
  opts: SplunkRequestOptions = {},
): Promise<SplunkPanelResult> {
  const filter = scopeSplFilter(panel.spl, mappings, testRunId);
  if (filter === null) return { points: [], searches: [] };
  const problem = validateSplFilter(filter);
  if (problem) throw new SplunkError(`Refusing to run the search: ${problem}`);
  const shape = panelShape(panel);
  const bucket = Math.max(1, Math.round(bucketSeconds));
  const bucketMs = bucket * 1000;
  const firstBucket = Math.floor(from.getTime() / bucketMs) * bucketMs;
  const lastBucket = Math.ceil(to.getTime() / bucketMs) * bucketMs - bucketMs;
  const window = timechartTimeRange({ from: new Date(firstBucket), to: new Date(lastBucket + bucketMs) });
  const searches: string[] = [];
  const run = async (search: string): Promise<TimechartPoint[]> => {
    searches.push(search);
    const rows = await splunkExport(conn, search, { ...opts, earliestTime: window.earliestTime, latestTime: window.latestTime });
    return timechartRowsToPoints(rows).filter((p) => {
      const t = p.time.getTime();
      return t >= firstBucket && t <= lastBucket;
    });
  };

  let points = await run(buildSplunkPanelSearch(panel, filter, bucket));
  if (shape.perLevel && points.some((p) => p.series === 'OTHER')) {
    const kept = [...new Set(points.map((p) => p.series).filter((s) => s !== 'OTHER'))];
    if (kept.length > 0) {
      const others = await run(buildSplunkOtherSearch(panel, filter, bucket, kept));
      points = [...points.filter((p) => p.series !== 'OTHER'), ...others];
    }
  }

  if (shape.zeroFill) {
    // count: a bucket with no events of a series is 0, not missing.
    const bySeries = new Map<string, Map<number, number>>();
    for (const p of points) {
      let byTime = bySeries.get(p.series);
      if (!byTime) bySeries.set(p.series, (byTime = new Map()));
      byTime.set(p.time.getTime(), p.value);
    }
    const filled: TimechartPoint[] = [];
    for (const [series, byTime] of bySeries) {
      for (let t = firstBucket; t <= lastBucket; t += bucketMs) filled.push({ time: new Date(t), series, value: byTime.get(t) ?? 0 });
    }
    points = filled;
  }
  return { points, searches };
}

/** The web address of a search in Splunk Web, over a window: "Open in Splunk" links. Uses client_url, else host. */
export function splunkWebSearchUrl(
  conn: { host: string; clientUrl?: string | null; splunkApp?: string | null },
  search: string,
  from: Date,
  to: Date,
): string {
  const base = (conn.clientUrl?.trim() || conn.host).replace(/\/+$/, '');
  const { earliestTime, latestTime } = timechartTimeRange({ from, to });
  const params = new URLSearchParams({ q: search, earliest: earliestTime, latest: latestTime });
  return `${base}/en-US/app/${encodeURIComponent(conn.splunkApp?.trim() || 'search')}/search?${params}`;
}

// ---------------------------------------------------------------------------
// Log lines and per-application totals (the snapshot's searches)
// ---------------------------------------------------------------------------

/** Words an error or warning line is matched by when the level field carries none of the levels. */
export const SPLUNK_ERROR_WORDS = ['error', 'exception', 'fatal', 'panic'] as const;
export const SPLUNK_WARN_WORDS = ['warn', 'warning'] as const;

export type SplunkLogLine = LokiLogLine;

/**
 * The newest error or warning lines of a scoped filter: the level field matched in lower-cased form,
 * or with `words` the keywords in the event text (the fallback when no event carries the level).
 * `application` narrows it to one application's events. Newest first, `limit` lines.
 */
export function splunkLinesSearch(q: {
  scoped: string;
  levelField: string;
  serviceField: string;
  kind: 'error' | 'warn';
  words?: boolean;
  application?: string;
  limit: number;
}): string {
  checkScoped(q.scoped);
  checkField('service', q.serviceField);
  checkField('level', q.levelField);
  const parts = [`search ${q.scoped}`];
  if (q.application !== undefined) parts.push(`search ${q.serviceField}=${splQuote(q.application)}`);
  if (q.words) {
    const words = q.kind === 'error' ? SPLUNK_ERROR_WORDS : SPLUNK_WARN_WORDS;
    parts.push(`search ${words.join(' OR ')}`);
  } else {
    const levels = q.kind === 'error' ? SPLUNK_ERROR_LEVELS : SPLUNK_WARN_LEVELS;
    parts.push(`eval perfana_level=lower(trim(${q.levelField})) | where in(perfana_level, ${levels.map(splQuote).join(', ')})`);
  }
  const limit = Math.max(1, Math.min(5000, Math.round(q.limit)));
  parts.push(`sort -_time | head ${limit} | fields _time, ${q.levelField}, ${q.serviceField}, _raw`);
  return parts.join(' | ');
}

/**
 * Documents per (application, level) over the whole filter: one row each, `perfana_service`,
 * `perfana_level` (NO_SERVICE for a missing field) and `count`. The snapshot's per-application totals.
 */
export function splunkServiceTotalsSearch(scoped: string, serviceField: string, levelField: string): string {
  checkScoped(scoped);
  checkField('service', serviceField);
  return [
    `search ${scoped}`,
    ...levelOfEventSteps(levelField),
    `eval perfana_service=${valueOrNone(serviceField)}`,
    `stats count by perfana_service, ${LEVEL_OF_EVENT}`,
  ].join(' | ');
}

/** Export rows of splunkLinesSearch → lines. A row without a readable time or a line is skipped. */
export function splunkLogLinesFrom(rows: Array<Record<string, unknown>>, levelField: string, serviceField: string): SplunkLogLine[] {
  const out: SplunkLogLine[] = [];
  for (const row of rows) {
    const time = parseSplunkTime(row._time);
    const line = typeof row._raw === 'string' ? row._raw : '';
    if (!time || !line) continue;
    const labels: Record<string, string> = {};
    for (const field of new Set([levelField, serviceField])) {
      const v = row[field];
      if (v !== null && v !== undefined && String(v) !== '') labels[field] = String(v);
    }
    out.push({ time, line, labels });
  }
  return out;
}

/** Run one lines search over [from, to] and parse it. */
export async function splunkLogLines(
  conn: SplunkConnection,
  search: string,
  from: Date,
  to: Date,
  levelField: string,
  serviceField: string,
  opts: SplunkRequestOptions = {},
): Promise<SplunkLogLine[]> {
  const rows = await splunkExport(conn, search, { ...opts, ...timechartTimeRange({ from, to }) });
  return splunkLogLinesFrom(rows, levelField, serviceField);
}
