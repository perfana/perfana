import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, LessThan, Not, Repository } from 'typeorm';
import { OwnedResource } from '@perfana/shared';
import {
  buildEntitiesClause,
  validateSplunkEventFilter,
  buildSplunkPanelSearch,
  checkField,
  NO_SERVICE,
  scopeSplFilter,
  splunkLinesSearch,
  splunkWebSearchUrl,
  validateSplFilter,
  splunkDiscoverSources,
  splunkFieldSummary,
  splunkServerInfo,
  splunkTimechart,
  explainEmptyTimechart,
  ExportStats,
  SplunkConnection,
  SplunkDiscoveredSource,
  SplunkError,
  hostForLog,
  SplunkRequestOptions,
} from '@perfana/shared/services/splunk/client';
import {
  MetricsSource,
  SplunkConfig,
  SplunkEntityMapping,
  SplunkQuery,
  SplunkRunPattern,
  SplunkRunSample,
  SplunkRunService,
  SystemUnderTest,
  TestRun,
} from '../../entities';
import { withRequestEm, withRequestQuery } from '../../common/db/request-em';
import { generateDeterministicUuid } from '../../utils/uuid-generator';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { validateExternalUrl } from '../../common/security/url-validator';
import { Capability } from '../../constants/capabilities.constants';
import { AuditService } from '../audit/audit.service';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import { loadControlGroupForRun } from '../metrics/control-group-baseline';
import { analysisBoundsFromRow, timeBoundsSql } from '@perfana/shared/database/run-window';
import { CONTROL_GROUP_BASELINE } from '@perfana/shared/types';
import {
  describeMapping,
  errorRateFromServices,
  FullRunSeriesRow,
  isAdditiveAggregation,
  levelLabelMissing,
  serviceLevelsKnown,
  serviceLevelsMissing,
  levelRatio,
  levelTotals,
  mergeLevelLines,
  NEW_PATTERN_BASELINE_RUNS,
  PANEL_LINK_BUCKET_SECONDS,
  SplunkBaseline,
} from './splunk-summary';
import {
  CopySplunkEntityMappingsDto,
  CreateSplunkConfigDto,
  CreateSplunkEntityMappingDto,
  UpdateSplunkEntityMappingDto,
  SplunkSystemLogFieldsDto,
  CreateSplunkQueryDto,
  PreviewSplunkQueryDto,
  TestSplunkConnectionDto,
  UpdateSplunkConfigDto,
  UpdateSplunkQueryDto,
} from './dto/splunk.dto';

const MASK = '[MASKED]';
const DISCOVERY_TTL_MS = 10 * 60 * 1000;

/** The starter panels from the spec, created per scope by POST /splunk/queries/starter. */
export const STARTER_PANELS = [
  { panelTitle: 'Log events by level', spl: '$entities', splitBy: 'log_level' },
  { panelTitle: 'Errors by host', spl: '$entities log_level=ERROR', splitBy: 'host' },
  {
    panelTitle: 'Exceptions by type',
    spl: '$entities "Exception" | rex "(?<exception>[A-Za-z0-9_.]+Exception)"',
    splitBy: 'exception',
  },
] as const;

export type MaskedSplunkConfig = Omit<SplunkConfig, 'apiToken' | 'password'> & { apiToken: string | null; password: string | null };

export interface ScopeRef {
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
}

const errMsg = (err: unknown): string =>
  err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';

/**
 * Splunk configs, entity mappings and queries. Spec: docs/reference/Features/Splunk Log Metrics (spec).md.
 *
 * Authorization: configs are org-owned (integration:splunk:* capabilities). Mappings and queries
 * belong to a system under test and inherit its organization; the config they use must belong to
 * that same organization, so one tenant can never point its system at another tenant's Splunk
 * credentials. Every resource outside the caller's organizations is a 404, never a 403.
 */
/** A connection with the system's own log fields in place of its defaults, where the system sets them. */
export function withSystemLogFields(
  config: SplunkConfig,
  sut: Pick<SystemUnderTest, 'splunk_level_field' | 'splunk_service_field'> | null,
): SplunkConfig {
  return {
    ...config,
    levelField: sut?.splunk_level_field || config.levelField,
    serviceField: sut?.splunk_service_field || config.serviceField,
  };
}

@Injectable()
export class SplunkService {
  private readonly logger = new Logger(SplunkService.name);
  // ponytail: per-process cache; discovery is cheap to redo and per-config, so no Redis.
  private readonly discoveryCache = new Map<string, { at: number; sources: SplunkDiscoveredSource[] }>();

  constructor(
    @InjectRepository(SplunkConfig) private readonly configRepo: Repository<SplunkConfig>,
    @InjectRepository(SplunkEntityMapping) private readonly mappingRepo: Repository<SplunkEntityMapping>,
    @InjectRepository(SplunkQuery) private readonly queryRepo: Repository<SplunkQuery>,
    @InjectRepository(SystemUnderTest) private readonly sutRepo: Repository<SystemUnderTest>,
    @InjectRepository(MetricsSource) private readonly metricsSourceRepo: Repository<MetricsSource>,
    @InjectRepository(TestRun) private readonly testRunRepo: Repository<TestRun>,
    private readonly dataSource: DataSource,
    private readonly authzService: AuthorizationService,
    private readonly auditService: AuditService,
    private readonly proxyResolver: ProxyResolverService,
    @InjectRepository(SplunkRunPattern) private readonly patternRepo: Repository<SplunkRunPattern>,
    @InjectRepository(SplunkRunSample) private readonly sampleRepo: Repository<SplunkRunSample>,
    @InjectRepository(SplunkRunService) private readonly serviceRepo: Repository<SplunkRunService>,
  ) {}

  // ---------------------------------------------------------------------------
  // Configs
  // ---------------------------------------------------------------------------

  async listConfigs(userId: string, roles: string[]): Promise<MaskedSplunkConfig[]> {
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    if (orgIds !== null && orgIds.length === 0) return [];
    const qb = withRequestEm(this.configRepo).createQueryBuilder('c').orderBy('c.label', 'ASC');
    if (orgIds !== null) qb.where('c.organization_id IN (:...orgIds)', { orgIds });
    return (await qb.getMany()).map((c) => this.mask(c));
  }

  async getConfig(id: string, userId: string, roles: string[]): Promise<MaskedSplunkConfig> {
    return this.mask(await this.loadConfig(id, userId, roles));
  }

  async createConfig(dto: CreateSplunkConfigDto, userId: string, roles: string[]): Promise<MaskedSplunkConfig> {
    const organizationId = dto.organizationId ?? (await this.authzService.getAccessibleOrganizations(userId))[0];
    if (!organizationId) throw new ForbiddenException('User has no accessible organization');
    await this.requireCapability(userId, roles, organizationId, Capability.IntegrationSplunkCreate);

    const entity = this.configRepo.create({
      label: dto.label,
      host: this.checkHost(dto.host),
      clientUrl: dto.clientUrl || null,
      apiToken: dto.apiToken?.trim() || null,
      username: dto.username?.trim() || null,
      password: dto.password || null,
      splunkApp: dto.splunkApp ?? 'search',
      verifyTls: dto.verifyTls ?? true,
      useProxy: dto.useProxy ?? false,
      maxConcurrentSearches: dto.maxConcurrentSearches ?? 2,
      // The field that names an application, and the one that carries the level: they reach SPL, so
      // the DTO allows only identifiers.
      serviceField: dto.serviceField?.trim() || 'service',
      levelField: dto.levelField?.trim() || 'log_level',
      organizationId,
      createdBy: userId,
      updatedBy: userId,
    });
    this.requireCredentials(entity);
    const saved = await withRequestEm(this.configRepo).save(entity);
    this.auditService.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    return this.mask(saved);
  }

