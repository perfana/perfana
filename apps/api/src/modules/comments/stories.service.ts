import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { TestRunComment, TestRunStory, TestRunStoryStep } from '@perfana/shared/entities';
import type { OwnedResource } from '@perfana/shared';
import { AGENT_STORY_LIMIT, COMMENT_UNREAD_WINDOW_DAYS, STORY_MAX_STEPS } from '@perfana/shared/constants/comment-cards';
import { getRequestEm } from '../../common/db/request-em';
import { AuthorizationService } from '../../common/services/authorization.service';
import { TestRunsGateway } from '../test-runs/gateways/test-runs.gateway';
import { AuditService } from '../audit/audit.service';
import { CommentsService, toResponse, type CommentCaller } from './comments.service';
import type {
  AppendStoryStepResponse,
  CreateStoryDto,
  StoryResponse,
  StoryStepInputDto,
  StoryStepResponse,
  StorySummaryResponse,
  UpdateStoryDto,
} from './dto/story.dto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Analysis stories (design: docs/designs/test-run-analysis-stories.md, "Stories", PR4).
 *
 * Tenant boundary as for comments: a story is readable exactly when its run is (the same 404), and
 * a draft is readable by its author only — to everyone else, admins included, it is the same 404,
 * so nobody learns a draft exists. Edit, reorder, publish and unpublish are the author's; delete is
 * the author's, an org admin's of the story's organization, or a global admin's.
 *
 * Agent stories (PR6b, "Agent stories are proposals, and a human publishes them"): an API key with
 * `comments:write` creates a story as an agent. Its draft is readable by everyone who can see the
 * run (the RLS SELECT rule of migration 1833 says the same), and the key may change its title,
 * summary and steps only while it is a draft. Any user who may comment on the run (who can see it)
 * may edit, reorder, publish and delete an agent's draft; once a person published it, that person
 * owns it (moderators may still delete) until it is unpublished, and the key never edits it again. A key never publishes,
 * unpublishes or deletes; every publish records who did it (`published_by_*`).
 */
@Injectable()
export class StoriesService {
  private readonly logger = new Logger(StoriesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly comments: CommentsService,
    private readonly authzService: AuthorizationService,
    private readonly gateway: TestRunsGateway,
    private readonly auditService: AuditService,
  ) {}

  private tx<T>(fn: (em: EntityManager) => Promise<T>): Promise<T> {
    const em = getRequestEm();
    return em ? fn(em) : this.dataSource.transaction(fn);
  }

  private em(): EntityManager {
    return getRequestEm() ?? this.dataSource.manager;
  }

  /** The caller may delete other people's stories on this run's organization. API keys never may. */
  private async canModerate(caller: CommentCaller, organizationId: string): Promise<boolean> {
    if (caller.userId.startsWith('api-key:')) return false;
    return caller.orgIds === null || (await this.authzService.isOrganizationAdmin(caller.userId, organizationId));
  }

  /**
   * The story, if the caller may read it: its run is readable (same rule and same 404 as a comment)
   * and it is published or the caller's own draft. `forUpdate` row-locks it inside a transaction.
   */
  private async loadStory(id: string, caller: CommentCaller, em: EntityManager, forUpdate = false): Promise<TestRunStory> {
    const notFound = new NotFoundException('Investigation not found');
    if (!UUID_RE.test(id)) throw notFound;
    const story = await em
      .getRepository(TestRunStory)
      .findOne({ where: { id }, ...(forUpdate ? { lock: { mode: 'pessimistic_write' as const } } : {}) });
    if (!story) throw notFound;
    await this.comments.resolveRun(story.testRunId, caller, em).catch((e: unknown) => {
      throw e instanceof NotFoundException ? notFound : e;
    });
    if (story.status !== 'published' && story.authorKind !== 'agent' && story.authorId !== caller.userId) throw notFound;
    return story;
  }

