import { Injectable } from '@nestjs/common';
import { TestRun, ReportSectionConfig, getSectionText } from '@perfana/shared';
import { ReportUtilsService } from '../services/report-utils.service';
import { ReportDataFetcherService, RegressionsMetric, ControlGroupSummary } from '../services/report-data-fetcher.service';
import { statusFromConclusion } from './comparison-bands';
import {
  REPORT_COLORS,
  TH_CENTER,
  TH_NUM,
  TH_TEXT,
  THEAD_ROW,
  chip,
  sectionText,
  deltaText,
  emptyState,
  formatInt,
  formatMetricValue,
  groupHeader,
  sectionHeader,
  statusPill,
} from './report-style';
import { t, reportLocale } from './i18n';

/**
 * Renderer for the Anomaly Detection section (section type `regressions`)
 *
 * Displays ADAPT anomaly detection with:
 * - Section header with regression/improvement counts and the control group size (rule 04)
 * - Which past runs ADAPT compared against, so the counts can be judged
 * - Regression details table with per-metric status pills (rule 01)
 * - Optional improvements table
 */
@Injectable()
export class RegressionsRenderer {
  constructor(
    private readonly utils: ReportUtilsService,
    private readonly dataFetcher: ReportDataFetcherService,
  ) {}

  /**
   * Render Regressions section
   */
  async renderRegressionsSection(
    section: ReportSectionConfig,
    testRun: TestRun | null,
    userId: string = '',
    roles: string[] = [],
  ): Promise<string> {
    const config = section.config || {};
    const title = section.title || t('Anomaly Detection');
    const text = getSectionText(section);
    const showImprovements = config.showImprovements === true;
    // maxItems is what the config form writes; maxRows is the older key some saved templates hold.
    const configuredMax = config.maxItems ?? config.maxRows;
    const maxRows = typeof configuredMax === 'number' ? configuredMax : 50;

    const data = testRun
      ? await this.dataFetcher.getRegressionsData(testRun.testRunId, userId, roles)
      : null;

    if (!data) {
      return `
        <section class="regressions-section">
          ${sectionHeader(title)}
          ${sectionText(text)}
          ${emptyState(t('No anomaly detection data available for this test run.'))}
        </section>
      `;
    }

    // A Jira issue shows a few rows, so the largest changes first; a report keeps the fetcher's order.
    const change = (m: RegressionsMetric): number => Math.abs(m.differencePercent ?? 0);
    const regressions = config.largestFirst === true
      ? [...data.regressions].sort((a, b) => change(b) - change(a))
      : data.regressions;

    // The counts ARE the verdict, so no status pill repeating them — except when ADAPT
    // reached no verdict at all (skipped, insufficient data, …), where the reason is the
    // only thing worth putting in the header. The total-metric count is gone: it counted
    // every ADAPT result, matched nothing shown below it, and dwarfed the numbers beside it.
    const overallStatus = statusFromConclusion(data.conclusion);
    const rawConclusion = (data.conclusion ?? '').toLowerCase().replace(/_/g, ' ').trim();
    const cg = data.controlGroup;
    const headerChips = overallStatus === 'na'
      ? [statusPill('na'), rawConclusion ? chip(rawConclusion, 'neutral') : '']
      : [
          data.regressionCount > 0 ? chip(t('{count} regressions', { count: formatInt(data.regressionCount) }), 'bad') : '',
          data.improvementCount > 0 ? chip(t('{count} improvements', { count: formatInt(data.improvementCount) }), 'info') : '',
          data.regressionCount === 0 && data.improvementCount === 0 ? chip(t('no anomalies'), 'good') : '',
          cg ? chip(t('control group: {count} runs', { count: formatInt(cg.nTestRuns) }), 'neutral') : '',
        ];

    return `
      <section class="regressions-section">
        ${sectionHeader(title, { chipsHtml: headerChips })}
        ${this.renderControlGroup(cg)}
        ${sectionText(text)}

        <!-- Regressions Table -->
        ${data.regressions.length > 0 ? this.renderMetricsTable(regressions.slice(0, maxRows), t('Regressions')) : ''}

        <!-- Improvements Table (optional) -->
        ${showImprovements && data.improvements.length > 0
          ? this.renderMetricsTable(data.improvements.slice(0, maxRows), t('Improvements'))
          : ''}
      </section>
    `;
  }