  async updateConfig(id: string, dto: UpdateSplunkConfigDto, userId: string, roles: string[]): Promise<MaskedSplunkConfig> {
    const entity = await this.loadConfig(id, userId, roles);
    await this.requireCapability(userId, roles, entity.organizationId, Capability.IntegrationSplunkUpdate);
    const before = Object.assign(new SplunkConfig(), entity);

    if (dto.label !== undefined) entity.label = dto.label;
    if (dto.host !== undefined) {
      const host = this.checkHost(dto.host);
      if (host !== entity.host) {
        // Never send stored credentials to a host they were not entered for.
        const freshToken = !!dto.apiToken && dto.apiToken !== MASK;
        const freshPassword = !!dto.password && dto.password !== MASK;
        if (!freshToken && !freshPassword) {
          throw new BadRequestException('Changing the Splunk URL needs the token (or password) entered again');
        }
        if (!freshToken) entity.apiToken = null;
        if (!freshPassword) entity.password = null;
      }
      entity.host = host;
    }
    // null and '' both clear; an absent key leaves the stored value (Dynatrace client_url rule).
    if (dto.clientUrl !== undefined) entity.clientUrl = dto.clientUrl || null;
    // A masked value echoed back by a GET-then-PATCH client means "unchanged".
    if (dto.apiToken !== undefined && dto.apiToken !== MASK) entity.apiToken = dto.apiToken?.trim() || null;
    if (dto.username !== undefined) entity.username = dto.username?.trim() || null;
    if (dto.password !== undefined && dto.password !== MASK) entity.password = dto.password || null;
    if (dto.splunkApp !== undefined) entity.splunkApp = dto.splunkApp;
    if (dto.verifyTls !== undefined) entity.verifyTls = dto.verifyTls;
    if (dto.useProxy !== undefined) entity.useProxy = dto.useProxy;
    if (dto.maxConcurrentSearches !== undefined) entity.maxConcurrentSearches = dto.maxConcurrentSearches;
    if (dto.serviceField !== undefined) entity.serviceField = dto.serviceField?.trim() || 'service';
    if (dto.levelField !== undefined) entity.levelField = dto.levelField?.trim() || 'log_level';
    this.requireCredentials(entity);
    entity.updatedBy = userId;

    const saved = await withRequestEm(this.configRepo).save(entity);
    this.clearDiscoveryCache(id);
    this.auditService.logUpdate(before as unknown as OwnedResource, saved as unknown as OwnedResource, {
      organizationIdOverride: saved.organizationId,
    });
    return this.mask(saved);
  }

  /** Cascades to the config's mappings and queries (FK ON DELETE CASCADE). */
  async deleteConfig(id: string, userId: string, roles: string[]): Promise<void> {
    const entity = await this.loadConfig(id, userId, roles);
    await this.requireCapability(userId, roles, entity.organizationId, Capability.IntegrationSplunkDelete);
    await withRequestEm(this.configRepo).delete({ id });
    this.clearDiscoveryCache(id);
    this.auditService.logDelete(entity as unknown as OwnedResource, { organizationIdOverride: entity.organizationId });
  }

  /** Test unsaved settings. The proxy, if asked for, is the target organization's. */
  async testConnection(dto: TestSplunkConnectionDto, userId: string, roles: string[]) {
    const organizationId = dto.organizationId ?? (await this.authzService.getAccessibleOrganizations(userId))[0];
    if (!organizationId) throw new ForbiddenException('User has no accessible organization');
    await this.requireCapability(userId, roles, organizationId, Capability.IntegrationSplunkCreate);
    const conn: SplunkConnection = { host: this.checkHost(dto.host), apiToken: dto.apiToken, username: dto.username, password: dto.password };
    return this.probe(conn, await this.requestOptions(organizationId, dto.useProxy ?? false));
  }

  async testSavedConnection(id: string, userId: string, roles: string[]) {
    const config = await this.loadConfig(id, userId, roles);
    await this.requireCapability(userId, roles, config.organizationId, Capability.IntegrationSplunkUpdate);
    return this.probe(this.connectionOf(config), await this.requestOptions(config.organizationId, config.useProxy));
  }

  /** Entries are keyed `${id}:${hours}`, so a bare delete(id) would match nothing. */
  private clearDiscoveryCache(id: string): void {
    for (const key of this.discoveryCache.keys()) {
      if (key.startsWith(`${id}:`)) this.discoveryCache.delete(key);
    }
  }

