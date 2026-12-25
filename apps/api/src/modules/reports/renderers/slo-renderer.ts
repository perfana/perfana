import { Injectable } from '@nestjs/common';
import { TestRun, ReportSectionConfig, getSectionText } from '@perfana/shared';
import { ReportUtilsService } from '../services/report-utils.service';
import { ReportDataFetcherService, SloCheckResult, SloCheckTarget } from '../services/report-data-fetcher.service';
import { formatValueWithUnit } from './unit-format';
import {
  REPORT_COLORS,
  TH_CENTER,
  TH_NUM,
  TH_TEXT,
  THEAD_ROW,
  chip,
  groupHeader,
  markerChip,
  sectionText,
  emptyState,
  warningState,
  formatInt,
  pill,
  sectionHeader,
  statCard,
} from './report-style';
import { t } from './i18n';

/**
 * Source labels for the per-source tables. Apdex is its own source: the checker stores it
 * as `grafana` because that is where the transaction data was collected, but an Apdex SLO
 * is not a Grafana panel check and does not belong in that table.
 */
const SOURCE_LABELS: Record<string, string> = {
  apdex: 'Apdex',
  grafana: 'Grafana',
  dynatrace: 'Dynatrace',
  custom: 'Performance metrics',
  'performance-metrics': 'Performance metrics',
};

/**
 * Renderer for SLO section
 *
 * Displays Service Level Objective results with pass/fail status,
 * requirement thresholds, and actual measured values.
 */
@Injectable()
export class SloRenderer {
  constructor(
    private readonly utils: ReportUtilsService,
    private readonly dataFetcher: ReportDataFetcherService,
  ) {}

  /**
   * Render SLO section with real check result data from the database
   */
  async renderSloSection(
    section: ReportSectionConfig,
    testRun: TestRun | null,
    userId: string = '',
    roles: string[] = [],
  ): Promise<string> {
    const title = section.title || t('SLO Results');
    const text = getSectionText(section);
    const config = section.config || {};
    const filterType = config.filterType as string | undefined; // 'metric' | 'apdex' | undefined (show all)
    const maxItems = typeof config.maxItems === 'number' ? config.maxItems : 50;
    // Apdex always names the transactions that failed it — that IS the check. For the other
    // checks the per-series breakdown is opt-in, since a failing metric check can carry
    // hundreds of series and most readers only want the verdict.
    const showFailureDetails = config.showFailureDetails === true;

    if (!testRun) {
      return `
        <section class="slo-section">
          ${sectionHeader(title, { kicker: 'Service Level Objectives' })}
          ${sectionText(text)}
          ${emptyState(t('No test run data available for SLO analysis.'))}
        </section>
      `;
    }

    const checkResults = await this.dataFetcher.getSloCheckResults(testRun.testRunId, userId, roles);

    // null = the query failed. Saying "no SLO results" here would render the green
    // all-clear card and store it permanently, which reads as "everything passed".
    if (checkResults === null) {
      return `
        <section class="slo-section">
          ${sectionHeader(title, { kicker: 'Service Level Objectives' })}
          ${sectionText(text)}
          ${warningState(t('SLO results could not be loaded for this test run. This section is incomplete — it does not mean the SLOs passed. See the API log for the query error.'))}
        </section>
      `;
    }

    // Apply optional type filter
    const filtered = filterType
      ? checkResults.filter(r => r.evaluate_type === filterType)
      : checkResults;

    if (filtered.length === 0) {
      return `
        <section class="slo-section">
          ${sectionHeader(title, { kicker: 'Service Level Objectives' })}
          ${sectionText(text)}
          ${emptyState(t('No SLO check results available for this test run.'))}
        </section>
      `;
    }

    const passed = filtered.filter(r => r.meets_requirement === true).length;
    const failed = filtered.filter(r => r.meets_requirement === false).length;
    const total = filtered.length;
    const allPassed = failed === 0;

    const headerChips = [
      chip(t('{passed}/{total} passed', { passed, total }), !allPassed ? 'bad' : passed > 0 ? 'good' : 'neutral'),
      failed > 0 ? chip(t('{count} failed', { count: failed }), 'bad') : '',
    ];

    return `
      <section class="slo-section">
        ${sectionHeader(title, { kicker: 'Service Level Objectives', chipsHtml: headerChips })}
        ${sectionText(text)}

        <!-- Summary Cards -->
        <div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-bottom: 24px;">
          ${statCard(t('Total Checks'), formatInt(total))}
          ${statCard(t('Passed'), `<span style="color: ${REPORT_COLORS.dot.good};">${formatInt(passed)}</span>`)}
          ${statCard(t('Failed'), `<span style="color: ${failed > 0 ? REPORT_COLORS.dot.bad : REPORT_COLORS.dot.good};">${formatInt(failed)}</span>`)}
        </div>

        <!-- One table per source: the Source column was the same value on every row -->
        ${this.renderSourceTables(filtered.slice(0, maxItems), showFailureDetails)}
      </section>
    `;
  }