  /** Published stories of a run, agents' drafts and the caller's own drafts, oldest first, without steps. */
  async list(runIdOrTestRunId: string, caller: CommentCaller): Promise<StorySummaryResponse[]> {
    const run = await this.comments.resolveRun(runIdOrTestRunId, caller);
    const em = this.em();
    const stories = await em
      .getRepository(TestRunStory)
      .createQueryBuilder('s')
      .where('s.testRunId = :run', { run: run.id })
      .andWhere(`(s.status = 'published' OR s.authorKind = 'agent' OR s.authorId = :me)`, { me: caller.userId })
      .orderBy('s.createdAt', 'ASC')
      .getMany();
    if (stories.length === 0) return [];
    const counts: { story_id: string; n: number }[] = await em.query(
      `SELECT story_id, count(*)::int AS n FROM test_run_story_steps WHERE story_id = ANY($1::uuid[]) GROUP BY story_id`,
      [stories.map((s) => s.id)],
    );
    const byStory = new Map(counts.map((c) => [c.story_id, c.n]));
    const seen = await this.lastSeen(em, stories.map((s) => s.id), caller);
    const moderate = await this.canModerate(caller, run.organizationId);
    const now = Date.now();
    return stories.map((s) => toStorySummary(s, byStory.get(s.id) ?? 0, caller, moderate, isStoryUnread(s, seen.get(s.id) ?? null, caller, now)));
  }

  /**
   * The caller's last look at each of these stories (`PUT /stories/:id/seen`). Empty for an API key:
   * an agent has no unread state.
   */
  private async lastSeen(em: EntityManager, storyIds: string[], caller: CommentCaller): Promise<Map<string, Date>> {
    if (storyIds.length === 0 || isKey(caller)) return new Map();
    const rows: { story_id: string; last_seen_at: Date }[] = await em.query(
      `SELECT story_id, last_seen_at FROM test_run_story_reads WHERE user_id = $1 AND story_id = ANY($2::uuid[])`,
      [caller.userId, storyIds],
    );
    return new Map(rows.map((r) => [r.story_id, new Date(r.last_seen_at)]));
  }

  /**
   * Mark a story read by the caller: the reader calls it when the story opens. 404 for a story the
   * caller cannot read. The controller refuses API keys (an agent has no unread state).
   */
  // audit-skip: per-user read mark, not a resource change
  async markSeen(id: string, caller: CommentCaller): Promise<void> {
    await this.tx(async (em) => {
      const story = await this.loadStory(id, caller, em);
      await this.touchSeen(em, story, caller);
    });
  }

  /**
   * Upsert the caller's read mark at the transaction's `now()`, the same instant a bump of
   * `activity_at` in this transaction wrote, so a person's own change never reads as unread to them.
   */
  private async touchSeen(em: EntityManager, story: TestRunStory, caller: CommentCaller): Promise<void> {
    if (isKey(caller)) return;
    await em.query(
      `INSERT INTO test_run_story_reads (user_id, story_id, last_seen_at, organization_id)
       VALUES ($1, $2, now(), $3)
       ON CONFLICT (user_id, story_id) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at`,
      [caller.userId, story.id, story.organizationId],
    );
  }

  /** Move `activity_at` to the transaction's `now()`: the story is unread again for everyone else. */
  private async bumpActivity(em: EntityManager, story: TestRunStory): Promise<void> {
    const rows: { activity_at: Date }[] = await em.query(
      `UPDATE test_run_stories SET activity_at = now() WHERE id = $1 RETURNING activity_at`,
      [story.id],
    );
    if (rows[0]) story.activityAt = new Date(rows[0].activity_at);
  }

  /** One story with its steps, each joined to its comment as it reads now. */
  async get(id: string, caller: CommentCaller): Promise<StoryResponse> {
    const em = this.em();
    const story = await this.loadStory(id, caller, em);
    return this.withSteps(story, caller, em);
  }