  async discoverSources(id: string, userId: string, roles: string[], hours = 24, refresh = false): Promise<SplunkDiscoveredSource[]> {
    const config = await this.loadConfig(id, userId, roles);
    // Lists every index, sourcetype and host the token can see: a configuration action, not a read.
    await this.requireCapability(userId, roles, config.organizationId, Capability.IntegrationSplunkUpdate);
    const key = `${id}:${hours}`;
    const cached = this.discoveryCache.get(key);
    if (!refresh && cached && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.sources;
    try {
      const sources = await splunkDiscoverSources(this.connectionOf(config), hours, await this.requestOptions(config.organizationId, config.useProxy));
      this.discoveryCache.set(key, { at: Date.now(), sources });
      return sources;
    } catch (err) {
      throw this.toHttp(err);
    }
  }

  // ---------------------------------------------------------------------------
  // Entity mappings
  // ---------------------------------------------------------------------------

  /**
   * Mappings for a system. With environment (and workload) given, returns exactly the mappings a
   * run in that scope uses: system-level, plus that environment's, plus that workload's.
   */
  async listMappings(systemUnderTestId: string, userId: string, roles: string[], testEnvironment?: string, workload?: string) {
    await this.loadSut(systemUnderTestId, userId, roles, 'read');
    return this.mappingsInScope(systemUnderTestId, testEnvironment, workload);
  }

  /** The system's own log fields (null = unset, the connection's apply). */
  async getSystemLogFields(systemUnderTestId: string, userId: string, roles: string[]) {
    const sut = await this.loadSut(systemUnderTestId, userId, roles, 'read');
    return { levelField: sut.splunk_level_field ?? null, serviceField: sut.splunk_service_field ?? null };
  }

  /**
   * Set or clear the system's log fields. An absent key keeps the stored value. They apply to runs
   * collected afterwards; an analysed run needs a force re-fetch to be re-read with them.
   */
  async setSystemLogFields(systemUnderTestId: string, dto: SplunkSystemLogFieldsDto, userId: string, roles: string[]) {
    const sut = await this.loadSut(systemUnderTestId, userId, roles, 'write');
    const before = { ...sut };
    if (dto.levelField !== undefined) sut.splunk_level_field = dto.levelField?.trim() || null;
    if (dto.serviceField !== undefined) sut.splunk_service_field = dto.serviceField?.trim() || null;
    const saved = await withRequestEm(this.sutRepo).save(sut);
    this.auditService.logUpdate(before as unknown as OwnedResource, saved as unknown as OwnedResource, {
      organizationIdOverride: saved.organization_id,
    });
    return { levelField: saved.splunk_level_field ?? null, serviceField: saved.splunk_service_field ?? null };
  }

  async createMapping(dto: CreateSplunkEntityMappingDto, userId: string, roles: string[]): Promise<SplunkEntityMapping> {
    const sut = await this.loadSut(dto.systemUnderTestId, userId, roles, 'write');
    await this.requireSameOrgConfig(dto.splunkConfigId, sut, userId, roles);
    const scope = this.levelScope(dto.level, dto.testEnvironment, dto.workload);
    this.refuseReadAll(dto.indexName, dto.sourcetype, dto.hostPattern);

    const entity = this.mappingRepo.create({
      splunkConfigId: dto.splunkConfigId,
      systemUnderTestId: sut.id,
      level: dto.level,
      ...scope,
      indexName: dto.indexName.trim(),
      sourcetype: dto.sourcetype?.trim() || null,
      hostPattern: dto.hostPattern?.trim() || null,
      eventFilter: this.eventFilter(dto.eventFilter),
      labels: dto.labels ?? [],
      organizationId: sut.organization_id,
      teamId: sut.team_id,
      createdBy: userId,
      updatedBy: userId,
    });
    const saved = await this.saveUnique(this.mappingRepo, entity, 'This Splunk source is already mapped at that level');
    this.auditService.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    return saved;
  }

  /**
   * Edit a source in place: its level and scope, index, sourcetype, host and labels. An absent key
   * keeps the stored value; `null` or `''` clears an optional one. The connection and the system are
   * fixed. Runs already analysed keep what they collected; the next collection reads the new source.
   */
  async updateMapping(id: string, dto: UpdateSplunkEntityMappingDto, userId: string, roles: string[]): Promise<SplunkEntityMapping> {
    const entity = await withRequestEm(this.mappingRepo).findOne({ where: { id } });
    if (!entity) throw new NotFoundException('Splunk entity mapping not found');
    await this.loadSut(entity.systemUnderTestId, userId, roles, 'write', 'Splunk entity mapping not found');
    const before = { ...entity };

    if (dto.level !== undefined || dto.testEnvironment !== undefined || dto.workload !== undefined) {
      const level = dto.level ?? entity.level;
      Object.assign(entity, { level }, this.levelScope(
        level,
        dto.testEnvironment !== undefined ? dto.testEnvironment : entity.testEnvironment,
        dto.workload !== undefined ? dto.workload : entity.workload,
      ));
    }
    if (dto.indexName !== undefined) {
      if (!dto.indexName.trim()) throw new BadRequestException('A source needs an index');
      entity.indexName = dto.indexName.trim();
    }
    if (dto.sourcetype !== undefined) entity.sourcetype = dto.sourcetype?.trim() || null;
    if (dto.hostPattern !== undefined) entity.hostPattern = dto.hostPattern?.trim() || null;
    if (dto.eventFilter !== undefined) entity.eventFilter = this.eventFilter(dto.eventFilter);
    if (dto.labels !== undefined) entity.labels = dto.labels ?? [];
    this.refuseReadAll(entity.indexName, entity.sourcetype, entity.hostPattern);
    entity.updatedBy = userId;

    const saved = await this.saveUnique(this.mappingRepo, entity, 'This Splunk source is already mapped at that level');
    this.auditService.logUpdate(before as unknown as OwnedResource, saved as unknown as OwnedResource, {
      organizationIdOverride: saved.organizationId,
    });
    return saved;
  }

  /** A source's event filter, trimmed, `null` when blank; a 400 when it could escape its clause. */
  private eventFilter(value: string | null | undefined): string | null {
    const filter = value?.trim() || null;
    const problem = filter ? validateSplunkEventFilter(filter) : null;
    if (problem) throw new BadRequestException(`Event filter: ${problem}`);
    return filter;
  }

  private refuseReadAll(indexName: string, sourcetype?: string | null, hostPattern?: string | null): void {
    if (!sourcetype?.trim() && !hostPattern?.trim() && indexName.trim() === '*') {
      throw new BadRequestException('A mapping of every index with no sourcetype or host would read all of Splunk');
    }
  }

  async deleteMapping(id: string, userId: string, roles: string[]): Promise<void> {
    const mapping = await withRequestEm(this.mappingRepo).findOne({ where: { id } });
    if (!mapping) throw new NotFoundException('Splunk entity mapping not found');
    await this.loadSut(mapping.systemUnderTestId, userId, roles, 'write', 'Splunk entity mapping not found');
    await withRequestEm(this.mappingRepo).delete({ id });
    this.auditService.logDelete(mapping as unknown as OwnedResource, { organizationIdOverride: mapping.organizationId });
  }

  /** Copy mappings to another environment/workload of the SAME system, each keeping its level. */
  async copyMappings(dto: CopySplunkEntityMappingsDto, userId: string, roles: string[]) {
    let copied = 0;
    let skipped = 0;
    for (const id of dto.mappingIds) {
      const source = await withRequestEm(this.mappingRepo).findOne({ where: { id } });
      if (!source) throw new NotFoundException('Splunk entity mapping not found');
      // Authorize before any skip branch, or another tenant's id answers {skipped:1} instead of a 404.
      await this.loadSut(source.systemUnderTestId, userId, roles, 'write', 'Splunk entity mapping not found');
      if (source.level === 'sut') {
        skipped++; // already applies to every environment and workload
        continue;
      }
      const workload = source.level === 'workload' ? dto.targetWorkload ?? source.workload ?? null : null;
      // Probe instead of catching 23505: a unique violation aborts the request's RLS transaction
      // (25P02), and every later statement in this loop would then fail.
      const exists = await withRequestEm(this.mappingRepo).findOne({
        where: {
          systemUnderTestId: source.systemUnderTestId,
          splunkConfigId: source.splunkConfigId,
          testEnvironment: dto.targetEnvironment,
          workload: workload ?? IsNull(),
          indexName: source.indexName,
          sourcetype: source.sourcetype ?? IsNull(),
          hostPattern: source.hostPattern ?? IsNull(),
        },
      });
      if (exists) {
        skipped++;
        continue;
      }
      await this.createMapping(
        {
          splunkConfigId: source.splunkConfigId,
          systemUnderTestId: source.systemUnderTestId,
          level: source.level,
          testEnvironment: dto.targetEnvironment,
          workload,
          indexName: source.indexName,
          sourcetype: source.sourcetype,
          hostPattern: source.hostPattern,
          eventFilter: source.eventFilter,
          labels: source.labels,
        },
        userId,
        roles,
      );
      copied++;
    }
    return { copied, skipped };
  }

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------

  /**
   * The panel titles a profile's "Splunk — all panels" SLO can target: the starter panels, plus
   * every distinct title of a Splunk query in the caller's organizations, with the unit of its
   * most recently updated query. Titles only — the profile SLO is matched on the title per
   * workload, because a panel's id is assigned per workload.
   */
  async listPanelTitles(userId: string, roles: string[]): Promise<Array<{ panelTitle: string; metricUnit: string }>> {
    const byTitle = new Map<string, string>(STARTER_PANELS.map((p) => [p.panelTitle, 'short']));
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    if (orgIds === null || orgIds.length > 0) {
      const qb = withRequestEm(this.queryRepo)
        .createQueryBuilder('q')
        .select('DISTINCT ON (q.panel_title) q.panel_title', 'panelTitle')
        .addSelect('q.metric_unit', 'metricUnit')
        .orderBy('q.panel_title', 'ASC')
        .addOrderBy('q.updated_at', 'DESC');
      if (orgIds !== null) qb.where('q.organization_id IN (:...orgIds)', { orgIds });
      for (const row of await qb.getRawMany<{ panelTitle: string; metricUnit: string }>()) {
        byTitle.set(row.panelTitle, row.metricUnit);
      }
    }
    return [...byTitle.entries()]
      .map(([panelTitle, metricUnit]) => ({ panelTitle, metricUnit }))
      .sort((a, b) => a.panelTitle.localeCompare(b.panelTitle));
  }

  async listQueries(scope: ScopeRef, userId: string, roles: string[]): Promise<SplunkQuery[]> {
    await this.loadSut(scope.systemUnderTestId, userId, roles, 'read');
    return withRequestEm(this.queryRepo).find({
      where: { systemUnderTestId: scope.systemUnderTestId, testEnvironment: scope.testEnvironment, workload: scope.workload },
      order: { dashboardLabel: 'ASC', panelId: 'ASC' },
    });
  }

  async createQuery(dto: CreateSplunkQueryDto, userId: string, roles: string[]): Promise<SplunkQuery> {
    const sut = await this.loadSut(dto.systemUnderTestId, userId, roles, 'write');
    const config = await this.requireSameOrgConfig(dto.splunkConfigId, sut, userId, roles);
    this.checkSpl(dto.spl);
    const dashboardLabel = dto.dashboardLabel?.trim() || 'Splunk logs';
    const panelId = dto.panelId ?? (await this.nextPanelId(dto, dashboardLabel));
    const { applicationDashboardId, metricsSourceId } = await this.ensureArtificialDashboard(sut, dto, dashboardLabel, config);

    const entity = this.queryRepo.create({
      splunkConfigId: dto.splunkConfigId,
      systemUnderTestId: sut.id,
      testEnvironment: dto.testEnvironment,
      workload: dto.workload,
      dashboardLabel,
      applicationDashboardId,
      metricsSourceId,
      panelTitle: dto.panelTitle,
      panelId,
      spl: dto.spl,
      splitBy: dto.splitBy || null,
      aggregation: dto.aggregation?.trim() || 'count',
      metricUnit: dto.metricUnit || 'short',
      maxSeries: dto.maxSeries ?? 20,
      enabled: dto.enabled ?? true,
      organizationId: sut.organization_id,
      teamId: sut.team_id,
      createdBy: userId,
      updatedBy: userId,
    });
    const saved = await this.saveUnique(this.queryRepo, entity, `Panel ${panelId} already exists on "${dashboardLabel}" for this workload`);
    this.auditService.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    return saved;
  }

  /** The spec's three starter panels for a scope; an existing panel title is left alone. */
  async createStarterQueries(scope: ScopeRef & { splunkConfigId: string; levelField?: string }, userId: string, roles: string[]) {
    const existing = await this.listQueries(scope, userId, roles);
    const titles = new Set(existing.map((q) => q.panelTitle));
    const levelField = scope.levelField?.trim() || 'log_level';
    if (!/^[A-Za-z_][\w.]*$/.test(levelField)) throw new BadRequestException(`Invalid field name: ${levelField}`);
    const created: SplunkQuery[] = [];
    for (const p of STARTER_PANELS) {
      if (titles.has(p.panelTitle)) continue;
      created.push(
        await this.createQuery(
          {
            ...scope,
            panelTitle: p.panelTitle,
            spl: p.spl.replace('log_level', levelField),
            splitBy: p.splitBy === 'log_level' ? levelField : p.splitBy,
          },
          userId,
          roles,
        ),
      );
    }
    return created;
  }

  async updateQuery(id: string, dto: UpdateSplunkQueryDto, userId: string, roles: string[]): Promise<SplunkQuery> {
    const entity = await this.loadQuery(id, userId, roles);
    const before = Object.assign(new SplunkQuery(), entity);
    if (dto.spl !== undefined) {
      this.checkSpl(dto.spl);
      entity.spl = dto.spl;
    }
    if (dto.panelTitle !== undefined) entity.panelTitle = dto.panelTitle;
    if (dto.panelId !== undefined) entity.panelId = dto.panelId;
    if (dto.splitBy !== undefined) entity.splitBy = dto.splitBy || null;
    if (dto.aggregation !== undefined) entity.aggregation = dto.aggregation.trim() || 'count';
    if (dto.metricUnit !== undefined) entity.metricUnit = dto.metricUnit || 'short';
    if (dto.maxSeries !== undefined) entity.maxSeries = dto.maxSeries;
    if (dto.enabled !== undefined) entity.enabled = dto.enabled;
    entity.updatedBy = userId;
    const saved = await this.saveUnique(this.queryRepo, entity, `Panel ${entity.panelId} already exists on "${entity.dashboardLabel}" for this workload`);
    this.auditService.logUpdate(before as unknown as OwnedResource, saved as unknown as OwnedResource, {
      organizationIdOverride: saved.organizationId,
    });
    return saved;
  }

  async deleteQuery(id: string, userId: string, roles: string[]): Promise<void> {
    const entity = await this.loadQuery(id, userId, roles);
    await withRequestEm(this.queryRepo).delete({ id });
    this.auditService.logDelete(entity as unknown as OwnedResource, { organizationIdOverride: entity.organizationId });
  }

  /**
   * Run an unsaved query over the last N minutes for a scope: the series it produces, a few
   * totals, and candidate split fields. This is what the editor shows before saving.
   */
  async previewQuery(dto: PreviewSplunkQueryDto, userId: string, roles: string[]) {
    // Write, not read: a preview runs caller-chosen SPL with the organization's token, so it is
    // as privileged as saving the query.
    const sut = await this.loadSut(dto.systemUnderTestId, userId, roles, 'write');
    const config = await this.requireSameOrgConfig(dto.splunkConfigId, sut, userId, roles);
    this.checkSpl(dto.spl);
    const mappings = await this.mappingsInScope(sut.id, dto.testEnvironment, dto.workload, dto.splunkConfigId);
    const filter = scopeSplFilter(dto.spl, mappings);
    if (filter === null) {
      return { search: null, series: [], fields: [], message: 'No Splunk sources are mapped for this scope, so $entities is empty.' };
    }
    const minutes = dto.minutes ?? 60;
    const to = new Date();
    const from = new Date(to.getTime() - minutes * 60_000);
    const bucketSeconds = Math.max(5, Math.ceil((minutes * 60) / 120));
    const conn = this.connectionOf(config);
    const opts = await this.requestOptions(config.organizationId, config.useProxy);
    try {
      let stats: ExportStats | undefined;
      const [points, fields] = await Promise.all([
        splunkTimechart(conn, { filter, from, to, bucketSeconds, aggregation: dto.aggregation, splitBy: dto.splitBy, maxSeries: dto.maxSeries }, {
          ...opts,
          onSearch: (search, st, ms) => {
            stats = st;
            this.logger.debug(
              `Splunk preview search (${ms}ms, ${st.lines} lines, ${st.finalRows} final rows, ${st.previewRows} preview rows${st.usedPreview ? ', used last preview set' : ''}, columns ${st.columns.join(',')}): ${search}`,
            );
          },
        }),
        // Candidate split fields come from the mapped sources themselves, not the user's filter:
        // fields a rex/eval in the filter creates are known to whoever wrote it.
        splunkFieldSummary(conn, buildEntitiesClause(mappings) ?? filter, opts),
      ]);
      const totals = new Map<string, number>();
      for (const p of points) totals.set(p.series, (totals.get(p.series) ?? 0) + p.value);
      return {
        search: filter,
        bucketSeconds,
        series: [...totals.entries()].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total),
        points: points.length,
        fields,
        ...(points.length === 0 ? { message: explainEmptyTimechart(stats, dto.splitBy) ?? undefined } : {}),
      };
    } catch (err) {
      throw this.toHttp(err);
    }
  }

