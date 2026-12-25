import { BadRequestException, ConflictException, ForbiddenException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { JiraConfig } from '../../../entities';
import { JiraService } from '../jira.service';
import * as client from '../jira.client';
import { ErrorAnalysisRenderer } from '../../reports/renderers/error-analysis-renderer';
import { RegressionsRenderer } from '../../reports/renderers/regressions-renderer';
import { ReportUtilsService } from '../../reports/services/report-utils.service';

jest.mock('../jira.client', () => ({ ...jest.requireActual('../jira.client'), createJiraIssue: jest.fn(), jiraIssueStatus: jest.fn(), attachToJiraIssue: jest.fn(), updateJiraDescription: jest.fn(), jiraIssue: jest.fn(), searchJiraIssues: jest.fn(), commentOnJiraIssue: jest.fn() }));
const lookUp = client.jiraIssue as jest.Mock;
const search = client.searchJiraIssues as jest.Mock;
const comment = client.commentOnJiraIssue as jest.Mock;
const attach = client.attachToJiraIssue as jest.Mock;
const update = client.updateJiraDescription as jest.Mock;
const createIssue = client.createJiraIssue as jest.Mock;
const issueStatus = client.jiraIssueStatus as jest.Mock;

const config = (over = {}) => Object.assign(new JiraConfig(), {
  id: 'cfg', label: 'J', baseUrl: 'https://jira.example.com', deployment: 'datacenter', cloudId: null, username: null, apiToken: 'secret',
  projectKey: 'PERF', issueType: 'Bug', useProxy: false, organizationId: 'org-a', ...over,
});
const user = { userId: 'u1', roles: ['user'], organizations: [], teams: [], displayName: 'Ann {html} [x]' };
const dto = { configId: 'cfg', projectKey: 'perf', issueTypeId: '1', summary: 'Slow', description: 'text' };

function setup({ caps = ['test-run:update', 'integration:jira:update'], cfg = config(), story = {} as object, report = {} as object, allowed = true, projects = {} as Record<string, string>, data = {} as object, run = {} as object } = {}) {
  const configRepo = { findOne: jest.fn().mockResolvedValue(cfg), save: jest.fn(async (x) => x) };
  const issueRepo = { create: (x: object) => x, save: jest.fn(async (x) => ({ id: 'i1', ...x })), find: jest.fn().mockResolvedValue([]), findOne: jest.fn().mockResolvedValue(null) };
  const runRepo = { findOne: jest.fn().mockResolvedValue({ id: 'run-uuid', testRunId: 'shop-1', systemUnderTest: { name: 'Shop', organization_id: 'org-a', jira_project_keys: projects }, ...run }) };
  const authz = {
    getCapabilities: jest.fn().mockResolvedValue(caps), getAccessibleOrganizations: jest.fn().mockResolvedValue(['org-a']),
    canAccessResource: jest.fn().mockResolvedValue({ allowed }), isGlobalAdmin: () => false,
  };
  const audit = { logCreate: jest.fn(), logUpdate: jest.fn(), logDelete: jest.fn() };
  const service = new JiraService(
    configRepo as never, issueRepo as never, runRepo as never, authz as never, audit as never,
    { resolve: jest.fn().mockResolvedValue(null) } as never,
    { resolveRun: jest.fn().mockResolvedValue({ id: 'run-uuid', organizationId: 'org-a', teamId: null }) } as never,
    { get: jest.fn().mockResolvedValue({ id: 's1', testRunId: 'run-uuid', status: 'published', ...story }) } as never,
    data as never, {} as never, new RegressionsRenderer(new ReportUtilsService(), data as never), new ErrorAnalysisRenderer(new ReportUtilsService(), data as never),
    { findById: jest.fn().mockResolvedValue({ id: 'r1', name: 'Week 1/2', test_run_id: 'run-uuid', html_content: '<p>', pdf_data: Buffer.from('PDF'), ...report }) } as never,
    { render: jest.fn().mockResolvedValue({ html: '<p>Slow</p><img data-confluence-chart="0" />', images: ['QQ==', 'Qg=='] }) } as never,
  );
  return { service, configRepo, issueRepo, audit };
}

describe('JiraService', () => {
  beforeEach(() => { createIssue.mockReset().mockResolvedValue('PERF-1'); attach.mockReset(); update.mockReset(); comment.mockReset(); search.mockReset().mockResolvedValue([{ key: 'PERF-90', summary: 'Other', status: null }, { key: 'PERF-8', summary: 'Eight', status: null }]); lookUp.mockReset().mockResolvedValue({ key: 'PERF-9', summary: 'Pool too small', status: { name: 'Done', category: 'done' } }); issueStatus.mockReset(); });

  it('creates the issue, names the user without markup, links it to the run and audits it', async () => {
    const { service, issueRepo, audit } = setup();
    const issue = await service.createIssue('shop-1', dto, user);
    expect(createIssue.mock.calls[0][1]).toMatchObject({ projectKey: 'PERF', summary: 'Slow', description: 'text\n\n----\nCreated from Perfana by Ann html x.' });
    expect(issueRepo.save).toHaveBeenCalledWith(expect.objectContaining({ testRunId: 'run-uuid', organizationId: 'org-a', issueKey: 'PERF-1', createdBy: 'u1' }));
    expect(audit.logCreate).toHaveBeenCalled();
    expect(issue.url).toBe('https://jira.example.com/browse/PERF-1');
  });

  it.each([
    ['the in-app agent', {}, { ...user, viaAgent: true }, dto, ForbiddenException],
    ['an API key, whatever its roles', {}, { ...user, userId: 'api-key:k1', roles: ['comments:write'] }, dto, ForbiddenException],
    ['a user who may not update the run', { caps: [] }, user, dto, ForbiddenException],
    ['a connection of another organization', { cfg: config({ organizationId: 'org-b' }) }, user, dto, BadRequestException],
    ['a connection the user cannot see', { allowed: false }, user, dto, NotFoundException],
    ['a draft investigation', { story: { status: 'draft' } }, user, { ...dto, storyId: 's1' }, BadRequestException],
    ["another run's investigation", { story: { testRunId: 'other' } }, user, { ...dto, storyId: 's1' }, NotFoundException],
    ["another run's report", { report: { test_run_id: 'other' } }, user, { ...dto, reportId: 'r1' }, NotFoundException],
    ['a report that is not ready', { report: { html_content: null } }, user, { ...dto, reportId: 'r1' }, ConflictException],
  ])('refuses %s before calling Jira', async (_name, opts, ctx, body, error) => {
    await expect(setup(opts as never).service.createIssue('shop-1', body, ctx as never)).rejects.toThrow(error);
    expect(createIssue).not.toHaveBeenCalled();
  });

  it('tells the user the key when the issue exists but could not be linked', async () => {
    const { service, issueRepo } = setup();
    issueRepo.save.mockRejectedValue(new Error('db'));
    const err = await service.createIssue('shop-1', dto, user).catch((e) => e);
    expect(err).toBeInstanceOf(InternalServerErrorException);
    expect(err.message).toMatch(/PERF-1 was created.*Do not create it again/);
  });

  it('lists issues when Jira is down, and does not ask a connection that now points elsewhere', async () => {
    const { service, issueRepo } = setup();
    issueRepo.find.mockResolvedValue([
      { id: '1', jiraConfigId: 'cfg', issueKey: 'PERF-1', issueUrl: 'https://jira.example.com/browse/PERF-1' },
      { id: '2', jiraConfigId: 'cfg', issueKey: 'PERF-2', issueUrl: 'https://old.example.com/browse/PERF-2' },
    ]);
    issueStatus.mockRejectedValue(new Error('down'));
    expect((await service.listIssues('shop-1', user)).map((i) => [i.key, i.status])).toEqual([['PERF-1', null], ['PERF-2', null]]);
    expect(issueStatus).toHaveBeenCalledTimes(1);
  });

  it('never returns the token, and wants it again before sending it to another host', async () => {
    const { service, configRepo } = setup();
    expect((await service.getConfig('cfg', 'u1', [])).apiToken).toBe('[MASKED]');
    await expect(service.updateConfig('cfg', { baseUrl: 'https://evil.example.com', apiToken: '[MASKED]' }, 'u1', [])).rejects.toThrow('token entered again');
    expect(configRepo.save).not.toHaveBeenCalled();
    await service.updateConfig('cfg', { label: 'New', apiToken: '[MASKED]' }, 'u1', []);
    expect(configRepo.save.mock.calls[0][0]).toMatchObject({ label: 'New', apiToken: 'secret' });
  });

  it.each([
    ['a cloud id, which moves the requests to the Atlassian gateway', {}, { deployment: 'cloud', cloudId: 'abc' }],
    ['no cloud id any more', { deployment: 'cloud', cloudId: 'abc', username: 'me@x' }, { cloudId: '' }],
  ])('wants the token again for %s', async (_n, stored, change) => {
    const { service, configRepo } = setup({ cfg: config(stored) });
    await expect(service.updateConfig('cfg', { ...change, apiToken: '[MASKED]' } as never, 'u1', [])).rejects.toThrow('token entered again');
    expect(configRepo.save).not.toHaveBeenCalled();
    await service.updateConfig('cfg', { ...change, apiToken: 'new' } as never, 'u1', []);
    expect(configRepo.save.mock.calls[0][0]).toMatchObject({ apiToken: 'new' });
  });

  const NO_ERRORS = { totalErrors: 0, errorRate: null, totalRequests: null, uniqueResponseCodes: 0, transactionsWithErrors: 0, byCode: [], byTransaction: [], overTime: [] };
  it.each([
    ['clean', { regressions: [], improvements: [] }, NO_ERRORS, {}, []],
    ['unreadable', null, { ...NO_ERRORS, failed: true }, {}, [/h2\. Regressions[^]*No anomaly detection data available/, /h2\. Errors[^]*could not be loaded/]],
    ['past data retention', { regressions: [], improvements: [] }, NO_ERRORS, { samplesPurgedAt: new Date('2026-12-01') }, [/h2\. Errors[^]*removed by data retention on 2026-12-01/]],
  ])('tells a clean run from one that could not be read: %s', async (_n, regressions, errors, run, expected) => {
    const data = { getRegressionsData: async () => regressions, getErrorAnalysis: async () => errors, getPreviousTestRun: async () => null };
    const { description } = await setup({ data, run }).service.draft('shop-1', { include: ['regressions', 'errors'] }, user as never, 'https://perfana.example.com');
    for (const text of expected) expect(description).toMatch(text);
    expect(description.match(/^h2\. (Regressions|Errors)/gm) ?? []).toHaveLength(expected.length);
  });

  it('drafts from a report', async () => {
    const draft = await setup().service.draft('shop-1', { include: [], reportId: 'r1' }, user as never, 'https://perfana.example.com');
    expect(draft.summary).toBe('[Performance] Week 1/2 (shop-1)');
    expect(draft.description).toMatch(/attached as a PDF\.\n\nSlow\n\n!chart-001\.png\|width=800!$/);
  });

  it.each([['datacenter', 0], ['cloud', 1]])('attaches the charts the text names and the PDF; %s saves the text again %i time(s)', async (deployment, saves) => {
    const { service } = setup({ cfg: config({ deployment }) });
    const issue = await service.createIssue('shop-1', { ...dto, description: 'see !chart-002.png|width=800!', reportId: 'r1' }, user);
    expect(attach.mock.calls.map((c) => c[2].map((f: { filename: string }) => f.filename))).toEqual([['chart-002.png'], ['Week 1-2.pdf']]);
    expect(update).toHaveBeenCalledTimes(saves);
    expect(issue.warning).toBeUndefined();
  });

  it('keeps the issue and warns when a file is refused', async () => {
    attach.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new client.JiraError('too large'));
    const issue = await setup().service.createIssue('shop-1', { ...dto, description: '!chart-001.png!', reportId: 'r1' }, user);
    expect(issue).toMatchObject({ key: 'PERF-1', warning: 'The PDF may be missing from the issue: too large.' });
  });

  describe('an existing issue', () => {
    const link = { configId: 'cfg', issue: 'perf-9', comment: 'solved' };

    it('places the comment, names the user, and links the run to it', async () => {
      const { service, issueRepo, audit } = setup();
      const issue = await service.linkIssue('shop-1', link, user);
      expect(lookUp.mock.calls[0][1]).toBe('PERF-9');
      expect(comment.mock.calls[0].slice(1, 3)).toEqual(['PERF-9', 'solved\n\n----\nPosted from Perfana by Ann html x.']);
      expect(issueRepo.save).toHaveBeenCalledWith(expect.objectContaining({ testRunId: 'run-uuid', issueKey: 'PERF-9', summary: 'Pool too small' }));
      expect(audit.logCreate).toHaveBeenCalled();
      expect(issue).toMatchObject({ key: 'PERF-9', status: { name: 'Done' } });
      expect(createIssue).not.toHaveBeenCalled();
    });

    it.each([
      ['the in-app agent', {}, { ...user, viaAgent: true }, link, ForbiddenException],
      ['an API key', {}, { ...user, userId: 'api-key:k1' }, link, ForbiddenException],
      ['a user who may not update the run', { caps: [] }, user, link, ForbiddenException],
      ['a connection of another organization', { cfg: config({ organizationId: 'org-b' }) }, user, link, BadRequestException],
      ['the address of another Jira', {}, user, { ...link, issue: 'https://other.example.com/browse/PERF-9' }, BadRequestException],
      ["an issue outside the connection's project", {}, user, { ...link, issue: 'HR-9' }, BadRequestException],
      ['something that is no key', {}, user, { ...link, issue: '../PERF-9' }, BadRequestException],
      ["another run's report", { report: { test_run_id: 'other' } }, user, { ...link, reportId: 'r1' }, NotFoundException],
    ])('refuses %s before Jira hears of it', async (_n, opts, ctx, body, error) => {
      await expect(setup(opts).service.linkIssue('shop-1', body, ctx)).rejects.toThrow(error as never);
      expect(lookUp).not.toHaveBeenCalled();
      expect(comment).not.toHaveBeenCalled();
    });

    it.each(['https://jira.example.com/browse/PERF-9?focusedId=1', 'https://jira.example.com/secure/RapidBoard.jspa?rapidView=1&selectedIssue=PERF-9'])('takes the address %s', async (issue) => {
      await setup().service.searchIssues('shop-1', 'cfg', issue, user);
      expect(lookUp.mock.calls[0][1]).toBe('PERF-9');
    });

    it('shows and changes nothing of an issue that moved to another project', async () => {
      lookUp.mockResolvedValue({ key: 'HR-1', summary: 'Secret', status: null });
      const { service, issueRepo } = setup();
      await expect(service.searchIssues('shop-1', 'cfg', 'PERF-9', user)).rejects.toThrow('only be added to issues in project PERF');
      await expect(service.linkIssue('shop-1', link, user)).rejects.toThrow(BadRequestException);
      expect(comment).not.toHaveBeenCalled();
      expect(issueRepo.save).not.toHaveBeenCalled();
    });

    it.each([
      ['', ['PERF-90', 'PERF-8'], []],
      ['perf-', ['PERF-90', 'PERF-8'], []],
      ['PERF-9', ['PERF-9', 'PERF-90'], []],
      ['9', ['PERF-9', 'PERF-90'], []],
      ['pool small', ['PERF-90', 'PERF-8'], ['pool', 'small']],
    ])('searches "%s"', async (q, keys, words) => {
      expect((await setup().service.searchIssues('shop-1', 'cfg', q, user)).map((i) => i.key)).toEqual(keys);
      expect(search.mock.calls[0].slice(1, 3)).toEqual(['PERF', q ? words : ['']]);
    });

    it('still lists keys that start with what is typed when no issue has exactly that key', async () => {
      lookUp.mockRejectedValue(new client.JiraError('Issue Does Not Exist', 404));
      expect((await setup().service.searchIssues('shop-1', 'cfg', 'PERF-9', user)).map((i) => i.key)).toEqual(['PERF-90']);
    });

    it("uses the project of the run's system instead of the connection's, and never saves it on the connection", async () => {
      const { service, configRepo } = setup({ projects: { cfg: 'PAY', other: 'NO' } });
      search.mockResolvedValue([{ key: 'PAY-3', summary: 'Slow', status: null }]);
      expect((await service.searchIssues('shop-1', 'cfg', '', user)).map((i) => i.key)).toEqual(['PAY-3']);
      expect(search.mock.calls[0][1]).toBe('PAY');
      await expect(service.linkIssue('shop-1', link, user)).rejects.toThrow('only be added to issues in project PAY');
      jest.spyOn(service, 'listConfigs').mockResolvedValue([config(), config({ id: 'c2' })] as never);
      expect((await service.listRunConfigs('shop-1', user)).map((c) => c.projectKey)).toEqual(['PAY', 'PERF']);
      expect(configRepo.save).not.toHaveBeenCalled();
    });

    it('does not look an issue up for the in-app agent', async () => {
      await expect(setup().service.searchIssues('shop-1', 'cfg', 'PERF-9', { ...user, viaAgent: true })).rejects.toThrow(ForbiddenException);
      expect(lookUp).not.toHaveBeenCalled();
    });

    it('does not comment twice for the same run', async () => {
      const { service, issueRepo } = setup();
      issueRepo.findOne.mockResolvedValue({ id: 'i0' });
      await expect(service.linkIssue('shop-1', link, user)).rejects.toThrow(ConflictException);
      expect(comment).not.toHaveBeenCalled();
    });

    it('sends a report to an issue the run is linked to already, without a second link', async () => {
      const { service, issueRepo } = setup({ report: { id: 'abcdef12-0000' } });
      issueRepo.findOne.mockResolvedValue({ id: 'i0', issueKey: 'PERF-9' });
      expect(await service.linkIssue('shop-1', { ...link, reportId: 'r1' }, user)).toMatchObject({ id: 'i0', key: 'PERF-9' });
      expect(comment).toHaveBeenCalledTimes(1);
      expect(issueRepo.save).not.toHaveBeenCalled();
    });

    it('attaches the charts before the comment, under names no earlier report used', async () => {
      attach.mockImplementation(async () => { expect(comment).not.toHaveBeenCalled(); });
      await setup({ report: { id: 'abcdef12-0000' }, cfg: config({ deployment: 'cloud' }) }).service.linkIssue('shop-1', { ...link, comment: '!chart-001.png|width=800!', reportId: 'r1' }, user);
      expect(attach.mock.calls[0][2][0].filename).toBe('chart-abcdef12-001.png');
      expect(comment.mock.calls[0][2]).toContain('!chart-abcdef12-001.png|width=800!');
      expect(update).not.toHaveBeenCalled();
    });

    it('does not link the run when Jira refuses the comment', async () => {
      comment.mockRejectedValue(new client.JiraError('no permission'));
      const { service, issueRepo } = setup();
      await expect(service.linkIssue('shop-1', link, user)).rejects.toThrow('no permission');
      expect(issueRepo.save).not.toHaveBeenCalled();
    });
  });
});
