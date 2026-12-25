import type { StoryResponse } from '../comments/dto/story.dto';
import type { ReportCommentRow } from '../reports/services/report-data.types';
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

/** Rows per table; the rest is in Perfana. */
export const ISSUE_ROWS = 10;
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

export interface IssueContent {
  run: IssueRun;
  /** Set for a comment on an existing issue: the run's verdict, which then opens the text. */
  result?: string;
  /** The last earlier run that passed its SLOs, for "what changed since". */
  lastPassed?: { testRunId: string; release?: string | null; url: string } | null;
  story?: { data: StoryResponse; url: string } | null;
  failedSlos?: number;
  regressions?: number;
  /** Report sections, already wiki markup (storage-to-wiki.ts). */
  sections?: string[];
  comments?: ReportCommentRow[];
  commentUrl: (c: { id: string; cardKey: string }) => string;
}

/** Text as Jira shows it literally. Markers that only act at the start of a word are escaped there only, to keep the text readable while it is edited. */
export function esc(value: string): string {
  return value
    // An escaped backslash is Jira's line break, so it goes as an entity.
    .replace(/[\\{}[\]|!]/g, (c) => (c === '\\' ? '&#92;' : `\\${c}`))
    .replace(/(?<![A-Za-z0-9])[*_+^~?-](?=\S)/g, '\\$&');
}

const line = (value: string, max = 200): string => {
  const flat = value.replace(/\s+/g, ' ').trim();
  return esc(flat.length > max ? `${flat.slice(0, max - 1)}…` : flat);
};
const cell = (value: string | null | undefined): string => (value ? line(value) : ' ');
const body = (value: string): string => esc(value.length > BODY_MAX ? `${value.slice(0, BODY_MAX - 1)}…` : value).trim();

/** A link, or just its text when the address is not a plain http(s) one. */
export function link(text: string, url: string): string {
  try {
    if (!/^https?:$/.test(new URL(url).protocol)) return line(text);
  } catch {
    return line(text);
  }
  return `[${line(text)}|${url.replace(/[\s|[\]{}]/g, encodeURIComponent)}]`;
}

/** Text of several lines in one table cell: `\\\\` is Jira's line break. */
const multiline = (value: string): string => body(value).replace(/\s*\n\s*/g, ' \\\\ ') || ' ';
const table = (head: string[], rows: string[][]): string =>
  [`||${head.join('||')}||`, ...rows.map((r) => `|${r.join('|')}|`)].join('\n');
export const more = (total: number, shown: number, what: string): string => (total > shown ? `\n${total - shown} more ${what} in Perfana.` : '');

function duration(seconds: number): string {
  const s = Math.round(seconds);
  return [[Math.floor(s / 3600), 'h'], [Math.floor((s % 3600) / 60), 'm'], [s % 60, 's']].filter(([n]) => n).map(([n, u]) => `${n}${u}`).join(' ') || '0s';
}

export function issueSummary(c: Pick<IssueContent, 'run' | 'story' | 'failedSlos' | 'regressions'>): string {
  const slos = c.failedSlos ?? 0;
  const regressions = c.regressions ?? 0;
  const what =
    c.story?.data.title ??
    (slos ? `${slos} failed SLO${slos === 1 ? '' : 's'}` : regressions ? `${regressions} regression${regressions === 1 ? '' : 's'}` : 'Performance issue');
  const flat = `[Performance] ${c.run.system}: ${what} (${c.run.testRunId})`.replace(/\s+/g, ' ').trim();
  return flat.length > JIRA_SUMMARY_LIMIT ? `${flat.slice(0, JIRA_SUMMARY_LIMIT - 1)}…` : flat;
}

/**
 * The verdict of a run offered as evidence that an issue is solved. What was not judged is said, never
 * counted as passed: a null `meets_requirement`, no SLOs at all, or a run ADAPT could not compare.
 */
export function runResult(
  checks: Array<{ meets_requirement: boolean | null }> | null,
  adapt: { conclusion: string; regressionCount: number } | null,
): string {
  const count = (v: boolean | null): number => checks?.filter((c) => (c.meets_requirement ?? null) === v).length ?? 0;
  const [failed, passed, open] = [count(false), count(true), count(null)];
  const total = failed + passed + open;
  const bad = (s: string): string => `{color:#de350b}*${s}*{color}`;
  const good = (s: string): string => `{color:#00875a}*${s}*{color}`;
  const slos = checks === null ? 'SLO results could not be loaded'
    : total === 0 ? 'No SLO results'
    : failed ? bad(`${failed} of ${total} SLOs failed`)
    : open ? `${passed} of ${total} SLOs passed, ${open} not evaluated`
    : good(`${total === 1 ? 'The SLO' : `All ${total} SLOs`} passed`);
  const regressions = adapt === null ? 'No anomaly detection result'
    : adapt.regressionCount ? bad(`${adapt.regressionCount} regression${adapt.regressionCount === 1 ? '' : 's'}`)
    : adapt.conclusion === 'PASSED' ? good('No regressions') : 'Not compared with earlier runs';
  return `${slos} \\\\ ${regressions}`;
}