  /** The filter `$entities` expands to for a scope — used by the run page's "Open in Splunk" link. */
  async entitiesFilter(scope: ScopeRef, userId: string, roles: string[]): Promise<{ filter: string | null }> {
    await this.loadSut(scope.systemUnderTestId, userId, roles, 'read');
    const mappings = await this.mappingsInScope(scope.systemUnderTestId, scope.testEnvironment, scope.workload);
    return { filter: buildEntitiesClause(mappings) };
  }

  /**
   * Everything the test run page's Splunk card shows, in one request, none of it asked of Splunk:
   * the sources in effect for the run, each panel's series totals over the whole run (from
   * ds_metrics, as the analysis wrote them), the error rate against the chosen baseline, and the
   * pattern, sample and per-application snapshots the worker took at analysis. `configured` is false
   * when the workload has no enabled Splunk panel, so the card hides.
   */
  async runSummary(testRunId: string, userId: string, roles: string[], baseline?: string) {
    const run = await withRequestEm(this.testRunRepo).findOne({ where: { testRunId } });
    if (!run) throw new NotFoundException('Test run not found');
    // The run is reached through its system, the same authority as every other Splunk route.
    await this.loadSut(run.systemUnderTestId, userId, roles, 'read', 'Test run not found');
    return this.buildRunSummary(run, baseline);
  }

  /**
   * Each panel's Splunk Web search narrowed to one application (a value of the connection's service
   * field, or `(none)` for the events without one): the card's application tab. Asked for per tab,
   * so the summary does not carry a link per application.
   */
  async runPanelLinks(testRunId: string, service: string, userId: string, roles: string[]) {
    const run = await withRequestEm(this.testRunRepo).findOne({ where: { testRunId } });
    if (!run) throw new NotFoundException('Test run not found');
    await this.loadSut(run.systemUnderTestId, userId, roles, 'read', 'Test run not found');
    const queries = await this.enabledQueries(run);
    if (queries.length === 0) return [];
    const mappings = await this.mappingsInScope(run.systemUnderTestId, run.testEnvironment, run.workload);
    const configById = await this.configsById(queries, run.systemUnderTestId);
    const start = run.startTime ? new Date(run.startTime) : null;
    const end = run.endTime ? new Date(run.endTime) : new Date();
    return queries.map((query) => ({
      panelId: query.panelId,
      title: query.panelTitle,
      link: this.panelLink(query, configById.get(query.splunkConfigId), mappings, run.testRunId, start, end, service),
    }));
  }

