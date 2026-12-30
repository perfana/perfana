import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OwnedResource, ReportSectionConfig, TestRun, TracingService, getSectionText } from '@perfana/shared';
import { withRequestEm } from '../../../common/db/request-em';
import { analysisBoundsFromEntity, timeBoundsSql } from '@perfana/shared/database/run-window';
import { TraceAnalysisService } from '../../trace-analysis/trace-analysis.service';
import type { TraceAnalysisResponseDto, TraceRunSample, TraceRunSummary } from '../../trace-analysis/dto/trace-analysis.dto';
import { TempoService } from '../../tempo/tempo.service';
import { traceAttributesOf } from '../../tempo/dto/tempo.dto';
import { tracingServicesForRun } from '../../tracing-services/tracing-services-for-run';
import { AuthorizationService } from '../../../common/services/authorization.service';
import { findTestRunByEitherId } from '../services/resolve-test-run';
import {
  REPORT_COLORS,
  TH_NUM,
  TH_TEXT,
  THEAD_ROW,
  chip,
  emptyState,
  escapeHtml,
  formatInt,
  formatNum,
  groupTitle,
  pill,
  sectionHeader,
  sectionText,
  statCard,
  warningState,
} from './report-style';
import {
  CHART_SIZE,
  type ChartLegendRow,
  axisUnitLabel,
  chartCard,
  chartColor,
  chartSeriesTable,
  gridLine,
  hoverSlot,
  legendStats,
  tickLabel,
} from './chart-tokens';
import { t } from './i18n';

