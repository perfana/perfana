import { BadRequestException, ConflictException, ForbiddenException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OwnedResource } from '@perfana/shared';
import { GeneratedReport, JiraConfig, TestRun, TestRunIssue } from '../../entities';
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
import { ConfluenceRenderClient } from '../confluence/confluence-render.client';
import { chartFilename, htmlToStorage } from '../confluence/storage-format';
import { ErrorAnalysisRenderer } from '../reports/renderers/error-analysis-renderer';
import { RegressionsRenderer } from '../reports/renderers/regressions-renderer';
import { retentionNotice } from '../reports/renderers/retention-notice';
import { SloRenderer } from '../reports/renderers/slo-renderer';
import { ReportDataFetcherService } from '../reports/services/report-data-fetcher.service';
import { ReportGenerationService } from '../reports/services/report-generation.service';
import {
  apiRoot,
  attachToJiraIssue,
  commentOnJiraIssue,
  createJiraIssue,
  issueUrl,
  JiraAttachment,
  JiraConnection,
  JiraError,
  jiraIssueStatus,
  JiraIssue,
  jiraIssue,
  JiraIssueStatus,
  jiraIssueTypes,
  jiraProjectName,
  JiraRequestOptions,
  JiraRequiredField,
  jiraRequiredFields,
  searchJiraIssues,
  updateJiraDescription,
} from './jira.client';
import { IssueContent, issueDescription, ISSUE_ROWS, issueSummary, JIRA_TEXT_LIMIT, more, reportDescription, reportSummary, runResult } from './issue-content';
import { storageToWiki, withoutGroupChips, withoutTiles } from './storage-to-wiki';
import { CreateJiraConfigDto, CreateJiraIssueDto, DraftJiraIssueDto, LinkJiraIssueDto, TestJiraConnectionDto, UpdateJiraConfigDto } from './dto/jira.dto';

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
  /** Only when just created: what did not arrive in Jira. */
  warning?: string;
}