export function reportSummary(name: string, testRunId: string): string {
  const flat = `[Performance] ${name}${name.includes(testRunId) ? '' : ` (${testRunId})`}`.replace(/\s+/g, ' ').trim();
  return flat.length > JIRA_SUMMARY_LIMIT ? `${flat.slice(0, JIRA_SUMMARY_LIMIT - 1)}…` : flat;
}

/** Rows per table to try, in turn, until a report fits. */
const REPORT_ROWS = [Infinity, 50, 25, 10, 5];

/** A whole report as the description. `toWiki` writes it with at most that many rows per table. */
export function reportDescription(run: { testRunId: string; url: string }, hasPdf: boolean, toWiki: (maxRows: number) => string): string {
  const intro = (short: boolean): string => [
    link(`Open test run ${run.testRunId} in Perfana`, run.url),
    ...(hasPdf ? [`The ${short ? 'complete ' : ''}report is attached as a PDF.`] : []),
  ].join('\n');
  let text = '';
  for (const rows of REPORT_ROWS) {
    text = `${intro(rows !== Infinity)}\n\n${toWiki(rows)}`;
    if (text.length <= DESCRIPTION_BUDGET) return text;
  }
  return cut(text);
}

/** Cut at a line, so a table never ends in half a row. */
const cut = (text: string): string =>
  text.length > DESCRIPTION_BUDGET ? `${text.slice(0, text.lastIndexOf('\n', DESCRIPTION_BUDGET))}\n…` : text;

export function issueDescription(c: IssueContent): string {
  const { run } = c;
  const parts: string[] = [];

  const facts: string[][] = [
    ...(c.result ? [['Result', c.result]] : []),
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
  parts.push(...(c.sections ?? []));

  const threads = commentThreads(c);
  if (threads.length) {
    const kept: string[][] = [];
    let size = parts.join('\n\n').length;
    for (const thread of threads) {
      size += thread.flat().join('|').length + 4 * thread.length;
      if (size > DESCRIPTION_BUDGET) break;
      kept.push(...thread);
    }
    const shown = kept.filter((r) => r[0] !== REPLY).length;
    parts.push(`h2. Comments\n${kept.length ? table(['Type', 'On', 'Comment', 'By'], kept) : ''}${more(threads.length, shown, 'comments')}`);
  }
  return cut(parts.join('\n\n'));
}

const REPLY = '↳ Reply';
const where = (card: string, item: string | null, url: string): string => link(commentCardLabel(card) + (item ? ` › ${item}` : ''), url);
const tagText = (tag: string | null): string => (isCommentTag(tag) ? `*${COMMENT_TAG_LABELS[tag]}*` : ' ');

function storySection(s: StoryResponse, commentUrl: IssueContent['commentUrl']): string {
  const steps = s.steps.filter((step) => !step.comment.deleted).map(({ comment: c, note }, i) => [
    String(i + 1), tagText(c.tag), where(c.cardKey, c.itemLabel, commentUrl(c)),
    [c.body ?? '', note ?? ''].filter(Boolean).map(multiline).join(' \\\\ ') || ' ',
  ]);
  return [
    `h2. Investigation: ${line(s.title)}`,
    `By ${line(s.authorName)}`,
    ...(s.summary ? [`{panel:title=Conclusion}\n${body(s.summary)}\n{panel}`] : []),
    ...(steps.length ? [table(['Step', 'Type', 'On', 'Finding'], steps)] : []),
  ].join('\n');
}

/** Root comments, each with its replies as table rows; those already told by the investigation are left out. */
function commentThreads(c: IssueContent): string[][][] {
  const told = new Set(c.story?.data.steps.map((s) => s.comment.id) ?? []);
  const rows = (c.comments ?? []).filter((r) => !r.deletedAt);
  return rows.filter((r) => !r.parentId && !told.has(r.id)).map((r) => [
    [tagText(r.tag), where(r.cardKey, r.itemLabel, c.commentUrl(r)), multiline(r.body), cell(r.authorName)],
    ...rows.filter((reply) => reply.parentId === r.id).map((reply) => [REPLY, ' ', multiline(reply.body), cell(reply.authorName)]),
  ]);
}
