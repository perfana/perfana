import type { StoryResponse } from '../comments/dto/story.dto';
import type { ReportCommentRow, ReportErrorAnalysis, RegressionsData } from '../reports/services/report-data.types';
import { formatValueWithUnit } from '../reports/renderers/unit-format';
import { commentCardLabel } from '../notifications/message-builders/comment-digest';
import { COMMENT_TAG_LABELS, isCommentTag } from '@perfana/shared/constants/comment-cards';

/**
 * The text of a Jira issue made from a test run, as Jira wiki markup. Pure: the service fetches, this
 * writes. Everything from Perfana goes through `esc`, because names, comments and error messages are
 * other people's text and `[~user]`, `!image!` or `{html}` in them would be acted on by Jira.
 */

export const ISSUE_SECTIONS = ['slos', 'regressions', 'errors', 'comments'] as const;
export type IssueSection = (typeof ISSUE_SECTIONS)[number];

/** Jira refuses a longer description by default (jira.text.field.character.limit). */
export const JIRA_TEXT_LIMIT = 32_767;
export const JIRA_SUMMARY_LIMIT = 255;

const ROWS = 10;
const BODY_MAX = 2_000;
/** Leaves room for the footer and for what the user adds. */
const DESCRIPTION_BUDGET = 30_000;

interface IssueRun {
  testRunId: string;
  system: string;
  environment: string;
  workload: string;
  release?: string | null;
  startTime?: Date | null;
  /** Seconds. */
  duration?: number | null;
  ciUrl?: string | null;
  url: string;
}

interface FailedSlo {
  dashboard: string;
  metric: string;
  requirement: string;
  actual: string;
  failing: string[];
}

export interface IssueContent {
  run: IssueRun;
  /** The last earlier run that passed its SLOs, for "what changed since". */
  lastPassed?: { testRunId: string; release?: string | null; url: string } | null;
  story?: { data: StoryResponse; url: string } | null;
  /** Undefined = the user left the section out; null = it could not be read. */
  failedSlos?: FailedSlo[] | null;
  regressions?: RegressionsData['regressions'] | null;
  errors?: ReportErrorAnalysis;
  comments?: ReportCommentRow[];
  commentUrl: (c: { id: string; cardKey: string }) => string;
}

/** Text as Jira shows it literally. Markers that only act at the start of a word are escaped there only, to keep the text readable while it is edited. */
export function esc(value: string): string {
  return value
    .replace(/[\\{}[\]|!]/g, '\\$&')
    .replace(/(?<![A-Za-z0-9])[*_+^~?-](?=\S)/g, '\\$&');
}

const line = (value: string, max = 200): string => {
  const flat = value.replace(/\s+/g, ' ').trim();
  return esc(flat.length > max ? `${flat.slice(0, max - 1)}…` : flat);
};
const cell = (value: string | null | undefined): string => (value ? line(value) : ' ');
const body = (value: string): string => esc(value.length > BODY_MAX ? `${value.slice(0, BODY_MAX - 1)}…` : value).trim();

/** A link, or just its text when the address is not a plain http(s) one. */
function link(text: string, url: string): string {
  try {
    if (!/^https?:$/.test(new URL(url).protocol)) return line(text);
  } catch {
    return line(text);
  }
  return `[${line(text)}|${url.replace(/[\s|[\]{}]/g, encodeURIComponent)}]`;
}

const table = (head: string[], rows: string[][]): string =>
  [`||${head.join('||')}||`, ...rows.map((r) => `|${r.join('|')}|`)].join('\n');
const more = (total: number, shown: number, what: string): string => (total > shown ? `\n${total - shown} more ${what} in Perfana.` : '');

function duration(seconds: number): string {
  const s = Math.round(seconds);
  return [[Math.floor(s / 3600), 'h'], [Math.floor((s % 3600) / 60), 'm'], [s % 60, 's']].filter(([n]) => n).map(([n, u]) => `${n}${u}`).join(' ') || '0s';
}

export function issueSummary(c: Pick<IssueContent, 'run' | 'story' | 'failedSlos' | 'regressions'>): string {
  const slos = c.failedSlos?.length ?? 0;
  const regressions = c.regressions?.length ?? 0;
  const what =
    c.story?.data.title ??
    (slos ? `${slos} failed SLO${slos === 1 ? '' : 's'}` : regressions ? `${regressions} regression${regressions === 1 ? '' : 's'}` : 'Performance issue');
  const flat = `[Performance] ${c.run.system}: ${what} (${c.run.testRunId})`.replace(/\s+/g, ' ').trim();
  return flat.length > JIRA_SUMMARY_LIMIT ? `${flat.slice(0, JIRA_SUMMARY_LIMIT - 1)}…` : flat;
}