const errMsg = (err: unknown): string => (err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error');

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const SEARCH_MAX = 50;

const nameOf = (ctx: UserContext): string => (ctx.displayName ?? 'a Perfana user').slice(0, 255);

/** The project of the run's system for this connection, or else the connection's own. */
const projectFor = (run: TestRun, config: Pick<JiraConfig, 'id' | 'projectKey'>): string =>
  run.systemUnderTest?.jira_project_keys?.[config.id] ?? config.projectKey;

/** The key in what the user entered: a key, or an address in the connection's own Jira (issue page or board). */
function issueKeyOf(config: Pick<JiraConfig, 'baseUrl' | 'projectKey'>, input: string): string {
  let key: string | undefined = input.trim();
  if (/^https?:/i.test(key)) {
    let url: URL;
    try {
      url = new URL(key);
    } catch {
      throw new BadRequestException('That is not a valid address');
    }
    if (url.host !== new URL(config.baseUrl).host) throw new BadRequestException(`That address is not in the Jira of this connection (${new URL(config.baseUrl).host})`);
    key = url.searchParams.get('selectedIssue') ?? /\/browse\/([^/]+)/.exec(url.pathname)?.[1];
  }
  key = key?.toUpperCase() ?? '';
  if (!ISSUE_KEY.test(key)) throw new BadRequestException('Enter an issue key such as PERF-123, or the address of the issue');
  requireOwnProject(config, key);
  return key;
}

/**
 * Existing issues only in the project of the system, or else of the connection: the shared account may see projects the user may not,
 * and looking an issue up shows its title.
 */
function requireOwnProject(config: Pick<JiraConfig, 'projectKey'>, key: string): void {
  if (key.slice(0, key.lastIndexOf('-')).toUpperCase() !== config.projectKey.toUpperCase()) {
    throw new BadRequestException(`This test run can only be added to issues in project ${config.projectKey}`);
  }
}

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
    private readonly regressions: RegressionsRenderer,
    private readonly errors: ErrorAnalysisRenderer,
    private readonly reports: ReportGenerationService,
    private readonly renderer: ConfluenceRenderClient,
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
    // Never send a stored token to a host it was not entered for; a cloud id moves the requests to Atlassian's gateway.
    if ((next.baseUrl !== before.baseUrl || apiRoot(next) !== apiRoot(before)) && !freshToken) {
      throw new BadRequestException('Changing the Jira URL or Cloud ID needs the token entered again');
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
    if (dto.reportId) {
      const report = await this.loadReport(dto.reportId, run.id, ctx);
      const { storage } = htmlToStorage((await this.renderer.render(report.id)).html);
      return {
        summary: reportSummary(report.name, run.testRunId),
        description: reportDescription({ testRunId: run.testRunId, url: urlOf(run) }, !!report.pdf_data, (rows) => storageToWiki(storage, rows)),
      };
    }
    const has = (s: DraftJiraIssueDto['include'][number]): boolean => dto.include.includes(s);

    // The run is authorized above, so the report queries run as the report job does (no user).
    // One at a time: inside the request transaction they share a connection anyway.
    const checks = has('slos') || dto.asComment ? await this.data.getSloCheckResults(run.testRunId) : undefined;
    const regressions = has('regressions') || dto.asComment ? await this.data.getRegressionsData(run.testRunId) : undefined;
    const failedSlos = checks?.filter((c) => c.meets_requirement === false).length;
    // The report's own sections through the Confluence writer, so an issue shows the tables a report does.
    // ponytail: a renderer reads its data again; hand it the rows above if a draft gets slow.
    const wiki = (html: string): string => storageToWiki(htmlToStorage(html).storage);
    const sections: string[] = [];
    // A failed read (null) is rendered too: the section then says it is incomplete.
    // A comment shows the SLOs that passed too: they are the evidence.
    const shownSlos = dto.asComment ? checks?.length : failedSlos;
    if (has('slos') && (checks === null || shownSlos)) {
      sections.push(withoutTiles(wiki(await this.slo.renderSloSection({
        type: 'slo', order: 0, title: dto.asComment ? 'SLO results' : 'Failed SLOs', config: { failedOnly: !dto.asComment, showFailureDetails: true, maxItems: ISSUE_ROWS },
      }, run))) + more(shownSlos ?? 0, ISSUE_ROWS, dto.asComment ? 'SLOs' : 'failed SLOs'));
    }
    // No result (null) is not the same as no regressions, so the section says so.
    if (has('regressions') && (regressions === null || regressions?.regressions.length)) {
      sections.push(withoutGroupChips(wiki(await this.regressions.renderRegressionsSection({
        type: 'regressions', order: 0, title: 'Regressions', config: { largestFirst: true, maxItems: ISSUE_ROWS },
      }, run))).replace(/^h3\. Regressions\n/m, '') + more(regressions?.regressions.length ?? 0, ISSUE_ROWS, 'regressions'));
    }
    const purged = has('errors') ? retentionNotice('error_analysis', run) : null;
    if (purged) sections.push(`h2. Errors\n\n${purged.text}`);
    else if (has('errors')) {
      const errors = withoutTiles(wiki(await this.errors.renderErrorAnalysisSection({
        type: 'error_analysis', order: 0, title: 'Errors', config: { includeChart: false, topN: ISSUE_ROWS },
      }, run)));
      // Left out only when the run had none: a failed read must not look like that.
      if (!errors.includes('No errors were recorded')) sections.push(errors);
    }
    const comments = has('comments') ? await this.data.getTestRunComments(run, null) : undefined;
    const previous = dto.asComment ? null : await this.data.getPreviousTestRun(run, { sloPassedOnly: true });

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
      ...(dto.asComment ? { result: runResult(checks ?? null, regressions ?? null) } : {}),
      lastPassed: previous ? { testRunId: previous.testRunId, release: previous.applicationRelease, url: urlOf(previous) } : null,
      story: story ? { data: story, url: urlOf(run, { story: story.id }) } : null,
      failedSlos,
      regressions: regressions?.regressions.length,
      sections,
      comments,
      commentUrl: (c) => urlOf(run, { card: c.cardKey, comment: c.id }),
    };
    return { summary: issueSummary(content), description: issueDescription(content) };
  }

  async createIssue(runId: string, dto: CreateJiraIssueDto, ctx: UserContext): Promise<LinkedJiraIssue> {
    const { run, story, config } = await this.loadForSending(runId, dto, ctx);
    const summary = dto.summary.replace(/\s+/g, ' ').trim();
    if (!summary) throw new BadRequestException('The issue needs a summary');

    const description = this.signed(dto.description, 'Created', ctx);
    // Before the issue exists: a report that cannot be rendered then leaves nothing behind in Jira.
    const files = dto.reportId ? await this.reportFiles(await this.loadReport(dto.reportId, run.id, ctx), dto.description) : [];
    const opts = await this.requestOptions(config);
    let key: string;
    try {
      key = await createJiraIssue(config, {
        projectKey: dto.projectKey.toUpperCase(), issueTypeId: dto.issueTypeId, summary, description, fields: this.checkFields(dto.fields),
      }, opts);
    } catch (err) {
      throw this.toHttp(err);
    }
    this.logger.log(`Created Jira issue ${key} from test run ${run.id} via connection ${config.id}`);
    const warning = files.length ? await this.attach(config, key, files, description, opts) : undefined;
    try {
      return { ...this.toLinked(await this.saveLink(run, story, config, key, summary, ctx), null), ...(warning ? { warning } : {}) };
    } catch (err) {
      // The issue exists by now. Say so, or the user retries and creates a second one.
      this.logger.error(`Jira issue ${key} was created but not linked to test run ${run.id}: ${errMsg(err)}`);
      throw new InternalServerErrorException(`${key} was created in Jira (${issueUrl(config, key)}), but Perfana could not link it to this test run. Do not create it again.`);
    }
  }

  /** The connections this run can use, each with the project its system goes to. */
  async listRunConfigs(runId: string, ctx: UserContext): Promise<MaskedJiraConfig[]> {
    const run = await this.loadRun(runId, ctx, true);
    const configs = await this.listConfigs(ctx.userId, ctx.roles, run.systemUnderTest!.organization_id);
    return configs.map((c) => ({ ...c, projectKey: projectFor(run, c) }));
  }

  /** Issues of the run's project to choose from: by key, start of a key, address or words of the title; the last changed without any. */
  async searchIssues(runId: string, configId: string, query: string, ctx: UserContext): Promise<JiraIssue[]> {
    if (ctx.viaAgent) throw new ForbiddenException('The Perfana agent cannot look up Jira issues; a person has to');
    const config = await this.configFor(await this.loadRun(runId, ctx, true), configId, ctx);
    const text = query.trim().slice(0, 1000);
    const project = config.projectKey.toUpperCase();
    // "201" means PERF-201 and further.
    const start = /^\d+$/.test(text) ? `${project}-${text}` : text.toUpperCase();
    const key = /^https?:/i.test(text) || ISSUE_KEY.test(start) ? issueKeyOf(config, /^\d+$/.test(text) ? start : text) : null;
    const byKey = key ?? (start === project || start === `${project}-` ? start : null);
    const opts = await this.requestOptions(config);
    try {
      const exact = key ? await this.existingIssue(config, key, opts).catch((err: unknown) => {
        if (err instanceof JiraError && err.status === 404) return null;
        throw err;
      }) : null;
      const found = await searchJiraIssues(config, project, byKey ? [] : text.split(/[^\p{L}\p{N}]+/u), SEARCH_MAX, opts);
      // ponytail: JQL cannot search the start of a key, so that only covers the last changed issues; a whole key always works.
      const rest = found.filter((i) => i.key.startsWith(`${project}-`) && (!byKey || i.key.startsWith(byKey)) && i.key !== exact?.key);
      return exact ? [exact, ...rest] : rest;
    } catch (err) {
      throw this.toHttp(err);
    }
  }

  /** Links the run to an issue that exists already, with a comment on it: evidence that it is solved, or still there. */
  async linkIssue(runId: string, dto: LinkJiraIssueDto, ctx: UserContext): Promise<LinkedJiraIssue> {
    const { run, story, config } = await this.loadForSending(runId, dto, ctx);
    const wanted = issueKeyOf(config, dto.issue);
    let comment = this.signed(dto.comment, 'Posted', ctx);
    let files: JiraAttachment[] = [];
    if (dto.reportId) {
      const report = await this.loadReport(dto.reportId, run.id, ctx);
      files = await this.reportFiles(report, comment);
      // The issue may hold a chart-001.png of an earlier report already, and Jira would show that one.
      const own = (name: string): string => name.replace(/^chart-/, `chart-${report.id.slice(0, 8)}-`);
      for (const f of files.filter((x) => x.contentType === 'image/png')) {
        comment = comment.replaceAll(`!${f.filename}`, `!${own(f.filename)}`);
        f.filename = own(f.filename);
      }
      if (comment.length > JIRA_TEXT_LIMIT) throw new BadRequestException('The text is too long for Jira; shorten it');
    }
    const opts = await this.requestOptions(config);
    let issue: JiraIssue;
    let warning: string | undefined;
    let linked: TestRunIssue | null;
    try {
      issue = await this.existingIssue(config, wanted, opts);
      linked = await withRequestEm(this.issueRepo).findOne({ where: { testRunId: run.id, issueUrl: issueUrl(config, issue.key) } });
      // A report is worth sending to an issue made from this run; the run's own results are on it already.
      if (linked && !dto.reportId) throw new ConflictException(`This test run is already linked to ${issue.key}`);
      // Files first: Jira Cloud leaves an image blank when its file comes after the text (JRACLOUD-97869).
      if (files.length) warning = await this.attach(config, issue.key, files, null, opts);
      await commentOnJiraIssue(config, issue.key, comment, opts);
    } catch (err) {
      throw this.toHttp(err);
    }
    this.logger.log(`Linked test run ${run.id} to Jira issue ${issue.key} via connection ${config.id}`);
    if (linked) return { ...this.toLinked(linked, issue.status), ...(warning ? { warning } : {}) };
    try {
      return { ...this.toLinked(await this.saveLink(run, story, config, issue.key, issue.summary, ctx), issue.status), ...(warning ? { warning } : {}) };
    } catch (err) {
      this.logger.error(`Commented on Jira issue ${issue.key} but could not link it to test run ${run.id}: ${errMsg(err)}`);
      throw new InternalServerErrorException(`The comment is on ${issue.key}, but Perfana could not link the issue to this test run. Do not post it again.`);
    }
  }

  /** Issues created from or linked to the run, newest first, each with its status in Jira right now. */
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

  /** Checked again on the answer: an issue moved to another project still answers to its old key. */
  private async existingIssue(config: JiraConfig, key: string, opts: JiraRequestOptions): Promise<JiraIssue> {
    const issue = await jiraIssue(config, key, opts);
    requireOwnProject(config, issue.key);
    return issue;
  }

  /** Everything that must hold before the run's data goes to Jira. */
  private async loadForSending(runId: string, dto: { configId: string; storyId?: string }, ctx: UserContext) {
    if (ctx.viaAgent) throw new ForbiddenException('The Perfana agent cannot create or change Jira issues; a person has to');
    const run = await this.loadRun(runId, ctx, true);
    const story = dto.storyId ? await this.loadStory(dto.storyId, run.id, ctx) : null;
    return { run, story, config: await this.configFor(run, dto.configId, ctx) };
  }

  /** The connection as this run uses it: a copy with the project of the run's system. Never save it. */
  private async configFor(run: TestRun, configId: string, ctx: UserContext): Promise<JiraConfig> {
    const config = await this.loadConfig(configId, ctx.userId, ctx.roles);
    if (config.organizationId !== run.systemUnderTest!.organization_id) {
      throw new BadRequestException('That Jira connection belongs to another organization than this test run');
    }
    return Object.assign(new JiraConfig(), config, { projectKey: projectFor(run, config) });
  }

  /** The text with who sent it, since Jira shows the shared account. */
  private signed(text: string, verb: 'Created' | 'Posted', ctx: UserContext): string {
    // Markup characters are dropped rather than escaped: a name has no use for them.
    const full = `${text}\n\n----\n${verb} from Perfana by ${nameOf(ctx).replace(/[^\p{L}\p{N} .,'@-]/gu, '')}.`;
    if (full.length > JIRA_TEXT_LIMIT) throw new BadRequestException('The text is too long for Jira; shorten it');
    return full;
  }

  private async saveLink(run: TestRun, story: StoryResponse | null, config: JiraConfig, key: string, summary: string, ctx: UserContext): Promise<TestRunIssue> {
    const organizationId = run.systemUnderTest!.organization_id;
    const saved = await withRequestEm(this.issueRepo).save(this.issueRepo.create({
      testRunId: run.id, storyId: story?.id ?? null, jiraConfigId: config.id, issueKey: key, issueUrl: issueUrl(config, key), summary: summary.slice(0, 255),
      organizationId, teamId: run.teamId ?? run.systemUnderTest!.team_id ?? null, createdBy: ctx.userId, createdByName: nameOf(ctx),
    }));
    this.auditService.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: organizationId });
    return saved;
  }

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

  private async loadReport(reportId: string, runUuid: string, ctx: UserContext): Promise<GeneratedReport> {
    const report = await this.reports.findById(reportId, ctx.userId, ctx.roles);
    if (report.test_run_id !== runUuid) throw new NotFoundException('Report not found on this test run');
    if (!report.html_content) throw new ConflictException('The report is not ready yet; wait until it has been generated');
    return report;
  }

  /** The charts the description still names, and the report as a PDF when it has one. */
  private async reportFiles(report: GeneratedReport, description: string): Promise<JiraAttachment[]> {
    const { images } = await this.renderer.render(report.id);
    const charts = images
      .map((data, i) => ({ filename: chartFilename(i), data: Buffer.from(data ?? '', 'base64'), contentType: 'image/png' }))
      .filter((f) => f.data.length && description.includes(`!${f.filename}`));
    const name = report.name.replace(/[^\p{L}\p{N} ._-]+/gu, '-').slice(0, 150).trim() || 'report';
    return [...charts, ...(report.pdf_data ? [{ filename: `${name}.pdf`, data: report.pdf_data, contentType: 'application/pdf' }] : [])];
  }

  /** The issue exists by now, so a failure is a warning on it and never an error the user would retry. */
  private async attach(config: JiraConfig, key: string, files: JiraAttachment[], description: string | null, opts: JiraRequestOptions): Promise<string | undefined> {
    const charts = files.filter((f) => f.contentType === 'image/png');
    const failed: string[] = [];
    // Apart from each other: a PDF over Jira's size limit must not cost the charts.
    for (const [what, list] of [['charts', charts], ['PDF', files.filter((f) => !charts.includes(f))]] as const) {
      if (!list.length) continue;
      try {
        await attachToJiraIssue(config, key, list, opts);
        // Jira Cloud leaves an image blank when its file came after the text (JRACLOUD-97869), so the text is saved again.
        if (what === 'charts' && description !== null && config.deployment === 'cloud') await updateJiraDescription(config, key, description, opts);
      } catch (err) {
        this.logger.warn(`Attaching the ${what} to Jira issue ${key} failed: ${errMsg(err)}`);
        failed.push(`The ${what} may be missing from the issue: ${errMsg(err)}.`);
      }
    }
    return failed.join(' ') || undefined;
  }

  /** People only: an API key has no capabilities to check, and this acts through the shared Jira account. */
  private async requireRunUpdate(userId: string, roles: string[], organizationId: string, teamId: string | null): Promise<void> {
    if (userId.startsWith('api-key:')) throw new ForbiddenException('API keys cannot create or change Jira issues; a signed-in user has to');
    const caps = await this.authzService.getCapabilities(userId, roles, organizationId, teamId);
    if (!caps.includes(Capability.TestRunUpdate)) throw new ForbiddenException('You do not have permission to create or change Jira issues for this test run');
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