  /**
   * The source a check belongs to for grouping.
   *
   * Apdex is its own source whatever the row says, and the rest follow the benchmark rather
   * than the check result: the checker stamps every row `grafana` because that is where the
   * data came from, so grouping on it puts performance-metrics checks in the Grafana table.
   */
  private sourceOf(result: SloCheckResult): string {
    if (this.isApdex(result)) return 'apdex';
    const source = result.benchmark_source || result.source || 'other';
    return source === 'custom' ? 'performance-metrics' : source;
  }

  /**
   * One table per source, in the order the sources first appear — and since the results
   * arrive failures-first, that puts the source with the first failure at the top.
   */
  private renderSourceTables(results: SloCheckResult[], showFailureDetails: boolean): string {
    const bySource = new Map<string, SloCheckResult[]>();
    for (const r of results) {
      const key = this.sourceOf(r);
      const arr = bySource.get(key) ?? [];
      arr.push(r);
      bySource.set(key, arr);
    }

    return [...bySource.entries()].map(([source, rows]) => {
      const failed = rows.filter((r) => r.meets_requirement === false).length;
      return `<div style="margin-top: 28px;">
        ${groupHeader(
          SOURCE_LABELS[source] ? t(SOURCE_LABELS[source]) : source,
          [chip(t('{count} checks', { count: formatInt(rows.length) }), 'neutral')],
          [failed > 0 ? chip(t('{count} failed', { count: formatInt(failed) }), 'bad') : chip(t('all passed'), 'good')],
        )}
        ${this.renderCheckResultsTable(rows, source === 'apdex', showFailureDetails)}
      </div>`;
    }).join('\n');
  }