export function issueDescription(c: IssueContent): string {
  const { run } = c;
  const parts: string[] = [];

  const facts: string[][] = [
    ['System', cell(run.system)],
    ['Environment', cell(run.environment)],
    ['Workload', cell(run.workload)],
    ...(run.release ? [['Release', cell(run.release)]] : []),
    ...(run.startTime ? [['Started', `${run.startTime.toISOString().slice(0, 16).replace('T', ' ')} UTC`]] : []),
    ...(run.duration ? [['Duration', duration(run.duration)]] : []),
    ...(run.ciUrl ? [['CI build', link(run.ciUrl, run.ciUrl)]] : []),
    ...(c.lastPassed
      ? [['Last run that passed', `${link(c.lastPassed.testRunId, c.lastPassed.url)}${c.lastPassed.release ? ` (release ${line(c.lastPassed.release)})` : ''}`]]
      : []),
  ];
  parts.push([
    link(`Open test run ${run.testRunId} in Perfana`, run.url),
    ...(c.story ? [link('Open the investigation in Perfana', c.story.url)] : []),
    '',
    ...facts.map(([k, v]) => `||${k}|${v}|`),
  ].join('\n'));

  if (c.story) parts.push(storySection(c.story.data, c.commentUrl));
  if (c.failedSlos === null) parts.push('h3. Failed SLOs\nThese could not be read from Perfana.');
  else if (c.failedSlos?.length) {
    parts.push(`h3. Failed SLOs (${c.failedSlos.length})\n${table(
      ['Dashboard', 'Metric', 'Requirement', 'Actual', 'Failed on'],
      c.failedSlos.slice(0, ROWS).map((s) => [
        cell(s.dashboard), cell(s.metric), cell(s.requirement), cell(s.actual),
        cell(s.failing.slice(0, 5).join(', ') + (s.failing.length > 5 ? ` and ${s.failing.length - 5} more` : '')),
      ]),
    )}${more(c.failedSlos.length, ROWS, 'failed SLOs')}`);
  }
  if (c.regressions === null) parts.push('h3. Regressions\nThese could not be read from Perfana.');
  else if (c.regressions?.length) {
    const sorted = [...c.regressions].sort((a, b) => Math.abs(b.differencePercent ?? 0) - Math.abs(a.differencePercent ?? 0));
    parts.push(`h3. Regressions (${sorted.length})\n${table(
      ['Dashboard', 'Metric', 'This run', 'Baseline', 'Change'],
      sorted.slice(0, ROWS).map((r) => [
        cell(r.dashboardLabel), cell(`${r.panelTitle}: ${r.metricName}`),
        cell(formatValueWithUnit(r.testValue, r.unit ?? undefined)), cell(formatValueWithUnit(r.controlValue, r.unit ?? undefined)),
        r.differencePercent == null ? ' ' : `${r.differencePercent > 0 ? '+' : ''}${r.differencePercent.toFixed(1)}%`,
      ]),
    )}${more(sorted.length, ROWS, 'regressions')}`);
  }
  if (c.errors?.totalErrors) {
    const e = c.errors;
    const rate = e.errorRate == null ? '' : ` (${e.errorRate.toFixed(2)}% of requests)`;
    parts.push(`h3. Errors\n${e.totalErrors} errors${rate}.\n${table(
      ['Transaction', 'Request', 'Response code', 'Count'],
      e.byTransaction.slice(0, ROWS).map((r) => [cell(r.transactionName), cell(r.samplerName), cell(r.responseCode), String(r.errorCount)]),
    )}${more(e.byTransaction.length, ROWS, 'kinds of error')}`);
  }

  const threads = commentThreads(c);
  if (threads.length) {
    const kept: string[] = [];
    let size = parts.join('\n\n').length;
    for (const thread of threads) {
      if (size + thread.length > DESCRIPTION_BUDGET) break;
      kept.push(thread);
      size += thread.length + 2;
    }
    parts.push(`h3. Comments\n${kept.join('\n\n')}${more(threads.length, kept.length, 'comments')}`);
  }
  const text = parts.join('\n\n');
  return text.length > DESCRIPTION_BUDGET ? `${text.slice(0, DESCRIPTION_BUDGET)}…` : text;
}

const where = (cardKey: string, itemLabel: string | null): string => line(commentCardLabel(cardKey) + (itemLabel ? ` › ${itemLabel}` : ''));
const tagText = (tag: string | null): string => (isCommentTag(tag) ? `*${COMMENT_TAG_LABELS[tag]}* ` : '');

function storySection(s: StoryResponse, commentUrl: IssueContent['commentUrl']): string {
  const steps = s.steps.filter((step) => !step.comment.deleted).map((step, i) => [
    `*${i + 1}.* ${tagText(step.comment.tag)}${link(commentCardLabel(step.comment.cardKey) + (step.comment.itemLabel ? ` › ${step.comment.itemLabel}` : ''), commentUrl(step.comment))}`,
    body(step.comment.body ?? ''),
    ...(step.note ? [body(step.note)] : []),
  ].join('\n'));
  return [
    `h3. Investigation: ${line(s.title)}`,
    `By ${line(s.authorName)}`,
    ...(s.summary ? [`{panel:title=Conclusion}\n${body(s.summary)}\n{panel}`] : []),
    steps.join('\n\n'),
  ].join('\n');
}

/** Root comments with their replies; those already told by the investigation are left out. */
function commentThreads(c: IssueContent): string[] {
  const told = new Set(c.story?.data.steps.map((s) => s.comment.id) ?? []);
  const rows = (c.comments ?? []).filter((r) => !r.deletedAt);
  return rows.filter((r) => !r.parentId && !told.has(r.id)).map((r) => [
    `${tagText(r.tag)}*${line(r.authorName)}* on ${where(r.cardKey, r.itemLabel)} (${link('open', c.commentUrl(r))})`,
    `{quote}\n${body(r.body)}\n{quote}`,
    ...rows.filter((reply) => reply.parentId === r.id).map((reply) => `*${line(reply.authorName)}* replied:\n{quote}\n${body(reply.body)}\n{quote}`),
  ].join('\n'));
}