/** Section config. Only the tracing service, scenario and transaction are required. */
export interface DistributedTracingSectionConfig {
  /**
   * The tracing instance (Tempo or Elastic APM) the run's service sends its traces to. Omit it to use the instance the
   * run's system and environment have for the service, the same choice the trace-summary route makes.
   */
  tracingInstanceId?: string;
  /** The service name as the backend reports it. */
  serviceName?: string;
  scenario?: string;
  transaction?: string;
  sampler?: string;
  /** A run to compare against. Omit for a summary of this run alone. */
  baselineTestRunId?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOT_CAUSES = 5;
const NAME_LIST = 10;

const TD = `padding:8px 12px; border-bottom:1px solid ${REPORT_COLORS.rowBorder}; vertical-align:top;`;
const TD_NUM = `${TD} text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap;`;
const TABLE = `width:100%; border-collapse:collapse; font-size:12px; margin-bottom:20px;`;
const TILES = `display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:12px; margin-bottom:20px;`;

/** Untrusted section config → the request the renderer makes, or null when a required field is missing or malformed. */
export function distributedTracingSettings(raw: Record<string, unknown> | undefined) {
  const c = (raw ?? {}) as DistributedTracingSectionConfig;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
  const tracingInstanceId = str(c.tracingInstanceId);
  const serviceName = str(c.serviceName);
  const scenario = str(c.scenario);
  const transaction = str(c.transaction);
  if ((tracingInstanceId && !UUID_RE.test(tracingInstanceId)) || !serviceName || !scenario || !transaction) return null;
  return {
    tracingInstanceId,
    serviceName,
    scenario,
    transaction,
    sampler: str(c.sampler),
    baselineTestRunId: str(c.baselineTestRunId),
  };
}

const ms = (v: number) => `${formatNum(v)} ms`;
const pct = (v: number) => `${Number.isFinite(v) ? v.toFixed(2) : '—'}%`;
const note = (message: string) =>
  `<p style="font-size:12px; color:${REPORT_COLORS.mutedInk}; margin:0 0 12px;">${escapeHtml(message)}</p>`;
const listOrNone = (names: string[]) =>
  names.length === 0
    ? escapeHtml(t('None'))
    : escapeHtml(names.slice(0, NAME_LIST).join(', ')) + (names.length > NAME_LIST ? escapeHtml(` +${names.length - NAME_LIST}`) : '');

/** The run's own summary: counts, the duration percentiles, errors and the spans where time goes. */
export function renderSummaryBody(summary: TraceRunSummary): string {
  if (summary.analyzedCount === 0 || !summary.durationMs) {
    return emptyState(t('No traces of this request were found in the run window.'));
  }
  const d = summary.durationMs;
  const tiles = [
    statCard(t('Traces found'), formatInt(summary.totalCount), escapeHtml(t('{count} analysed', { count: summary.analyzedCount }))),
    statCard(t('p50'), ms(d.p50)),
    statCard(t('p90'), ms(d.p90)),
    statCard(t('p95'), ms(d.p95)),
    statCard(t('Max'), ms(d.max)),
    statCard(t('Error rate'), pct(summary.errorRate), escapeHtml(t('{count} error spans', { count: summary.errorSpanCount }))),
  ];
  const rows = summary.topSpans
    .map((s) => `<tr>
        <td style="${TD}">${escapeHtml(s.spanName)}</td>
        <td style="${TD}">${escapeHtml(s.serviceName)}</td>
        <td style="${TD_NUM}">${formatInt(s.callCount)}</td>
        <td style="${TD_NUM}">${formatNum(s.avgSelfMs)}</td>
        <td style="${TD_NUM}">${formatNum(s.totalSelfMs)}</td>
        <td style="${TD_NUM}">${formatInt(s.errorCount)}</td>
      </tr>`)
    .join('');
  return `
    <div style="${TILES}">${tiles.join('')}</div>
    ${groupTitle(t('Where the time goes'))}
    <table style="${TABLE}">
      <thead><tr style="${THEAD_ROW}">
        <th style="${TH_TEXT}">${escapeHtml(t('Span'))}</th>
        <th style="${TH_TEXT}">${escapeHtml(t('Service'))}</th>
        <th style="${TH_NUM}">${escapeHtml(t('Calls'))}</th>
        <th style="${TH_NUM}">${escapeHtml(t('Avg self (ms)'))}</th>
        <th style="${TH_NUM}">${escapeHtml(t('Total self (ms)'))}</th>
        <th style="${TH_NUM}">${escapeHtml(t('Errors'))}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/** The comparison with a baseline run: the averages, the spans that account for the slowdown, and the span shape. */
export function renderBaselineBody(compare: TraceAnalysisResponseDto): string {
  if (compare.error) return note(t('The comparison could not be computed.'));
  const s = compare.summary;
  if (s.currentTraceCount === 0 || s.baselineTraceCount === 0) {
    return emptyState(t('One of the two runs has no traces of this request, so there is nothing to compare.'));
  }
  const causes = compare.rootCauses
    .filter((r) => r.contributionToTotalIncrease > 0)
    .slice(0, ROOT_CAUSES)
    .map((r) => `<tr>
        <td style="${TD}">${escapeHtml(r.spanName)}</td>
        <td style="${TD}">${escapeHtml(r.serviceName)}</td>
        <td style="${TD_NUM}">${formatNum(r.selfDurationIncrease)}</td>
        <td style="${TD_NUM}">${formatNum(r.contributionToTotalIncrease)}%</td>
        <td style="${TD}">${r.isLikelyRootCause ? pill(t('Likely root cause'), 'bad') : ''}</td>
      </tr>`)
    .join('');
  const warnings = compare.warnings?.length
    ? note(compare.warnings.join(' '))
    : '';
  return `
    ${warnings}
    <table style="${TABLE}">
      <thead><tr style="${THEAD_ROW}">
        <th style="${TH_TEXT}">${escapeHtml(t('Measure'))}</th>
        <th style="${TH_NUM}">${escapeHtml(t('Current'))}</th>
        <th style="${TH_NUM}">${escapeHtml(t('Baseline'))}</th>
        <th style="${TH_NUM}">${escapeHtml(t('Change'))}</th>
      </tr></thead>
      <tbody>
        <tr>
          <td style="${TD}">${escapeHtml(t('Average duration'))}</td>
          <td style="${TD_NUM}">${ms(s.avgDurationCurrent)}</td>
          <td style="${TD_NUM}">${ms(s.avgDurationBaseline)}</td>
          <td style="${TD_NUM}">${escapeHtml(`${s.avgDurationChangePercent >= 0 ? '+' : ''}${formatNum(s.avgDurationChangePercent)}%`)}</td>
        </tr>
        <tr>
          <td style="${TD}">${escapeHtml(t('Traces'))}</td>
          <td style="${TD_NUM}">${formatInt(s.currentTraceCount)}</td>
          <td style="${TD_NUM}">${formatInt(s.baselineTraceCount)}</td>
          <td style="${TD_NUM}"></td>
        </tr>
      </tbody>
    </table>
    ${groupTitle(t('Spans behind the slowdown'))}
    ${causes
      ? `<table style="${TABLE}">
          <thead><tr style="${THEAD_ROW}">
            <th style="${TH_TEXT}">${escapeHtml(t('Span'))}</th>
            <th style="${TH_TEXT}">${escapeHtml(t('Service'))}</th>
            <th style="${TH_NUM}">${escapeHtml(t('Own-time increase (ms)'))}</th>
            <th style="${TH_NUM}">${escapeHtml(t('Share of increase'))}</th>
            <th style="${TH_TEXT}"></th>
          </tr></thead>
          <tbody>${causes}</tbody>
        </table>`
      : note(t('No span accounts for a measurable part of the slowdown.'))}
    ${note(`${t('New spans')}: ${listOrNone(compare.spanComposition.newSpans)}`)}
    ${note(`${t('Missing spans')}: ${listOrNone(compare.spanComposition.missingSpans)}`)}`;
}

/** A point on the response-time chart: an epoch-ms time and a value in ms. */
export interface TracingChartPoint {
  time: number;
  value: number;
}

/** One response-time line: a transaction's, or a sampler's, averaged per minute. */
export interface TracingChartLine {
  name: string;
  points: TracingChartPoint[];
}

/** Rows of `bucket` / `value` from the response-time reads, without buckets that hold no measurement. */
function responsePoints(rows: Array<{ bucket: Date | string; value: string | number | null }>): TracingChartPoint[] {
  return rows
    .filter((row) => row.value !== null)
    .map((row) => ({ time: new Date(row.bucket).getTime(), value: Number(row.value) }));
}

/** Axis steps for `max`: the first of 1, 2, 2.5, 5, 10 (times a power of ten) that gives at most four steps. */
function niceScale(max: number): { top: number; step: number } {
  if (!(max > 0)) return { top: 1, step: 0.25 };
  const rough = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? magnitude * 10;
  return { top: Math.ceil(max / step) * step, step };
}

/**
 * Response times over the run, with the sampled traces drawn as points at their start time. Both
 * are milliseconds on one axis, so a trace far above the transaction's line reads as one slow
 * request rather than being averaged away. Hand-built SVG, like the other report charts: no
 * script, every colour from the shared tokens. Returns '' when there is nothing in the run to draw.
 */
export function renderTracingResponseChart(input: {
  runStartMs: number;
  runEndMs: number;
  lines: TracingChartLine[];
  traces: TracingChartPoint[];
  tracesName: string;
  caption: string;
}): string {
  const { runStartMs, runEndMs } = input;
  const inRun = (p: TracingChartPoint) =>
    Number.isFinite(p.time) && Number.isFinite(p.value) && p.time >= runStartMs && p.time <= runEndMs;
  const lines = input.lines
    .map((line) => ({ name: line.name, points: line.points.filter(inRun).sort((a, b) => a.time - b.time) }))
    .filter((line) => line.points.length > 0);
  const traces = input.traces.filter(inRun);
  if (lines.length === 0 && traces.length === 0) return '';

  const width = 1000;
  const height = 320;
  const pad = { top: 28, right: 40, bottom: 44, left: 62 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const span = Math.max(runEndMs - runStartMs, 1);
  const x = (time: number) => pad.left + ((time - runStartMs) / span) * plotW;

  // A loop, not a spread: the point count is the trace sample size, which the summary can make large.
  let max = 0;
  for (const line of lines) for (const p of line.points) if (p.value > max) max = p.value;
  for (const p of traces) if (p.value > max) max = p.value;
  const { top, step } = niceScale(max);
  const y = (value: number) => pad.top + plotH - (value / top) * plotH;

  const grid: string[] = [];
  for (let i = 0; i * step <= top + step / 1e6; i++) {
    const value = i * step;
    grid.push(gridLine(pad.left, width - pad.right, y(value)));
    grid.push(tickLabel(formatNum(value), pad.left - 8, y(value) + 4, 'end'));
  }

  const minuteTicks = [0, 1, 2, 3, 4].map((i) => {
    const time = runStartMs + (span * i) / 4;
    const anchor = i === 0 ? 'start' : i === 4 ? 'end' : 'middle';
    return tickLabel(formatNum((time - runStartMs) / 60000), x(time), height - pad.bottom + 16, anchor);
  });

  const paths = lines.map((line, i) => {
    const d = line.points
      .map((p, j) => `${j === 0 ? 'M' : 'L'}${x(p.time).toFixed(1)} ${y(p.value).toFixed(1)}`)
      .join(' ');
    return `<path${hoverSlot(i)} d="${d}" fill="none" stroke="${chartColor(i)}"`
      + ` stroke-width="${CHART_SIZE.markedLine}" stroke-linejoin="round"/>`;
  });

  // The traces take the slot after the lines, so their legend row and their points share one hover slot.
  const tracesSlot = lines.length;
  const dotColour = chartColor(tracesSlot);
  const dots = traces.map((p) =>
    `<circle cx="${x(p.time).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="${CHART_SIZE.marker}"`
    + ` fill="${dotColour}" fill-opacity="0.55" stroke="${dotColour}" stroke-width="0.8"/>`);
  const dotGroup = traces.length > 0 ? `<g${hoverSlot(tracesSlot)}>${dots.join('')}</g>` : '';

