import { BadRequestException, ForbiddenException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { JiraConfig } from '../../../entities';
import { JiraService } from '../jira.service';
import * as client from '../jira.client';

jest.mock('../jira.client', () => ({ ...jest.requireActual('../jira.client'), createJiraIssue: jest.fn(), jiraIssueStatus: jest.fn() }));
const createIssue = client.createJiraIssue as jest.Mock;
const issueStatus = client.jiraIssueStatus as jest.Mock;

const config = (over = {}) => Object.assign(new JiraConfig(), {
  id: 'cfg', label: 'J', baseUrl: 'https://jira.example.com', deployment: 'datacenter', cloudId: null, username: null, apiToken: 'secret',
  projectKey: 'PERF', issueType: 'Bug', useProxy: false, organizationId: 'org-a', ...over,
});
const user = { userId: 'u1', roles: ['user'], organizations: [], teams: [], displayName: 'Ann {html} [x]' };
const dto = { configId: 'cfg', projectKey: 'perf', issueTypeId: '1', summary: 'Slow', description: 'text' };

function setup({ caps = ['test-run:update', 'integration:jira:update'], cfg = config(), story = {} as object, allowed = true } = {}) {
  const configRepo = { findOne: jest.fn().mockResolvedValue(cfg), save: jest.fn(async (x) => x) };
  const issueRepo = { create: (x: object) => x, save: jest.fn(async (x) => ({ id: 'i1', ...x })), find: jest.fn().mockResolvedValue([]) };
  const runRepo = { findOne: jest.fn().mockResolvedValue({ id: 'run-uuid', testRunId: 'shop-1', systemUnderTest: { name: 'Shop', organization_id: 'org-a' } }) };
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
    {} as never, {} as never,
  );
  return { service, configRepo, issueRepo, audit };
}

describe('JiraService', () => {
  beforeEach(() => { createIssue.mockReset().mockResolvedValue('PERF-1'); issueStatus.mockReset(); });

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
});