  /** The workload's enabled panels of a run, in panel-id order. */
  private async enabledQueries(run: TestRun): Promise<SplunkQuery[]> {
    const scope = { systemUnderTestId: run.systemUnderTestId, testEnvironment: run.testEnvironment, workload: run.workload };
    return (await withRequestEm(this.queryRepo).find({ where: scope, order: { panelId: 'ASC' } })).filter((q) => q.enabled);
  }

  /**
   * The run's connections, each carrying the run's system's log fields where that system sets them
   * (migration 1854), so the card, its links and the level panel all read the fields the worker
   * collected with.
   */
  private async configsById(queries: SplunkQuery[], systemUnderTestId: string): Promise<Map<string, SplunkConfig>> {
    const ids = [...new Set(queries.map((q) => q.splunkConfigId))];
    const configs = await withRequestEm(this.configRepo).find({ where: ids.map((id) => ({ id })) });
    const sut = await withRequestEm(this.sutRepo).findOne({ where: { id: systemUnderTestId } });
    return new Map(configs.map((c) => [c.id, withSystemLogFields(c, sut)]));
  }

  private async buildRunSummary(run: TestRun, baselineParam?: string) {
    const queries = await this.enabledQueries(run);
    if (queries.length === 0) return { configured: false as const };

    const mappings = await this.mappingsInScope(run.systemUnderTestId, run.testEnvironment, run.workload);
    const configById = await this.configsById(queries, run.systemUnderTestId);
    const dashboardIds = [...new Set(queries.map((q) => q.applicationDashboardId).filter((id): id is string => !!id))];
    const start = run.startTime ? new Date(run.startTime) : null;
    const end = run.endTime ? new Date(run.endTime) : new Date();
    const stats = await this.fullRunSeries(run.testRunId, dashboardIds);

    const built = queries.map((query) => {
      const config = configById.get(query.splunkConfigId);
      const additive = isAdditiveAggregation(query.aggregation);
      const series = stats
        .filter((st) => st.application_dashboard_id === query.applicationDashboardId && st.panel_id === query.panelId)
        .map((st) => ({
          name: st.metric_name,
          mean: st.mean,
          peak: st.max_value,
          // A count or a sum adds up over the run: its total is the events, its mean the per-bucket value.
          total: additive && st.total !== null ? Math.round(st.total) : null,
        }))
        .sort((a, b) => (b.total ?? b.mean ?? 0) - (a.total ?? a.mean ?? 0));
      return {
        panelId: query.panelId,
        applicationDashboardId: query.applicationDashboardId ?? null,
        dashboardLabel: query.dashboardLabel,
        title: query.panelTitle,
        aggregation: query.aggregation,
        splitBy: query.splitBy,
        unit: query.metricUnit,
        // Split by the level field and counting events: the panel the error-rate figure reads.
        isLevelPanel: !!config && query.splitBy === config.levelField && query.aggregation.trim() === 'count',
        series,
        link: this.panelLink(query, config, mappings, run.testRunId, start, end),
      };
    });
    const levelPanel = built.find((p) => p.isLevelPanel && p.series.length > 0);
    const baseline = await this.resolveBaseline(run, start, baselineParam);
    const insights = await this.runInsights(run.testRunId, configById, mappings, baseline.testRunIds, start, end);
    // A level panel answers when its series carry levels. One split by a field the events lack reads
    // all (none); the per-application snapshot then decides, because it takes a missing field's level
    // from the event text. Only when neither knows a level is "0 errors" indistinguishable from "no
    // errors", so the card shows no error rate.
    const panelKnows = !!levelPanel && !levelLabelMissing(levelPanel.series);
    const levelFieldMissing = panelKnows ? false
      : levelPanel ? !serviceLevelsKnown(insights.services) : serviceLevelsMissing(insights.services);
    const errorRate = levelFieldMissing
      ? null
      : (panelKnows ? await this.errorRate(run.testRunId, levelPanel, baseline) : null) ?? errorRateFromServices(insights.services);

    const firstConfig = configById.get(queries[0]!.splunkConfigId);
    // Every mapping of the first connection at once: Splunk ORs their filters.
    const allClause = buildEntitiesClause(mappings.filter((m) => m.splunkConfigId === firstConfig?.id));
    const openInSplunk = firstConfig && start && allClause ? splunkWebSearchUrl(firstConfig, `search ${allClause}`, start, end) : null;

    return {
      configured: true as const,
      connection: firstConfig
        ? {
          id: firstConfig.id,
          label: firstConfig.label,
          levelLabel: firstConfig.levelField || 'log_level',
          serviceLabel: firstConfig.serviceField || 'service',
        }
        : null,
      levelFieldMissing,
      // What every "vs baseline" figure on the card was compared against, so the card can say so.
      baseline: { kind: baseline.kind, testRunIds: baseline.testRunIds },
      sources: mappings.map((m) => ({
        id: m.id,
        level: m.level,
        indexName: m.indexName,
        sourcetype: m.sourcetype,
        hostPattern: m.hostPattern,
        eventFilter: m.eventFilter ?? null,
        labels: m.labels,
        selector: describeMapping(m),
        exploreUrl: this.sourceLink(configById.get(m.splunkConfigId), m, start, end),
      })),
      exploreUrl: openInSplunk,
      openInSplunk,
      window: start ? { from: start.toISOString(), to: end.toISOString() } : null,
      errorRate,
      panels: built.map(({ applicationDashboardId: _a, ...p }) => p),
      ...insights,
    };
  }

  /**
   * A panel's search as a Splunk Web timechart over the run. `service` narrows it to one application;
   * `(none)` narrows it to the events that carry no service field, which the shared builder cannot
   * express as a field value, so the filter is extended with a where clause instead.
   */
  private panelLink(
    query: SplunkQuery,
    config: SplunkConfig | undefined,
    mappings: SplunkEntityMapping[],
    testRunId: string,
    start: Date | null,
    end: Date,
    service?: string,
  ): string | null {
    if (!config || !start) return null;
    const filter = scopeSplFilter(query.spl, mappings.filter((m) => m.splunkConfigId === query.splunkConfigId), testRunId);
    if (!filter) return null;
    const serviceField = config.serviceField || 'service';
    const levelField = config.levelField || 'log_level';
    const panel = {
      spl: query.spl,
      aggregation: query.aggregation,
      splitBy: query.splitBy,
      maxSeries: query.maxSeries,
      serviceField,
      levelField,
    };
    try {
      // The (none) filter below interpolates the field, so it is checked here, before it is built.
      checkField('service', serviceField);
      checkField('level', levelField);
      let search: string;
      if (service === undefined) {
        search = buildSplunkPanelSearch(panel, filter, PANEL_LINK_BUCKET_SECONDS);
      } else if (service === NO_SERVICE) {
        search = buildSplunkPanelSearch(panel, `${filter} | where isnull(${serviceField}) OR ${serviceField}=""`, PANEL_LINK_BUCKET_SECONDS);
      } else {
        search = buildSplunkPanelSearch(panel, filter, PANEL_LINK_BUCKET_SECONDS, service);
      }
      return splunkWebSearchUrl(config, search, start, end);
    } catch {
      return null;
    }
  }

  /** One mapping's events in Splunk Web over the run, or null without a connection or a run start. */
  private sourceLink(config: SplunkConfig | undefined, m: SplunkEntityMapping, start: Date | null, end: Date): string | null {
    const clause = buildEntitiesClause([m]);
    if (!config || !start || !clause) return null;
    return splunkWebSearchUrl(config, `search ${clause}`, start, end);
  }

  /**
   * One application's error lines over the run in Splunk Web. `(none)` has no link: its events are
   * those without the field, which the lines search cannot state as one value.
   */
  private serviceLink(
    config: SplunkConfig | undefined,
    service: string,
    mappings: SplunkEntityMapping[],
    start: Date | null,
    end: Date,
  ): string | null {
    if (!config || !start || service === NO_SERVICE) return null;
    const clause = buildEntitiesClause(mappings);
    if (!clause) return null;
    try {
      const search = splunkLinesSearch({
        scoped: clause,
        levelField: config.levelField || 'log_level',
        serviceField: config.serviceField || 'service',
        kind: 'error',
        application: service,
        limit: 100,
      });
      return splunkWebSearchUrl(config, search, start, end);
    } catch {
      return null;
    }
  }