  const rows: ChartLegendRow[] = lines.map((line, i) => ({
    name: line.name,
    color: chartColor(i),
    unit: 'ms',
    ...legendStats(line.points.map((p) => p.value), formatNum),
  }));
  if (traces.length > 0) {
    rows.push({
      name: input.tracesName,
      color: dotColour,
      unit: 'ms',
      ...legendStats(traces.map((p) => p.value), formatNum),
    });
  }

  const svg = `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img"`
    + ` aria-label="${escapeHtml(input.caption)}" xmlns="http://www.w3.org/2000/svg" style="display:block;">`
    + `${grid.join('')}${minuteTicks.join('')}${paths.join('')}${dotGroup}`
    + `${axisUnitLabel('ms', pad.left, 16, 'start')}`
    + `${tickLabel(escapeHtml(input.caption), pad.left + plotW / 2, height - 6, 'middle')}`
    + '</svg>';
  return `<div class="chart-hover">${chartCard(svg + chartSeriesTable(rows, escapeHtml))}</div>`;
}

@Injectable()
export class DistributedTracingRenderer {
  private readonly logger = new Logger(DistributedTracingRenderer.name);

  constructor(
    private readonly traces: TraceAnalysisService,
    private readonly tempo: TempoService,
    private readonly authz: AuthorizationService,
    @InjectRepository(TestRun) private readonly testRunRepo: Repository<TestRun>,
    @InjectRepository(TracingService) private readonly tracingServiceRepo: Repository<TracingService>,
  ) {}

