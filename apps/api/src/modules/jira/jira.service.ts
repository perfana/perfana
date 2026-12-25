import { BadRequestException, ForbiddenException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OwnedResource } from '@perfana/shared';
import { JiraConfig, TestRun, TestRunIssue } from '../../entities';
import type { UserContext } from '../../common/decorators/user-context.decorator';
import { withRequestEm } from '../../common/db/request-em';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { guardedFetch, refusedIntegrationUrl } from '../../common/security/guarded-fetch';
import { Capability, CapabilityValue } from '../../constants/capabilities.constants';
import { AuditService } from '../audit/audit.service';
import { CommentsService } from '../comments/comments.service';
import { StoriesService } from '../comments/stories.service';
import type { StoryResponse } from '../comments/dto/story.dto';
import { testRunLink } from '../notifications/message-builders/test-run-link';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import { SloRenderer } from '../reports/renderers/slo-renderer';
import { ReportDataFetcherService } from '../reports/services/report-data-fetcher.service';
import {
  createJiraIssue,
  issueUrl,
  JiraConnection,
  JiraError,
  jiraIssueStatus,
  JiraIssueStatus,
  jiraIssueTypes,
  jiraProjectName,
  JiraRequestOptions,
  JiraRequiredField,
  jiraRequiredFields,
} from './jira.client';
import { IssueContent, issueDescription, issueSummary, JIRA_TEXT_LIMIT } from './issue-content';
import { CreateJiraConfigDto, CreateJiraIssueDto, DraftJiraIssueDto, TestJiraConnectionDto, UpdateJiraConfigDto } from './dto/jira.dto';

const MASK = '[MASKED]';
/** Status is read per issue when the run page opens; older links beyond this show without one. */
const STATUS_MAX = 20;

export type MaskedJiraConfig = Omit<JiraConfig, 'apiToken'> & { apiToken: string };

export interface JiraCreateMeta {
  projectKey: string;
  issueTypes: Array<{ id: string; name: string }>;
  issueTypeId: string | null;
  fields: JiraRequiredField[];
}

export interface LinkedJiraIssue {
  id: string;
  key: string;
  url: string;
  summary: string;
  storyId: string | null;
  createdByName: string;
  createdAt: Date;
  /** Null when Jira could not be asked, or no longer knows the issue. */
  status: JiraIssueStatus | null;
}

