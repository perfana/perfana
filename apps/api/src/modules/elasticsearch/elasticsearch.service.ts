import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import { OwnedResource } from '@perfana/shared';
import {
  andQuery,
  buildFilterQuery,
  buildPanelLucene,
  detectEsLevelField,
  esExploreUrl,
  esFields,
  esFieldValues,
  esPanelPoints,
  esSeriesBase,
  esTestConnection,
  errorLinesQuery,
  fieldFilter,
  grafanaEsDatasources,
  hostForLog,
  isErrorLevel,
  mergedFilter,
  patternFilter,
  EsConnection,
  EsError,
  EsMatcher,
  EsRequestOptions,
  type EsLevelSource,
  type EsMappingLike,
  NO_LABEL_VALUE,
  normalizeLevel,
  parseAggregation,
  selectMappings,
  validateEsQuery,
  validateMatchers,
} from '@perfana/shared/services/elasticsearch/client';
import { ELASTICSEARCH_STARTER_PANEL_TITLES } from '@perfana/shared/constants';
import {
  GrafanaInstance,
  ElasticsearchConfig,
  ElasticsearchMapping,
  ElasticsearchQuery,
  MetricsSource,
  SystemUnderTest,
  TestRun,
} from '../../entities';
import { withRequestEm, withRequestQuery } from '../../common/db/request-em';
import { generateDeterministicUuid } from '../../utils/uuid-generator';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { Capability } from '../../constants/capabilities.constants';
import { AuditService } from '../audit/audit.service';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import { loadControlGroupForRun } from '../metrics/control-group-baseline';
import { analysisBoundsFromRow, timeBoundsSql } from '@perfana/shared/database/run-window';
import { CONTROL_GROUP_BASELINE } from '@perfana/shared/types';
import {
  CopyElasticsearchMappingsDto,
  CreateElasticsearchConfigDto,
  CreateElasticsearchQueryDto,
  CreateElasticsearchMappingDto,
  PreviewElasticsearchQueryDto,
  StarterElasticsearchQueriesDto,
  TestElasticsearchConnectionDto,
  UpdateElasticsearchConfigDto,
  UpdateElasticsearchQueryDto,
} from './dto/elasticsearch.dto';

const LABELS_TTL_MS = 10 * 60 * 1000;
/** Label lookups kept at most: the key carries caller-chosen labels and matchers. */
const LABELS_CACHE_MAX = 500;
/** Error lines over all lines from a level panel's lines per level; null with no lines. */
function levelRatio(rows: Array<{ metric_name: string | null; total: number | null }>): number | null {
  let all = 0;
  let err = 0;
  for (const r of rows) {
    if (r.total === null || r.metric_name === null) continue;
    all += r.total;
    if (isErrorLevel(esSeriesBase(r.metric_name))) err += r.total;
  }
  return all > 0 ? err / all : null;
}

/** Per-connection `level_lines` of one application, added up; null when no row carries them. */
export function mergeLevelLines(rows: Array<Record<string, number> | null> | null | undefined): Record<string, number> | null {
  const present = (rows ?? []).filter((r): r is Record<string, number> => !!r && typeof r === 'object');
  if (present.length === 0) return null;
  const out: Record<string, number> = {};
  for (const r of present) for (const [k, v] of Object.entries(r)) if (Number.isFinite(Number(v))) out[k] = (out[k] ?? 0) + Number(v);
  return out;
}

/** What the Elasticsearch card's "vs baseline" figures compare against; see ElasticsearchService.resolveBaseline. */
interface EsBaseline {
  kind: 'control-group' | 'run' | 'previous-runs' | 'none';
  /** The runs whose snapshots patterns and applications are compared with. */
  testRunIds: string[];
  /** The runs the error rate is compared with: the whole control group, else `testRunIds`. */
  errorRateRunIds: string[];
}

/** How many baseline runs' pattern snapshots decide whether a pattern is new. */
const NEW_PATTERN_BASELINE_RUNS = 5;

/**
 * The starter panels, created per scope by POST /elasticsearch/queries/starter. `{level}` and
 * `{service}` are replaced with the connection's level field and the chosen service field,
 * `{errors}` with the Lucene clause matching the error levels on the level field in every casing
 * (`errorLinesQuery`, the set the card's error rate counts). Elasticsearch has no line size, so the
 * log volume panel counts documents where Loki's sums bytes.
 */
export const STARTER_PANELS = [
  { panelTitle: ELASTICSEARCH_STARTER_PANEL_TITLES[0], query: '$entities', splitBy: '{level}', aggregation: 'count' },
  { panelTitle: ELASTICSEARCH_STARTER_PANEL_TITLES[1], query: '$entities {errors}', splitBy: '{service}', aggregation: 'count' },
  { panelTitle: ELASTICSEARCH_STARTER_PANEL_TITLES[2], query: '$entities', splitBy: '{service}', aggregation: 'count' },
  { panelTitle: ELASTICSEARCH_STARTER_PANEL_TITLES[3], query: '$entities', splitBy: '{service}', aggregation: 'error_rate', metricUnit: 'percent' },
] as const;

/** `-` and `@` escaped, as the shared client writes a field into Lucene. */
const luceneField = (field: string): string => field.replace(/([-@])/g, '\\$1');

/** Documents of one application: `field:"x"`, or the documents without the field for `(none)`. */
export function serviceClause(field: string, service: string): string {
  return service === NO_LABEL_VALUE ? `NOT ${luceneField(field)}:*` : fieldFilter(field, service);
}

export interface ScopeRef {
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
}

const errMsg = (err: unknown): string =>
  err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Unknown error';

/** The connection test's sentence about the level: found as configured, found in another field (and what to set), or nowhere. */
export function describeLevelProbe(configured: string, found: EsLevelSource | null): string {
  if (!found) return `No log level found in the field "${configured}" nor in the usual level fields: error rates will read 0 until the documents carry one in a keyword field.`;
  const share = found.coverage < 0.95 ? `, on ${Math.round(found.coverage * 100)}% of documents` : '';
  if (found.field === configured) return `Levels found in "${found.field}": ${found.levels.join(', ')}${share}.`;
  return `"${configured}" carries no level on most of these documents, but "${found.field}" does (${found.levels.join(', ')}${share}): set the level field to "${found.field}".`;
}

/**
 * A level panel whose every series is `(none)`: the split label is on none of the run's lines, so
 * the panel cannot tell an error from anything else and its "0 errors" means nothing.
 */
export function levelLabelMissing(series: Array<{ name: string }>): boolean {
  return series.length > 0 && series.every((s) => esSeriesBase(s.name) === NO_LABEL_VALUE);
}

/** `{ totalLines, errorLines }` from a level panel's series totals. */
export function levelTotals(series: Array<{ name: string; total: number | null }>): { total: number; errors: number } | null {
  let total = 0;
  let errors = 0;
  let any = false;
  for (const s of series) {
    if (s.total === null) continue;
    any = true;
    total += s.total;
    if (isErrorLevel(esSeriesBase(s.name))) errors += s.total;
  }
  return any ? { total, errors } : null;
}

/**
 * The run's error rate from the per-application snapshot, for a workload with no level panel. The
 * baseline is pooled over the applications that have one, which is all of them once the baseline
 * runs were snapshotted with this version.
 */
export function errorRateFromServices(
  services: Array<{ totalLines: number; errorLines: number; baseline: { errorRatePct: number; runs: number } | null }>,
) {
  const total = services.reduce((n, s) => n + s.totalLines, 0);
  if (total === 0) return null;
  const errors = services.reduce((n, s) => n + s.errorLines, 0);
  const withBaseline = services.filter((s) => s.baseline);
  const bTotal = withBaseline.reduce((n, s) => n + s.totalLines, 0);
  // Weight each application's baseline ratio by its lines in this run: the pooled ratio the baseline
  // would show at this run's mix of applications.
  const bErrors = withBaseline.reduce((n, s) => n + (s.baseline!.errorRatePct / 100) * s.totalLines, 0);
  return {
    totalLines: total,
    errorLines: errors,
    errorRatePct: (errors / total) * 100,
    baseline: bTotal > 0 ? { errorRatePct: (bErrors / bTotal) * 100, runs: Math.max(...withBaseline.map((s) => s.baseline!.runs)) } : null,
  };
}

