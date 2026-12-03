import { COMMENT_CARD_LABELS, COMMENT_TAG_LABELS } from '@perfana/shared/constants/comment-cards';
/**
 * What one "new comments" post says (test-run comments, PR3): who said something where, and a
 * preview of the newest comment with its context (tag, anchored item, the comment it replies
 * to). The preview is an excerpt; the link leads to the full thread behind the sign-in.
 */
export interface CommentDigest {
  systemName: string;
  /** The human test run id (`test_runs.test_run_id`). */
  testRunId: string;
  /** Comments claimed in this burst. */
  count: number;
  /** Author of the newest comment in the burst. */
  authorName: string;
  /** Human label of the newest comment's card. */
  cardLabel: string;
  /** `testRunLink(...)` with `card=<cardKey>&comment=<id>`. */
  link: string;
  /** Newest comment's body, tag and anchored item, for the preview. */
  body?: string;
  tag?: string | null;
  itemLabel?: string | null;
  /** Set when the newest comment is a reply. */
  parentAuthorName?: string | null;
  parentBody?: string | null;
}

/** Max characters of a quoted comment, summary or step in a preview. */
export const PREVIEW_MAX = 280;

function tagLabel(tag: string | null | undefined): string | null {
  return tag ? ((COMMENT_TAG_LABELS as Record<string, string>)[tag] ?? tag) : null;
}

/**
 * Preview of the newest comment: a context line ("Root cause · on <item> · replying to <author>:
 * "<parent excerpt>"") when there is context, then the body excerpt. Every value goes through
 * `plainText`, so a line is safe to quote in any of the three markdowns. Empty = no preview.
 */
export function commentPreviewLines(d: CommentDigest): string[] {
  const body = d.body ? plainText(d.body, PREVIEW_MAX) : '';
  if (!body) return [];
  const context = [
    tagLabel(d.tag),
    d.itemLabel ? `on ${plainText(d.itemLabel)}` : null,
    d.parentAuthorName
      ? `replying to ${plainText(d.parentAuthorName)}${d.parentBody ? `: "${plainText(d.parentBody, 120)}"` : ''}`
      : null,
  ].filter(Boolean);
  return context.length > 0 ? [context.join(' · '), body] : [body];
}

export function commentCardLabel(cardKey: string): string {
  return (COMMENT_CARD_LABELS as Record<string, string>)[cardKey] ?? cardKey;
}

/**
 * Names and ids are user-controlled text going into Slack mrkdwn, Teams markdown and
 * Mattermost markdown. Strip what would format, link or mention (`@channel`, `<url|x>`).
 */
export function plainText(value: string, max = 80): string {
  const cleaned = value.replace(/[*_`~<>@[\]()|\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

export function commentHeadline(d: CommentDigest): string {
  const n = d.count === 1 ? '1 new comment' : `${d.count} new comments`;
  return `${n} on ${plainText(d.systemName)} run ${plainText(d.testRunId, 120)}`;
}

export function commentDetail(d: CommentDigest): string {
  return `Latest from ${plainText(d.authorName)} on the ${plainText(d.cardLabel)} card`;
}

/**
 * What one "analysis story published" post says (analysis stories, PR5): who, where, the title,
 * and a preview of the conclusion and the first steps with their context.
 */
export interface StoryAnnouncement {
  systemName: string;
  /** The human test run id (`test_runs.test_run_id`). */
  testRunId: string;
  /** The story author. */
  authorName: string;
  /** `agent` for a story an AI agent proposed through the MCP server (analysis stories, PR6). */
  authorKind?: 'user' | 'agent';
  /** Who published it; for an agent's story, the person who reviewed it. */
  publishedByName?: string | null;
  title: string;
  stepCount: number;
  /** `testRunLink(...)` with `story=<id>`: the reader's intro screen. */
  link: string;
  /** The conclusion. */
  summary?: string | null;
  /** The first steps, in order (the scheduler sends at most `STORY_PREVIEW_STEPS`). */
  steps?: StoryStepPreview[];
}

export interface StoryStepPreview {
  tag: string | null;
  cardLabel: string;
  itemLabel: string | null;
  /** The author's note on the step, else the comment's body ('' when the comment was deleted). */
  text: string;
}

/** How many steps a story preview lists. */
export const STORY_PREVIEW_STEPS = 3;

/** "Conclusion: <summary>" then "1. Root cause · <card> › <item>: <text>" per step. */
export function storyPreviewLines(s: StoryAnnouncement): string[] {
  const lines: string[] = [];
  const summary = s.summary ? plainText(s.summary, PREVIEW_MAX) : '';
  if (summary) lines.push(`Conclusion: ${summary}`);
  (s.steps ?? []).slice(0, STORY_PREVIEW_STEPS).forEach((step, i) => {
    const where = [tagLabel(step.tag), plainText(step.cardLabel) + (step.itemLabel ? ` › ${plainText(step.itemLabel)}` : '')]
      .filter(Boolean)
      .join(' · ');
    const text = step.text ? plainText(step.text, 160) : 'comment deleted';
    lines.push(`${i + 1}. ${where}: ${text}`);
  });
  if (s.stepCount > STORY_PREVIEW_STEPS && (s.steps?.length ?? 0) > 0) {
    lines.push(`…and ${s.stepCount - STORY_PREVIEW_STEPS} more`);
  }
  return lines;
}

/**
 * "<author> published an investigation on <SUT> run <id>", or for an agent's story "<reviewer>
 * published an investigation proposed by <agent> (AI) on <SUT> run <id>": a channel reader must never
 * take an agent's root-cause claim for a colleague's.
 */
export function storyHeadline(s: StoryAnnouncement): string {
  const where = `on ${plainText(s.systemName)} run ${plainText(s.testRunId, 120)}`;
  if (s.authorKind === 'agent') {
    const reviewer = s.publishedByName ? plainText(s.publishedByName) : 'A reviewer';
    return `${reviewer} published an investigation proposed by ${plainText(s.authorName)} (AI) ${where}`;
  }
  return `${plainText(s.authorName)} published an investigation ${where}`;
}

/** "<title> (N steps)" */
export function storyDetail(s: StoryAnnouncement): string {
  return `${plainText(s.title, 200)} (${s.stepCount === 1 ? '1 step' : `${s.stepCount} steps`})`;
}
