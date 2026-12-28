/**
 * Comment mentions (migration 1867) and the Home page's attention list against a real Postgres:
 * who may be mentioned, what is stored, and what counts as unread or unreviewed for whom.
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { BadRequestException } from '@nestjs/common';
import { AppDataSource } from '../../data-source';
import * as Entities from '../../entities';
import { CommentsService, CommentCaller } from '../../modules/comments/comments.service';
import { MentionsService } from '../../modules/comments/mentions.service';
import { TestRunsDashboardQueryService } from '../../modules/test-runs/services/test-runs-dashboard-query.service';
import { deleteSystemFixtures } from './delete-system-fixtures';

const entityClasses = Object.values(Entities).filter(
  (v): v is new () => unknown => typeof v === 'function',
);

describe('comment mentions and the attention list', () => {
  const ds = new DataSource({
    ...(AppDataSource.options as Record<string, unknown>),
    entities: entityClasses,
    migrations: [],
  } as never);

  const suffix = randomUUID().slice(0, 8);
  const org = randomUUID();
  const team = randomUUID();
  const sut = randomUUID();
  const runName = `mentions-spec-run-${suffix}`;
  const id = (name: string) => `mentions-${name}-${suffix}`;
  const caller = (name: string, authorKind?: 'agent'): CommentCaller => ({ userId: id(name), displayName: name, orgIds: [org], authorKind } as CommentCaller);
  let runUuid = '';
  let comments: CommentsService;
  let dashboard: TestRunsDashboardQueryService;
  const attention = (name: string, teams = [team]) => dashboard.getAttention(false, [org], teams, id(name));

  beforeAll(async () => {
    await ds.initialize();
    // Keycloak knows everyone by the middle part of the id, and has disabled Gone.
    const keycloak = {
      getUserById: async (userId: string) => {
        const name = userId.split('-')[1]!;
        return { id: userId, username: name, email: `${name}@example.com`, firstName: name, lastName: 'Spec', enabled: name !== 'Gone' };
      },
    };
    comments = new CommentsService(
      ds,
      { isOrganizationAdmin: async () => false, canViewTeamResources: async () => ({ allowed: true }) } as never,
      { emitCommentEvent: jest.fn() } as never,
      { logDelete: jest.fn() } as never,
      new MentionsService(ds, keycloak as never),
    );
    dashboard = Object.create(TestRunsDashboardQueryService.prototype) as TestRunsDashboardQueryService;
    Object.assign(dashboard, {
      testRunRepo: ds.getRepository(Entities.TestRun),
      systemRepo: ds.getRepository(Entities.SystemUnderTest),
      logger: { error: jest.fn() },
    });
    await ds.query(`INSERT INTO organizations (id, name) VALUES ($1, $2)`, [org, `mentions-spec-${suffix}`]);
    await ds.query(`INSERT INTO teams (id, organization_id, name, restrict_to_team_members) VALUES ($1, $2, $3, true)`, [team, org, `mentions-spec-${suffix}`]);
    for (const userId of [id('Anna'), id('Mark'), id('Gone'), id('Outsider'), `api-key:${suffix}`]) {
      await ds.query(`INSERT INTO organization_members (organization_id, user_id, roles) VALUES ($1, $2, '["org-member"]')`, [org, userId]);
      if (!userId.includes('Outsider')) await ds.query(`INSERT INTO team_members (team_id, user_id, roles) VALUES ($1, $2, '["team-member"]')`, [team, userId]);
    }
    await ds.query(`INSERT INTO systems_under_test (id, organization_id, team_id, name, description) VALUES ($1, $2, $3, $4, 'mentions spec')`, [sut, org, team, `mentions-spec-${suffix}`]);
    const rows = await ds.query(
      `INSERT INTO test_runs (test_run_id, system_under_test_id, test_environment, workload, organization_id, start_time, end_time, completed, consolidated_result)
       VALUES ($1, $2, 'acc', 'load', $3, now(), now(), true, '{"overall": false, "meetsRequirement": false, "adaptTestRunOK": true}') RETURNING id`,
      [runName, sut, org],
    );
    runUuid = rows[0].id;
  });

  afterAll(async () => {
    await ds.query(`DELETE FROM ds_metric_collection_status WHERE test_run_id = $1`, [runName]);
    await ds.query(`DELETE FROM test_run_views WHERE test_run_id = $1`, [runUuid]);
    await ds.query(`DELETE FROM test_runs WHERE id = $1`, [runUuid]);
    await deleteSystemFixtures(ds, [sut]);
    await ds.query(`DELETE FROM team_members WHERE team_id = $1`, [team]);
    await ds.query(`DELETE FROM teams WHERE id = $1`, [team]);
    await ds.query(`DELETE FROM organization_members WHERE organization_id = $1`, [org]);
    await ds.query(`DELETE FROM organizations WHERE id = $1`, [org]);
    await ds.destroy();
  });

  it('offers the people who can see the run, without the caller, API keys and disabled accounts', async () => {
    const people = await comments.mentionable(runName, caller('Anna'));
    expect(people.map((p) => p.id)).toEqual([id('Mark')]);
  });

  it('refuses a mention of someone outside the restricted team', async () => {
    await expect(
      comments.create(runName, { card: 'graphs', body: '@Outsider Spec look', mentionedUserIds: [id('Outsider')] }, caller('Anna')),
    ).rejects.toThrow(BadRequestException);
  });

  it('puts a mention first in the attention list until the card is read, and never in the list of someone without access', async () => {
    const [mark] = await comments.mentionable(runName, caller('Anna'));
    const mentioned = await comments.create(runName, { card: 'graphs', body: `@${mark!.name} can you check?`, mentionedUserIds: [mark!.id] }, caller('Anna'));
    expect(mentioned.mentions).toEqual([mark]);
    const plain = await comments.create(runName, { card: 'slo', body: 'no names here', mentionedUserIds: [mark!.id] }, caller('Anna'));
    expect(plain.mentions).toEqual([]); // the text does not name them

    const { unreadComments } = await attention('Mark');
    expect(unreadComments).toMatchObject({ count: 2, mentions: 1 });
    expect(unreadComments.comments.map((c) => [c.id, c.mentionsMe])).toEqual([[mentioned.id, true], [plain.id, false]]);
    expect(unreadComments.comments[0]).toMatchObject({ testRunId: runName, environment: 'acc', workload: 'load', card: 'graphs' });

    expect((await attention('Anna')).unreadComments.count).toBe(0); // her own
    const outsider = await attention('Outsider', []);
    expect(outsider.unreadComments.count + outsider.unreviewedFailures.count).toBe(0);

    await comments.markSeen(runName, 'graphs', caller('Mark'));
    expect((await attention('Mark')).unreadComments).toMatchObject({ count: 1, mentions: 0 });
  });

  it('drops a mention when an edit removes the name, and all of them on delete', async () => {
    const [mark] = await comments.mentionable(runName, caller('Anna'));
    const c = await comments.create(runName, { card: 'graphs', body: `@${mark!.name} hi`, mentionedUserIds: [mark!.id] }, caller('Anna'));
    expect((await comments.update(c.id, { body: `@${mark!.name} hello` }, caller('Anna'))).mentions).toEqual([mark]);
    expect((await comments.update(c.id, { body: 'hello' }, caller('Anna'))).mentions).toEqual([]);
    await comments.update(c.id, { body: `@${mark!.name} again`, mentionedUserIds: [mark!.id] }, caller('Anna'));
    await comments.remove(c.id, caller('Anna'));
    const left = await ds.query(`SELECT mentions FROM test_run_comments WHERE id = $1`, [c.id]);
    expect(left.every((r: { mentions: unknown[] }) => r.mentions.length === 0)).toBe(true);
  });

  it('takes what a user marks as reviewed off their own list only, and ignores what they may not see', async () => {
    const mark = (name: string, items: object, teams = [team]) => dashboard.markReviewed(false, [org], teams, id(name), items);
    const first = await comments.create(runName, { card: 'trends', body: 'first' }, caller('Anna'));
    const second = await comments.create(runName, { card: 'trends', body: 'second' }, caller('Anna'));
    const listed = async (name: string) => (await attention(name)).unreadComments.comments.map((c) => c.id);

    await mark('Mark', { commentIds: [first.id] });
    expect(await listed('Mark')).toContain(second.id); // posted later on the same card
    expect(await listed('Mark')).not.toContain(first.id);
    await mark('Mark', { commentIds: [second.id] });
    await mark('Mark', { commentIds: [first.id] }); // never moves back
    expect(await listed('Mark')).not.toContain(second.id);

    await mark('Outsider', { testRunIds: [runUuid], commentIds: [second.id] }, []);
    const written = await ds.query(
      `SELECT user_id FROM test_run_views WHERE test_run_id = $1 UNION ALL SELECT user_id FROM test_run_comment_reads WHERE test_run_id = $1 AND user_id = $2`,
      [runUuid, id('Outsider')],
    );
    expect(written).toEqual([]);

    const [run] = (await attention('Mark')).unreviewedFailures.runs;
    await mark('Mark', { testRunIds: [run!.id] });
    expect((await attention('Mark')).unreviewedFailures.count).toBe(0);
    expect((await attention('Anna')).unreviewedFailures.count).toBe(1);
    await ds.query(`DELETE FROM test_run_views WHERE test_run_id = $1`, [runUuid]);
  });

  it('lists a failed run until this user has opened it', async () => {
    const before = (await attention('Mark')).unreviewedFailures;
    expect(before).toMatchObject({ count: 1, runs: [{ testRunId: runName, slo: false, anomalyDetection: true }] });
    await ds.query(`INSERT INTO test_run_views (test_run_id, user_id) VALUES ($1, $2)`, [runUuid, id('Mark')]);
    expect((await attention('Mark')).unreviewedFailures).toEqual({ count: 0, runs: [] });
    expect((await attention('Anna')).unreviewedFailures.count).toBe(1);
  });
});
