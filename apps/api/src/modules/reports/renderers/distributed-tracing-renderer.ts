import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OwnedResource, ReportSectionConfig, TestRun, TracingService, getSectionText } from '@perfana/shared';
import { withRequestEm } from '../../../common/db/request-em';
import { TraceAnalysisService } from '../../trace-analysis/trace-analysis.service';
import type { TraceAnalysisResponseDto, TraceRunSummary } from '../../trace-analysis/dto/trace-analysis.dto';
import { TempoService } from '../../tempo/tempo.service';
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
import { t } from './i18n';

/** Section config. Only the tracing service, scenario and transaction are required. */
export interface DistributedTracingSectionConfig {
  /**
   * The tracing instance (Tempo) the run's service sends its traces to. Omit it to use the instance the
   * run's system and environment have for the service, the same choice the trace-summary route makes.
   */
  tracingInstanceId?: string;
  /** The service name as Tempo reports it. */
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

  /** The instance the run's system and environment hold for `serviceName`, else their first one. */
  private async resolveTracingInstance(testRun: TestRun, serviceName: string): Promise<string | undefined> {
    const all = await withRequestEm(this.tracingServiceRepo).find({
      where: { systemUnderTestId: testRun.systemUnderTestId },
    });
    const scoped = all.filter((ts) => !ts.testEnvironment || ts.testEnvironment === testRun.testEnvironment);
    return (scoped.find((ts) => ts.serviceNames?.includes(serviceName)) ?? scoped[0])?.tracingInstanceId;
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

    const tracingInstanceId =
      settings.tracingInstanceId ?? (await this.resolveTracingInstance(testRun, settings.serviceName));
    if (!tracingInstanceId) {
      return wrap(emptyState(t("No tracing service is set up for this run's system and environment.")));
    }

    // The tracing instance holds the Tempo credentials. It must belong to the run's own organization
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
      body = renderSummaryBody(summary);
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