  /**
   * Render one source's check results.
   *
   * Columns mirror the SLO card — Dashboard, Metric Name, Requirement — so the report and
   * the screen name the same things the same way. The Apdex table drops the Actual column:
   * a single run-wide score says nothing the per-transaction rows below it do not say better.
   *
   * A failed check gets a second row naming the targets that failed it. For Apdex that is
   * unconditional (the transactions ARE the finding); for the rest it follows the section's
   * "show details in case of failure" setting.
   */
  private renderCheckResultsTable(
    results: SloCheckResult[],
    isApdexTable: boolean,
    showFailureDetails: boolean,
  ): string {
    const columns = isApdexTable ? 4 : 5;
    const tableRows = results
      .map((result, idx) => {
        const isPassed = result.meets_requirement === true;
        // NULL with a COMPLETE status is "not evaluated" (Apdex below its sample floor), not a failure.
        const isFailed = result.meets_requirement === false;
        const rowBg = isFailed ? '#fff7f6' : (idx % 2 === 1 ? '#fbfcfd' : '#ffffff');
        const statusBadge = isPassed
          ? pill(t('PASS'), 'good')
          : isFailed
            ? pill(t('FAIL'), 'bad')
            : result.status === 'ERROR'
              ? pill(t('ERROR'), 'warn')
              : pill(t('N/A'), 'neutral');
        const cell = `padding: 12px 16px; border-bottom: 1px solid #f0f2f5;`;
        const pattern = result.match_pattern
          ? `<div style="font-size:10.5px; color:${REPORT_COLORS.mutedInk}; margin-top:4px;">${t(result.requirement?.invert_match_pattern ? 'For series not matching pattern: {pattern}' : 'For series matching pattern: {pattern}', { pattern: this.utils.escapeHtml(result.match_pattern) })}</div>`
          : '';

        return `
          <tr style="background: ${rowBg};">
            <td style="${cell} font-size: 13px; color: ${REPORT_COLORS.ink}; font-weight: 600;">${this.utils.escapeHtml(this.dashboardName(result))}</td>
            <td style="${cell} font-size: 12.5px; color: ${REPORT_COLORS.mutedInk};">${this.utils.escapeHtml(this.metricName(result))}${pattern}</td>
            <td style="${cell} font-size: 12.5px; color: ${REPORT_COLORS.mutedInk}; font-variant-numeric: tabular-nums;">${this.utils.escapeHtml(this.requirementText(result))}</td>
            ${isApdexTable ? '' : `<td style="${cell} font-size: 13px; text-align: right; font-variant-numeric: tabular-nums; font-weight: 600;">${this.actualText(result)}</td>`}
            <td style="${cell} text-align: center;">${statusBadge}</td>
          </tr>
          ${this.renderFailingTargets(result, columns, showFailureDetails)}
        `;
      })
      .join('');

    return `
      <div class="table-scroll">
        <table style="width: 100%; border-collapse: collapse;">
        <thead>
          <tr style="${THEAD_ROW}">
            <th style="${TH_TEXT}">${t('Dashboard')}</th>
            <th style="${TH_TEXT}">${t('Metric Name')}</th>
            <th style="${TH_TEXT}">${t('Requirement')}</th>
            ${isApdexTable ? '' : `<th style="${TH_NUM}">${t('Actual')}</th>`}
            <th style="${TH_CENTER}">${t('Status')}</th>
          </tr>
        </thead>
        <tbody style="background: white;">
          ${tableRows}
        </tbody>
      </table>
      </div>
    `;
  }

  /** Dashboard column — an Apdex check has no dashboard of its own, like on the SLO card. */
  private dashboardName(result: SloCheckResult): string {
    if (this.isApdex(result)) return 'Apdex SLO';
    return result.dashboard_label || result.benchmark_id;
  }

  /** Metric Name column, worded as the SLO card words it. */
  private metricName(result: SloCheckResult): string {
    if (this.isApdex(result)) return t('Apdex Score');
    const req = result.requirement ?? {};
    if (req.type === 'aggregated' || result.evaluate_type === 'aggregated') {
      const metric = typeof req.aggregate_metric === 'string' ? req.aggregate_metric : '';
      if (metric === 'error_percentage') return t('Error Percentage');
      const stat = typeof req.aggregate_stat === 'string' ? req.aggregate_stat : '';
      const statLabel = stat ? stat.charAt(0).toUpperCase() + stat.slice(1) : '';
      const isTransaction = metric === 'transaction_response_time';
      if (statLabel) {
        return isTransaction
          ? t('{stat} Transaction Response Times', { stat: statLabel })
          : t('{stat} Request Response Times', { stat: statLabel });
      }
      return isTransaction ? t('Transaction Response Times') : t('Request Response Times');
    }
    return result.panel_title || result.metric_name || result.benchmark_id;
  }