  /**
   * The run's response times for the section's transaction (and sampler), averaged per minute, with
   * the traces the summary sampled drawn as points. The run window is the one the summary uses, so
   * the points and the tiles describe the same traces.
   */
  private async responseTimesChart(
    testRun: TestRun,
    settings: { scenario: string; transaction: string; sampler?: string },
    summary: TraceRunSummary,
  ): Promise<string> {
    const runStartMs = testRun.startTime!.getTime();
    const runEndMs = testRun.endTime!.getTime();
    const notes: string[] = [];
    const lines: TracingChartLine[] = [];

    // Raw samples removed by retention leave nothing to average, and the traces are still drawn.
    if (testRun.samplesPurgedAt) {
      notes.push(t('Response times are not kept for this run: data retention removed its raw samples.'));
    } else {
      try {
        // The run window, bound as parameters: a literal `test_runs` join would not exclude chunks.
        const bounds = analysisBoundsFromEntity(testRun);
        const transactionTime = timeBoundsSql(bounds, 'txn.time', 4);
        const transactionRows = await withRequestEm(this.testRunRepo).query(
          `SELECT date_trunc('minute', txn.time) AS bucket, AVG(txn.response_time) AS value
           FROM transactions txn
           WHERE txn.test_run_id = $1 AND txn.scenario_name = $2 AND txn.transaction_name = $3
           ${transactionTime.clause}
           GROUP BY bucket ORDER BY bucket`,
          [testRun.testRunId, settings.scenario, settings.transaction, ...transactionTime.params],
        );
        lines.push({ name: `${t('Transaction')}: ${settings.transaction}`, points: responsePoints(transactionRows) });

        if (settings.sampler) {
          const requestTime = timeBoundsSql(bounds, 'rr.time', 4);
          const requestRows = await withRequestEm(this.testRunRepo).query(
            `SELECT date_trunc('minute', rr.time) AS bucket, AVG(rr.response_time) AS value
             FROM requests_raw rr
             WHERE rr.test_run_id = $1 AND rr.scenario_name = $2 AND rr.sampler_name = $3
             ${requestTime.clause}
             GROUP BY bucket ORDER BY bucket`,
            [testRun.testRunId, settings.scenario, settings.sampler, ...requestTime.params],
          );
          lines.push({ name: `${t('Request')}: ${settings.sampler}`, points: responsePoints(requestRows) });
        }
      } catch (error) {
        this.logger.warn(`Distributed tracing response times failed for ${testRun.testRunId}`, error);
        lines.length = 0;
        notes.push(t('Response times could not be loaded.'));
      }
    }

    const traces: TracingChartPoint[] = summary.samples.map((sample: TraceRunSample) => ({
      time: sample.startMs,
      value: sample.durationMs,
    }));
    const chart = renderTracingResponseChart({
      runStartMs,
      runEndMs,
      lines,
      traces,
      tracesName: t('Trace durations'),
      caption: t('minutes into the run'),
    });
    if (!chart && notes.length === 0) return '';

    const plotted = summary.analyzedCount > summary.samples.length
      ? note(t('{count} of {total} analysed traces are plotted', {
        count: summary.samples.length,
        total: summary.analyzedCount,
      }))
      : '';
    return groupTitle(t('Response times and traces'))
      + notes.map((message) => note(message)).join('')
      + plotted
      + chart;
  }

