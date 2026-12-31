import { Injectable, Logger } from '@nestjs/common';
import { TestRun, ReportSectionConfig, getSectionText } from '@perfana/shared';
import {
  COMMENT_CARD_KEYS,
  COMMENT_CARD_LABELS,
  describeConfigCommentView,
  describeDiffCommentView,
  commentsSectionLayout,
  includesComments,
  sectionTakesComment,
  sectionTakesComments,
  COMMENT_TAG_LABELS,
  type CommentCardKey,
  type ConfigCommentView,
  type DiffCommentView,
} from '@perfana/shared/constants/comment-cards';
import {
  ReportDataFetcherService,
  ReportCommentRow,
  ReportStory,
  ReportStoryStep,
  MetricsTimeSeriesPanel,
  selectorsFromPresetSeries,
} from '../services/report-data-fetcher.service';
import { ChartSvgService } from './chart-svg.service';
import { GraphsRenderer } from './graphs-renderer';
import {
  REPORT_COLORS,
  chip,
  emptyState,
  escapeHtml,
  formatInt,
  groupHeader,
  sectionHeader,
  sectionText,
} from './report-style';
import { t } from './i18n';

/** A marker chart's size: the Custom Graphs section's `standard` quality. */
const CHART_WIDTH = 1000;
const CHART_HEIGHT = 320;
const MARKER_CHART_INDEX_OFFSET = 1000;
/**
 * The `stories` layout's charts, offset again so a report holding a by-card and a stories
 * Comments section never derives one clipPath id for the same marker in both.
 */
const STORY_CHART_INDEX_OFFSET = 500;

/** One root and its replies, oldest first. */
interface Thread {
  root: ReportCommentRow;
  replies: ReportCommentRow[];
}

/** Comments printed inside the sections they were made on. */
export interface PlacedComments {
  /** The comments block per section, by its position in the array that was passed in. */
  html: Map<number, string>;
  /** The root ids printed there, which the Comments section then leaves out. */
  rootIds: Set<string>;
}

/** ① .. ⑳ for the numbers the run page draws as pins; past twenty, "#21". */
export function markerGlyph(seq: number): string {
  return seq >= 1 && seq <= 20 ? String.fromCodePoint(0x2460 + seq - 1) : `#${seq}`;
}