/**
 * Elasticsearch connections, mappings and panels, the twin of LokiService.
 * Spec: docs/reference/Features/Elasticsearch Log Metrics (spec).md.
 *
 * Authorization is Loki's: connections are org-owned (integration:elasticsearch:* capabilities) and must
 * sit in the same organization as the Grafana instance they query through; mappings and panels
 * belong to a system and inherit its organization, and the connection they use must be in that
 * same organization, so one tenant can never point its system at another tenant's Grafana
 * credentials. Every resource outside the caller's organizations is a 404, never a 403.
 */
@Injectable()
export class ElasticsearchService {
  private readonly logger = new Logger(ElasticsearchService.name);
  // ponytail: per-process cache, like Loki's label cache; fields are cheap to re-read.
  private readonly labelCache = new Map<string, { at: number; values: string[] }>();

  constructor(
    @InjectRepository(ElasticsearchConfig) private readonly configRepo: Repository<ElasticsearchConfig>,
    @InjectRepository(ElasticsearchMapping) private readonly mappingRepo: Repository<ElasticsearchMapping>,
    @InjectRepository(ElasticsearchQuery) private readonly queryRepo: Repository<ElasticsearchQuery>,
    @InjectRepository(GrafanaInstance) private readonly grafanaRepo: Repository<GrafanaInstance>,
    @InjectRepository(SystemUnderTest) private readonly sutRepo: Repository<SystemUnderTest>,
    @InjectRepository(MetricsSource) private readonly metricsSourceRepo: Repository<MetricsSource>,
    @InjectRepository(TestRun) private readonly testRunRepo: Repository<TestRun>,
    private readonly dataSource: DataSource,
    private readonly authzService: AuthorizationService,
    private readonly auditService: AuditService,
    private readonly proxyResolver: ProxyResolverService,
  ) {}

  // ---------------------------------------------------------------------------
  // Connections
  // ---------------------------------------------------------------------------

  async listConfigs(userId: string, roles: string[]) {
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    if (orgIds !== null && orgIds.length === 0) return [];
    const qb = withRequestEm(this.configRepo).createQueryBuilder('c').leftJoinAndSelect('c.grafanaInstance', 'g').orderBy('c.label', 'ASC');
    if (orgIds !== null) qb.where('c.organization_id IN (:...orgIds)', { orgIds });
    return (await qb.getMany()).map((c) => this.present(c));
  }

  async getConfig(id: string, userId: string, roles: string[]) {
    return this.present(await this.loadConfig(id, userId, roles));
  }

  /** Elasticsearch datasources on a Grafana instance, for the connection dialog. */
  async listDatasources(grafanaInstanceId: string, userId: string, roles: string[]) {
    const instance = await this.loadGrafanaInstance(grafanaInstanceId, userId, roles);
    await this.requireCapability(userId, roles, instance.organizationId, Capability.IntegrationElasticsearchCreate);
    try {
      return await grafanaEsDatasources(this.grafanaConnection(instance), await this.requestOptions(instance));
    } catch (err) {
      throw this.toHttp(err);
    }
  }

  async createConfig(dto: CreateElasticsearchConfigDto, userId: string, roles: string[]) {
    const instance = await this.loadGrafanaInstance(dto.grafanaInstanceId, userId, roles);
    // The organization is the Grafana instance's: a connection may only use its own tenant's credentials.
    await this.requireCapability(userId, roles, instance.organizationId, Capability.IntegrationElasticsearchCreate);
    const entity = this.configRepo.create({
      label: dto.label.trim(),
      grafanaInstanceId: instance.id,
      datasourceUid: dto.datasourceUid.trim(),
      datasourceName: dto.datasourceName?.trim() || null,
      levelField: dto.levelField?.trim() || 'level',
      serviceField: dto.serviceField?.trim() || 'service',
      messageField: dto.messageField?.trim() || 'message',
      timeField: dto.timeField?.trim() || '@timestamp',
      maxConcurrentQueries: dto.maxConcurrentQueries ?? 2,
      organizationId: instance.organizationId,
      createdBy: userId,
      updatedBy: userId,
    });
    const saved = await this.saveUnique(this.configRepo, entity, 'That Elasticsearch datasource is already connected for this Grafana instance');
    this.auditService.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    saved.grafanaInstance = instance;
    return this.present(saved);
  }