  /**
   * The runs every "vs baseline" figure on the card compares against.
   *
   * - `control-group` (the picker's default when the run has one): the run's ADAPT control group. The
   *   error rate pools its statistics; patterns and applications use its newest runs.
   * - a test run id: that run, which must belong to the same workload (the picker lists only those).
   * - absent: the control group, else the workload's previous completed runs.
   */
  private async resolveBaseline(run: TestRun, start: Date | null, param?: string): Promise<SplunkBaseline> {
    if (param && param !== CONTROL_GROUP_BASELINE) {
      const pinned = await withRequestEm(this.testRunRepo).findOne({
        where: { testRunId: param, systemUnderTestId: run.systemUnderTestId, testEnvironment: run.testEnvironment, workload: run.workload },
      });
      // The same answer for a run that does not exist, one in another workload and one the caller cannot see.
      if (!pinned) throw new NotFoundException('Baseline run not found in this workload');
      return { kind: 'run', testRunIds: [pinned.testRunId], errorRateRunIds: [pinned.testRunId] };
    }
    let group: Awaited<ReturnType<typeof loadControlGroupForRun>> = null;
    try {
      group = await loadControlGroupForRun(withRequestQuery(this.dataSource), run.testRunId);
    } catch (err) {
      this.logger.warn(`Splunk baseline: control group for ${run.testRunId} unavailable: ${errMsg(err)}`);
    }
    if (group) {
      return {
        kind: 'control-group',
        testRunIds: group.testRuns.filter((id) => id !== run.testRunId).slice(-NEW_PATTERN_BASELINE_RUNS),
        errorRateRunIds: group.testRuns.filter((id) => id !== run.testRunId),
      };
    }
    if (param === CONTROL_GROUP_BASELINE || !start) return { kind: 'none', testRunIds: [], errorRateRunIds: [] };
    const previous = await withRequestEm(this.testRunRepo).find({
      where: {
        systemUnderTestId: run.systemUnderTestId,
        testEnvironment: run.testEnvironment,
        workload: run.workload,
        completed: true,
        testRunId: Not(run.testRunId),
        startTime: LessThan(start),
      },
      order: { startTime: 'DESC' },
      take: NEW_PATTERN_BASELINE_RUNS,
      select: { testRunId: true },
    });
    const ids = previous.map((r) => r.testRunId);
    return { kind: ids.length > 0 ? 'previous-runs' : 'none', testRunIds: ids, errorRateRunIds: ids };
  }