  /** The run's most specific tracing service that lists `serviceName`, else its first one; only those on `tracingInstanceId` when given. */
  private async resolveTracingService(
    testRun: TestRun,
    serviceName: string,
    tracingInstanceId?: string,
  ): Promise<TracingService | undefined> {
    const all = await withRequestEm(this.tracingServiceRepo).find({
      where: { systemUnderTestId: testRun.systemUnderTestId },
    });
    const scoped = tracingServicesForRun(all, testRun)
      .filter((ts) => !tracingInstanceId || ts.tracingInstanceId === tracingInstanceId);
    return scoped.find((ts) => ts.serviceNames?.includes(serviceName)) ?? scoped[0];
  }

  async renderDistributedTracingSection(
    section: ReportSectionConfig,
    testRun: TestRun | null,
    userId = '',
    roles: string[] = [],
  ): Promise<string> {
    const title = section.title || t('Distributed Tracing');
    const text = getSectionText(section);
    const wrap = (body: string, chips: string[] = []) => `
      <section class="distributed-tracing-section">
        ${sectionHeader(title, { chipsHtml: chips })}
        ${sectionText(text)}
        ${body}
      </section>`;

    if (!testRun) return wrap(emptyState(t('No test run data available for the distributed tracing.')));
    const settings = distributedTracingSettings(section.config);
    if (!settings) {
      return wrap(emptyState(t('No tracing service, scenario or transaction is configured for this section.')));
    }
    if (!testRun.startTime || !testRun.endTime) {
      return wrap(emptyState(t('The test run has not finished, so its traces have no window yet.')));
    }

    // Read even when the section names an instance: the attribute names are set on the service.
    const tracingService = await this.resolveTracingService(testRun, settings.serviceName, settings.tracingInstanceId);
    const tracingInstanceId = settings.tracingInstanceId ?? tracingService?.tracingInstanceId;
    if (!tracingInstanceId) {
      return wrap(emptyState(t("No tracing service is set up for this run's system and environment.")));
    }

    // The tracing instance holds the backend's credentials. It must belong to the run's own organization
    // in every context: a section config can name any instance id, and a system render has no user
    // whose organizations would otherwise bound it. A user is checked against their own too.
    try {
      // Fails closed: a run without an organization has nothing to match the instance against.
      if (!testRun.organizationId) throw new Error(`test run ${testRun.testRunId} has no organization`);
      await this.tempo.assertTracingInstanceInOrganization(tracingInstanceId, testRun.organizationId);
      if (userId) await this.tempo.assertTracingInstanceAccess(tracingInstanceId, userId, roles);
    } catch {
      return wrap(warningState(t('Trace data could not be loaded.')));
    }

    const chips = [
      chip(`${t('Scenario')}: ${settings.scenario}`, 'neutral'),
      chip(`${t('Transaction')}: ${settings.transaction}`, 'neutral'),
    ];
    const request = {
      tracingInstanceId,
      serviceName: settings.serviceName,
      scenario: settings.scenario,
      transaction: settings.transaction,
      sampler: settings.sampler,
      ...traceAttributesOf(tracingService),
    };
    const currentStartTime = testRun.startTime.toISOString();
    const currentEndTime = testRun.endTime.toISOString();

    let body: string;
    try {
      const summary = await this.traces.summarizeTraces({
        ...request,
        testRunId: testRun.testRunId,
        startTime: currentStartTime,
        endTime: currentEndTime,
      });
      const chart = await this.responseTimesChart(testRun, settings, summary);
      body = chart + renderSummaryBody(summary);
      if (summary.warnings?.length) body = note(summary.warnings.join(' ')) + body;
    } catch (error) {
      this.logger.warn(`Distributed tracing summary failed for ${testRun.testRunId}`, error);
      return wrap(warningState(t('Trace data could not be loaded.')), chips);
    }

    if (settings.baselineTestRunId) {
      const baseline = await this.readableBaseline(settings.baselineTestRunId, testRun.organizationId, userId, roles);
      if (!baseline) {
        body += groupTitle(t('Comparison with the baseline run'))
          + warningState(t('The baseline run is not available to you, or it has not finished.'));
      } else {
        try {
          const compare = await this.traces.compareTraces({
            ...request,
            currentTestRunId: testRun.testRunId,
            baselineTestRunId: baseline.testRunId,
            currentStartTime,
            currentEndTime,
            baselineStartTime: baseline.startTime!.toISOString(),
            baselineEndTime: baseline.endTime!.toISOString(),
          });
          body += groupTitle(t('Comparison with the baseline run')) + renderBaselineBody(compare);
          chips.push(chip(t('vs baseline run'), 'info'));
        } catch (error) {
          this.logger.warn(`Distributed tracing comparison failed for ${testRun.testRunId}`, error);
          body += groupTitle(t('Comparison with the baseline run'))
            + note(t('The comparison could not be computed.'));
        }
      }
    }

    return wrap(body, chips);
  }

  /**
   * The baseline run, or null when it does not exist, has not finished, belongs to another
   * organization than the current run, or the caller may not read it. The organization match
   * applies in every context: a system render has no user to check against.
   */
  private async readableBaseline(
    testRunId: string,
    organizationId: string | undefined,
    userId: string,
    roles: string[],
  ): Promise<TestRun | null> {
    const run = await findTestRunByEitherId(this.testRunRepo, testRunId);
    if (!run || !run.startTime || !run.endTime) return null;
    if (!organizationId || run.organizationId !== organizationId) return null;
    if (userId) {
      const allowed = (await this.authz.canAccessResource(userId, roles, run as unknown as OwnedResource)).allowed;
      if (!allowed) return null;
    }
    return run;
  }
}