/** Unambiguous whatever the reader's zone: a stored report is read anywhere, long after. */
function formatTimestamp(d: Date): string {
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** The card keys a section config asks for; anything unknown is dropped, and none means all. */
export function selectedCards(config: Record<string, unknown> | undefined): CommentCardKey[] | null {
  const raw = config?.cards;
  if (!Array.isArray(raw)) return null;
  const known = new Set<string>(COMMENT_CARD_KEYS);
  const cards = raw.filter((c): c is CommentCardKey => typeof c === 'string' && known.has(c));
  return cards.length > 0 ? cards : null;
}

/**
 * Renderer for the Comments section (design: docs/designs/test-run-comments.md, R8).
 *
 * Lists the run's comment threads grouped by card, roots in created order with their replies
 * under them. A Graphs marker thread is headed by its recorded view, drawn by the same SVG
 * chart and the same preset fetch path as the Custom Graphs section, with a numbered callout
 * at the marker. Trends and Compare views are not drawn: their charts are run-over-run and
 * per-metric respectively, and no report builder takes their recorded shape yet.
 *
 * Every piece of comment text is author content and reaches a page served unauthenticated by
 * share links, so all of it goes through `escapeHtml`; the body is never parsed as markdown.
 */
@Injectable()
export class CommentsRenderer {
  private readonly logger = new Logger(CommentsRenderer.name);

  constructor(
    private readonly dataFetcher: ReportDataFetcherService,
    private readonly chartSvg: ChartSvgService,
    private readonly graphsRenderer: GraphsRenderer,
  ) {}

  async renderCommentsSection(
    section: ReportSectionConfig,
    testRun: TestRun | null,
    userId: string = '',
    roles: string[] = [],
    /** Roots already printed inside their own section (`placeComments`). */
    placed: ReadonlySet<string> = new Set(),
  ): Promise<string> {
    // A stories-layout section reads as "Investigations", the name the app uses (PR7).
    const title = section.title || t(commentsSectionLayout(section.config) === 'stories' ? 'Investigations' : 'Comments');
    const text = getSectionText(section);
    const cards = selectedCards(section.config);

    if (!testRun) return this.wrap(title, text, emptyState(t('No test run data available for comments.')));
    if (commentsSectionLayout(section.config) === 'stories') {
      return this.renderStories(title, text, testRun, userId, roles);
    }

    const rows = await this.dataFetcher.getTestRunComments(testRun, cards, userId, roles);
    const all = this.buildThreads(rows);
    const threads = all.filter((thread) => !placed.has(thread.root.id));
    if (all.length > 0 && threads.length === 0) {
      return this.wrap(title, text, emptyState(t('All comments are shown in the sections they were made on.')));
    }
    if (threads.length === 0) {
      return this.wrap(title, text, emptyState(t(cards
        ? 'No comments on the selected cards of this test run.'
        : 'No comments on this test run.')));
    }

    const byCard = new Map<string, Thread[]>();
    for (const thread of threads) {
      const list = byCard.get(thread.root.cardKey) ?? [];
      list.push(thread);
      byCard.set(thread.root.cardKey, list);
    }
    // Page order of the cards, then any key this build does not know (kept, not dropped).
    const order = [...COMMENT_CARD_KEYS, ...[...byCard.keys()].filter((k) => !(COMMENT_CARD_KEYS as readonly string[]).includes(k))];

    let chartIdx = 0;
    const groups: string[] = [];
    for (const card of order) {
      const list = byCard.get(card);
      if (!list) continue;
      const rendered: string[] = [];
      for (const thread of list) {
        rendered.push(await this.renderThread(thread, testRun, chartIdx, userId, roles));
        if (this.isGraphsMarker(thread.root)) chartIdx++;
      }
      const known = (COMMENT_CARD_LABELS as Record<string, string>)[card];
      const label = known ? t(known) : card;
      groups.push(`
        <div class="comments-card" style="margin: 24px 0;">
          ${groupHeader(label, [chip(t(list.length === 1 ? '{count} thread' : '{count} threads', { count: formatInt(list.length) }), 'neutral')])}
          ${rendered.join('\n')}
        </div>
      `);
    }

    const count = threads.length;
    return `
      <section class="comments-section">
        ${sectionHeader(title, { kicker: t(count === 1 ? '{count} thread' : '{count} threads', { count: formatInt(count) }) })}
        ${sectionText(text)}
        ${groups.join('\n')}
      </section>
    `;
  }

  /**
   * The run's threads as text inside the sections they were made on. Each thread is printed once,
   * in the first section of the report that takes it and has `includeComments` on; one no section
   * takes is left for the Comments section. So is a Graphs marker when the report has a Comments
   * section listing that card: its chart is drawn there, and only described in words here.
   */
  async placeComments(
    sections: readonly ReportSectionConfig[],
    testRun: TestRun | null,
    userId: string = '',
    roles: string[] = [],
  ): Promise<PlacedComments> {
    const placed: PlacedComments = { html: new Map(), rootIds: new Set() };
    const takes = sections.map((s) => sectionTakesComments(s.type) && includesComments(s.config));
    if (!testRun || !takes.includes(true)) return placed;

    const drawsMarkers = sections.some((s) => s.type === 'comments' && commentsSectionLayout(s.config) === 'by-card'
      && (selectedCards(s.config)?.includes('graphs') ?? true));
    const bySection = new Map<number, Thread[]>();
    for (const thread of this.buildThreads(await this.dataFetcher.getTestRunComments(testRun, null, userId, roles))) {
      const { id, cardKey, itemKey, deletedAt } = thread.root;
      // A deleted marker or investigation step nobody replied to has nothing left to say here.
      if (deletedAt !== null && thread.replies.length === 0) continue;
      if (drawsMarkers && this.isGraphsMarker(thread.root)) continue;
      const index = sections.findIndex((s, i) => takes[i] && sectionTakesComment(s.type, cardKey, itemKey));
      if (index === -1) continue;
      placed.rootIds.add(id);
      bySection.set(index, [...(bySection.get(index) ?? []), thread]);
    }
    for (const [index, threads] of bySection) {
      placed.html.set(index, `
        <div class="section-comments section-text" style="margin:24px 0 0;">
          ${groupHeader(t('Comments'))}
          ${threads.map((thread) => this.threadHtml(thread, this.markerView(thread.root), false)).join('\n')}
        </div>
      `);
    }
    return placed;
  }

  /** The chart title and moment of a marker, in words: its number alone says nothing without the chart. */
  private markerView(root: ReportCommentRow): string {
    if (root.markerSeq === null || root.deletedAt !== null) return '';
    const title = root.chartContext?.title;
    const parts = [
      typeof title === 'string' ? title.trim() : '',
      root.markerTime ? formatTimestamp(root.markerTime) : '',
    ].filter(Boolean);
    return parts.length ? this.note(`${t('Marker {glyph}', { glyph: markerGlyph(root.markerSeq) })}: ${parts.join(' · ')}`) : '';
  }

  /** Roots in created order, each with its replies; a reply whose root is not here is dropped. */
  private buildThreads(rows: ReportCommentRow[]): Thread[] {
    const threads: Thread[] = [];
    const byId = new Map<string, Thread>();
    for (const r of rows) {
      if (r.parentId) continue;
      const thread = { root: r, replies: [] };
      threads.push(thread);
      byId.set(r.id, thread);
    }
    for (const r of rows) {
      if (r.parentId) byId.get(r.parentId)?.replies.push(r);
    }
    return threads;
  }

  private isGraphsMarker(root: ReportCommentRow): boolean {
    // `kind` is stamped by the comments service; a view recorded before it was stamped has
    // none, and on the Graphs card it can only be a Graphs view.
    const kind = root.chartContext?.kind;
    return root.markerSeq !== null && root.cardKey === 'graphs' && root.deletedAt === null
      && (kind === undefined || kind === 'graphs') && Array.isArray(root.chartContext?.series);
  }

  private async renderThread(
    thread: Thread,
    testRun: TestRun,
    chartIdx: number,
    userId: string,
    roles: string[],
  ): Promise<string> {
    const chart = this.isGraphsMarker(thread.root)
      ? await this.renderMarkerChart(thread.root, testRun, chartIdx, userId, roles)
      : '';
    return this.threadHtml(thread, chart);
  }

  /**
   * A thread, with `lead` (a marker's chart, or its description) above the first comment: a box in
   * the Comments section, plain paragraphs (`boxed` false) where it reads as part of a section.
   */
  private threadHtml(thread: Thread, lead: string, boxed = true): string {
    const replies = thread.replies.length
      ? `<div style="margin-left:24px;${boxed ? ` padding-left:14px; border-left:2px solid ${REPORT_COLORS.cardBorder};` : ''}">
          ${thread.replies.map((r) => this.renderComment(r)).join('')}
        </div>`
      : '';
    return `
      <div class="comment-thread" style="${boxed ? `margin:0 0 18px; padding:14px 16px; background:${REPORT_COLORS.cardBg}; border:1px solid ${REPORT_COLORS.cardBorder}; border-radius:6px;` : 'margin:0 0 12px;'} break-inside:avoid-page;">
        ${lead}
        ${this.renderComment(thread.root)}
        ${this.renderConfigView(thread.root)}
        ${replies}
      </div>
    `;
  }

  private renderComment(c: ReportCommentRow): string {
    const meta: string[] = [];
    // A root's tag leads (kept on a deleted root); a key this build does not know prints as stored.
    if (c.tag && !c.parentId) meta.push(chip(this.tagLabel(c.tag), 'neutral'));
    if (c.markerSeq !== null) {
      meta.push(`<span style="font-weight:700; color:${REPORT_COLORS.ink};">${escapeHtml(t('Marker {glyph}', { glyph: markerGlyph(c.markerSeq) }))}</span>`);
    }
    meta.push(`<strong style="color:${REPORT_COLORS.ink};">${escapeHtml(c.authorName || t('Unknown'))}</strong>`);
    // A reader must never mistake an agent's claim for a colleague's (design: "Marking agent content").
    if (c.authorKind === 'agent') meta.push(chip('AI', 'info'));
    meta.push(`<span>${escapeHtml(formatTimestamp(c.createdAt))}</span>`);
    if (c.editedAt && c.deletedAt === null) meta.push(`<span>${t('(edited)')}</span>`);
    if (c.itemLabel) meta.push(`<span style="color:${REPORT_COLORS.secondaryInk};">${escapeHtml(t('on {item}', { item: c.itemLabel }))}</span>`);

    // A deleted root keeps its place in the thread; its body was wiped by the delete and is
    // never printed even if a row still carries one.
    const body = c.deletedAt !== null
      ? `<div style="font-style:italic; color:${REPORT_COLORS.mutedInk};">${t('Comment deleted')}</div>`
      : `<div class="comment-body" style="white-space:pre-wrap; overflow-wrap:anywhere; color:${REPORT_COLORS.ink};">${escapeHtml(c.body)}</div>`;

    return `
      <div class="comment" style="padding:6px 0;">
        <div style="display:flex; flex-wrap:wrap; gap:4px 10px; font-size:9.5pt; color:${REPORT_COLORS.mutedInk}; margin-bottom:4px;">${meta.join('')}</div>
        ${body}
      </div>
    `;
  }

  /**
   * The Graphs view a marker was placed on: its recorded series over its recorded x range,
   * re-read for this run, with the numbered callout at `marker_time`. Series that no longer
   * resolve (a deleted dashboard, a renamed series) are left out and counted in a note.
   */
  private async renderMarkerChart(
    root: ReportCommentRow,
    testRun: TestRun,
    chartIdx: number,
    userId: string,
    roles: string[],
  ): Promise<string> {
    const ctx = root.chartContext!;
    const stored = (ctx.series as unknown[]).filter(
      (s): s is { dashboardLabel?: string; panelTitle?: string; metricName?: string; panelId?: number } =>
        !!s && typeof s === 'object',
    );
    const selectors = selectorsFromPresetSeries(stored);
    const title = typeof ctx.title === 'string' && ctx.title.trim() ? ctx.title : t('Graphs view, marker {glyph}', { glyph: markerGlyph(root.markerSeq!) });

    let series: MetricsTimeSeriesPanel[] = [];
    try {
      series = selectors.length
        ? await this.graphsRenderer.fetchPresetSeries(selectors, testRun.testRunId, false, userId, roles)
        : [];
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';
      this.logger.warn(`Comments section: marker ${root.id} series fetch failed: ${msg}`);
      series = [];
    }

    // The author's zoom: only the points inside the recorded window are drawn.
    const range = Array.isArray(ctx.xRange) ? (ctx.xRange as unknown[]).map((v) => Date.parse(String(v))) : [];
    const [from, to] = range.length === 2 && range.every(Number.isFinite) ? range as [number, number] : [null, null];
    const drawn = series
      .map((s) => (from === null || to === null
        ? s
        : { ...s, dataPoints: s.dataPoints.filter((dp) => dp.time.getTime() >= from && dp.time.getTime() <= to) }))
      .filter((s) => s.dataPoints.some((dp) => dp.value !== null));

    if (drawn.length === 0) {
      return this.note(t('The chart this marker was placed on cannot be drawn: its series no longer resolve for this run.'));
    }
    const missing = Math.max(0, selectors.length - drawn.length);
    const chart = this.chartSvg.renderTimeSeriesChart(
      title,
      drawn,
      // Offset past any Custom Graphs index: ChartSvgService derives the clipPath id from this
      // index and the title, and a marker view often carries its preset's title.
      MARKER_CHART_INDEX_OFFSET + chartIdx,
      CHART_WIDTH,
      CHART_HEIGHT,
      this.graphsRenderer.analysisWindow(testRun),
      true,
      { callouts: root.markerTime ? [{ time: root.markerTime.getTime(), label: String(root.markerSeq) }] : [] },
    );
    return chart + (missing > 0
      ? this.note(t('{missing} of {total} series recorded with this marker no longer resolve and are not drawn.', { missing: formatInt(missing), total: formatInt(selectors.length) }))
      : '');
  }

  /**
   * The comparison a Configuration item comment, or a Distributed tracing / Pyroscope diff-tab
   * comment, was written against, so it stays readable once the card compares with another run. Escaped like everything else: the values are config
   * values from the run, which anyone uploading configs controls.
   */
  private renderConfigView(root: ReportCommentRow): string {
    const ctx = root.chartContext;
    if (root.deletedAt !== null || !ctx) return '';
    let line: string;
    if (root.cardKey === 'config' && ctx.kind === 'config' && typeof ctx.status === 'string') {
      line = describeConfigCommentView(ctx as unknown as ConfigCommentView);
    } else if ((root.cardKey === 'distributed-tracing' || root.cardKey === 'pyroscope') && ctx.kind === root.cardKey && ctx.view === 'diff') {
      // The diff tab's baseline and, on tracing, the Compare Traces result it was written against.
      line = describeDiffCommentView(ctx as unknown as DiffCommentView);
    } else {
      return '';
    }
    return `<div class="comment-config-view" style="font-size:9.5pt; color:${REPORT_COLORS.secondaryInk}; overflow-wrap:anywhere; white-space:pre-wrap; margin:0 0 4px;">${escapeHtml(line)}</div>`;
  }

  // ==================== `stories` layout (analysis stories, PR5) ====================

  /**
   * Every PUBLISHED story of the run, ordered by `published_at`: title, author, conclusion, then
   * each step with its number, tag, card · item, the comment, the step note, and the same Graphs
   * marker chart / config snapshot the by-card layout draws. Comments in no story are omitted, and
   * the section's card filter does not apply (a story's steps are its author's choice).
   */
  private async renderStories(
    title: string,
    text: string | undefined,
    testRun: TestRun,
    userId: string,
    roles: string[],
  ): Promise<string> {
    const stories = await this.dataFetcher.getPublishedStories(testRun, userId, roles);
    if (stories.length === 0) {
      return this.wrap(title, text, emptyState(t('No published investigations for this run.')));
    }

    let chartIdx = 0;
    const rendered: string[] = [];
    for (const story of stories) {
      const steps: string[] = [];
      for (const step of story.steps) {
        steps.push(await this.renderStoryStep(step, testRun, chartIdx, userId, roles));
        if (step.comment && this.isGraphsMarker(step.comment)) chartIdx++;
      }
      rendered.push(this.renderStory(story, steps));
    }

    const count = stories.length;
    return `
      <section class="comments-section comments-stories">
        ${sectionHeader(title, { kicker: t(count === 1 ? '{count} investigation' : '{count} investigations', { count: formatInt(count) }) })}
        ${sectionText(text)}
        ${rendered.join('\n')}
      </section>
    `;
  }

  private renderStory(story: ReportStory, steps: string[]): string {
    const n = story.steps.length;
    const strong = (name: string | null) => `<strong style="color:${REPORT_COLORS.ink};">${escapeHtml(name || t('Unknown'))}</strong>`;
    // An agent's investigation names the person who published it and marks the agent, as the
    // channel post does: a reader must never take an agent's claim for a colleague's.
    const meta = story.authorKind === 'agent'
      ? [`${story.publishedByName ? `${t('{name} published', { name: strong(story.publishedByName) })} · ` : ''}${t('proposed by {name}', { name: strong(story.authorName) })} ${chip('AI', 'info')}`]
      : [t('by {name}', { name: strong(story.authorName) })];
    if (story.publishedAt) meta.push(t('published {date}', { date: escapeHtml(formatTimestamp(story.publishedAt)) }));
    const summary = story.summary && story.summary.trim()
      ? `<div class="story-summary" style="white-space:pre-wrap; overflow-wrap:anywhere; color:${REPORT_COLORS.ink}; margin:0 0 14px; padding:10px 14px; border-left:3px solid ${REPORT_COLORS.cardBorder};">${escapeHtml(story.summary)}</div>`
      : '';
    return `
      <div class="comment-story" style="margin: 24px 0;">
        ${groupHeader(story.title, [chip(t(n === 1 ? '{count} step' : '{count} steps', { count: formatInt(n) }), 'neutral')])}
        <div style="font-size:9.5pt; color:${REPORT_COLORS.mutedInk}; margin:-6px 0 10px;">${meta.join(' · ')}</div>
        ${summary}
        ${steps.join('\n')}
      </div>
    `;
  }

  private async renderStoryStep(
    step: ReportStoryStep,
    testRun: TestRun,
    chartIdx: number,
    userId: string,
    roles: string[],
  ): Promise<string> {
    const c = step.comment;
    const head: string[] = [`<span style="font-weight:700; color:${REPORT_COLORS.ink};">${t('Step {number}', { number: formatInt(step.position) })}</span>`];
    if (c?.tag) head.push(chip(this.tagLabel(c.tag), 'neutral'));
    if (c) {
      const knownCard = (COMMENT_CARD_LABELS as Record<string, string>)[c.cardKey];
      const card = knownCard ? t(knownCard) : c.cardKey;
      head.push(`<span style="color:${REPORT_COLORS.secondaryInk};">${escapeHtml(c.itemLabel ? `${card} · ${c.itemLabel}` : card)}</span>`);
      if (c.markerSeq !== null) {
        head.push(`<span style="font-weight:700; color:${REPORT_COLORS.ink};">${escapeHtml(t('Marker {glyph}', { glyph: markerGlyph(c.markerSeq) }))}</span>`);
      }
    }

    let body: string;
    if (!c || c.deletedAt !== null) {
      // The step keeps its place (and its tag and note); a deleted root's body is never printed.
      body = `<div style="font-style:italic; color:${REPORT_COLORS.mutedInk};">${t(c ? 'Comment deleted' : 'Comment not available')}</div>`;
    } else {
      const meta = [`<strong style="color:${REPORT_COLORS.ink};">${escapeHtml(c.authorName || t('Unknown'))}</strong>`];
      if (c.authorKind === 'agent') meta.push(chip('AI', 'info'));
      meta.push(`<span>${escapeHtml(formatTimestamp(c.createdAt))}</span>`);
      if (c.editedAt) meta.push(`<span>${t('(edited)')}</span>`);
      const chart = this.isGraphsMarker(c)
        ? await this.renderMarkerChart(c, testRun, STORY_CHART_INDEX_OFFSET + chartIdx, userId, roles)
        : '';
      body = `
        ${chart}
        <div style="display:flex; flex-wrap:wrap; gap:4px 10px; font-size:9.5pt; color:${REPORT_COLORS.mutedInk}; margin-bottom:4px;">${meta.join('')}</div>
        <div class="comment-body" style="white-space:pre-wrap; overflow-wrap:anywhere; color:${REPORT_COLORS.ink};">${escapeHtml(c.body)}</div>
        ${this.renderConfigView(c)}
      `;
    }
    const note = step.note && step.note.trim()
      ? `<div class="story-step-note" style="white-space:pre-wrap; overflow-wrap:anywhere; font-style:italic; color:${REPORT_COLORS.secondaryInk}; margin-top:6px;">${escapeHtml(step.note)}</div>`
      : '';
    return `
      <div class="story-step" style="margin:0 0 18px; padding:14px 16px; background:${REPORT_COLORS.cardBg}; border:1px solid ${REPORT_COLORS.cardBorder}; border-radius:6px; break-inside:avoid-page;">
        <div style="display:flex; flex-wrap:wrap; align-items:center; gap:4px 10px; font-size:9.5pt; margin-bottom:6px;">${head.join('')}</div>
        ${body}
        ${note}
      </div>
    `;
  }

  /** A known tag's label, translated; a key this build does not know prints as stored. */
  private tagLabel(tag: string): string {
    const known = (COMMENT_TAG_LABELS as Record<string, string>)[tag];
    return known ? t(known) : tag;
  }

  private note(message: string): string {
    return `<div style="font-size:9.5pt; font-style:italic; color:${REPORT_COLORS.mutedInk}; margin:0 0 8px;">${escapeHtml(message)}</div>`;
  }

  private wrap(title: string, text: string | undefined, body: string): string {
    return `
      <section class="comments-section">
        ${sectionHeader(title)}
        ${sectionText(text)}
        ${body}
      </section>
    `;
  }
}