  async updateConfig(id: string, dto: UpdateElasticsearchConfigDto, userId: string, roles: string[]) {
    const entity = await this.loadConfig(id, userId, roles);
    await this.requireCapability(userId, roles, entity.organizationId, Capability.IntegrationElasticsearchUpdate);
    const before = Object.assign(new ElasticsearchConfig(), entity);
    if (dto.label !== undefined) entity.label = dto.label.trim();
    if (dto.datasourceUid !== undefined) entity.datasourceUid = dto.datasourceUid.trim();
    if (dto.datasourceName !== undefined) entity.datasourceName = dto.datasourceName?.trim() || null;
    if (dto.levelField !== undefined) entity.levelField = dto.levelField.trim() || 'level';
    if (dto.serviceField !== undefined) entity.serviceField = dto.serviceField.trim() || 'service';
    if (dto.messageField !== undefined) entity.messageField = dto.messageField.trim() || 'message';
    if (dto.timeField !== undefined) entity.timeField = dto.timeField.trim() || '@timestamp';
    if (dto.maxConcurrentQueries !== undefined) entity.maxConcurrentQueries = dto.maxConcurrentQueries;
    entity.updatedBy = userId;
    const instance = entity.grafanaInstance;
    delete entity.grafanaInstance;
    const saved = await this.saveUnique(this.configRepo, entity, 'That Elasticsearch datasource is already connected for this Grafana instance');
    this.clearLabelCache(id);
    this.auditService.logUpdate(before as unknown as OwnedResource, saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    saved.grafanaInstance = instance;
    return this.present(saved);
  }

  /** Cascades to the connection's mappings and panels (FK ON DELETE CASCADE). */
  async deleteConfig(id: string, userId: string, roles: string[]): Promise<void> {
    const entity = await this.loadConfig(id, userId, roles);
    await this.requireCapability(userId, roles, entity.organizationId, Capability.IntegrationElasticsearchDelete);
    await withRequestEm(this.configRepo).delete({ id });
    this.clearLabelCache(id);
    this.auditService.logDelete(entity as unknown as OwnedResource, { organizationIdOverride: entity.organizationId });
  }

  async testConnection(dto: TestElasticsearchConnectionDto, userId: string, roles: string[]) {
    const instance = await this.loadGrafanaInstance(dto.grafanaInstanceId, userId, roles);
    await this.requireCapability(userId, roles, instance.organizationId, Capability.IntegrationElasticsearchCreate);
    return this.probe({ ...this.grafanaConnection(instance), datasourceUid: dto.datasourceUid, timeField: dto.timeField?.trim() || '@timestamp' },
      await this.requestOptions(instance), { levelField: dto.levelField?.trim() || 'level', serviceField: dto.serviceField?.trim() || 'service' });
  }

  async testSavedConnection(id: string, userId: string, roles: string[]) {
    const config = await this.loadConfig(id, userId, roles);
    await this.requireCapability(userId, roles, config.organizationId, Capability.IntegrationElasticsearchUpdate);
    const instance = config.grafanaInstance!;
    return this.probe(this.connectionOf(config, instance), await this.requestOptions(instance), {
      levelField: config.levelField || 'level', serviceField: config.serviceField || 'service',
    });
  }

  /** Field names, for the mapping editor. Lists what the token can see: a configuration action. */
  async listFields(id: string, userId: string, roles: string[], hours = 24, refresh = false): Promise<string[]> {
    const config = await this.loadConfig(id, userId, roles);
    await this.requireCapability(userId, roles, config.organizationId, Capability.IntegrationElasticsearchUpdate);
    return this.cached(`${id}:fields:${hours}`, refresh, async () => {
      const to = new Date();
      return esFields(this.connectionOf(config, config.grafanaInstance!), new Date(to.getTime() - hours * 3600_000), to, undefined,
        await this.requestOptions(config.grafanaInstance!));
    });
  }

  /** Values of one keyword field, optionally narrowed by matchers already chosen. */
  async listFieldValues(id: string, field: string, userId: string, roles: string[], hours = 24, matchers?: EsMatcher[]): Promise<string[]> {
    const config = await this.loadConfig(id, userId, roles);
    await this.requireCapability(userId, roles, config.organizationId, Capability.IntegrationElasticsearchUpdate);
    let filter: string | undefined;
    if (matchers && matchers.length > 0) {
      const problem = validateMatchers(matchers);
      if (problem) throw new BadRequestException(problem);
      filter = buildFilterQuery(matchers);
    }
    return this.cached(`${id}:values:${field}:${hours}:${filter ?? ''}`, false, async () => {
      const to = new Date();
      return esFieldValues(this.connectionOf(config, config.grafanaInstance!), field, new Date(to.getTime() - hours * 3600_000), to, filter,
        await this.requestOptions(config.grafanaInstance!));
    });
  }

  // ---------------------------------------------------------------------------
  // Mappings
  // ---------------------------------------------------------------------------

  async listMappings(systemUnderTestId: string, userId: string, roles: string[], testEnvironment?: string, workload?: string) {
    await this.loadSut(systemUnderTestId, userId, roles, 'read');
    return this.mappingsInScope(systemUnderTestId, testEnvironment, workload);
  }

  async createMapping(dto: CreateElasticsearchMappingDto, userId: string, roles: string[]): Promise<ElasticsearchMapping> {
    const sut = await this.loadSut(dto.systemUnderTestId, userId, roles, 'write');
    await this.requireSameOrgConfig(dto.elasticsearchConfigId, sut, userId, roles);
    const matchers: EsMatcher[] = dto.matchers.map((m) => ({ field: m.field.trim(), op: m.op, value: m.value }));
    const problem = validateMatchers(matchers);
    if (problem) throw new BadRequestException(problem);
    const scope = this.levelScope(dto.level, dto.testEnvironment, dto.workload);
    const entity = this.mappingRepo.create({
      elasticsearchConfigId: dto.elasticsearchConfigId,
      systemUnderTestId: sut.id,
      level: dto.level,
      ...scope,
      matchers,
      filter: buildFilterQuery(matchers),
      labels: dto.labels ?? [],
      organizationId: sut.organization_id,
      teamId: sut.team_id,
      createdBy: userId,
      updatedBy: userId,
    });
    const saved = await this.saveUnique(this.mappingRepo, entity, 'These documents are already mapped at that level');
    this.auditService.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    return saved;
  }

  async deleteMapping(id: string, userId: string, roles: string[]): Promise<void> {
    const mapping = await withRequestEm(this.mappingRepo).findOne({ where: { id } });
    if (!mapping) throw new NotFoundException('Elasticsearch mapping not found');
    await this.loadSut(mapping.systemUnderTestId, userId, roles, 'write', 'Elasticsearch mapping not found');
    await withRequestEm(this.mappingRepo).delete({ id });
    this.auditService.logDelete(mapping as unknown as OwnedResource, { organizationIdOverride: mapping.organizationId });
  }

  /** Copy mappings to another environment/workload of the SAME system, each keeping its level. */
  async copyMappings(dto: CopyElasticsearchMappingsDto, userId: string, roles: string[]) {
    let copied = 0;
    let skipped = 0;
    for (const id of dto.mappingIds) {
      const source = await withRequestEm(this.mappingRepo).findOne({ where: { id } });
      if (!source) throw new NotFoundException('Elasticsearch mapping not found');
      // Authorize before any skip branch, or another tenant's id answers {skipped:1} instead of a 404.
      await this.loadSut(source.systemUnderTestId, userId, roles, 'write', 'Elasticsearch mapping not found');
      if (source.level === 'sut') {
        skipped++;
        continue;
      }
      const workload = source.level === 'workload' ? dto.targetWorkload ?? source.workload ?? null : null;
      // Probe instead of catching 23505: a unique violation aborts the request's RLS transaction.
      const exists = await withRequestEm(this.mappingRepo).findOne({
        where: {
          systemUnderTestId: source.systemUnderTestId,
          elasticsearchConfigId: source.elasticsearchConfigId,
          testEnvironment: dto.targetEnvironment,
          workload: workload ?? IsNull(),
          filter: source.filter,
        },
      });
      if (exists) {
        skipped++;
        continue;
      }
      await this.createMapping(
        {
          elasticsearchConfigId: source.elasticsearchConfigId,
          systemUnderTestId: source.systemUnderTestId,
          level: source.level,
          testEnvironment: dto.targetEnvironment,
          workload,
          matchers: source.matchers,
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
  // Panels
  // ---------------------------------------------------------------------------

  /** Panel titles a profile's "Elasticsearch — all panels" SLO can target: the starter panels plus every title in use. */
  async listPanelTitles(userId: string, roles: string[]): Promise<Array<{ panelTitle: string; metricUnit: string }>> {
    const byTitle = new Map<string, string>(STARTER_PANELS.map((p) => [p.panelTitle, 'metricUnit' in p ? p.metricUnit : 'short']));
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    if (orgIds === null || orgIds.length > 0) {
      const qb = withRequestEm(this.queryRepo)
        .createQueryBuilder('q')
        .select('DISTINCT ON (q.panel_title) q.panel_title', 'panelTitle')
        .addSelect('q.metric_unit', 'metricUnit')
        .orderBy('q.panel_title', 'ASC')
        .addOrderBy('q.updated_at', 'DESC');
      if (orgIds !== null) qb.where('q.organization_id IN (:...orgIds)', { orgIds });
      for (const row of await qb.getRawMany<{ panelTitle: string; metricUnit: string }>()) byTitle.set(row.panelTitle, row.metricUnit);
    }
    return [...byTitle.entries()].map(([panelTitle, metricUnit]) => ({ panelTitle, metricUnit })).sort((a, b) => a.panelTitle.localeCompare(b.panelTitle));
  }

  async listQueries(scope: ScopeRef, userId: string, roles: string[]): Promise<ElasticsearchQuery[]> {
    await this.loadSut(scope.systemUnderTestId, userId, roles, 'read');
    return withRequestEm(this.queryRepo).find({
      where: { systemUnderTestId: scope.systemUnderTestId, testEnvironment: scope.testEnvironment, workload: scope.workload },
      order: { dashboardLabel: 'ASC', panelId: 'ASC' },
    });
  }

  async createQuery(dto: CreateElasticsearchQueryDto, userId: string, roles: string[]): Promise<ElasticsearchQuery> {
    const sut = await this.loadSut(dto.systemUnderTestId, userId, roles, 'write');
    const config = await this.requireSameOrgConfig(dto.elasticsearchConfigId, sut, userId, roles);
    this.checkQuery(dto.query, dto.aggregation);
    const dashboardLabel = dto.dashboardLabel?.trim() || 'Elasticsearch logs';
    const panelId = dto.panelId ?? (await this.nextPanelId(dto, dashboardLabel));
    const conflict = `Panel ${panelId} already exists on "${dashboardLabel}" for this workload`;
    // Refuse before the dashboard rows are written, so a taken panel id leaves nothing behind
    // (without the RLS transaction nothing would roll them back). saveUnique stays the race backstop.
    const taken = await withRequestEm(this.queryRepo).findOne({
      where: { systemUnderTestId: sut.id, testEnvironment: dto.testEnvironment, workload: dto.workload, dashboardLabel, panelId },
    });
    if (taken) throw new ConflictException(conflict);
    const { applicationDashboardId, metricsSourceId } = await this.ensureArtificialDashboard(sut, dto, dashboardLabel, config);
    const entity = this.queryRepo.create({
      elasticsearchConfigId: dto.elasticsearchConfigId,
      systemUnderTestId: sut.id,
      testEnvironment: dto.testEnvironment,
      workload: dto.workload,
      dashboardLabel,
      applicationDashboardId,
      metricsSourceId,
      panelTitle: dto.panelTitle,
      panelId,
      query: dto.query,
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
    const saved = await this.saveUnique(this.queryRepo, entity, conflict);
    this.auditService.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    return saved;
  }

  /** The starter panels for a scope; an existing panel title is left alone. */
  async createStarterQueries(scope: StarterElasticsearchQueriesDto, userId: string, roles: string[]) {
    const existing = await this.listQueries(scope, userId, roles);
    const sut = await this.loadSut(scope.systemUnderTestId, userId, roles, 'write');
    const config = await this.requireSameOrgConfig(scope.elasticsearchConfigId, sut, userId, roles);
    const titles = new Set(existing.map((q) => q.panelTitle));
    const service = scope.serviceField?.trim() || config.serviceField || 'service';
    const errors = errorLinesQuery('', config.levelField || 'level', config.messageField || 'message');
    const fill = (s: string) => s.replace(/\{errors\}/g, errors).replace(/\{level\}/g, config.levelField || 'level').replace(/\{service\}/g, service);
    const created: ElasticsearchQuery[] = [];
    for (const p of STARTER_PANELS) {
      if (titles.has(p.panelTitle)) continue;
      created.push(await this.createQuery({
        elasticsearchConfigId: scope.elasticsearchConfigId,
        systemUnderTestId: scope.systemUnderTestId,
        testEnvironment: scope.testEnvironment,
        workload: scope.workload,
        panelTitle: p.panelTitle,
        query: fill(p.query),
        splitBy: fill(p.splitBy),
        aggregation: p.aggregation,
        metricUnit: 'metricUnit' in p ? p.metricUnit : 'short',
      }, userId, roles));
    }
    return created;
  }

  async updateQuery(id: string, dto: UpdateElasticsearchQueryDto, userId: string, roles: string[]): Promise<ElasticsearchQuery> {
    const entity = await this.loadQuery(id, userId, roles);
    const before = Object.assign(new ElasticsearchQuery(), entity);
    this.checkQuery(dto.query ?? entity.query, dto.aggregation ?? entity.aggregation);
    if (dto.query !== undefined) entity.query = dto.query;
    if (dto.panelTitle !== undefined) entity.panelTitle = dto.panelTitle;
    if (dto.panelId !== undefined) entity.panelId = dto.panelId;
    if (dto.splitBy !== undefined) entity.splitBy = dto.splitBy || null;
    if (dto.aggregation !== undefined) entity.aggregation = dto.aggregation.trim() || 'count';
    if (dto.metricUnit !== undefined) entity.metricUnit = dto.metricUnit || 'short';
    if (dto.maxSeries !== undefined) entity.maxSeries = dto.maxSeries;
    if (dto.enabled !== undefined) entity.enabled = dto.enabled;
    entity.updatedBy = userId;
    const saved = await this.saveUnique(this.queryRepo, entity, `Panel ${entity.panelId} already exists on "${entity.dashboardLabel}" for this workload`);
    this.auditService.logUpdate(before as unknown as OwnedResource, saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId });
    return saved;
  }

  async deleteQuery(id: string, userId: string, roles: string[]): Promise<void> {
    const entity = await this.loadQuery(id, userId, roles);
    await withRequestEm(this.queryRepo).delete({ id });
    this.auditService.logDelete(entity as unknown as OwnedResource, { organizationIdOverride: entity.organizationId });
  }

  /** Run an unsaved panel over the last N minutes: series, totals, the Lucene sent, and field names to split on. */
  async previewQuery(dto: PreviewElasticsearchQueryDto, userId: string, roles: string[]) {
    // Write, not read: a preview runs a caller-chosen query with the organization's Grafana credentials.
    const sut = await this.loadSut(dto.systemUnderTestId, userId, roles, 'write');
    const config = await this.requireSameOrgConfig(dto.elasticsearchConfigId, sut, userId, roles);
    this.checkQuery(dto.query, dto.aggregation);
    const mappings = await this.mappingsInScope(sut.id, dto.testEnvironment, dto.workload, dto.elasticsearchConfigId);
    if (selectMappings(dto.query, mappings).length === 0) {
      return { queries: [], series: [], fields: [], message: 'No Elasticsearch documents are mapped for this scope (or no mapping carries that $entities tag), so there is nothing to query.' };
    }
    const minutes = dto.minutes ?? 60;
    const to = new Date();
    const from = new Date(to.getTime() - minutes * 60_000);
    const bucketSeconds = Math.max(5, Math.ceil((minutes * 60) / 120));
    const instance = config.grafanaInstance!;
    const conn = this.connectionOf(config, instance);
    const opts = await this.requestOptions(instance);
    try {
      const [result, fields] = await Promise.all([
        esPanelPoints(conn, {
          query: dto.query, aggregation: dto.aggregation, splitBy: dto.splitBy, maxSeries: dto.maxSeries, panelTitle: 'value',
          serviceField: config.serviceField || 'service', levelField: config.levelField,
        },
          mappings, from, to, bucketSeconds, undefined, {
            ...opts,
            onQuery: (q, info) => this.logger.debug(`Elasticsearch preview query (${info.ms}ms, ${info.frames} frames): ${q}`),
          }),
        esFields(conn, from, to, undefined, opts).catch(() => [] as string[]),
      ]);
      // error_rate points are percentages: a series is described by its mean, never their sum, and a
      // bucket at 0% still means documents were read.
      const rate = parseAggregation(dto.aggregation).kind === 'error_rate';
      const totals = new Map<string, number>();
      const counts = new Map<string, number>();
      for (const p of result.points) {
        totals.set(p.series, (totals.get(p.series) ?? 0) + p.value);
        counts.set(p.series, (counts.get(p.series) ?? 0) + 1);
      }
      const nonZero = rate ? result.points.length > 0 : result.points.some((p) => p.value !== 0);
      return {
        queries: result.queries,
        bucketSeconds,
        series: [...totals.entries()]
          .map(([name, total]) => ({ name, total: rate ? total / (counts.get(name) ?? 1) : total }))
          .sort((a, b) => b.total - a.total),
        points: result.points.length,
        seriesBeforeCap: result.seriesBeforeCap,
        fields,
        ...(!nonZero
          ? { message: dto.splitBy && totals.size > 0 && [...totals.keys()].every((k) => esSeriesBase(k) === NO_LABEL_VALUE)
              ? `No document in the window carries the field "${dto.splitBy}". Pick one of the fields listed below (a keyword field: a text field cannot be split on).`
              : 'Elasticsearch returned no documents for this query in the window.' }
          : {}),
      };
    } catch (err) {
      throw this.toHttp(err);
    }
  }

  // ---------------------------------------------------------------------------
  // Test run summary
  // ---------------------------------------------------------------------------

  /**
   * Everything the test run page's Elasticsearch card shows, in one request, none of it asked of Elasticsearch:
   * the streams in effect for the run, each panel's series totals (from the analysis'
   * statistics), the error rate against the control group's, and the pattern and error-line
   * snapshots the worker took at analysis. `configured` is false when the workload has no
   * enabled Elasticsearch panel, so the card hides.
   */
  async runSummary(testRunId: string, userId: string, roles: string[], baselineParam?: string) {
    const run = await withRequestEm(this.testRunRepo).findOne({ where: { testRunId } });
    if (!run) throw new NotFoundException('Test run not found');
    await this.loadSut(run.systemUnderTestId, userId, roles, 'read', 'Test run not found');
    return this.buildRunSummary(run, baselineParam);
  }

  /**
   * The same summary for the report's Elasticsearch Logs section. A report renders in a background job with
   * no user (`userId` empty, the reports' system-call convention, see ReportDataFetcherService
   * `resolveOrgFilter`); the run was authorized when the report was requested. A preview carries the
   * user, and is authorized like the card.
   */
  async reportSummary(testRunId: string, userId: string, roles: string[]) {
    const run = await withRequestEm(this.testRunRepo).findOne({ where: { testRunId } });
    if (!run) throw new NotFoundException('Test run not found');
    if (userId) await this.loadSut(run.systemUnderTestId, userId, roles, 'read', 'Test run not found');
    return this.buildRunSummary(run);
  }

  private async buildRunSummary(run: TestRun, baselineParam?: string) {

    const scope = { systemUnderTestId: run.systemUnderTestId, testEnvironment: run.testEnvironment, workload: run.workload };
    const queries = (await withRequestEm(this.queryRepo).find({ where: scope, order: { panelId: 'ASC' } })).filter((q) => q.enabled);
    if (queries.length === 0) return { configured: false as const };

    const mappings = await this.mappingsInScope(scope.systemUnderTestId, scope.testEnvironment, scope.workload);
    const configIds = [...new Set(queries.map((q) => q.elasticsearchConfigId))];
    const configs = await withRequestEm(this.configRepo).find({ where: configIds.map((id) => ({ id })), relations: { grafanaInstance: true } });
    const configById = new Map(configs.map((c) => [c.id, c]));

    const dashboardIds = [...new Set(queries.map((x) => x.applicationDashboardId).filter((id): id is string => !!id))];
    const stats = await this.fullRunSeries(run.testRunId, dashboardIds);

    const start = run.startTime ? new Date(run.startTime) : null;
    const end = run.endTime ? new Date(run.endTime) : new Date();
    const explore = (config: ElasticsearchConfig | undefined, lucene: string): string | null => {
      const g = config?.grafanaInstance;
      if (!config || !g || !start) return null;
      return esExploreUrl(g.client_url, g.orgId, config.datasourceUid, lucene, start, end);
    };
    const panels = queries.map((query) => {
      const config = configById.get(query.elasticsearchConfigId);
      const link = this.panelExploreLink(query, config, mappings, run.testRunId, start, end);
      const additive = (() => { try { return parseAggregation(query.aggregation).combine === 'sum'; } catch { return false; } })();
      const series = stats
        .filter((st) => st.application_dashboard_id === query.applicationDashboardId && st.panel_id === query.panelId)
        .map((st) => ({
          name: st.metric_name,
          mean: st.mean,
          peak: st.max_value,
          total: additive && st.total !== null ? Math.round(st.total) : null,
        }))
        .sort((a, b) => (b.total ?? b.mean ?? 0) - (a.total ?? a.mean ?? 0));
      return {
        panelId: query.panelId,
        applicationDashboardId: query.applicationDashboardId ?? null,
        metricsSourceId: query.metricsSourceId ?? null,
        dashboardLabel: query.dashboardLabel,
        title: query.panelTitle,
        aggregation: query.aggregation,
        splitBy: query.splitBy,
        unit: query.metricUnit,
        isLevelPanel: !!config && query.splitBy === config.levelField && /^count$/i.test(query.aggregation.trim()),
        series,
        link,
      };
    });

    const baseline = await this.resolveBaseline(run, start, baselineParam);
    const insights = await this.runInsights(run.testRunId, configById, start, end, mappings, baseline.testRunIds);
    // A level panel with nothing but `(none)` means the level field is on none of the documents. The
    // per-application snapshot grouped on the same field, so it holds no errors either: show no
    // error rate rather than a 0% that reads as "clean".
    const levelPanel = panels.find((p) => p.isLevelPanel && p.series.length > 0);
    const levelMissing = !!levelPanel && levelLabelMissing(levelPanel.series);
    // The level panel's ratio when there is one; otherwise the per-application snapshot's.
    const errorRate = levelMissing ? null : (await this.errorRate(run.testRunId, panels, baseline)) ?? errorRateFromServices(insights.services);
    const firstConfig = configById.get(queries[0]!.elasticsearchConfigId);

    return {
      configured: true as const,
      connection: firstConfig
        ? {
          id: firstConfig.id, label: firstConfig.label, levelField: firstConfig.levelField,
          serviceField: firstConfig.serviceField || 'service', messageField: firstConfig.messageField || 'message',
        }
        : null,
      levelLabelMissing: levelMissing,
      // What every "vs baseline" figure on the card was compared against, so the card can say so.
      baseline: { kind: baseline.kind, testRunIds: baseline.testRunIds },
      sources: mappings.map((m) => ({
        id: m.id, level: m.level, filter: m.filter, labels: m.labels,
        exploreUrl: explore(configById.get(m.elasticsearchConfigId), m.filter),
      })),
      // Every mapping of the first connection at once: Elasticsearch ORs their filters.
      exploreUrl: (() => {
        const own = mappings.filter((m) => m.elasticsearchConfigId === firstConfig?.id);
        return own.length > 0 ? explore(firstConfig, mergedFilter(own)) : null;
      })(),
      window: start ? { from: start.toISOString(), to: end.toISOString() } : null,
      errorRate,
      panels: panels.map(({ applicationDashboardId: _a, metricsSourceId: _m, ...p }) => p),
      ...insights,
    };
  }

  /**
   * Each panel's Explore link narrowed to one application (a value of the connection's service
   * field, or `(none)` for the lines without it): what the card's panels link to on that
   * application's tab. Asked for per tab, so the summary does not carry a link per application.
   */
  async runPanelLinks(testRunId: string, service: string, userId: string, roles: string[]) {
    const run = await withRequestEm(this.testRunRepo).findOne({ where: { testRunId } });
    if (!run) throw new NotFoundException('Test run not found');
    await this.loadSut(run.systemUnderTestId, userId, roles, 'read', 'Test run not found');
    const scope = { systemUnderTestId: run.systemUnderTestId, testEnvironment: run.testEnvironment, workload: run.workload };
    const queries = (await withRequestEm(this.queryRepo).find({ where: scope, order: { panelId: 'ASC' } })).filter((q) => q.enabled);
    if (queries.length === 0) return [];
    const mappings = await this.mappingsInScope(scope.systemUnderTestId, scope.testEnvironment, scope.workload);
    const configIds = [...new Set(queries.map((q) => q.elasticsearchConfigId))];
    const configs = await withRequestEm(this.configRepo).find({ where: configIds.map((id) => ({ id })), relations: { grafanaInstance: true } });
    const configById = new Map(configs.map((c) => [c.id, c]));
    const start = run.startTime ? new Date(run.startTime) : null;
    const end = run.endTime ? new Date(run.endTime) : new Date();
    return queries.map((query) => ({
      panelId: query.panelId,
      title: query.panelTitle,
      link: this.panelExploreLink(query, configById.get(query.elasticsearchConfigId), mappings, run.testRunId, start, end, service),
    }));
  }

  /**
   * A panel's documents in Explore over the run, as a logs query: Explore shows the lines behind the
   * panel, OR-ing every mapping the panel's `$entities` selects. With `service`, only that
   * application: its own mapping when one names it, else every mapping narrowed by the service field.
   */
  private panelExploreLink(
    query: ElasticsearchQuery, config: ElasticsearchConfig | undefined, mappings: ElasticsearchMapping[],
    testRunId: string, start: Date | null, end: Date, service?: string,
  ): string | null {
    const g = config?.grafanaInstance;
    if (!config || !g || !start) return null;
    const selected = selectMappings(query.query, mappings.filter((m) => m.elasticsearchConfigId === query.elasticsearchConfigId));
    const field = config.serviceField || 'service';
    const own = service && service !== NO_LABEL_VALUE
      ? selected.find((m) => m.matchers.some((x) => x.field === field && x.op === '=' && x.value === service))
      : undefined;
    const chosen: EsMappingLike[] = own ? [own] : selected;
    if (chosen.length === 0) return null;
    try {
      const perMapping = chosen.map((m) => buildPanelLucene(m, query.query, testRunId));
      const lucene = perMapping.length === 1 ? perMapping[0]! : perMapping.map((p) => `(${p})`).join(' OR ');
      const narrowed = service !== undefined && !own ? andQuery(lucene, serviceClause(field, service)) : lucene;
      return esExploreUrl(g.client_url, g.orgId, config.datasourceUid, narrowed, start, end);
    } catch {
      return null;
    }
  }

  /**
   * The runs every "vs baseline" figure on the card compares against.
   *
   * - `control-group` (the picker's default when the run has one): the run's ADAPT control group.
   *   The error rate uses its pooled statistics; patterns and applications use its newest
   *   NEW_PATTERN_BASELINE_RUNS runs, since a snapshot read per run.
   * - a test run id: that one run, which must be a run of the same workload (the picker lists them).
   * - absent: the control group, else the workload's NEW_PATTERN_BASELINE_RUNS previous completed runs.
   */
  private async resolveBaseline(run: TestRun, start: Date | null, param?: string): Promise<EsBaseline> {
    const q = withRequestQuery(this.dataSource);
    if (param && param !== CONTROL_GROUP_BASELINE) {
      const pinned = param === run.testRunId ? null : await withRequestEm(this.testRunRepo).findOne({
        where: { testRunId: param, systemUnderTestId: run.systemUnderTestId, testEnvironment: run.testEnvironment, workload: run.workload },
      });
      // Same answer for a run that does not exist, one in another workload and one the caller cannot see.
      if (!pinned) throw new NotFoundException('Baseline run not found in this workload');
      return { kind: 'run', testRunIds: [pinned.testRunId], errorRateRunIds: [pinned.testRunId] };
    }
    let group: Awaited<ReturnType<typeof loadControlGroupForRun>> = null;
    try {
      group = await loadControlGroupForRun(q, run.testRunId);
    } catch (err) {
      this.logger.warn(`Elasticsearch baseline: control group for ${run.testRunId} unavailable: ${errMsg(err)}`);
    }
    if (group) {
      return {
        kind: 'control-group',
        testRunIds: group.testRuns.filter((id) => id !== run.testRunId).slice(-NEW_PATTERN_BASELINE_RUNS),
        errorRateRunIds: group.testRuns.filter((id) => id !== run.testRunId),
      };
    }
    if (param === CONTROL_GROUP_BASELINE || !start) return { kind: 'none', testRunIds: [], errorRateRunIds: [] };
    const prev = await q.query(
      `SELECT test_run_id FROM test_runs
        WHERE system_under_test_id = $1 AND test_environment = $2 AND workload = $3
          AND completed = true AND test_run_id <> $4 AND start_time < $5
        ORDER BY start_time DESC LIMIT $6`,
      [run.systemUnderTestId, run.testEnvironment, run.workload, run.testRunId, start, NEW_PATTERN_BASELINE_RUNS],
    ) as Array<{ test_run_id: string }>;
    const ids = prev.map((r) => r.test_run_id);
    return { kind: ids.length > 0 ? 'previous-runs' : 'none', testRunIds: ids, errorRateRunIds: ids };
  }

  /**
   * Error lines and their share of all lines, from the level panel (split by the connection's level
   * field, aggregation count), against the same ratio in the run's control group. A ratio, so it is
   * comparable across runs with different bucket sizes, which raw counts per bucket are not.
   */
  private async errorRate(
    testRunId: string,
    panels: Array<{ isLevelPanel: boolean; panelId: number; applicationDashboardId: string | null; metricsSourceId: string | null; series: Array<{ name: string; total: number | null; mean: number | null }> }>,
    source: EsBaseline,
  ) {
    const levelPanel = panels.find((p) => p.isLevelPanel && p.series.length > 0);
    if (!levelPanel || levelLabelMissing(levelPanel.series)) return null;
    const totals = levelTotals(levelPanel.series);
    if (!totals) return null;
    const pct = totals.total > 0 ? (totals.errors / totals.total) * 100 : 0;
    let baseline: { errorRatePct: number; runs: number } | null = null;
    try {
      // The run is authorized by the caller, and a pinned baseline run by resolveBaseline. Each
      // baseline run's own error ratio over its whole run, then averaged over the runs: pooling the
      // lines would let a longer or busier run weigh more.
      const dashboardId = levelPanel.applicationDashboardId;
      if (dashboardId && source.errorRateRunIds.length > 0) {
        // One bounded read per run: one span over a control group built across weeks would lock
        // and scan every chunk between its oldest and newest run.
        const raw: Awaited<ReturnType<ElasticsearchService['fullRunSeries']>> = [];
        for (const id of source.errorRateRunIds) raw.push(...await this.fullRunSeries(id, [dashboardId], levelPanel.panelId));
        const ratios = [...new Set(raw.map((r) => r.test_run_id))]
          .map((id) => levelRatio(raw.filter((r) => r.test_run_id === id)))
          .filter((x): x is number => x !== null);
        if (ratios.length > 0) baseline = { errorRatePct: (ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100, runs: ratios.length };
      }
    } catch (err) {
      this.logger.warn(`Elasticsearch baseline error rate for ${testRunId} unavailable: ${errMsg(err)}`);
    }
    return { totalLines: totals.total, errorLines: totals.errors, errorRatePct: pct, baseline };
  }

  /**
   * One run's Elasticsearch panel series over its WHOLE window, from `ds_metrics`. The card shows
   * the full test run everywhere (its snapshot, its window and its Explore links are all full-run),
   * so it does not read `ds_metric_statistics`, which leaves the ramp-up and ramp-down out.
   * Bounded by the run's own window, because a `ds_metrics` read without a time bound locks every chunk.
   */
  private async fullRunSeries(runId: string, dashboardIds: string[], panelId?: number) {
    if (dashboardIds.length === 0) return [];
    const q = withRequestQuery(this.dataSource);
    const [times] = await q.query(
      `SELECT start_time, end_time FROM test_runs WHERE test_run_id = $1`, [runId],
    ) as Array<{ start_time: Date | null; end_time: Date | null }>;
    // No start, no window: rather nothing than a read that locks every chunk of the hypertable.
    if (!times?.start_time) return [];
    const panelClause = panelId === undefined ? '' : 'AND panel_id = $3';
    const bounds = timeBoundsSql(analysisBoundsFromRow(times, false), 'time', panelId === undefined ? 3 : 4);
    const rows = await q.query(
      `SELECT test_run_id, application_dashboard_id, panel_id, metric_name,
              AVG(value) AS mean, MAX(value) AS max_value, SUM(value) AS total
         FROM ds_metrics
        WHERE test_run_id = $1 AND application_dashboard_id = ANY($2::uuid[]) ${panelClause} ${bounds.clause}
        GROUP BY test_run_id, application_dashboard_id, panel_id, metric_name`,
      [runId, dashboardIds, ...(panelId === undefined ? [] : [panelId]), ...bounds.params],
    ) as Array<{ test_run_id: string; application_dashboard_id: string; panel_id: number; metric_name: string; mean: number | string | null; max_value: number | string | null; total: number | string | null }>;
    const num = (v: number | string | null) => (v === null ? null : Number(v));
    return rows.map((r) => ({ ...r, panel_id: Number(r.panel_id), mean: num(r.mean), max_value: num(r.max_value), total: num(r.total) }));
  }

  /**
   * The pattern, sample-line and per-application snapshots. Each pattern is marked new against the
   * baseline runs' snapshots of the same scope (all streams, or that application); each application
   * gets its error rate and the same ratio pooled over the baseline runs.
   */
  private async runInsights(
    testRunId: string,
    configById: Map<string, ElasticsearchConfig>,
    start: Date | null,
    end: Date,
    mappings: ElasticsearchMapping[],
    baselineRuns: string[],
  ) {
    const q = withRequestQuery(this.dataSource);
    type PatternRow = { elasticsearch_config_id: string | null; pattern: string; pattern_key: string; level: string | null; count: string; first_seen: Date | null; last_seen: Date | null; source: string; service: string | null };
    const patternRows = await q.query(
      `SELECT elasticsearch_config_id, pattern, pattern_key, level, count::bigint AS count, first_seen, last_seen, source, service
         FROM elasticsearch_run_patterns WHERE test_run_id = $1 ORDER BY count DESC LIMIT 1000`,
      [testRunId],
    ) as PatternRow[];
    const sampleRows = await q.query(
      `SELECT elasticsearch_config_id, "time", level, line, labels, service FROM elasticsearch_run_samples WHERE test_run_id = $1 ORDER BY "time" DESC LIMIT 1000`,
      [testRunId],
    ) as Array<{ elasticsearch_config_id: string | null; time: Date; level: string | null; line: string; labels: Record<string, string>; service: string | null }>;
    type ServiceRow = { service: string; total: string; errors: string; warns: string; elasticsearch_config_id: string | null; levels: Array<Record<string, number> | null> | null };
    const serviceRows = await q.query(
      `SELECT service, SUM(total_lines)::bigint AS total, SUM(error_lines)::bigint AS errors, SUM(warn_lines)::bigint AS warns,
              MIN(elasticsearch_config_id::text) AS elasticsearch_config_id, jsonb_agg(level_lines) AS levels
         FROM elasticsearch_run_services WHERE test_run_id = $1 GROUP BY service`,
      [testRunId],
    ) as ServiceRow[];

    // Known pattern keys per scope ('' = all mapped documents). A scope with no baseline snapshot at
    // all cannot be judged: "new" is null for it, never claimed without evidence. Per-application
    // scopes are judged once any baseline run has per-application rows; an application missing from
    // all of them is itself new, so all its patterns are.
    const known = new Map<string, Set<string>>();
    let baselineHasServices = false;
    const baselineServices = new Map<string, { total: number; errors: number; runs: Set<string> }>();
    if (baselineRuns.length > 0) {
      const rows = await q.query(
        `SELECT DISTINCT COALESCE(service, '') AS scope, pattern_key FROM elasticsearch_run_patterns WHERE test_run_id = ANY($1::varchar[])`,
        [baselineRuns],
      ) as Array<{ scope: string; pattern_key: string }>;
      for (const r of rows) {
        if (r.scope) baselineHasServices = true;
        const set = known.get(r.scope) ?? new Set<string>();
        set.add(r.pattern_key);
        known.set(r.scope, set);
      }
      const svc = await q.query(
        `SELECT test_run_id, service, total_lines::bigint AS total, error_lines::bigint AS errors
           FROM elasticsearch_run_services WHERE test_run_id = ANY($1::varchar[])`,
        [baselineRuns],
      ) as Array<{ test_run_id: string; service: string; total: string; errors: string }>;
      for (const r of svc) {
        baselineHasServices = true;
        const b = baselineServices.get(r.service) ?? { total: 0, errors: 0, runs: new Set<string>() };
        b.total += Number(r.total);
        b.errors += Number(r.errors);
        b.runs.add(r.test_run_id);
        baselineServices.set(r.service, b);
      }
    }
    const isNewIn = (scope: string, key: string): boolean | null => {
      if (scope === '') return known.has('') ? !known.get('')!.has(key) : null;
      if (!baselineHasServices) return null;
      return !(known.get(scope)?.has(key) ?? false);
    };

    /** Explore over one connection's mappings: the application's own mapping when one names it, else all of them narrowed by the service field. */
    const explore = (configId: string | null, service: string | null, clause: string): string | null => {
      const config = configId ? configById.get(configId) : undefined;
      const g = config?.grafanaInstance;
      const inConfig = mappings.filter((m) => m.elasticsearchConfigId === configId);
      if (!config || !g || !start || inConfig.length === 0) return null;
      try {
        const field = config.serviceField || 'service';
        const own = service && service !== NO_LABEL_VALUE
          ? inConfig.find((m) => m.matchers.some((x) => x.field === field && x.op === '=' && x.value === service))
          : undefined;
        const base = own ? buildFilterQuery(own.matchers) : mergedFilter(inConfig);
        const only = service && !own ? serviceClause(field, service) : null;
        return esExploreUrl(g.client_url, g.orgId, config.datasourceUid, andQuery(base, only, clause), start, end);
      } catch {
        return null;
      }
    };
    const messageFieldOf = (configId: string | null): string => (configId ? configById.get(configId)?.messageField : undefined) || 'message';

    const patterns = patternRows.map((r) => ({
      pattern: r.pattern,
      level: normalizeLevel(r.level),
      count: Number(r.count),
      firstSeen: r.first_seen ? new Date(r.first_seen).toISOString() : null,
      lastSeen: r.last_seen ? new Date(r.last_seen).toISOString() : null,
      source: r.source,
      service: r.service ?? null,
      isNew: isNewIn(r.service ?? '', r.pattern_key),
      exploreUrl: explore(r.elasticsearch_config_id, r.service ?? null, (() => {
        try { return patternFilter(r.pattern, messageFieldOf(r.elasticsearch_config_id)); } catch { return ''; }
      })()),
    }));
    const overall = patterns.filter((p) => p.service === null);
    const newOf = (scope: string | null) => {
      const ps = patterns.filter((p) => p.service === scope);
      return ps.some((p) => p.isNew === null) || (scope === null ? !known.has('') : !baselineHasServices) ? null : ps.filter((p) => p.isNew).length;
    };

    const services = serviceRows
      .map((r) => {
        const total = Number(r.total);
        const errors = Number(r.errors);
        const b = baselineServices.get(r.service);
        return {
          service: r.service,
          totalLines: total,
          errorLines: errors,
          warnLines: Number(r.warns),
          /** Lines per level, summed over the connections. */
          levels: mergeLevelLines(r.levels),
          errorRatePct: total > 0 ? (errors / total) * 100 : 0,
          baseline: b && b.total > 0 ? { errorRatePct: (b.errors / b.total) * 100, runs: b.runs.size } : null,
          /** Absent from every baseline run's snapshot; null when the baseline has no per-application snapshot. */
          isNew: baselineHasServices ? !b : null,
          newPatterns: newOf(r.service),
          exploreUrl: explore(r.elasticsearch_config_id, r.service, ''),
        };
      })
      .sort((a, b) => b.errorLines - a.errorLines || b.totalLines - a.totalLines || a.service.localeCompare(b.service));

    return {
      patterns,
      patternsSource: (overall[0] ?? patternRows[0])?.source ?? null,
      newPatterns: newOf(null),
      baselineRunCount: known.size === 0 && baselineServices.size === 0 ? 0 : baselineRuns.length,
      samples: sampleRows.map((r) => ({
        time: new Date(r.time).toISOString(),
        level: normalizeLevel(r.level),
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

  private async mappingsInScope(systemUnderTestId: string, testEnvironment?: string, workload?: string, elasticsearchConfigId?: string) {
    const qb = withRequestEm(this.mappingRepo)
      .createQueryBuilder('m')
      .where('m.system_under_test_id = :systemUnderTestId', { systemUnderTestId })
      .orderBy('m.filter', 'ASC');
    if (elasticsearchConfigId) qb.andWhere('m.elasticsearch_config_id = :elasticsearchConfigId', { elasticsearchConfigId });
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
        s: scope.systemUnderTestId, e: scope.testEnvironment, w: scope.workload, d: dashboardLabel,
      })
      .getRawOne<{ max: string | number }>();
    return Number(row?.max ?? 0) + 1;
  }

  /**
   * The rows an Elasticsearch panel's ds_metrics hang off, exactly as Loki's (see LokiService): a
   * synthetic grafana_dashboards row with grafana_json NULL, an application_dashboards row with
   * grafana_instance_id NULL and a deterministic id over (system, environment, workload, label),
   * and a metrics_sources row with source_type 'elasticsearch'. The synthetic row hangs off the Grafana
   * instance the connection queries through, which is in the system's organization by construction.
   */
  private async ensureArtificialDashboard(
    sut: SystemUnderTest,
    scope: ScopeRef,
    dashboardLabel: string,
    config: ElasticsearchConfig,
  ): Promise<{ applicationDashboardId: string; metricsSourceId: string }> {
    const em = withRequestQuery(this.dataSource);
    const applicationDashboardId = generateDeterministicUuid(
      `${scope.systemUnderTestId}-${scope.testEnvironment}-${scope.workload}-elasticsearch-${dashboardLabel}`,
    );
    const slug = dashboardLabel.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    // `perfana-elasticsearch-`: several places tell an Elasticsearch placeholder by its uid prefix
    // (web, grafana-sync, the metrics-source dual-write, data-science's available sources).
    let dashboardUid = `perfana-elasticsearch-${slug || applicationDashboardId.slice(0, 8)}`;

    const existing = await em.query<Array<{ id: string }>>('SELECT id FROM application_dashboards WHERE id = $1', [applicationDashboardId]);
    if (existing.length === 0) {
      const grafanaInstanceId = config.grafanaInstanceId;
      const findSynthetic = async (uid: string) => em.query<Array<{ id: string; synthetic: boolean }>>(
        'SELECT id, grafana_json IS NULL AS synthetic FROM grafana_dashboards WHERE uid = $1 AND grafana_instance_id = $2',
        [uid, grafanaInstanceId],
      );
      let gd = await findSynthetic(dashboardUid);
      // Never hang Elasticsearch panels off a real dashboard that happens to hold the uid, and never add a
      // second row under it, since a uid is unique within an instance: take a uid of our own instead.
      if (gd.length > 0 && !gd.some((r) => r.synthetic)) {
        dashboardUid = `${dashboardUid}-${applicationDashboardId.slice(0, 8)}`;
        gd = await findSynthetic(dashboardUid);
      }
      let grafanaDashboardId = gd.find((r) => r.synthetic)?.id;
      if (!grafanaDashboardId) {
        const inserted = await em.query<Array<{ id: string }>>(
          `INSERT INTO grafana_dashboards (grafana_instance_id, grafana_id, uid, name, panels, organization_id)
           VALUES ($1, $2, $3, $4, '[]', $5) RETURNING id`,
          [grafanaInstanceId, 600000 + Math.floor(Math.random() * 100000), dashboardUid, dashboardLabel, sut.organization_id],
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
        sourceType: 'elasticsearch',
        sourceConfigId: config.id,
        externalRef: config.id,
        displayName: config.label,
        displayLabel: scope.workload,
        organizationId: sut.organization_id,
      },
      { conflictPaths, skipUpdateIfNoValuesChanged: true },
    );
    const source = await withRequestEm(this.metricsSourceRepo).findOneOrFail({
      where: { systemUnderTestId: sut.id, testEnvironment: scope.testEnvironment, sourceType: 'elasticsearch', externalRef: config.id, displayLabel: scope.workload },
    });
    return { applicationDashboardId, metricsSourceId: source.id };
  }

  private checkQuery(query: string, aggregation?: string | null): void {
    const problem = validateEsQuery(query);
    if (problem) throw new BadRequestException(problem);
    try {
      parseAggregation(aggregation);
    } catch (err) {
      throw new BadRequestException(errMsg(err));
    }
  }

  /**
   * Lists the fields of the newest documents, then checks which field carries their level
   * (`detectEsLevelField`) over the documents that carry the service field, or all of them.
   * `levelSource` is what was found; the message says whether the configured field holds levels,
   * and if not, which does.
   */
  private async probe(conn: EsConnection, opts: EsRequestOptions, configured: { levelField: string; serviceField: string }) {
    let fields: string[];
    try {
      ({ fields } = await esTestConnection(conn, opts));
    } catch (err) {
      this.logger.warn(`Elasticsearch connection test via ${hostForLog(conn.baseUrl)} failed: ${errMsg(err)}${err instanceof EsError && err.detail ? ` | cause: ${err.detail}` : ''}`);
      return { success: false, message: errMsg(err) };
    }
    if (fields.length === 0) {
      return { success: true, message: 'Connected, but Elasticsearch returned no documents in the last hour. Check the datasource uid, its index pattern and that logs are flowing.', fields, levelSource: null };
    }
    const filter = fields.includes(configured.serviceField) ? `${luceneField(configured.serviceField)}:*` : '';
    const levelSource = await detectEsLevelField(conn, filter, configured.levelField, opts);
    const connected = `Connected. The newest documents of the last hour carry ${fields.length} field${fields.length === 1 ? '' : 's'}: ${fields.slice(0, 8).join(', ')}${fields.length > 8 ? ', …' : ''}.`;
    return { success: true, message: `${connected} ${describeLevelProbe(configured.levelField, levelSource)}`, fields, levelSource };
  }

  private grafanaConnection(g: GrafanaInstance): Omit<EsConnection, 'datasourceUid'> {
    return { baseUrl: g.server_url || g.client_url, grafanaOrgId: g.orgId, apiKey: g.apiKey, username: g.username, password: g.password, label: g.label };
  }

  private connectionOf(c: ElasticsearchConfig, g: GrafanaInstance): EsConnection {
    return { ...this.grafanaConnection(g), datasourceUid: c.datasourceUid, timeField: c.timeField || '@timestamp', label: `${g.label} / ${c.label}` };
  }

  private async requestOptions(g: GrafanaInstance): Promise<EsRequestOptions> {
    const agents = await this.proxyResolver.resolve(g.organizationId, !!g.useProxy);
    return agents ? { dispatcher: agents.dispatcher } : {};
  }

  private async cached(key: string, refresh: boolean, load: () => Promise<string[]>): Promise<string[]> {
    const hit = this.labelCache.get(key);
    if (!refresh && hit && Date.now() - hit.at < LABELS_TTL_MS) return hit.values;
    try {
      const values = await load();
      const now = Date.now();
      // Expired entries are only skipped on read, so sweep them here, then drop the oldest
      // (a Map iterates in insertion order) past the cap.
      for (const [k, v] of this.labelCache) if (now - v.at >= LABELS_TTL_MS) this.labelCache.delete(k);
      this.labelCache.delete(key);
      while (this.labelCache.size >= LABELS_CACHE_MAX) this.labelCache.delete(this.labelCache.keys().next().value!);
      this.labelCache.set(key, { at: now, values });
      return values;
    } catch (err) {
      throw this.toHttp(err);
    }
  }

  private clearLabelCache(id: string): void {
    for (const key of this.labelCache.keys()) if (key.startsWith(`${id}:`)) this.labelCache.delete(key);
  }

  private toHttp(err: unknown): Error {
    if (err instanceof EsError) {
      this.logger.warn(`Elasticsearch request failed: ${err.message}${err.detail ? ` | cause: ${err.detail}` : ''}`);
      return new BadRequestException(`Elasticsearch: ${err.message}`);
    }
    return err as Error;
  }

  private present(c: ElasticsearchConfig) {
    const g = c.grafanaInstance;
    return {
      id: c.id,
      label: c.label,
      grafanaInstanceId: c.grafanaInstanceId,
      grafanaInstanceLabel: g?.label ?? null,
      grafanaClientUrl: g?.client_url ?? null,
      datasourceUid: c.datasourceUid,
      datasourceName: c.datasourceName ?? null,
      levelField: c.levelField || 'level',
      serviceField: c.serviceField || 'service',
      messageField: c.messageField || 'message',
      timeField: c.timeField || '@timestamp',
      maxConcurrentQueries: c.maxConcurrentQueries,
      organizationId: c.organizationId,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  }

  private async loadGrafanaInstance(id: string, userId: string, roles: string[]): Promise<GrafanaInstance> {
    const instance = await withRequestEm(this.grafanaRepo).findOne({ where: { id } });
    if (!instance) throw new NotFoundException('Grafana instance not found');
    const access = await this.authzService.canAccessResource(userId, roles, { organization_id: instance.organizationId, created_by: '' } as OwnedResource);
    if (!access.allowed) throw new NotFoundException('Grafana instance not found');
    return instance;
  }

  private async loadConfig(id: string, userId: string, roles: string[]): Promise<ElasticsearchConfig> {
    const config = await withRequestEm(this.configRepo).findOne({ where: { id }, relations: { grafanaInstance: true } });
    if (!config || !config.grafanaInstance) throw new NotFoundException('Elasticsearch connection not found');
    const access = await this.authzService.canAccessResource(userId, roles, { organization_id: config.organizationId, created_by: '' } as OwnedResource);
    if (!access.allowed) throw new NotFoundException('Elasticsearch connection not found');
    return config;
  }

  private async requireSameOrgConfig(configId: string, sut: SystemUnderTest, userId: string, roles: string[]): Promise<ElasticsearchConfig> {
    const config = await this.loadConfig(configId, userId, roles);
    if (config.organizationId !== sut.organization_id) {
      throw new BadRequestException('That Elasticsearch connection belongs to another organization than this system');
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
      if (mode === 'write' && (await this.authzService.canAccessResource(userId, roles, resource)).allowed) {
        throw new ForbiddenException('You cannot change this system');
      }
      throw new NotFoundException(notFound);
    }
    return sut;
  }

  private async loadQuery(id: string, userId: string, roles: string[]): Promise<ElasticsearchQuery> {
    const query = await withRequestEm(this.queryRepo).findOne({ where: { id } });
    if (!query) throw new NotFoundException('Elasticsearch panel not found');
    await this.loadSut(query.systemUnderTestId, userId, roles, 'write', 'Elasticsearch panel not found');
    return query;
  }

  private async requireCapability(userId: string, roles: string[], organizationId: string, capability: string): Promise<void> {
    const caps = await this.authzService.getCapabilities(userId, roles, organizationId);
    if (!caps.includes(capability as (typeof caps)[number])) {
      throw new ForbiddenException('You do not have permission to manage Elasticsearch connections in this organization');
    }
  }

  /** A unique violation is a 409 the user can act on, not a 500. No work follows it, so no SAVEPOINT. */
  // audit-skip: helper; every caller audits the saved row itself
  private async saveUnique<T extends object>(repo: Repository<T>, entity: T, conflictMessage: string): Promise<T> {
    try {
      return await withRequestEm(repo).save(entity);
    } catch (err) {
      if (err && typeof err === 'object' && (err as { code?: string }).code === '23505') throw new ConflictException(conflictMessage);
      throw err;
    }
  }
}

