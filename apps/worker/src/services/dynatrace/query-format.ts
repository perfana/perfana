/**
 * Which Dynatrace API a query goes to, decided from its text.
 *
 * Metric selectors (`builtin:host.cpu.usage:filter(...)`) go to Metrics API v2 and
 * authenticate with the classic API token alone. DQL (`fetch …`, `timeseries …`) goes to
 * the Grail platform API and needs the platform token. A SaaS config with no platform
 * token can therefore still collect every metric-selector query; only its DQL queries
 * cannot run. `DynatraceAPIClient.executeQuery` routes on this and `DynatracePipeline`
 * decides which queries to skip on it, so the two can never disagree.
 *
 * A leaf module on purpose: the pipeline's unit tests automock `DynatraceAPIClient.js`,
 * which would replace a function exported from there with one returning `undefined`.
 */

const DQL_PATTERNS: readonly RegExp[] = [
  /^fetch\s/i,            // DQL fetch command
  /^timeseries\s/i,       // DQL timeseries
  /^SELECT\s/i,           // SQL-like DQL
  /\|\s*filter/i,         // DQL pipe syntax
  /\|\s*summarize/i,
  /\|\s*sort/i,
  /\|\s*limit/i,
];

const METRIC_SELECTOR_PATTERNS: readonly RegExp[] = [
  /^builtin:/i,
  /^ext:/i,
  /^calc:/i,
  /^func:/i,
  /^custom:/i,
  /:filter\(/i,
  /:splitBy\(/i,
  /:merge\(/i,
  /:fold\(/i,
  /:avg$/i,
  /:sum$/i,
  /:min$/i,
  /:max$/i,
  /:count$/i,
  /:percentile\(/i,
];

export type DynatraceQueryFormat = 'metric-selector' | 'dql';

/**
 * DQL patterns win over metric-selector patterns (a DQL query can contain `:avg`).
 * A query matching neither falls back on the instance type: Managed has no Grail, so
 * metric selector; SaaS, DQL.
 */
export function detectDynatraceQueryFormat(
  query: string,
  dynatraceType: 'saas' | 'managed',
): DynatraceQueryFormat {
  const trimmed = query.trim();
  if (DQL_PATTERNS.some(p => p.test(trimmed))) {
    return 'dql';
  }
  if (METRIC_SELECTOR_PATTERNS.some(p => p.test(trimmed))) {
    return 'metric-selector';
  }
  return dynatraceType === 'saas' ? 'dql' : 'metric-selector';
}

/** True when the query needs the platform (Grail) token to run. */
export function requiresPlatformToken(query: string, dynatraceType: 'saas' | 'managed'): boolean {
  return detectDynatraceQueryFormat(query, dynatraceType) === 'dql';
}