  /** The targets that failed a failed check, as a nested row under it. */
  private renderFailingTargets(result: SloCheckResult, columns: number, showFailureDetails: boolean): string {
    if (result.meets_requirement === true) return '';
    const isApdex = this.isApdex(result);
    if (!isApdex && !showFailureDetails) return '';
    const allTargets = Array.isArray(result.targets) ? result.targets : [];
    const failing = allTargets.filter((t) => t.meets_requirement === false);
    if (failing.length === 0) return '';

    // Worst first, by the same key `worstTargetValue` picks with, so the value in the ACTUAL
    // column is row one rather than somewhere in the "and N more" tail — a reader who cannot
    // find that number below it has no way to tell a truncated list from a wrong one. An Apdex
    // score is higher-is-better, so its worst failing target is its lowest. A target with no
    // usable number sinks to the end rather than scrambling the order: the comparator has to be
    // a consistent total order, and `null - null` / `'a' - 'b'` both yield NaN, which V8
    // silently leaves unsorted.
    const direction = isApdex ? 'higher-is-better' : this.operatorDirection(result.requirement_operator);
    const rank = (t: SloCheckTarget): number | null => {
      const v = this.numericValue(t);
      if (v === null) return null;
      if (direction === null) {
        const req = result.requirement_value;
        return req == null || !Number.isFinite(req) ? 0 : -Math.abs(v - req);
      }
      return direction === 'lower-is-better' ? -v : v;
    };
    failing.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra === null) return rb === null ? 0 : 1;
      if (rb === null) return -1;
      return ra - rb;
    });

    // ponytail: 20 rows then a count — a 2000-transaction check would otherwise be the report.
    const shown = failing.slice(0, 20);
    const rest = failing.length - shown.length;
    // Only the targets the checker actually judged: a check that judged 2 series and
    // pattern-excluded 5 must not read "2 of 7 targets failed", which is the same dishonest
    // count the caption below exists to replace.
    const total = allTargets.filter((t) => this.wasJudged(t)).length;

    const head = isApdex
      ? [t('Transaction'), t('Scenario'), 'Apdex', t('Threshold'), t('Avg'), t('Satisfied'), t('Tolerating'), t('Frustrated'), t('Status')]
      : [t('Target'), t('Value'), t('Status')];

    // Resolved here: inside the map below, `t` is the target, not the translator.
    const failLabel = t('FAIL');
    const rows = shown.map((t) => {
      const cells = isApdex
        ? [
            this.utils.escapeHtml(String(t.target ?? '')),
            this.utils.escapeHtml(String(t.scenario_name ?? '—')),
            this.formatScore(t.value),
            this.formatMs(t.threshold_ms),
            this.formatMs(t.avg_response_time_ms),
            this.formatCount(t.satisfied_count),
            this.formatCount(t.tolerating_count),
            this.formatCount(t.frustrated_count),
            markerChip(failLabel, 'bad'),
          ]
        : [
            // String(): `target` comes out of jsonb, and escapeHtml calls .replace on it.
            this.utils.escapeHtml(String(t.target ?? '')),
            this.utils.escapeHtml(this.formatActualValue(t.value, result.metric_unit)),
            markerChip(failLabel, 'bad'),
          ];
      return `<tr>${cells.map((c, i) => {
        const align = i === 0 ? '' : i === cells.length - 1 ? 'text-align:center;' : 'text-align:right; font-variant-numeric:tabular-nums;';
        return `<td style="padding:6px 10px; font-size:11px; color:${REPORT_COLORS.ink}; ${align}">${c}</td>`;
      }).join('')}</tr>`;
    }).join('');

    // The checker's own message is worth quoting for Apdex (it names the transactions), but
    // for metric checks it can disagree with the rows right under it — one live check says
    // "7 of 7 targets failed requirements" while only 2 of its targets carry a failure flag.
    // Count what is actually shown instead.
    const caption = isApdex && result.message
      ? this.utils.escapeHtml(result.message)
      : t(isApdex ? '{failed} of {total} transactions failed' : '{failed} of {total} targets failed', { failed: formatInt(failing.length), total: formatInt(total) });

    return `
      <tr style="background:#fff7f6;">
        <td colspan="${columns}" style="padding: 0 16px 14px; border-bottom: 1px solid #f0f2f5;">
          <div style="font-size:11.5px; color:${REPORT_COLORS.mutedInk}; margin-bottom:6px;">${caption}</div>
          <div class="table-scroll">
            <table style="width:100%; border-collapse:collapse; background:#ffffff; border:1px solid #f3d7d3; border-radius:6px;">
            <thead><tr>${head.map((h, i) => {
              const align = i === 0 ? 'left' : i === head.length - 1 ? 'center' : 'right';
              return `<th style="padding:6px 10px; font-size:10px; text-transform:uppercase; letter-spacing:0.05em; color:${REPORT_COLORS.mutedInk}; text-align:${align};">${h}</th>`;
            }).join('')}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
          </div>
          ${rest > 0 ? `<div style="font-size:11px; color:${REPORT_COLORS.mutedInk}; margin-top:6px;">${t('and {count} more', { count: formatInt(rest) })}</div>` : ''}
        </td>
      </tr>
    `;
  }

  private isApdex(result: SloCheckResult): boolean {
    return result.evaluate_type === 'apdex' || result.requirement?.type === 'apdex';
  }

  /** An Apdex score is a bare 0–1 number; its stored unit code ("apdex_score") is not printable. */
  private formatScore(value: number | null | undefined): string {
    return value == null || !Number.isFinite(value) ? '—' : value.toFixed(2);
  }

  private formatMs(value: number | null | undefined): string {
    return value == null || !Number.isFinite(value) ? '—' : `${Math.round(value)} ms`;
  }

  private formatCount(value: number | null | undefined): string {
    return value == null ? '—' : formatInt(value);
  }

  private formatActualValue(value: number | null, unit: string | null): string {
    const formatted = formatValueWithUnit(value, unit ?? undefined);
    return formatted === '-' ? '—' : formatted;
  }

  private actualText(result: SloCheckResult): string {
    return this.utils.escapeHtml(this.actualPlain(result));
  }

  private actualPlain(result: SloCheckResult): string {
    if (this.isApdex(result)) return this.formatScore(result.panel_average);
    return this.formatActualValue(this.worstTargetValue(result) ?? result.panel_average, result.metric_unit);
  }

  /** One check as this section words it, in plain text (a Jira issue uses it). */
  describeCheck(result: SloCheckResult): { dashboard: string; metric: string; requirement: string; actual: string; failing: string[] } {
    return {
      dashboard: this.dashboardName(result),
      metric: this.metricName(result),
      requirement: this.requirementText(result),
      actual: this.actualPlain(result),
      failing: (Array.isArray(result.targets) ? result.targets : [])
        .filter((target) => target.meets_requirement === false)
        .map((target) => String(target.target ?? '')),
    };
  }

  /**
   * The value that produced this check's verdict, or null to fall back to `panel_average`.
   *
   * `panel_average` is only an actual value when `average_all` is true. Otherwise
   * `DataAggregator` fills it with `values[0]`, the first target of an unordered query, which
   * says nothing about the check: a Transaction Error Rate check that failed on two
   * transactions at 4.92 and 6.56 printed its first transaction's `0` beside a FAIL badge.
   *
   * The rule is therefore driven by the VERDICT, not by `average_all`:
   *
   * - **A failed check shows the worst failing target**, whatever `average_all` says.
   *   `RequirementChecker` fails the whole check when any single target fails and does not
   *   consult `average_all` to do it — the panel-average comparison is only an *additional*
   *   failure source — so an averaged check can carry a FAIL that its own comfortably-passing
   *   mean does not explain. Printing the mean there is the same self-contradiction.
   * - **A failed check with no failing target** is one where the average itself is what
   *   failed, so `panel_average` is exactly the right number: null.
   * - **A passing per-target check shows the target closest to the limit**, so the row stays
   *   informative rather than going blank, while a passing averaged check keeps its mean.
   *
   * An operator with no ordering (`eq`/`ne`) has no "worst", but a *failing* target's value is
   * still an honest answer where the arbitrary first one is not — an "≠ 26.25" check that
   * failed did so at 26.25. On the passing side it falls back, because picking among equals
   * would just reinvent `values[0]`.
   */
  private worstTargetValue(result: SloCheckResult): number | null {
    // `targets` is jsonb: a SUT-imported or hand-repaired row can hold a non-array shape, and
    // unlike the old code path this one runs for PASSING rows too, so an unguarded `.filter`
    // would take out the whole section through the compiler's per-section catch.
    const judged = (Array.isArray(result.targets) ? result.targets : []).filter((t) => this.wasJudged(t));
    const direction = this.operatorDirection(result.requirement_operator);

    if (result.meets_requirement === false) {
      const failed = this.finiteValues(judged.filter((t) => t.meets_requirement === false));
      if (failed.length === 0) return null;
      if (direction === null) return this.furthestFromRequirement(failed, result.requirement_value);
      return direction === 'lower-is-better' ? Math.max(...failed) : Math.min(...failed);
    }

    if (result.average_all !== false || direction === null) return null;
    const values = this.finiteValues(judged);
    if (values.length === 0) return null;
    return direction === 'lower-is-better' ? Math.max(...values) : Math.min(...values);
  }

  /**
   * The target values that are usable numbers.
   *
   * Coerced rather than type-checked, because `Number.isFinite('4.92')` is false while both
   * the sort below and `formatValueWithUnit` happily parse that string — so a strict check
   * here would make the three layers disagree, and a row whose jsonb values are strings would
   * fall back to the arbitrary `panel_average` while the breakdown printed the real numbers
   * right underneath it. Worker-written targets are numbers; SUT-imported and hand-repaired
   * rows are the population that is not guaranteed to be.
   */
  private finiteValues(targets: SloCheckTarget[]): number[] {
    return targets
      .map((t) => this.numericValue(t))
      .filter((v): v is number => v !== null);
  }

  /** A target's value as a number, or null when it is not one. */
  private numericValue(target: SloCheckTarget): number | null {
    if (target.value == null) return null;
    const n = Number(target.value);
    return Number.isFinite(n) ? n : null;
  }

  /**
   * The failing value furthest from the requirement, for an operator that implies no ordering.
   *
   * `eq`'s failing targets are every value that is *not* the threshold and can differ from one
   * another arbitrarily, so taking the first would be the same arbitrary-first-element defect
   * as `panel_average` itself. Absolute distance is well defined there and degenerate-but-
   * correct for `ne`, where every failing target equals the threshold.
   */
  private furthestFromRequirement(values: number[], requirement: number | null): number {
    if (requirement == null || !Number.isFinite(requirement)) return values[0]!;
    return values.reduce((worst, v) =>
      Math.abs(v - requirement) > Math.abs(worst - requirement) ? v : worst,
    );
  }

  /**
   * Whether the checker actually judged this target, i.e. whether its value is one the
   * verdict could have come from. `targets` is wider than that set in two ways, and both
   * carry a real number that would otherwise win a max/min:
   *
   * - a series the SLO's `match_pattern` filtered out is reported with `meets_requirement`
   *   NULL (`RequirementChecker.createTargetResult`'s caller), so the panel's worst series
   *   could be printed for a check that deliberately excluded it;
   * - a Trend SLO series below the correlation floor is given `meets_requirement: true`
   *   with `weak_trend`, and `DataAggregator` leaves it out of `values` on the grounds that
   *   "an unjudged value must not tip an average_all verdict" — so a PASS row could print a
   *   steep slope the pipeline already called meaningless.
   *
   * `is_artificial` is deliberately NOT excluded: `DataAggregator` sets it from
   * `stat.is_constant`, which also matches a real series that simply never varied, and the
   * aggregator does average those. Dropping them here would invent a new divergence rather
   * than close one.
   */
  private wasJudged(target: SloCheckTarget): boolean {
    // Explicitly boolean, not `!== null`: `targets` is jsonb and TypeScript cannot enforce the
    // interface across that boundary, so a target missing the key would read as judged here
    // while the failing branch's `=== false` could never admit it — one object, two
    // classifications inside one method.
    const judged = target.meets_requirement === true || target.meets_requirement === false;
    return judged && target.weak_trend !== true;
  }

  /**
   * Which way a requirement points, or null when the operator implies no ordering.
   *
   * Normalised the same way `evaluateRequirement` (apps/worker/src/pipelines/checks/
   * requirement-operator.ts) normalises — that helper is the authority on which spellings
   * an SLO can carry, and `benchmarks.requirement_operator` is free text with no CHECK
   * constraint and no DTO allowlist. Matching it raw would send a padded or upper-case
   * spelling to `default`, and this column would silently fall back to the arbitrary
   * `panel_average` that `worstTargetValue` exists to replace.
   */
  private operatorDirection(operator: string | null): 'lower-is-better' | 'higher-is-better' | null {
    switch ((operator ?? '').trim().toLowerCase()) {
      case 'lt': case '<': case 'le': case 'lte': case '<=':
        return 'lower-is-better';
      case 'gt': case '>': case 'ge': case 'gte': case '>=':
        return 'higher-is-better';
      default:
        return null;
    }
  }

  /**
   * What the check actually required. An operator/value pair cannot express either an Apdex
   * requirement (a minimum score at a latency threshold) or which statistic an aggregated
   * check evaluates — both used to render as "No requirement" or a bare "≤ 2000".
   */
  private requirementText(result: SloCheckResult): string {
    const req = result.requirement ?? {};
    if (this.isApdex(result)) {
      const min = this.toNumber(req.min_score);
      if (min != null) {
        // The per-transaction thresholds are in the rows below, and they can differ per
        // transaction — naming one of them up here would be a half-truth.
        return t('≥ {min} Apdex for all transactions', { min });
      }
    }
    return this.formatRequirement(
      result.requirement_operator,
      result.requirement_value,
      result.metric_unit,
      this.requirementSubject(result),
    );
  }

  private toNumber(value: unknown): number | null {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  /**
   * Format requirement operator and value into human-readable text
   */
  /**
   * Human-readable requirement, worded as the SLO card words it: the statistic the check
   * evaluates, the comparison, and the threshold — "Maximum value should be greater than 90 %".
   * The statistic matters: "> 90 %" alone leaves the reader guessing whether the maximum, the
   * mean or a percentile was measured.
   */
  private formatRequirement(
    operator: string | null,
    value: number | null,
    unit: string | null,
    subject: string,
  ): string {
    if (!operator || value == null) return t('No requirement');

    // Whole sentences per operator, so a translation can reorder subject, verb and value.
    const lt = '{subject} should be less than {value}';
    const le = '{subject} should be less than or equal to {value}';
    const gt = '{subject} should be greater than {value}';
    const ge = '{subject} should be greater than or equal to {value}';
    const eq = '{subject} should equal {value}';
    const ne = '{subject} should not equal {value}';
    const operatorSentences: Record<string, string> = {
      lt, '<': lt,
      le, lte: le, '<=': le,
      gt, '>': gt,
      ge, gte: ge, '>=': ge,
      eq, '=': eq, '==': eq,
      ne, '!=': ne,
    };
    const formatted = formatValueWithUnit(value, unit ?? undefined);
    const sentence = operatorSentences[operator];
    return sentence
      ? t(sentence, { subject, value: formatted })
      : t('{subject} should {operator} {value}', { subject, operator, value: formatted });
  }

  /**
   * What the requirement is *about*: the statistic the check evaluates. Mirrors the SLO
   * card's map, plus `mean` — the checker's own name for an average, which the card leaves
   * as a bare "Value".
   */
  private requirementSubject(result: SloCheckResult): string {
    const req = result.requirement ?? {};
    const aggregateStat = typeof req.aggregate_stat === 'string' ? req.aggregate_stat : '';
    if (aggregateStat) return aggregateStat.toUpperCase();

    const statLabels: Record<string, string> = {
      avg: 'Average value',
      mean: 'Average value',
      max: 'Maximum value',
      min: 'Minimum value',
      last: 'Last value',
      trend: 'Drift over the analysis window',
      sum: 'Sum value',
      count: 'Count value',
      median: 'Median value',
      q50: '50th percentile',
      q90: '90th percentile',
      q95: '95th percentile',
      q99: '99th percentile',
    };
    return t(statLabels[result.evaluate_type] ?? 'Value');
  }
}
