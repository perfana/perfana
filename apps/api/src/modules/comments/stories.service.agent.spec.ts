/**
 * Value: protects=the agent-story rules (PR6b) that no other unit covers — author_kind and the
 * signature come from the caller; a key's 11th story on a run answers 429 naming the limit; a key
 * edits only its own draft and never after a person published it, and never sends status; any user
 * sees, edits, publishes and deletes an agent's draft, and publishing records who did it; a
 * published agent story belongs to its publisher; a user's draft stays author-only;
 * fails_when=any of those rules moves or is dropped; seam=mocked EntityManager and repositories
 * (no request EM, so tx() falls back to dataSource.transaction); no_claim=SQL against Postgres and
 * the RLS SELECT rule (src/test/rls/test-run-stories.spec.ts), the controller's role gate
 * (comments.controller.spec.ts).
 */
import { ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { TestRunComment, TestRunStory, TestRunStoryStep } from '@perfana/shared/entities';
import { ConflictException } from '@nestjs/common';
import { assertUnchangedSince, editDenial, StoriesService } from './stories.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';
const STORY = '33333333-3333-4333-8333-333333333333';
const CA = '44444444-4444-4444-8444-444444444444';
const CB = '55555555-5555-4555-8555-555555555555';
const CC = '66666666-6666-4666-8666-666666666666';
const agent = { userId: 'api-key:k1', displayName: 'Claude analysis agent', orgIds: [ORG], authorKind: 'agent' as const };
const otherAgent = { ...agent, userId: 'api-key:k2' };
const ada = { userId: 'sub-1', displayName: 'Ada', orgIds: [ORG] };
const bo = { userId: 'sub-2', displayName: 'Bo', orgIds: [ORG] };

type Row = Record<string, unknown>;

const storyRow = (over: Row = {}): Row => ({
  id: STORY,
  testRunId: RUN,
  title: 'Why p95 doubled',
  summary: null,
  status: 'draft',
  authorId: 'api-key:k1',
  authorName: 'Claude analysis agent',
  authorKind: 'agent',
  publishedAt: null,
  publishedById: null,
  publishedByName: null,
  organizationId: ORG,
  teamId: null,
  createdAt: new Date('2026-11-20T10:00:00Z'),
  updatedAt: new Date('2026-11-20T10:00:00Z'),
  ...over,
});

function setup(opts: { story?: Row | null; count?: number; stepCount?: number; admin?: boolean; steps?: Row[]; comments?: Row[] } = {}) {
  const saved: Row[] = [];
  const stories = {
    create: (v: Row) => v,
    save: jest.fn(async (v: Row) => {
      const row = { id: STORY, createdAt: new Date(), updatedAt: new Date(), ...v };
      saved.push(row);
      return row;
    }),
    findOne: jest.fn(async () => (opts.story === undefined ? storyRow() : opts.story)),
    delete: jest.fn(async () => undefined),
    createQueryBuilder: jest.fn(),
  };
  const steps = {
    find: jest.fn(async () => opts.steps ?? []),
    count: jest.fn(async () => opts.stepCount ?? 1),
    delete: jest.fn(async () => undefined),
    insert: jest.fn(async () => undefined),
    create: (v: Row) => v,
  };
  const comments = { find: jest.fn(async () => []) };
  const em = {
    query: jest.fn(async (sql: string) => {
      if (sql.includes('count(*)::int AS n FROM test_run_stories')) return [{ n: opts.count ?? 0 }];
      if (sql.includes('FROM test_run_comments WHERE id = ANY')) return opts.comments ?? [];
      return [];
    }),
    getRepository: (e: unknown) => (e === TestRunStory ? stories : e === TestRunStoryStep ? steps : e === TestRunComment ? comments : null),
  };
  const dataSource = { transaction: (fn: (e: typeof em) => unknown) => fn(em), manager: em };
  const commentsService = { resolveRun: jest.fn(async () => ({ id: RUN, organizationId: ORG, teamId: null })) };
  const authz = { isOrganizationAdmin: jest.fn(async () => opts.admin ?? false) };
  const gateway = { emitStoryChanged: jest.fn() };
  const audit = { logDelete: jest.fn() };
  const service = new StoriesService(dataSource as never, commentsService as never, authz as never, gateway as never, audit as never);
  return { service, stories, steps, em, saved, gateway };
}

describe('StoriesService agent stories', () => {
  it('marks a key-created story as an agent draft signed with the key, whatever the body says', async () => {
    const { service, saved } = setup();
    const dto = { title: 'Why p95 doubled', authorKind: 'user', authorName: 'Ada', status: 'published' } as never;
    const res = await service.create('run-1', dto, agent);
    expect(saved[0]).toMatchObject({ authorKind: 'agent', authorId: 'api-key:k1', authorName: 'Claude analysis agent', status: 'draft' });
    expect(res.authorKind).toBe('agent');
    expect(res.canEdit).toBe(true);
    expect(res.canDelete).toBe(false);
  });

  it("answers the key's 11th story on a run with 429 naming the limit, under the per-key advisory lock", async () => {
    const { service, em, stories } = setup({ count: 10 });
    const err = await service.create('run-1', { title: 't' }, agent).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect((err as HttpException).message).toMatch(/limit of 10 investigations/);
    const sqls = em.query.mock.calls.map(([sql]) => String(sql));
    expect(sqls[0]).toContain("test_run_stories:agent:");
    expect(stories.save).not.toHaveBeenCalled();
  });

  it('applies no limit and no lock to a person', async () => {
    const { service, em, saved } = setup({ count: 99 });
    await service.create('run-1', { title: 't' }, ada);
    expect(saved[0]).toMatchObject({ authorKind: 'user', authorId: 'sub-1' });
    expect(em.query.mock.calls.some(([sql]) => String(sql).includes('test_run_stories:agent:'))).toBe(false);
  });

  it('lets a key edit the title, summary and steps of its own draft', async () => {
    const { service } = setup();
    await expect(service.update(STORY, { summary: 'GC pauses' }, agent)).resolves.toMatchObject({ summary: 'GC pauses' });
    await expect(service.replaceSteps(STORY, [], agent)).resolves.toBeDefined();
  });

  it('refuses status from a key, before reading anything', async () => {
    const { service, stories } = setup();
    await expect(service.update(STORY, { status: 'published' }, agent)).rejects.toBeInstanceOf(ForbiddenException);
    expect(stories.findOne).not.toHaveBeenCalled();
  });

  it("refuses a key editing another key's draft or its own published story", async () => {
    await expect(setup().service.update(STORY, { title: 'x' }, otherAgent)).rejects.toBeInstanceOf(ForbiddenException);
    const published = storyRow({ status: 'published', publishedById: 'sub-1', publishedByName: 'Ada' });
    await expect(setup({ story: published }).service.update(STORY, { title: 'x' }, agent)).rejects.toThrow(/can no longer change it/);
    await expect(setup({ story: published }).service.replaceSteps(STORY, [], agent)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("lets any user read, edit and publish an agent's draft, and records who published it", async () => {
    const { service, saved } = setup();
    await expect(service.get(STORY, bo)).resolves.toMatchObject({ canEdit: true, canDelete: true });
    const res = await service.update(STORY, { status: 'published', title: 'Reviewed' }, bo);
    expect(saved.at(-1)).toMatchObject({ status: 'published', publishedById: 'sub-2', publishedByName: 'Bo', title: 'Reviewed' });
    expect(res).toMatchObject({ status: 'published', publishedById: 'sub-2', publishedByName: 'Bo', authorName: 'Claude analysis agent' });
    expect(saved.at(-1)!.publishedAt).toBeInstanceOf(Date);
  });

  it("records the publisher on every publish, and keeps publishedAt from the first", async () => {
    const first = new Date('2026-11-01T00:00:00Z');
    const { service, saved } = setup({ story: storyRow({ publishedAt: first, publishedById: 'sub-1', publishedByName: 'Ada' }) });
    await service.update(STORY, { status: 'published' }, bo);
    expect(saved.at(-1)).toMatchObject({ publishedAt: first, publishedById: 'sub-2', publishedByName: 'Bo' });
  });

  it("lets any user delete an agent's draft", async () => {
    const { service, stories } = setup();
    await service.remove(STORY, bo);
    expect(stories.delete).toHaveBeenCalledWith({ id: STORY });
  });

  it('hands a published agent story to its publisher: others can no longer edit or delete it', async () => {
    const published = storyRow({ status: 'published', publishedAt: new Date(), publishedById: 'sub-1', publishedByName: 'Ada' });
    await expect(setup({ story: published }).service.update(STORY, { title: 'x' }, bo)).rejects.toThrow(/person who published/);
    await expect(setup({ story: published }).service.remove(STORY, bo)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ story: published }).service.update(STORY, { status: 'draft' }, ada)).resolves.toMatchObject({ status: 'draft' });
    // An org admin may still delete it, as for any story.
    await expect(setup({ story: published, admin: true }).service.remove(STORY, bo)).resolves.toBeUndefined();
  });

  it("keeps a user's draft author-only: 404 to another user and to a key", async () => {
    const userDraft = storyRow({ authorId: 'sub-1', authorName: 'Ada', authorKind: 'user' });
    await expect(setup({ story: userDraft }).service.get(STORY, bo)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ story: userDraft }).service.get(STORY, agent)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ story: userDraft }).service.get(STORY, ada)).resolves.toMatchObject({ canEdit: true });
  });

  /*
   * Value: protects=a published investigation can never be emptied by a step replace, so a reader
   * never opens a published story with no steps; fails_when=the published-and-empty guard in
   * replaceSteps is removed or moved after the delete; why_new=only publish-without-steps is tested
   * (test-run-stories.spec.ts), not emptying an already published story; seam=none;
   * no_claim=the transaction rollback against Postgres (mocked repositories; unit only).
   */
  it('refuses to empty a published investigation, before touching its steps', async () => {
    const published = storyRow({ authorId: 'sub-1', authorName: 'Ada', authorKind: 'user', status: 'published', publishedAt: new Date() });
    const { service, stories } = setup({ story: published });
    await expect(service.replaceSteps(STORY, [], ada)).rejects.toThrow(/unpublish it first/);
    expect(stories.save).not.toHaveBeenCalled();
  });

  /*
   * Value: protects=the service itself refuses a story delete from an API key, even on the key's own
   * draft, and never offers it (canDelete false); fails_when=the isKey guard in deletableByRule or
   * canModerate is dropped (the controller gate would be the only layer left); why_new=only the
   * controller's 403 is tested for a key delete; seam=none; no_claim=the controller role gate
   * (comments.controller.spec.ts) and RLS (mocked repositories; unit only).
   */
  it("refuses a delete from a key at the service, even its own draft, and an admin key's org is no exemption", async () => {
    const own = setup({ admin: true });
    await expect(own.service.remove(STORY, agent)).rejects.toBeInstanceOf(ForbiddenException);
    expect(own.stories.delete).not.toHaveBeenCalled();
    await expect(own.service.get(STORY, agent)).resolves.toMatchObject({ canEdit: true, canDelete: false });
  });

  /*
   * Value: protects=the in-app agent (the user's own token + X-Perfana-Agent) gets a key's limits;
   * fails_when=the service checks isKey alone again, since that caller's userId is the user's;
   * why_new=the in-app agent was untested here; seam=none; no_claim=the controller's viaAgent gate.
   */
  it('gives the in-app agent a key\'s limits: no publish, and never the user\'s own story', async () => {
    const inApp = { ...ada, authorKind: 'agent' as const };
    const ownDraft = storyRow({ authorId: 'sub-1', authorKind: 'agent', status: 'draft' });
    await expect(setup({ story: ownDraft }).service.update(STORY, { status: 'published' }, inApp)).rejects.toThrow(/cannot publish/);
    const usersOwn = storyRow({ authorId: 'sub-1', authorKind: 'user', status: 'draft' }) as unknown as TestRunStory;
    expect(editDenial(usersOwn, inApp)).toMatch(/only investigations it created/);
    expect(editDenial(ownDraft as unknown as TestRunStory, inApp)).toBeNull();
  });

  it('never lets a key edit a user story, published or not', () => {
    const published = storyRow({ authorId: 'sub-1', authorKind: 'user', status: 'published' }) as unknown as TestRunStory;
    expect(editDenial(published, agent)).toMatch(/only investigations it created/);
    expect(editDenial(published, ada)).toBeNull();
    expect(editDenial(published, bo)).toMatch(/Only the author/);
  });

  /*
   * Value: protects=a story a person published stays closed to the agent after an unpublish, so the
   * agent cannot rewrite reviewed content before a republish; fails_when=editDenial's key branch
   * goes back to checking status alone; seam=none; no_claim=the MCP tool's error text.
   */
  it('keeps an unpublished story closed to the agent once a person had published it, but open to people', async () => {
    const reopened = storyRow({ status: 'draft', publishedAt: new Date(), publishedById: 'sub-1', publishedByName: 'Ada' });
    expect(editDenial(reopened as unknown as TestRunStory, agent)).toMatch(/can no longer change it/);
    await expect(setup({ story: reopened }).service.update(STORY, { title: 'x' }, agent)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ story: reopened }).service.replaceSteps(STORY, [], agent)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ story: reopened }).service.appendStep(STORY, { commentId: CA }, agent)).rejects.toBeInstanceOf(ForbiddenException);
    expect(editDenial(reopened as unknown as TestRunStory, bo)).toBeNull();
    await expect(setup({ story: reopened }).service.get(STORY, agent)).resolves.toMatchObject({ canEdit: false });
  });

  /*
   * Value: protects=optimistic concurrency on the editor's whole-story writes (a stale copy never
   * overwrites another person's change); fails_when=assertUnchangedSince is dropped from update or
   * replaceSteps, or runs after the write; seam=mocked repositories; no_claim=the round trip of
   * updated_at through Postgres (it is read back through a JS Date on both sides).
   */
  it('refuses a stale expectedUpdatedAt with 409 before writing, and accepts the current one', async () => {
    const stale = '2026-11-20T09:59:59.000Z';
    const current = '2026-11-20T10:00:00.000Z';
    const a = setup();
    await expect(a.service.update(STORY, { title: 'x', expectedUpdatedAt: stale }, bo)).rejects.toBeInstanceOf(ConflictException);
    await expect(a.service.replaceSteps(STORY, [], bo, stale)).rejects.toBeInstanceOf(ConflictException);
    expect(a.stories.save).not.toHaveBeenCalled();
    expect(a.steps.delete).not.toHaveBeenCalled();
    await expect(setup().service.update(STORY, { title: 'x', expectedUpdatedAt: current }, bo)).resolves.toMatchObject({ title: 'x' });
    await expect(setup().service.replaceSteps(STORY, [], bo, current)).resolves.toBeDefined();
    // Absent: no check, as for an agent's own writes and older clients.
    await expect(setup().service.update(STORY, { title: 'x' }, bo)).resolves.toBeDefined();
    expect(() => assertUnchangedSince({ updatedAt: new Date(current) }, current)).not.toThrow();
  });

  /*
   * Value: protects=the server-side append (concurrent "Add to investigation" clicks both land, and
   * a repeat is a no-op); fails_when=appendStep stops locking, re-inserts an existing comment, or
   * numbers the step from the list length rather than after the last position; seam=mocked
   * repositories; no_claim=the row lock serialising two real transactions (Postgres).
   */
  it('appends after the last step under the row lock, and is a no-op for a comment already in it', async () => {
    const existing = [
      { storyId: STORY, commentId: CB, position: 1 },
      { storyId: STORY, commentId: CC, position: 3 },
    ];
    const comment = { id: CA, test_run_id: RUN, parent_id: null, deleted_at: null };
    const a = setup({ steps: existing, comments: [comment] });
    const res = await a.service.appendStep(STORY, { commentId: CA, note: 'then' }, bo);
    expect(res.added).toBe(true);
    expect(a.stories.findOne).toHaveBeenCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }));
    expect(a.steps.insert).toHaveBeenCalledWith(expect.objectContaining({ commentId: CA, position: 4, note: 'then', organizationId: ORG }));
    expect(a.steps.delete).not.toHaveBeenCalled();
    expect(a.gateway.emitStoryChanged).toHaveBeenCalled();

    const b = setup({ steps: existing, comments: [comment] });
    const again = await b.service.appendStep(STORY, { commentId: CB }, bo);
    expect(again.added).toBe(false);
    expect(b.steps.insert).not.toHaveBeenCalled();
    expect(b.gateway.emitStoryChanged).not.toHaveBeenCalled();
  });

  it('refuses an append past the step limit or of a comment on another run', async () => {
    const full = Array.from({ length: 50 }, (_, i) => ({ storyId: STORY, commentId: `c${i}`, position: i + 1 }));
    await expect(setup({ steps: full }).service.appendStep(STORY, { commentId: CA }, bo)).rejects.toThrow(/at most 50 steps/);
    const elsewhere = { id: CA, test_run_id: 'other', parent_id: null, deleted_at: null };
    await expect(setup({ comments: [elsewhere] }).service.appendStep(STORY, { commentId: CA }, bo)).rejects.toThrow(/not a comment on this run/);
  });
});