  /**
   * Start a draft. An agent's story is stamped `author_kind = 'agent'` (from the principal, never the
   * request) and capped at `AGENT_STORY_LIMIT` per key per run.
   */
  // audit-skip: user discussion, not configuration; the row records its author and time itself
  async create(runIdOrTestRunId: string, dto: CreateStoryDto, caller: CommentCaller): Promise<StoryResponse> {
    const title = normaliseTitle(dto.title);
    const isAgent = caller.authorKind === 'agent';
    const result = await this.tx(async (em) => {
      const run = await this.comments.resolveRun(runIdOrTestRunId, caller, em);
      if (isAgent) {
        // One writer per (run, key): the count and the insert cannot interleave with a retry.
        await em.query(`SELECT pg_advisory_xact_lock(hashtextextended('test_run_stories:agent:' || $1 || ':' || $2, 0))`, [
          run.id,
          caller.userId,
        ]);
        const counted: { n: number }[] = await em.query(
          `SELECT count(*)::int AS n FROM test_run_stories WHERE test_run_id = $1 AND author_id = $2`,
          [run.id, caller.userId],
        );
        if (Number(counted[0]?.n ?? 0) >= AGENT_STORY_LIMIT) {
          throw new HttpException(
            `This API key has reached its limit of ${AGENT_STORY_LIMIT} investigations on this test run`,
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
      }
      const steps = dto.steps ?? [];
      await this.validateSteps(em, run.id, steps, new Set());
      const repo = em.getRepository(TestRunStory);
      const story = await repo.save(
        repo.create({
          testRunId: run.id,
          title,
          summary: dto.summary ?? null,
          status: 'draft',
          authorId: caller.userId,
          authorName: (caller.displayName || caller.userId).slice(0, 255),
          // Never from the request: the principal decides.
          authorKind: isAgent ? 'agent' : 'user',
          publishedAt: null,
          publishedById: null,
          publishedByName: null,
          organizationId: run.organizationId,
          teamId: run.teamId,
        }),
      );
      await this.insertSteps(em, story, steps);
      // activity_at took its DEFAULT, the transaction's now(): new for everyone who can see it
      // (an agent's draft), and read by its author.
      await this.touchSeen(em, story, caller);
      return this.withSteps(story, caller, em);
    });
    this.emit(result.testRunId, result.id, result.organizationIdForEmit);
    return stripEmitOwner(result);
  }

  /**
   * Edit of title, summary and status by whoever may edit the story (`editDenial`). Publishing a
   * story with no steps is refused; `publishedAt` is set on the first publish and kept on unpublish,
   * and every publish records who did it. An agent never sends `status`.
   */
  // audit-skip: edit of a story the caller may edit; the row carries updated_at and published_by
  async update(id: string, dto: UpdateStoryDto, caller: CommentCaller): Promise<StoryResponse> {
    if (dto.title === undefined && dto.summary === undefined && dto.status === undefined) {
      throw new BadRequestException('Send title, summary, status or a combination');
    }
    if (dto.status !== undefined && isAgentCaller(caller)) {
      throw new ForbiddenException('An agent cannot publish or unpublish an investigation: a person reviews and publishes it');
    }
    const result = await this.tx(async (em) => {
      const story = await this.loadStory(id, caller, em, true);
      const denial = editDenial(story, caller);
      if (denial) throw new ForbiddenException(denial);
      assertUnchangedSince(story, dto.expectedUpdatedAt);
      if (dto.title !== undefined) story.title = normaliseTitle(dto.title);
      if (dto.summary !== undefined) story.summary = dto.summary;
      // Unread again for the others: every publish, and an agent's own edit of its draft. A person's
      // title or summary edit is a correction, not news.
      let bump = isAgentCaller(caller) && (dto.title !== undefined || dto.summary !== undefined);
      if (dto.status !== undefined && dto.status !== story.status) {
        if (dto.status === 'published') {
          const steps = await em.getRepository(TestRunStoryStep).count({ where: { storyId: story.id } });
          if (steps === 0) throw new BadRequestException('An investigation needs at least one step before it can be published');
          story.publishedAt ??= new Date();
          story.publishedById = caller.userId;
          story.publishedByName = (caller.displayName || caller.userId).slice(0, 255);
          bump = true;
        }
        story.status = dto.status;
      }
      const saved = await em.getRepository(TestRunStory).save(story);
      if (bump) await this.bumpActivity(em, saved);
      await this.touchSeen(em, saved, caller);
      return this.withSteps(saved, caller, em);
    });
    this.emit(result.testRunId, result.id, result.organizationIdForEmit);
    return stripEmitOwner(result);
  }

  /**
   * Replace every step in one transaction (delete + insert): reorder, add and remove are all this
   * call. A comment already in the story may stay after it was deleted; a new one must be live.
   */
  // audit-skip: edit of a story the caller may edit (editDenial)
  async replaceSteps(id: string, steps: StoryStepInputDto[], caller: CommentCaller, expectedUpdatedAt?: string): Promise<StoryResponse> {
    const result = await this.tx(async (em) => {
      const story = await this.loadStory(id, caller, em, true);
      const denial = editDenial(story, caller);
      if (denial) throw new ForbiddenException(denial);
      assertUnchangedSince(story, expectedUpdatedAt);
      if (story.status === 'published' && steps.length === 0) {
        throw new BadRequestException('A published investigation needs at least one step; unpublish it first');
      }
      const repo = em.getRepository(TestRunStoryStep);
      const existing = await repo.find({ where: { storyId: story.id } });
      await this.validateSteps(em, story.testRunId, steps, new Set(existing.map((s) => s.commentId)));
      await repo.delete({ storyId: story.id });
      await this.insertSteps(em, story, steps);
      // Touch the story so `updatedAt` says the walk changed.
      const saved = await em.getRepository(TestRunStory).save({ ...story, updatedAt: new Date() });
      // A changed walk is news on a published story, and on an agent's draft when the agent made it.
      if (story.status === 'published' || isKey(caller)) await this.bumpActivity(em, saved);
      await this.touchSeen(em, saved, caller);
      return this.withSteps(saved, caller, em);
    });
    this.emit(result.testRunId, result.id, result.organizationIdForEmit);
    return stripEmitOwner(result);
  }

  /**
   * Append one step, unless the comment is already a step. Runs under the story's row lock, so two
   * people adding to the same investigation at once both land: the second waits and appends after
   * the first, where a client-side read-then-replace would drop one of them.
   */
  // audit-skip: edit of a story the caller may edit (editDenial)
  async appendStep(id: string, step: StoryStepInputDto, caller: CommentCaller): Promise<AppendStoryStepResponse> {
    const result = await this.tx(async (em) => {
      const story = await this.loadStory(id, caller, em, true);
      const denial = editDenial(story, caller);
      if (denial) throw new ForbiddenException(denial);
      const repo = em.getRepository(TestRunStoryStep);
      const existing = await repo.find({ where: { storyId: story.id }, order: { position: 'ASC' } });
      if (existing.some((s) => s.commentId === step.commentId)) {
        return { ...(await this.withSteps(story, caller, em)), added: false };
      }
      if (existing.length >= STORY_MAX_STEPS) throw new BadRequestException(`An investigation holds at most ${STORY_MAX_STEPS} steps`);
      await this.validateSteps(em, story.testRunId, [step], new Set());
      const last = existing.at(-1)?.position ?? 0;
      await repo.insert(
        repo.create({
          storyId: story.id,
          commentId: step.commentId,
          position: last + 1,
          note: step.note?.trim() ? step.note : null,
          organizationId: story.organizationId,
        }),
      );
      const saved = await em.getRepository(TestRunStory).save({ ...story, updatedAt: new Date() });
      if (story.status === 'published' || isKey(caller)) await this.bumpActivity(em, saved);
      await this.touchSeen(em, saved, caller);
      return { ...(await this.withSteps(saved, caller, em)), added: true };
    });
    if (result.added) this.emit(result.testRunId, result.id, result.organizationIdForEmit);
    const { organizationIdForEmit: _owner, ...rest } = result;
    return rest;
  }

  /** Hard-deletes the story; its steps cascade. Never touches comments. */
  async remove(id: string, caller: CommentCaller): Promise<void> {
    const story = await this.tx(async (em) => {
      const s = await this.loadStory(id, caller, em, true);
      const allowed = deletableByRule(s, caller) || (await this.canModerate(caller, s.organizationId));
      if (!allowed) throw new ForbiddenException('Only the author or an organization admin can delete an investigation');
      this.auditService.logDelete(s as unknown as OwnedResource, { organizationIdOverride: s.organizationId });
      await em.getRepository(TestRunStory).delete({ id: s.id });
      return s;
    });
    this.emit(story.testRunId, story.id, story.organizationId);
  }

  /**
   * Every step must reference a ROOT comment on the SAME run, at most once, and a comment new to
   * the story must not be soft-deleted. The comments are locked FOR SHARE so a concurrent hard
   * delete of one waits for this transaction and then sees the step (and soft-deletes instead).
   */
  private async validateSteps(em: EntityManager, runId: string, steps: StoryStepInputDto[], alreadyIn: Set<string>): Promise<void> {
    if (steps.length > STORY_MAX_STEPS) throw new BadRequestException(`An investigation holds at most ${STORY_MAX_STEPS} steps`);
    const ids = steps.map((s) => s.commentId);
    if (ids.some((id) => !UUID_RE.test(id))) throw new BadRequestException('commentId must be a uuid');
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A comment can appear only once in an investigation');
    if (ids.length === 0) return;
    const rows: { id: string; test_run_id: string; parent_id: string | null; deleted_at: Date | null }[] = await em.query(
      `SELECT id, test_run_id, parent_id, deleted_at FROM test_run_comments WHERE id = ANY($1::uuid[]) FOR SHARE`,
      [ids],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of ids) {
      const c = byId.get(id);
      if (!c || c.test_run_id !== runId) throw new BadRequestException(`Comment ${id} is not a comment on this run`);
      if (c.parent_id) throw new BadRequestException(`Comment ${id} is a reply; an investigation step is a root comment`);
      if (c.deleted_at && !alreadyIn.has(id)) throw new BadRequestException(`Comment ${id} was deleted and cannot be added`);
    }
  }

  // audit-skip: part of the author's own story write (create/replaceSteps), not configuration
  private async insertSteps(em: EntityManager, story: TestRunStory, steps: StoryStepInputDto[]): Promise<void> {
    if (steps.length === 0) return;
    const repo = em.getRepository(TestRunStoryStep);
    await repo.insert(
      steps.map((s, i) =>
        repo.create({
          storyId: story.id,
          commentId: s.commentId,
          position: i + 1,
          note: s.note?.trim() ? s.note : null,
          organizationId: story.organizationId,
        }),
      ),
    );
  }

  private async withSteps(
    story: TestRunStory,
    caller: CommentCaller,
    em: EntityManager,
  ): Promise<StoryResponse & { organizationIdForEmit: string }> {
    const steps = await em.getRepository(TestRunStoryStep).find({ where: { storyId: story.id }, order: { position: 'ASC' } });
    const ids = steps.map((s) => s.commentId);
    const comments = ids.length ? await em.getRepository(TestRunComment).find({ where: { id: In(ids) } }) : [];
    const replies: { parent_id: string; n: number }[] = ids.length
      ? await em.query(
          `SELECT parent_id, count(*)::int AS n FROM test_run_comments WHERE parent_id = ANY($1::uuid[]) AND deleted_at IS NULL GROUP BY parent_id`,
          [ids],
        )
      : [];
    const byId = new Map(comments.map((c) => [c.id, c]));
    const replyCount = new Map(replies.map((r) => [r.parent_id, r.n]));
    const stepResponses: StoryStepResponse[] = [];
    for (const s of steps) {
      const c = byId.get(s.commentId);
      if (!c) continue; // FK makes this unreachable; never render a step pointing at nothing.
      stepResponses.push({ position: s.position, note: s.note ?? null, comment: { ...toResponse(c), replyCount: replyCount.get(c.id) ?? 0 } });
    }
    const moderate = deletableByRule(story, caller) ? true : await this.canModerate(caller, story.organizationId);
    const seen = await this.lastSeen(em, [story.id], caller);
    return {
      ...toStorySummary(story, stepResponses.length, caller, moderate, isStoryUnread(story, seen.get(story.id) ?? null, caller, Date.now())),
      steps: stepResponses,
      organizationIdForEmit: story.organizationId,
    };
  }

  private emit(testRunId: string, storyId: string, organizationId: string): void {
    try {
      this.gateway.emitStoryChanged({ testRunId, organizationId }, storyId);
    } catch (err) {
      // A realtime failure must never fail the write the user just made.
      const msg = err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';
      this.logger.warn(`Failed to emit story:changed for story ${storyId}: ${msg}`);
    }
  }
}

function normaliseTitle(raw: string): string {
  const title = raw.trim();
  if (title.length === 0) throw new BadRequestException('An investigation needs a title');
  return title;
}

function stripEmitOwner(r: StoryResponse & { organizationIdForEmit: string }): StoryResponse {
  const { organizationIdForEmit: _owner, ...rest } = r;
  return rest;
}

/**
 * Optimistic concurrency for the editor's whole-story writes: refuse with 409 when the story changed
 * since the client read it. Both sides are millisecond ISO strings (the stored value is read back
 * through a JS Date), so an unchanged story always compares equal. Absent: no check (an agent's own
 * writes, older clients).
 */
export function assertUnchangedSince(story: Pick<TestRunStory, 'updatedAt'>, expectedUpdatedAt: string | undefined): void {
  if (expectedUpdatedAt === undefined) return;
  const stored = new Date(story.updatedAt).getTime();
  const expected = new Date(expectedUpdatedAt).getTime();
  if (stored !== expected) {
    throw new ConflictException('This investigation was changed by someone else since you opened it. Reload it to see their changes, then make yours again.');
  }
}

const isKey = (caller: Pick<CommentCaller, 'userId'>): boolean => caller.userId.startsWith('api-key:');
/**
 * An API key or the in-app agent. The agent writes with the user's own token, so its userId is the
 * user's: it is told apart by authorKind, and must get a key's limits, not the user's rights.
 */
const isAgentCaller = (caller: Pick<CommentCaller, 'userId' | 'authorKind'>): boolean => isKey(caller) || caller.authorKind === 'agent';

/**
 * Why the caller may not change this story's title, summary, steps or status, or null when it may.
 * - An agent (an API key or the in-app agent): its own agent-written story, and only while it is a
 *   draft no person has ever published.
 * - A user: their own story; an agent's draft (any user who can see the run may review it); or an
 *   agent's story they published themselves, until it is unpublished.
 * The story is already known to be readable by the caller (`loadStory`).
 */
export function editDenial(s: TestRunStory, caller: CommentCaller): string | null {
  if (isAgentCaller(caller)) {
    // s.authorKind too: the in-app agent shares the user's id, and must not edit the user's own story.
    if (caller.authorKind !== 'agent' || s.authorKind !== 'agent' || s.authorId !== caller.userId) return 'An agent can edit only investigations it created';
    // Once a person has published it, it stays closed to the agent, also after an unpublish: the
    // content is what a person reviewed, and a later republish would put that person's review (or
    // the next publisher's) under text the agent rewrote in between.
    if (s.status !== 'draft' || s.publishedById) return 'This investigation was published by a person; an agent can no longer change it';
    return null;
  }
  if (s.authorKind === 'agent') {
    if (s.status === 'draft' || s.publishedById === caller.userId) return null;
    return 'Only the person who published this investigation can change it';
  }
  return s.authorId === caller.userId ? null : 'Only the author can edit an investigation';
}

/** Delete without moderator rights: a user's own story, or an agent's story the user may edit. Keys never. */
function deletableByRule(s: TestRunStory, caller: CommentCaller): boolean {
  if (isKey(caller)) return false;
  if (s.authorKind === 'agent') return editDenial(s, caller) === null;
  return s.authorId === caller.userId;
}

/**
 * Whether a story is unread for the caller (PR7, "Investigation read state"):
 * - never for an API key (an agent has no unread state) and never for the story's author;
 * - only for a story others can see: published, or an AI agent's draft (a user's draft is seen by
 *   its author alone, who is excluded above);
 * - when its `activity_at` (every publish, a steps change while published, an agent's own writes
 *   to its draft) is newer than the caller's last look, or they never looked;
 * - and only within COMMENT_UNREAD_WINDOW_DAYS, like comments.
 */
export function isStoryUnread(
  s: Pick<TestRunStory, 'authorId' | 'authorKind' | 'status' | 'activityAt' | 'createdAt'>,
  lastSeenAt: Date | null,
  caller: Pick<CommentCaller, 'userId'>,
  now: number,
): boolean {
  if (isKey(caller) || s.authorId === caller.userId) return false;
  if (s.status !== 'published' && s.authorKind !== 'agent') return false;
  const activity = new Date(s.activityAt ?? s.createdAt).getTime();
  if (!Number.isFinite(activity) || activity <= now - COMMENT_UNREAD_WINDOW_DAYS * 86_400_000) return false;
  return lastSeenAt === null || activity > lastSeenAt.getTime();
}

export function toStorySummary(s: TestRunStory, stepCount: number, caller: CommentCaller, moderate: boolean, unread = false): StorySummaryResponse {
  return {
    id: s.id,
    testRunId: s.testRunId,
    title: s.title,
    summary: s.summary ?? null,
    status: s.status,
    authorId: s.authorId,
    authorName: s.authorName,
    authorKind: s.authorKind ?? 'user',
    publishedAt: s.publishedAt ? new Date(s.publishedAt).toISOString() : null,
    publishedById: s.publishedById ?? null,
    publishedByName: s.publishedByName ?? null,
    createdAt: new Date(s.createdAt).toISOString(),
    updatedAt: new Date(s.updatedAt).toISOString(),
    stepCount,
    canEdit: editDenial(s, caller) === null,
    canDelete: !isKey(caller) && (deletableByRule(s, caller) || moderate),
    unread,
  };
}