const errMsg = (err: unknown): string => (err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error');

/**
 * Jira connections (org-owned, integration:jira:* capabilities) and creating an issue from a test
 * run. Docs: docs/reference/Features/Jira Issues.md.
 *
 * Creating needs test-run:update on the run, the bar for publishing a report, because it copies the
 * run's data out of Perfana. The connection must belong to the run's organization, so a run never
 * reaches another tenant's Jira. All issues are reported by the connection's shared account; the
 * description names the Perfana user, written here and not taken from the request.
 */
@Injectable()
export class JiraService {
  private readonly logger = new Logger(JiraService.name);

  constructor(
    @InjectRepository(JiraConfig) private readonly configRepo: Repository<JiraConfig>,
    @InjectRepository(TestRunIssue) private readonly issueRepo: Repository<TestRunIssue>,
    @InjectRepository(TestRun) private readonly runRepo: Repository<TestRun>,
    private readonly authzService: AuthorizationService,
    private readonly auditService: AuditService,
    private readonly proxyResolver: ProxyResolverService,
    private readonly comments: CommentsService,
    private readonly stories: StoriesService,
    private readonly data: ReportDataFetcherService,
    private readonly slo: SloRenderer,
  ) {}

  // ---------------------------------------------------------------------------
  // Connections
  // ---------------------------------------------------------------------------

  async listConfigs(userId: string, roles: string[], organizationId?: string): Promise<MaskedJiraConfig[]> {
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    if (orgIds !== null && orgIds.length === 0) return [];
    const qb = withRequestEm(this.configRepo).createQueryBuilder('c').orderBy('c.label', 'ASC');
    if (orgIds !== null) qb.where('c.organization_id IN (:...orgIds)', { orgIds });
    if (organizationId) qb.andWhere('c.organization_id = :organizationId', { organizationId });
    return (await qb.getMany()).map((c) => this.mask(c));
  }

  async getConfig(id: string, userId: string, roles: string[]): Promise<MaskedJiraConfig> {
    return this.mask(await this.loadConfig(id, userId, roles));
  }

  async createConfig(dto: CreateJiraConfigDto, userId: string, roles: string[]): Promise<MaskedJiraConfig> {
    const organizationId = await this.targetOrg(dto.organizationId, userId, roles);
    const entity = this.configRepo.create({
      label: dto.label.trim(),
      ...this.connectionFrom(dto),
      projectKey: dto.projectKey.trim().toUpperCase(),
      issueType: dto.issueType.trim(),
      useProxy: dto.useProxy ?? false,
      organizationId,
      createdBy: userId,
      updatedBy: userId,
    });
    const saved = await withRequestEm(this.configRepo).save(entity);
    this.auditService.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    return this.mask(saved);
  }

  async updateConfig(id: string, dto: UpdateJiraConfigDto, userId: string, roles: string[]): Promise<MaskedJiraConfig> {
    const entity = await this.loadConfig(id, userId, roles);
    await this.requireManage(userId, roles, entity.organizationId, Capability.IntegrationJiraUpdate);
    const before = Object.assign(new JiraConfig(), entity);
    const freshToken = dto.apiToken !== undefined && dto.apiToken !== MASK && dto.apiToken.trim() !== '';

    const next = this.connectionFrom({
      deployment: dto.deployment ?? entity.deployment,
      baseUrl: dto.baseUrl ?? entity.baseUrl,
      // null and '' both clear; an absent key leaves the stored value.
      cloudId: dto.cloudId === undefined ? entity.cloudId : dto.cloudId,
      username: dto.username === undefined ? entity.username : dto.username,
      apiToken: freshToken ? dto.apiToken! : entity.apiToken,
    });
    // Never send a stored token to a host it was not entered for.
    if (next.baseUrl !== before.baseUrl && !freshToken) {
      throw new BadRequestException('Changing the Jira URL needs the token entered again');
    }
    Object.assign(entity, next);
    if (dto.label !== undefined) entity.label = dto.label.trim();
    if (dto.projectKey !== undefined) entity.projectKey = dto.projectKey.trim().toUpperCase();
    if (dto.issueType !== undefined) entity.issueType = dto.issueType.trim();
    if (dto.useProxy !== undefined) entity.useProxy = dto.useProxy;
    entity.updatedBy = userId;

    const saved = await withRequestEm(this.configRepo).save(entity);
    this.auditService.logUpdate(before as unknown as OwnedResource, saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    return this.mask(saved);
  }

  /** Issues already created stay in Jira, and their links stay on the runs. */
  async deleteConfig(id: string, userId: string, roles: string[]): Promise<void> {
    const entity = await this.loadConfig(id, userId, roles);
    await this.requireManage(userId, roles, entity.organizationId, Capability.IntegrationJiraDelete);
    await withRequestEm(this.configRepo).delete({ id });
    this.auditService.logDelete(entity as unknown as OwnedResource, { organizationIdOverride: entity.organizationId });
  }

  async testConnection(dto: TestJiraConnectionDto, userId: string, roles: string[]) {
    const organizationId = await this.targetOrg(dto.organizationId, userId, roles);
    return this.probe({ ...this.connectionFrom(dto), projectKey: dto.projectKey.trim().toUpperCase(), issueType: dto.issueType.trim(), organizationId, useProxy: dto.useProxy ?? false });
  }

  async testSavedConnection(id: string, userId: string, roles: string[]) {
    const config = await this.loadConfig(id, userId, roles);
    await this.requireManage(userId, roles, config.organizationId, Capability.IntegrationJiraUpdate);
    return this.probe(config);
  }

  /** Issue types of a project and the fields the chosen one requires, for the create dialog. */
  async createMeta(id: string, userId: string, roles: string[], projectKey?: string, issueTypeId?: string): Promise<JiraCreateMeta> {
    const config = await this.loadConfig(id, userId, roles);
    // Asked with the shared account, so only for people who may create issues with it.
    await this.requireRunUpdate(userId, roles, config.organizationId, null);
    const project = projectKey?.trim().toUpperCase() || config.projectKey;
    const opts = await this.requestOptions(config);
    try {
      const issueTypes = await jiraIssueTypes(config, project, opts);
      const chosen =
        issueTypes.find((t) => t.id === issueTypeId) ??
        issueTypes.find((t) => t.name.toLowerCase() === config.issueType.toLowerCase()) ??
        issueTypes[0];
      return { projectKey: project, issueTypes, issueTypeId: chosen?.id ?? null, fields: chosen ? await jiraRequiredFields(config, project, chosen.id, opts) : [] };
    } catch (err) {
      throw this.toHttp(err);
    }
  }

  // ---------------------------------------------------------------------------
  // Issues
  // ---------------------------------------------------------------------------

  /** The proposed summary and description. Nothing is stored or sent; the user edits them first. */
  async draft(runId: string, dto: DraftJiraIssueDto, ctx: UserContext, frontendUrl: string): Promise<{ summary: string; description: string }> {
    const run = await this.loadRun(runId, ctx, true);
    const story = dto.storyId ? await this.loadStory(dto.storyId, run.id, ctx) : null;
    const urlOf = (r: TestRun, extra: Record<string, string> = {}): string =>
      testRunLink(frontendUrl, {
        testRunId: r.testRunId, systemName: run.systemUnderTest?.name ?? '', environment: r.testEnvironment, workload: r.workload,
        organizationId: run.systemUnderTest?.organization_id,
      }, extra);
    const has = (s: DraftJiraIssueDto['include'][number]): boolean => dto.include.includes(s);

    // The run is authorized above, so the report queries run as the report job does (no user).
    // One at a time: inside the request transaction they share a connection anyway.
    const checks = has('slos') ? await this.data.getSloCheckResults(run.testRunId) : undefined;
    const regressions = has('regressions') ? await this.data.getRegressionsData(run.testRunId) : undefined;
    const errors = has('errors') ? await this.data.getErrorAnalysis(run, [], true) : undefined;
    const comments = has('comments') ? await this.data.getTestRunComments(run, null) : undefined;
    const previous = await this.data.getPreviousTestRun(run, { sloPassedOnly: true });

    const content: IssueContent = {
      run: {
        testRunId: run.testRunId,
        system: run.systemUnderTest?.name ?? '',
        environment: run.testEnvironment,
        workload: run.workload,
        release: run.applicationRelease,
        startTime: run.startTime ? new Date(run.startTime) : null,
        duration: run.duration,
        ciUrl: run.ciBuildResultsUrl,
        url: urlOf(run),
      },
      lastPassed: previous ? { testRunId: previous.testRunId, release: previous.applicationRelease, url: urlOf(previous) } : null,
      story: story ? { data: story, url: urlOf(run, { story: story.id }) } : null,
      failedSlos: checks && checks.filter((c) => c.meets_requirement === false).map((c) => this.slo.describeCheck(c)),
      // Null here is a run without an ADAPT verdict, not a failed read.
      regressions: regressions?.regressions,
      errors,
      comments,
      commentUrl: (c) => urlOf(run, { card: c.cardKey, comment: c.id }),
    };
    return { summary: issueSummary(content), description: issueDescription(content) };
  }

  async createIssue(runId: string, dto: CreateJiraIssueDto, ctx: UserContext): Promise<LinkedJiraIssue> {
    if (ctx.viaAgent) throw new ForbiddenException('The Perfana agent cannot create Jira issues; a person has to');
    const run = await this.loadRun(runId, ctx, true);
    const story = dto.storyId ? await this.loadStory(dto.storyId, run.id, ctx) : null;
    const config = await this.loadConfig(dto.configId, ctx.userId, ctx.roles);
    const organizationId = run.systemUnderTest!.organization_id;
    if (config.organizationId !== organizationId) {
      throw new BadRequestException('That Jira connection belongs to another organization than this test run');
    }
    const summary = dto.summary.replace(/\s+/g, ' ').trim();
    if (!summary) throw new BadRequestException('The issue needs a summary');

    const createdByName = (ctx.displayName ?? 'a Perfana user').slice(0, 255);
    // Markup characters are dropped rather than escaped: a name has no use for them.
    const footer = `\n\n----\nCreated from Perfana by ${createdByName.replace(/[^\p{L}\p{N} .,'@-]/gu, '')}.`;
    if (dto.description.length + footer.length > JIRA_TEXT_LIMIT) throw new BadRequestException('The description is too long for Jira; shorten it');

    let key: string;
    try {
      key = await createJiraIssue(config, {
        projectKey: dto.projectKey.toUpperCase(), issueTypeId: dto.issueTypeId, summary, description: dto.description + footer, fields: this.checkFields(dto.fields),
      }, await this.requestOptions(config));
    } catch (err) {
      throw this.toHttp(err);
    }
    const url = issueUrl(config, key);
    this.logger.log(`Created Jira issue ${key} from test run ${run.id} via connection ${config.id}`);
    try {
      const saved = await withRequestEm(this.issueRepo).save(this.issueRepo.create({
        testRunId: run.id, storyId: story?.id ?? null, jiraConfigId: config.id, issueKey: key, issueUrl: url, summary,
        organizationId, teamId: run.teamId ?? run.systemUnderTest!.team_id ?? null, createdBy: ctx.userId, createdByName,
      }));
      this.auditService.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: organizationId });
      return this.toLinked(saved, null);
    } catch (err) {
      // The issue exists by now. Say so, or the user retries and creates a second one.
      this.logger.error(`Jira issue ${key} was created but not linked to test run ${run.id}: ${errMsg(err)}`);
      throw new InternalServerErrorException(`${key} was created in Jira (${url}), but Perfana could not link it to this test run. Do not create it again.`);
    }
  }

  /** Issues created from the run, newest first, each with its status in Jira right now. */
  async listIssues(runId: string, ctx: UserContext): Promise<LinkedJiraIssue[]> {
    const run = await this.loadRun(runId, ctx, false);
    const rows = await withRequestEm(this.issueRepo).find({ where: { testRunId: run.id }, order: { createdAt: 'DESC' } });
    const configs = new Map<string, { config: JiraConfig; opts: JiraRequestOptions }>();
    for (const id of new Set(rows.map((r) => r.jiraConfigId))) {
      const config = id ? await withRequestEm(this.configRepo).findOne({ where: { id, organizationId: run.systemUnderTest!.organization_id } }) : null;
      if (config) configs.set(config.id, { config, opts: { ...(await this.requestOptions(config)), timeoutMs: 5_000 } });
    }
    return Promise.all(rows.map(async (row, i) => {
      const via = row.jiraConfigId ? configs.get(row.jiraConfigId) : undefined;
      // A connection pointed at another Jira since would answer about an unrelated issue.
      if (!via || i >= STATUS_MAX || issueUrl(via.config, row.issueKey) !== row.issueUrl) return this.toLinked(row, null);
      try {
        return this.toLinked(row, await jiraIssueStatus(via.config, row.issueKey, via.opts));
      } catch (err) {
        this.logger.warn(`Status of Jira issue ${row.issueKey} unavailable: ${errMsg(err)}`);
        return this.toLinked(row, null);
      }
    }));
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private toLinked(r: TestRunIssue, status: JiraIssueStatus | null): LinkedJiraIssue {
    return { id: r.id, key: r.issueKey, url: r.issueUrl, summary: r.summary, storyId: r.storyId, createdByName: r.createdByName, createdAt: r.createdAt, status };
  }

  /** The run by uuid or test_run_id, by the comments' read rule; with `forWrite`, also test-run:update. */
  private async loadRun(idOrTestRunId: string, ctx: UserContext, forWrite: boolean): Promise<TestRun> {
    const orgIds = await withOrgFilter(ctx.userId, ctx.roles, this.authzService);
    const owner = await this.comments.resolveRun(idOrTestRunId, { userId: ctx.userId, orgIds });
    if (forWrite) await this.requireRunUpdate(ctx.userId, ctx.roles, owner.organizationId, owner.teamId);
    const run = await withRequestEm(this.runRepo).findOne({ where: { id: owner.id }, relations: ['systemUnderTest'] });
    if (!run?.systemUnderTest) throw new NotFoundException('Test run not found');
    return run;
  }

  /** An investigation on this run that everyone who sees the run can read. */
  private async loadStory(storyId: string, runUuid: string, ctx: UserContext): Promise<StoryResponse> {
    const orgIds = await withOrgFilter(ctx.userId, ctx.roles, this.authzService);
    const story = await this.stories.get(storyId, { userId: ctx.userId, displayName: ctx.displayName, orgIds });
    if (story.testRunId !== runUuid) throw new NotFoundException('Investigation not found on this test run');
    if (story.status !== 'published') throw new BadRequestException('Publish the investigation first; a draft cannot be put in a Jira issue');
    return story;
  }

  /** People only: an API key has no capabilities to check, and this acts through the shared Jira account. */
  private async requireRunUpdate(userId: string, roles: string[], organizationId: string, teamId: string | null): Promise<void> {
    if (userId.startsWith('api-key:')) throw new ForbiddenException('API keys cannot create Jira issues; a signed-in user has to');
    const caps = await this.authzService.getCapabilities(userId, roles, organizationId, teamId);
    if (!caps.includes(Capability.TestRunUpdate)) throw new ForbiddenException('You do not have permission to create Jira issues for this test run');
  }

  private async targetOrg(requested: string | undefined, userId: string, roles: string[]): Promise<string> {
    const organizationId = requested ?? (await this.authzService.getAccessibleOrganizations(userId))[0];
    if (!organizationId) throw new ForbiddenException('User has no accessible organization');
    await this.requireManage(userId, roles, organizationId, Capability.IntegrationJiraCreate);
    return organizationId;
  }

  private async requireManage(userId: string, roles: string[], organizationId: string, capability: CapabilityValue): Promise<void> {
    const caps = await this.authzService.getCapabilities(userId, roles, organizationId);
    if (!caps.includes(capability)) throw new ForbiddenException('You do not have permission to manage Jira connections in this organization');
  }

  private connectionFrom(c: JiraConnection): Required<JiraConnection> {
    const refused = refusedIntegrationUrl(c.baseUrl.trim());
    if (refused) throw new BadRequestException(`Invalid Jira URL: ${refused}`);
    const cloud = c.deployment === 'cloud';
    const conn = {
      deployment: c.deployment,
      baseUrl: c.baseUrl.trim().replace(/\/+$/, ''),
      cloudId: (cloud && c.cloudId?.trim()) || null,
      username: (cloud && c.username?.trim()) || null,
      apiToken: c.apiToken.trim(),
    };
    if (!conn.apiToken) throw new BadRequestException('A Jira connection needs a token');
    if (cloud && !conn.username && !conn.cloudId) {
      throw new BadRequestException('Jira Cloud needs the Atlassian account email with the API token, or the cloud id for a token with scopes');
    }
    return conn;
  }

  private checkFields(fields?: Record<string, unknown>): Record<string, string | string[]> {
    const out: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(fields ?? {})) {
      const ok = typeof value === 'string' || (Array.isArray(value) && value.every((v) => typeof v === 'string'));
      if (!ok) throw new BadRequestException(`Field ${key} must be text or a list of option ids`);
      out[key] = value as string | string[];
    }
    return out;
  }

  private async probe(c: JiraConnection & { projectKey: string; issueType: string; organizationId: string; useProxy: boolean }) {
    try {
      const opts = await this.requestOptions(c);
      const project = await jiraProjectName(c, c.projectKey, opts);
      const types = await jiraIssueTypes(c, c.projectKey, opts);
      if (types.length === 0) return { success: false, message: `Connected to "${project}", but this account may not create issues there` };
      if (!types.some((t) => t.name.toLowerCase() === c.issueType.toLowerCase())) {
        return { success: false, message: `Connected to "${project}", but it has no issue type "${c.issueType}". It has: ${types.map((t) => t.name).join(', ')}` };
      }
      return { success: true, message: `Connected; issues will be created in project "${project}"` };
    } catch (err) {
      if (!(err instanceof JiraError)) throw err;
      this.logger.warn(`Jira connection test to ${new URL(c.baseUrl).host} failed: ${err.message}`);
      return { success: false, message: err.message };
    }
  }

  /** Through the proxy the proxy resolves the host, so the address guard only covers direct calls. */
  private async requestOptions(c: { organizationId: string; useProxy: boolean }): Promise<JiraRequestOptions> {
    const agents = await this.proxyResolver.resolve(c.organizationId, c.useProxy);
    return agents ? { dispatcher: agents.dispatcher } : { fetchImpl: guardedFetch() };
  }

  private toHttp(err: unknown): Error {
    if (!(err instanceof JiraError)) return err as Error;
    this.logger.warn(`Jira request failed: ${err.message}`);
    return new BadRequestException(err.message);
  }

  private mask(c: JiraConfig): MaskedJiraConfig {
    return { ...c, apiToken: c.apiToken ? MASK : '' };
  }

  private async loadConfig(id: string, userId: string, roles: string[]): Promise<JiraConfig> {
    const config = await withRequestEm(this.configRepo).findOne({ where: { id } });
    const access = config && (await this.authzService.canAccessResource(userId, roles, { organization_id: config.organizationId, created_by: '' } as OwnedResource));
    if (!config || !access?.allowed) throw new NotFoundException('Jira connection not found');
    return config;
  }
}