  /**
   * Error lines and their share of all lines, from the level panel (split by the level field, counted),
   * against the same ratio over the baseline runs. A ratio, so it compares across runs whose lengths
   * differ, which raw counts do not.
   */
  private async errorRate(
    testRunId: string,
    levelPanel: { panelId: number; applicationDashboardId: string | null; series: Array<{ name: string; total: number | null }> } | undefined,
    source: SplunkBaseline,
  ) {
    if (!levelPanel) return null;
    const totals = levelTotals(levelPanel.series);
    if (!totals) return null;
    const pct = totals.total > 0 ? (totals.errors / totals.total) * 100 : 0;
    let baseline: { errorRatePct: number; runs: number } | null = null;
    try {
      // Each baseline run's own ratio over its whole run, then averaged over the runs: pooling the
      // lines would let a longer or busier run weigh more.
      const dashboardId = levelPanel.applicationDashboardId;
      if (dashboardId && source.errorRateRunIds.length > 0) {
        // One bounded read per run: one span over a control group built across weeks would lock every
        // chunk between its oldest and newest run.
        const raw: FullRunSeriesRow[] = [];
        for (const id of source.errorRateRunIds) {
          raw.push(...(await this.fullRunSeries(id, [dashboardId], levelPanel.panelId)));
        }
        const ratios = [...new Set(raw.map((r) => r.test_run_id))]
          .map((id) => levelRatio(raw.filter((r) => r.test_run_id === id)))
          .filter((x): x is number => x !== null);
        if (ratios.length > 0) {
          baseline = { errorRatePct: (ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100, runs: ratios.length };
        }
      }
    } catch (err) {
      this.logger.warn(`Splunk baseline error rate for ${testRunId} unavailable: ${errMsg(err)}`);
    }
    return { totalLines: totals.total, errorLines: totals.errors, errorRatePct: pct, baseline };
  }

  /**
   * One run's Splunk panel series over its WHOLE window, from `ds_metrics`. The card shows the full
   * test run everywhere, so it does not read `ds_metric_statistics`, which leaves ramp-up and
   * ramp-down out. Bounded by the run's own window: a `ds_metrics` read with no time bound locks every
   * chunk of the hypertable.
   */
  private async fullRunSeries(runId: string, dashboardIds: string[], panelId?: number): Promise<FullRunSeriesRow[]> {
    if (dashboardIds.length === 0) return [];
    const q = withRequestQuery(this.dataSource);
    const [times] = (await q.query(`SELECT start_time, end_time FROM test_runs WHERE test_run_id = $1`, [runId])) as Array<{
      start_time: Date | null;
      end_time: Date | null;
    }>;
    // No start, no window: nothing, rather than a read that locks every chunk.
    if (!times?.start_time) return [];
    const panelClause = panelId === undefined ? '' : 'AND panel_id = $3';
    const bounds = timeBoundsSql(analysisBoundsFromRow(times, false), 'time', panelId === undefined ? 3 : 4);
    const rows = (await q.query(
      `SELECT test_run_id, application_dashboard_id, panel_id, metric_name,
              AVG(value) AS mean, MAX(value) AS max_value, SUM(value) AS total
         FROM ds_metrics
        WHERE test_run_id = $1 AND application_dashboard_id = ANY($2::uuid[]) ${panelClause} ${bounds.clause}
        GROUP BY test_run_id, application_dashboard_id, panel_id, metric_name`,
      [runId, dashboardIds, ...(panelId === undefined ? [] : [panelId]), ...bounds.params],
    )) as Array<{
      test_run_id: string;
      application_dashboard_id: string;
      panel_id: number | string;
      metric_name: string;
      mean: number | string | null;
      max_value: number | string | null;
      total: number | string | null;
    }>;
    const num = (v: number | string | null) => (v === null ? null : Number(v));
    return rows.map((r) => ({
      ...r,
      panel_id: Number(r.panel_id),
      mean: num(r.mean),
      max_value: num(r.max_value),
      total: num(r.total),
    }));
  }

  /**
   * The pattern, sample and per-application snapshots, each marked against the baseline runs' snapshots
   * of the same scope. A scope with no baseline snapshot cannot be judged, so "new" is null for it:
   * never claimed without evidence.
   */
  private async runInsights(
    testRunId: string,
    configById: Map<string, SplunkConfig>,
    mappings: SplunkEntityMapping[],
    baselineRuns: string[],
    start: Date | null,
    end: Date,
  ) {
    const patternRows = await withRequestEm(this.patternRepo).find({ where: { testRunId }, order: { count: 'DESC' }, take: 1000 });
    const sampleRows = await withRequestEm(this.sampleRepo).find({ where: { testRunId }, order: { time: 'DESC' }, take: 1000 });
    const serviceRows = await withRequestEm(this.serviceRepo).find({ where: { testRunId } });

    // Known pattern keys per scope ('' = all mapped events). An application missing from every baseline
    // run's snapshot is itself new, so all its patterns are.
    const known = new Map<string, Set<string>>();
    let baselineHasServices = false;
    const baselineServices = new Map<string, { total: number; errors: number; runs: Set<string> }>();
    if (baselineRuns.length > 0) {
      const baselinePatterns = await withRequestEm(this.patternRepo).find({
        where: { testRunId: In(baselineRuns) },
        select: { testRunId: true, service: true, patternKey: true },
      });
      for (const r of baselinePatterns) {
        const scope = r.service ?? '';
        if (scope) baselineHasServices = true;
        const set = known.get(scope) ?? new Set<string>();
        set.add(r.patternKey);
        known.set(scope, set);
      }
      const baselineRows = await withRequestEm(this.serviceRepo).find({ where: { testRunId: In(baselineRuns) } });
      for (const r of baselineRows) {
        baselineHasServices = true;
        const b = baselineServices.get(r.service) ?? { total: 0, errors: 0, runs: new Set<string>() };
        b.total += Number(r.totalLines);
        b.errors += Number(r.errorLines);
        b.runs.add(r.testRunId);
        baselineServices.set(r.service, b);
      }
    }
    const isNewIn = (scope: string, key: string): boolean | null => {
      if (scope === '') return known.has('') ? !known.get('')!.has(key) : null;
      if (!baselineHasServices) return null;
      return !(known.get(scope)?.has(key) ?? false);
    };

    const patterns = patternRows.map((r) => ({
      pattern: r.pattern,
      level: r.level ?? null,
      count: Number(r.count),
      firstSeen: r.firstSeen ? new Date(r.firstSeen).toISOString() : null,
      lastSeen: r.lastSeen ? new Date(r.lastSeen).toISOString() : null,
      source: r.source,
      service: r.service ?? null,
      isNew: isNewIn(r.service ?? '', r.patternKey),
      // A pattern is a shape, not a field value, so Splunk has no search that selects its events.
      exploreUrl: null as string | null,
    }));
    const newOf = (scope: string | null): number | null => {
      const judged = scope === null ? known.has('') : baselineHasServices;
      const ps = patterns.filter((p) => p.service === scope);
      if (!judged || ps.some((p) => p.isNew === null)) return null;
      return ps.filter((p) => p.isNew).length;
    };

    type ServiceAgg = { total: number; errors: number; warns: number; levels: Array<Record<string, number> | null>; configId: string | null };
    const byService = new Map<string, ServiceAgg>();
    for (const r of serviceRows) {
      const a = byService.get(r.service) ?? { total: 0, errors: 0, warns: 0, levels: [], configId: r.splunkConfigId ?? null };
      a.total += Number(r.totalLines);
      a.errors += Number(r.errorLines);
      a.warns += Number(r.warnLines);
      a.levels.push(r.levelLines ?? null);
      byService.set(r.service, a);
    }
    const services = [...byService.entries()]
      .map(([service, s]) => {
        const b = baselineServices.get(service);
        const configId = s.configId;
        return {
          service,
          totalLines: s.total,
          errorLines: s.errors,
          warnLines: s.warns,
          /** Lines per level, summed over the connections. */
          levels: mergeLevelLines(s.levels),
          errorRatePct: s.total > 0 ? (s.errors / s.total) * 100 : 0,
          baseline: b && b.total > 0 ? { errorRatePct: (b.errors / b.total) * 100, runs: b.runs.size } : null,
          /** Absent from every baseline run's snapshot; null when the baseline has no per-application snapshot. */
          isNew: baselineHasServices ? !b : null,
          newPatterns: newOf(service),
          exploreUrl: this.serviceLink(
            configId ? configById.get(configId) : undefined,
            service,
            mappings.filter((m) => m.splunkConfigId === configId),
            start,
            end,
          ),
        };
      })
      .sort((a, b) => b.errorLines - a.errorLines || b.totalLines - a.totalLines || a.service.localeCompare(b.service));

    const overall = patterns.filter((p) => p.service === null);
    return {
      patterns,
      patternsSource: (overall[0] ?? patterns[0])?.source ?? null,
      newPatterns: newOf(null),
      baselineRunCount: known.size === 0 && baselineServices.size === 0 ? 0 : baselineRuns.length,
      samples: sampleRows.map((r) => ({
        time: new Date(r.time).toISOString(),
        level: r.level ?? null,
        line: r.line,
        labels: r.labels ?? {},
        service: r.service ?? null,
      })),
      services,
    };
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private async mappingsInScope(systemUnderTestId: string, testEnvironment?: string, workload?: string, splunkConfigId?: string) {
    const qb = withRequestEm(this.mappingRepo)
      .createQueryBuilder('m')
      .where('m.system_under_test_id = :systemUnderTestId', { systemUnderTestId })
      .orderBy('m.index_name', 'ASC');
    if (splunkConfigId) qb.andWhere('m.splunk_config_id = :splunkConfigId', { splunkConfigId });
    if (testEnvironment !== undefined) {
      qb.andWhere(
        `(m.level = 'sut'
          OR (m.level = 'environment' AND m.test_environment = :testEnvironment)
          OR (m.level = 'workload' AND m.test_environment = :testEnvironment AND m.workload = :workload))`,
        { testEnvironment, workload: workload ?? '' },
      );
    }
    return qb.getMany();
  }

  private levelScope(level: string, testEnvironment?: string | null, workload?: string | null) {
    const env = testEnvironment?.trim() || null;
    const wl = workload?.trim() || null;
    if (level === 'sut') return { testEnvironment: null, workload: null };
    if (!env) throw new BadRequestException(`A ${level}-level mapping needs a test environment`);
    if (level === 'environment') return { testEnvironment: env, workload: null };
    if (!wl) throw new BadRequestException('A workload-level mapping needs a workload');
    return { testEnvironment: env, workload: wl };
  }

  private async nextPanelId(scope: ScopeRef, dashboardLabel: string): Promise<number> {
    const row = await withRequestEm(this.queryRepo)
      .createQueryBuilder('q')
      .select('COALESCE(MAX(q.panel_id), 0)', 'max')
      .where('q.system_under_test_id = :s AND q.test_environment = :e AND q.workload = :w AND q.dashboard_label = :d', {
        s: scope.systemUnderTestId,
        e: scope.testEnvironment,
        w: scope.workload,
        d: dashboardLabel,
      })
      .getRawOne<{ max: string | number }>();
    return Number(row?.max ?? 0) + 1;
  }

  /**
   * The rows a Splunk panel's ds_metrics hang off, like a Dynatrace query's: a synthetic
   * grafana_dashboards row (grafana_json NULL — that, never the grafana_id, is what marks it
   * artificial), an application_dashboards row with grafana_instance_id NULL (root CLAUDE.md #41),
   * and a metrics_sources row with source_type 'splunk'.
   *
   * The application dashboard id is deterministic over (system, environment, workload, label), and
   * `ON CONFLICT (id)` is its only dedupe — never pass a random id here (CLAUDE.md, "An artificial
   * Dynatrace dashboard is per-workload"). The Grafana instance the synthetic row needs is taken
   * from the SYSTEM's organization, not the first row of the table (CLAUDE.md #60).
   */
  private async ensureArtificialDashboard(
    sut: SystemUnderTest,
    scope: ScopeRef,
    dashboardLabel: string,
    config: SplunkConfig,
  ): Promise<{ applicationDashboardId: string; metricsSourceId: string }> {
    const em = withRequestQuery(this.dataSource);
    const applicationDashboardId = generateDeterministicUuid(
      `${scope.systemUnderTestId}-${scope.testEnvironment}-${scope.workload}-splunk-${dashboardLabel}`,
    );
    const slug = dashboardLabel.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    // A label with no [a-z0-9] characters would give every such label the uid `splunk-`.
    const dashboardUid = `splunk-${slug || applicationDashboardId.slice(0, 8)}`;

    const existing = await em.query<Array<{ id: string }>>('SELECT id FROM application_dashboards WHERE id = $1', [applicationDashboardId]);
    if (existing.length === 0) {
      const instances = await em.query<Array<{ id: string }>>(
        'SELECT id FROM grafana_instances WHERE organization_id = $1 ORDER BY created_at, id LIMIT 1',
        [sut.organization_id],
      );
      const grafanaInstanceId = instances[0]?.id;
      if (!grafanaInstanceId) {
        // ponytail: grafana_dashboards.grafana_instance_id is NOT NULL, the same limit Dynatrace has.
        // Lifting it means making that column nullable for artificial rows.
        throw new BadRequestException('Add a Grafana connection to this organization first: Splunk panels are stored on a placeholder dashboard that needs one');
      }
      const gd = await em.query<Array<{ id: string }>>(
        'SELECT id FROM grafana_dashboards WHERE uid = $1 AND grafana_instance_id = $2',
        [dashboardUid, grafanaInstanceId],
      );
      let grafanaDashboardId = gd[0]?.id;
      if (!grafanaDashboardId) {
        const inserted = await em.query<Array<{ id: string }>>(
          `INSERT INTO grafana_dashboards (grafana_instance_id, grafana_id, uid, name, panels, organization_id)
           VALUES ($1, $2, $3, $4, '[]', $5) RETURNING id`,
          [grafanaInstanceId, 700000 + Math.floor(Math.random() * 100000), dashboardUid, dashboardLabel, sut.organization_id],
        );
        grafanaDashboardId = inserted[0]!.id;
      }
      await em.query(
        `INSERT INTO application_dashboards (
           id, system_under_test_id, test_environment, grafana_dashboard_id,
           dashboard_name, dashboard_uid, dashboard_label, organization_id, team_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO NOTHING`,
        [applicationDashboardId, sut.id, scope.testEnvironment, grafanaDashboardId, dashboardLabel, dashboardUid, dashboardLabel, sut.organization_id, sut.team_id ?? null],
      );
    }

    const conflictPaths = ['systemUnderTestId', 'testEnvironment', 'sourceType', 'externalRef', 'displayName', 'displayLabel'];
    await withRequestEm(this.metricsSourceRepo).upsert(
      {
        systemUnderTestId: sut.id,
        testEnvironment: scope.testEnvironment,
        workload: scope.workload,
        sourceType: 'splunk',
        sourceConfigId: config.id,
        externalRef: config.id,
        displayName: config.label,
        displayLabel: scope.workload,
        organizationId: sut.organization_id,
      },
      { conflictPaths, skipUpdateIfNoValuesChanged: true },
    );
    const source = await withRequestEm(this.metricsSourceRepo).findOneOrFail({
      where: { systemUnderTestId: sut.id, testEnvironment: scope.testEnvironment, sourceType: 'splunk', externalRef: config.id, displayLabel: scope.workload },
    });
    return { applicationDashboardId, metricsSourceId: source.id };
  }

  private checkSpl(spl: string): void {
    if (/\|\s*timechart\b/i.test(spl)) {
      throw new BadRequestException('Leave out "| timechart": Perfana adds it with the run window and bucket size');
    }
    // Time modifiers are refused here, at save and preview, and not at send: see validateSplFilter.
    const problem = validateSplFilter(spl, { timeModifiers: true });
    if (problem) throw new BadRequestException(problem);
    // $entities is what bounds a query to the sources mapped for the system; without it a query
    // could read anything the organization's token can.
    if (!/\$entities\b/.test(spl)) {
      throw new BadRequestException('A Splunk query must use $entities, so it only reads the sources mapped for this system');
    }
  }

  private checkHost(host: string): string {
    const validation = validateExternalUrl(host);
    if (!validation.isValid) throw new BadRequestException(`Invalid Splunk URL: ${validation.error}`);
    const url = validation.url!;
    if (url.port === '8000') {
      throw new BadRequestException('Port 8000 is Splunk Web. Perfana needs the management port, usually 8089.');
    }
    return host.replace(/\/+$/, '');
  }

  private requireCredentials(c: SplunkConfig): void {
    if (!c.apiToken && !(c.username && c.password)) {
      throw new BadRequestException('A Splunk connection needs a token, or a username and password');
    }
  }

  private async probe(conn: SplunkConnection, opts: SplunkRequestOptions) {
    try {
      const info = await splunkServerInfo(conn, opts);
      return { success: true, message: `Connected to ${info.serverName ?? 'Splunk'}${info.version ? ` ${info.version}` : ''}` };
    } catch (err) {
      this.logger.warn(
        `Splunk connection test to ${hostForLog(conn.host)} failed: ${errMsg(err)}${err instanceof SplunkError && err.detail ? ` | cause: ${err.detail}` : ''}`,
      );
      const hint = err instanceof SplunkError && err.status === undefined && /splunkcloud\.com|cloud\.splunk\.com/i.test(conn.host)
        ? ' On Splunk Cloud, port 8089 is opened through a support case and the search-api IP allow list is closed by default.'
        : '';
      return { success: false, message: `${errMsg(err)}${hint}` };
    }
  }

  private connectionOf(c: SplunkConfig): SplunkConnection {
    return { host: c.host, apiToken: c.apiToken, username: c.username, password: c.password, splunkApp: c.splunkApp, label: c.label };
  }

  private async requestOptions(organizationId: string, useProxy: boolean): Promise<SplunkRequestOptions> {
    const agents = await this.proxyResolver.resolve(organizationId, useProxy);
    return agents ? { dispatcher: agents.dispatcher } : {};
  }

  private toHttp(err: unknown): Error {
    if (err instanceof SplunkError) {
      this.logger.warn(`Splunk request failed: ${err.message}${err.detail ? ` | cause: ${err.detail}` : ''}`);
      return new BadRequestException(`Splunk: ${err.message}`);
    }
    return err as Error;
  }

  private mask(c: SplunkConfig): MaskedSplunkConfig {
    return { ...c, apiToken: c.apiToken ? MASK : null, password: c.password ? MASK : null };
  }

  private async loadConfig(id: string, userId: string, roles: string[]): Promise<SplunkConfig> {
    const config = await withRequestEm(this.configRepo).findOne({ where: { id } });
    if (!config) throw new NotFoundException('Splunk connection not found');
    const access = await this.authzService.canAccessResource(userId, roles, {
      organization_id: config.organizationId,
      created_by: '',
    } as OwnedResource);
    if (!access.allowed) throw new NotFoundException('Splunk connection not found');
    return config;
  }

  private async requireSameOrgConfig(configId: string, sut: SystemUnderTest, userId: string, roles: string[]): Promise<SplunkConfig> {
    const config = await this.loadConfig(configId, userId, roles);
    if (config.organizationId !== sut.organization_id) {
      throw new BadRequestException('That Splunk connection belongs to another organization than this system');
    }
    return config;
  }

  private async loadSut(id: string, userId: string, roles: string[], mode: 'read' | 'write', notFound = 'System under test not found') {
    const sut = await withRequestEm(this.sutRepo).findOne({ where: { id, deletion_status: IsNull() } });
    if (!sut) throw new NotFoundException(notFound);
    const resource = sut as unknown as OwnedResource;
    const allowed = mode === 'read'
      ? (await this.authzService.canAccessResource(userId, roles, resource)).allowed
      : (await this.authzService.canModifyResource(userId, roles, resource)).allowed;
    if (!allowed) {
      // A system you can read but not change is a 403; one you cannot see is a 404.
      if (mode === 'write' && (await this.authzService.canAccessResource(userId, roles, resource)).allowed) {
        throw new ForbiddenException('You cannot change this system');
      }
      throw new NotFoundException(notFound);
    }
    return sut;
  }

  private async loadQuery(id: string, userId: string, roles: string[]): Promise<SplunkQuery> {
    const query = await withRequestEm(this.queryRepo).findOne({ where: { id } });
    if (!query) throw new NotFoundException('Splunk query not found');
    await this.loadSut(query.systemUnderTestId, userId, roles, 'write', 'Splunk query not found');
    return query;
  }

  private async requireCapability(userId: string, roles: string[], organizationId: string, capability: string): Promise<void> {
    const caps = await this.authzService.getCapabilities(userId, roles, organizationId);
    if (!caps.includes(capability as (typeof caps)[number])) {
      throw new ForbiddenException('You do not have permission to manage Splunk connections in this organization');
    }
  }

  /** A unique violation is a 409 the user can act on, not a 500. No work follows it, so no SAVEPOINT. */
  // audit-skip: helper; every caller (createMapping, createQuery, updateQuery) audits the saved row itself
  private async saveUnique<T extends object>(repo: Repository<T>, entity: T, conflictMessage: string): Promise<T> {
    try {
      return await withRequestEm(repo).save(entity);
    } catch (err) {
      if (err && typeof err === 'object' && (err as { code?: string }).code === '23505') {
        throw new ConflictException(conflictMessage);
      }
      throw err;
    }
  }
}
