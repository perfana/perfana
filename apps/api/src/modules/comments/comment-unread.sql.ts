import { COMMENT_UNREAD_WINDOW_DAYS } from '@perfana/shared/constants/comment-cards';

interface Queryable {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

export interface CommentCounts {
  /** Comments that are not deleted, by anyone, roots and replies alike. */
  total: number;
  /** Of those: by someone else, newer than the caller's last look at the card, in the window. */
  unread: number;
  /** Of the unread: how many an AI agent wrote (`author_kind = 'agent'`), for "5 unread (3 from AI)". */
  unreadAgent: number;
}

/**
 * Comment counts per run and card in one grouped statement over the given runs (never one per
 * run), served by `(test_run_id, created_at)`.
 *
 * Unread = a comment by someone else, not deleted, newer than the caller's last look at that
 * card, and no older than COMMENT_UNREAD_WINDOW_DAYS (design R7). A missing read row counts
 * every such comment.
 */
const UNREAD = `c.author_id <> $2
             AND c.created_at > now() - make_interval(days => ${COMMENT_UNREAD_WINDOW_DAYS})
             AND c.created_at > COALESCE(r.last_seen_at, '-infinity'::timestamptz)`;

const COUNTS_SQL = `
  SELECT c.test_run_id, c.card_key,
         count(*)::int AS total,
         count(*) FILTER (WHERE ${UNREAD})::int AS unread,
         count(*) FILTER (WHERE ${UNREAD} AND c.author_kind = 'agent')::int AS unread_agent
    FROM test_run_comments c
    LEFT JOIN test_run_comment_reads r
      ON r.user_id = $2 AND r.test_run_id = c.test_run_id AND r.card_key = c.card_key
   WHERE c.test_run_id = ANY($1::uuid[])
     AND c.deleted_at IS NULL
   GROUP BY c.test_run_id, c.card_key`;

type Row = { test_run_id: string; card_key: string; total: number; unread: number; unread_agent: number };

/** Per-card counts for one run. Cards without comments are absent. */
export async function commentCountsByCard(db: Queryable, runUuid: string, userId: string): Promise<Record<string, CommentCounts>> {
  const rows = (await db.query(COUNTS_SQL, [[runUuid], userId])) as Row[];
  return Object.fromEntries(rows.map((r) => [r.card_key, { total: r.total, unread: r.unread, unreadAgent: r.unread_agent ?? 0 }]));
}

/** Counts per run, summed over cards, for the test-run list. Runs without comments are absent. */
export async function commentCountsByRun(db: Queryable, runUuids: string[], userId: string): Promise<Map<string, CommentCounts>> {
  const totals = new Map<string, CommentCounts>();
  if (runUuids.length === 0 || !userId) return totals;
  const rows = (await db.query(COUNTS_SQL, [runUuids, userId])) as Row[];
  for (const r of rows) {
    const t = totals.get(r.test_run_id) ?? { total: 0, unread: 0, unreadAgent: 0 };
    totals.set(r.test_run_id, { total: t.total + r.total, unread: t.unread + r.unread, unreadAgent: t.unreadAgent + (r.unread_agent ?? 0) });
  }
  return totals;
}

export interface SystemUnreadRow {
  system_id: string;
  count: number;
  /** The run with the newest unread comment. */
  latest: { testRunId: string; environment: string; workload: string };
}

/**
 * The caller's unread comments summed per system under test, by the same rule as above. The
 * caller must pass only systems the user may see: nothing here checks access.
 */
export async function unreadCommentsBySystem(db: Queryable, systemIds: string[], userId: string): Promise<SystemUnreadRow[]> {
  if (systemIds.length === 0 || !userId) return [];
  return (await db.query(
    `SELECT tr.system_under_test_id AS system_id,
            count(*)::int AS count,
            (array_agg(json_build_object('testRunId', tr.test_run_id, 'environment', tr.test_environment, 'workload', tr.workload)
                       ORDER BY c.created_at DESC))[1] AS latest
       FROM test_run_comments c
       JOIN test_runs tr ON tr.id = c.test_run_id
       LEFT JOIN test_run_comment_reads r
         ON r.user_id = $2 AND r.test_run_id = c.test_run_id AND r.card_key = c.card_key
      WHERE tr.system_under_test_id = ANY($1::uuid[])
        AND c.deleted_at IS NULL
        AND ${UNREAD}
      GROUP BY tr.system_under_test_id`,
    [systemIds, userId],
  )) as SystemUnreadRow[];
}

export interface UnreadCommentRow {
  id: string;
  card_key: string;
  body: string;
  author_name: string;
  author_kind: string;
  created_at: Date;
  mentions_me: boolean;
  test_run_id: string;
  test_environment: string;
  workload: string;
  system_name: string;
  /** Over all unread comments, not only the rows returned. */
  total: number;
  total_mentions: number;
}

/**
 * The caller's unread comments, those that mention them first, then newest first. Same rule and
 * the same warning as above: pass only systems the user may see.
 */
export async function unreadComments(db: Queryable, systemIds: string[], userId: string, limit: number): Promise<UnreadCommentRow[]> {
  if (systemIds.length === 0 || !userId) return [];
  return (await db.query(
    `SELECT u.*, count(*) OVER ()::int AS total, (count(*) FILTER (WHERE u.mentions_me) OVER ())::int AS total_mentions
       FROM (SELECT c.id, c.card_key, left(c.body, 300) AS body, c.author_name, c.author_kind, c.created_at,
                    c.mentions @> jsonb_build_array(jsonb_build_object('id', $2::text)) AS mentions_me,
                    tr.test_run_id, tr.test_environment, tr.workload, sut.name AS system_name
               FROM test_run_comments c
               JOIN test_runs tr ON tr.id = c.test_run_id
               JOIN systems_under_test sut ON sut.id = tr.system_under_test_id
               LEFT JOIN test_run_comment_reads r
                 ON r.user_id = $2 AND r.test_run_id = c.test_run_id AND r.card_key = c.card_key
              WHERE tr.system_under_test_id = ANY($1::uuid[])
                AND c.deleted_at IS NULL
                AND ${UNREAD}) u
      ORDER BY u.mentions_me DESC, u.created_at DESC
      LIMIT $3`,
    [systemIds, userId, limit],
  )) as UnreadCommentRow[];
}

/**
 * Marks the cards of these comments as read up to the newest of them, never further back than the
 * caller had already read. Read state is per card, so older comments on the same card become read
 * too; a comment posted later stays unread. Pass only systems the user may see.
 */
export async function markCommentsReviewed(db: Queryable, systemIds: string[], userId: string, commentIds: string[]): Promise<void> {
  if (systemIds.length === 0 || commentIds.length === 0 || !userId) return;
  await db.query(
    `INSERT INTO test_run_comment_reads (user_id, test_run_id, card_key, last_seen_at, organization_id)
     SELECT $2, c.test_run_id, c.card_key, max(c.created_at), tr.organization_id
       FROM test_run_comments c
       JOIN test_runs tr ON tr.id = c.test_run_id
      WHERE c.id = ANY($3::uuid[])
        AND tr.system_under_test_id = ANY($1::uuid[])
      GROUP BY c.test_run_id, c.card_key, tr.organization_id
     ON CONFLICT (user_id, test_run_id, card_key)
     DO UPDATE SET last_seen_at = GREATEST(test_run_comment_reads.last_seen_at, EXCLUDED.last_seen_at)`,
    [systemIds, userId, commentIds],
  );
}