  /**
   * Name the runs behind the verdict. "9 regressions" against three runs and against thirty
   * are different claims, and only the reader can tell which one they are looking at.
   */
  private renderControlGroup(cg: ControlGroupSummary | undefined): string {
    if (!cg) return '';
    const window = [cg.firstDatetime, cg.lastDatetime]
      .filter((d): d is string => !!d)
      .map((d) => new Date(d).toLocaleDateString(reportLocale(), { day: 'numeric', month: 'short', year: 'numeric' }));
    const range = window.length === 2 && window[0] !== window[1]
      ? ` · ${window[0]} – ${window[1]}`
      : window.length ? ` · ${window[0]}` : '';
    // ponytail: 12 ids then a count — a 40-run control group would otherwise fill the page.
    const shown = cg.testRuns.slice(0, 12);
    const rest = cg.testRuns.length - shown.length;
    const runs = shown.length
      ? `${shown.map((r) => this.utils.escapeHtml(r)).join(', ')}${rest > 0 ? ` ${t('and {count} more', { count: formatInt(rest) })}` : ''}`
      : t('run ids not recorded');

    return `<div style="margin:-8px 0 20px; padding:12px 14px; background:${REPORT_COLORS.emptyBg}; border-radius:6px; font-size:12px; color:${REPORT_COLORS.mutedInk};">
      <strong style="color:${REPORT_COLORS.ink}; font-weight:600;">${t(cg.nTestRuns === 1 ? 'Compared against {count} previous run' : 'Compared against {count} previous runs', { count: formatInt(cg.nTestRuns) })}</strong>${range}
      <div style="margin-top:6px; line-height:1.6;">${runs}</div>
    </div>`;
  }

  private renderMetricsTable(metrics: RegressionsMetric[], tableTitle: string): string {
    const rows = metrics.map((m) => {
      const status = statusFromConclusion(m.conclusionLabel);
      const testStr = formatMetricValue(m.testValue, m.unit);
      // A configured value stands in for a baseline the series never had; say so, so nobody goes
      // looking for control runs that hold it.
      const controlStr = formatMetricValue(m.controlValue, m.unit) +
        (m.controlIsConfigured ? `<div style="font-size: 8pt; color: ${REPORT_COLORS.mutedInk};">${t('configured, no baseline')}</div>` : '');

      return `
        <tr style="background: white;">
          <td style="padding: 10px 12px; border-bottom: 1px solid ${REPORT_COLORS.rowBorder}; font-size: 9pt; color: ${REPORT_COLORS.mutedInk};">${this.utils.escapeHtml(m.dashboardLabel)}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid ${REPORT_COLORS.rowBorder}; font-size: 9pt;">${this.utils.escapeHtml(m.panelTitle)}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid ${REPORT_COLORS.rowBorder}; font-size: 9pt;">${this.utils.escapeHtml(m.metricName)}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid ${REPORT_COLORS.rowBorder}; text-align: right; font-size: 9pt; font-variant-numeric: tabular-nums;">${testStr}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid ${REPORT_COLORS.rowBorder}; text-align: right; font-size: 9pt; font-variant-numeric: tabular-nums;">${controlStr}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid ${REPORT_COLORS.rowBorder}; text-align: right; font-size: 9pt; font-variant-numeric: tabular-nums; font-weight: 600;">${deltaText(m.differencePercent)}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid ${REPORT_COLORS.rowBorder}; text-align: center;">${statusPill(status)}</td>
        </tr>
      `;
    }).join('');

    return `
      <div style="margin-top: 28px;">
        ${groupHeader(tableTitle, [chip(t('{count} metrics', { count: formatInt(metrics.length) }), 'neutral')])}
        <div class="table-scroll">
          <table style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr style="${THEAD_ROW}">
              <th style="${TH_TEXT}">${t('Dashboard')}</th>
              <th style="${TH_TEXT}">${t('Panel')}</th>
              <th style="${TH_TEXT}">${t('Metric')}</th>
              <th style="${TH_NUM}">${t('Test Value')}</th>
              <th style="${TH_NUM}">${t('Control')}</th>
              <th style="${TH_NUM}">${t('Diff %')}</th>
              <th style="${TH_CENTER}">${t('Status')}</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
          </tbody>
        </table>
        </div>
      </div>
    `;
  }
}
