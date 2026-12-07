import { Injectable, Logger, NotFoundException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { DynatraceConfig } from '../../entities';
import { DynatraceQuery } from '../../entities';
import { DynatraceEntityMapping } from '../../entities';
import { DsPanels } from '../../entities';
import { DsMetrics } from '../../entities';
import { MetricsSource } from '../../entities';
import { withRequestEm, withRequestQuery } from '../../common/db/request-em';
import { CreateDynatraceQueryDto } from './dto/create-dynatrace-query.dto';
import { UpdateDynatraceQueryDto } from './dto/update-dynatrace-query.dto';
import { CreateEntityMappingDto } from './dto/create-entity-mapping.dto';
import { generateDeterministicUuid } from '../../utils/uuid-generator';
import { DYNATRACE_HOST_COMPARE_SOURCE } from '../../constants/ds-compare-config.constants';
import { PROVISIONED_SLO_AUTO_DISABLED_KEY } from '@perfana/shared/constants';

/**
 * The dashboard a host's eight metric queries (one per HOST_METRICS entry) hang off. This string is the ONLY
 * carrier of host identity downstream (ds_metrics, the compare card, reports),
 * so it is built in exactly one place.
 */
export function hostDashboardLabel(hostDisplayName: string): string {
  return `Dynatrace host metrics ${hostDisplayName}`;
}

/**
 * Optional ownership tuple passed by the service layer when creating /
 * updating DQL queries and entity mappings. Lets the repository persist
 * `organization_id`, `created_by`, `updated_by` so the rows aren't created
 * with the "legacy null org" hatch that historically left them globally
 * mutable. The service derives `organizationId` from the parent
 * `DynatraceConfig` (the only resource that has the org assignment) and
 * passes the authenticated user as creator/updater.
 */
export interface QueryOwnership {
  organizationId?: string;
  createdBy?: string;
  updatedBy?: string;
}

@Injectable()
export class DynatraceRepository {
  private readonly logger = new Logger(DynatraceRepository.name);

  constructor(
    @InjectRepository(DynatraceConfig)
    private configRepo: Repository<DynatraceConfig>,
    @InjectRepository(DynatraceQuery)
    private queryRepo: Repository<DynatraceQuery>,
    @InjectRepository(DynatraceEntityMapping)
    private entityMappingRepo: Repository<DynatraceEntityMapping>,
    @InjectRepository(DsPanels)
    private panelsRepo: Repository<DsPanels>,
    @InjectRepository(DsMetrics)
    private metricsRepo: Repository<DsMetrics>,
    @InjectRepository(MetricsSource)
    private metricsSourceRepo: Repository<MetricsSource>,
    private dataSource: DataSource,
  ) {}

  /**
   * Upsert a MetricsSource row for a Dynatrace config + SUT/env/workload combination.
   * Returns the MetricsSource id so it can be stored on the DynatraceQuery row.
   *
   * Uses INSERT ... ON CONFLICT DO NOTHING via TypeORM upsert so concurrent calls
   * are safe — only one row is ever written for a given (sut, env, workload, configId).
   */
  private async ensureMetricsSourceExists(
    systemUnderTestId: string,
    testEnvironment: string,
    workload: string,
    dynatraceConfigId: string,
    configLabel: string,
    organizationId: string,
  ): Promise<string> {
    await withRequestEm(this.metricsSourceRepo).upsert(
      {
        systemUnderTestId,
        testEnvironment,
        workload,
        sourceType: 'dynatrace',
        sourceConfigId: dynatraceConfigId,
        externalRef: dynatraceConfigId,
        displayName: configLabel,
        displayLabel: workload,
        organizationId,
      },
      {
        conflictPaths: ['systemUnderTestId', 'testEnvironment', 'sourceType', 'externalRef', 'displayName', 'displayLabel'],
        skipUpdateIfNoValuesChanged: true,
      },
    );

    const row = await withRequestEm(this.metricsSourceRepo).findOneOrFail({
      where: {
        systemUnderTestId,
        testEnvironment,
        sourceType: 'dynatrace',
        externalRef: dynatraceConfigId,
        displayLabel: workload,
      },
    });

    return row.id;
  }

  private generatePanelId(dashboardLabel: string, panelTitle: string): number {
    const combined = `${dashboardLabel}-${panelTitle}`;
    let hash = 0;
    for (let i = 0; i < combined.length; i++) {
      const char = combined.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return Math.abs(hash) % 100000;
  }

  // Config Methods
  async findAll() {
    return withRequestEm(this.configRepo).find({
      order: { host: 'ASC' }
    });
  }

  async findByHost(host: string) {
    return withRequestEm(this.configRepo).findOne({ where: { host } });
  }

  async findById(id: string) {
    return withRequestEm(this.configRepo).findOne({ where: { id } });
  }

  /**
   * Configs for a host within the caller's organizations — up to TWO, so the caller
   * can refuse on ambiguity instead of taking an arbitrary row.
   *
   * `dynatrace_configs.host` carries no unique constraint: two organizations can
   * point at the same tenant, and `findByHost` (kept for create's duplicate check)
   * returns whichever row Postgres reads first. `accessibleOrgIds` is required:
   * `null` is a global admin, an empty array reads nothing.
   */
  async findByHostInOrgs(host: string, accessibleOrgIds: string[] | null) {
    if (accessibleOrgIds !== null && accessibleOrgIds.length === 0) return [];
    return withRequestEm(this.configRepo).find({
      where: accessibleOrgIds === null
        ? { host }
        : { host, organizationId: In(accessibleOrgIds) },
      order: { id: 'ASC' },
      take: 2,
    });
  }

  /**
   * Every config in the caller's organizations, oldest host first (`findAll`'s order).
   * `null` is a global admin; an empty array reads nothing.
   */
  async findAllInOrgs(accessibleOrgIds: string[] | null) {
    if (accessibleOrgIds === null) return this.findAll();
    if (accessibleOrgIds.length === 0) return [];
    return withRequestEm(this.configRepo).find({
      where: { organizationId: In(accessibleOrgIds) },
      order: { host: 'ASC' },
    });
  }

  async create(dto: {
    host: string;
    client_url?: string;
    api_token: string;
    dynatrace_type?: 'saas' | 'managed';
    label: string;
    platform_api_token?: string;
    perfana_test_run_id_attribute?: string;
    perfana_request_name_attribute?: string;
    use_proxy?: boolean;
    created_by?: string;
    updated_by?: string;
    organization_id?: string;
  }) {
    const config = this.configRepo.create({
      host: dto.host,
      clientUrl: dto.client_url,
      apiToken: dto.api_token,
      dynatraceType: dto.dynatrace_type || 'saas',
      label: dto.label,
      platformApiToken: dto.platform_api_token,
      perfanaTestRunIdAttribute: dto.perfana_test_run_id_attribute,
      perfanaRequestNameAttribute: dto.perfana_request_name_attribute,
      useProxy: dto.use_proxy ?? false,
      createdBy: dto.created_by,
      updatedBy: dto.updated_by,
      organizationId: dto.organization_id,
    });
    return withRequestEm(this.configRepo).save(config);
  }

  async update(
    id: string,
    dto: {
      client_url?: string;
      perfana_test_run_id_attribute?: string;
      perfana_request_name_attribute?: string;
      label?: string;
      api_token?: string;
      platform_api_token?: string;
      use_proxy?: boolean;
      updated_by?: string;
    },
  ) {
    const updateData: Partial<DynatraceConfig> = {};

    if (dto.client_url !== undefined) {
      // '' is the wire signal for "clear it", stored as NULL so the column has a
      // single unset representation. TypeORM's update() skips undefined but does
      // write null, hence the cast past the non-nullable property type.
      updateData.clientUrl = dto.client_url === '' ? (null as unknown as undefined) : dto.client_url;
    }
    if (dto.perfana_test_run_id_attribute !== undefined) {
      updateData.perfanaTestRunIdAttribute = dto.perfana_test_run_id_attribute;
    }
    if (dto.perfana_request_name_attribute !== undefined) {
      updateData.perfanaRequestNameAttribute = dto.perfana_request_name_attribute;
    }
    if (dto.label !== undefined) {
      updateData.label = dto.label;
    }
    if (dto.api_token !== undefined) {
      updateData.apiToken = dto.api_token;
    }
    if (dto.platform_api_token !== undefined) {
      updateData.platformApiToken = dto.platform_api_token;
    }
    if (dto.use_proxy !== undefined) {
      updateData.useProxy = dto.use_proxy;
    }
    if (dto.updated_by !== undefined) {
      updateData.updatedBy = dto.updated_by;
    }

    await withRequestEm(this.configRepo).update(id, updateData);

    const result = await withRequestEm(this.configRepo).findOne({ where: { id } });
    if (!result) {
      throw new NotFoundException(`Config with id ${id} not found after update`);
    }
    return result;
  }

  async delete(id: string) {
    await withRequestEm(this.configRepo).delete(id);
  }

  // DQL Methods
  async findAllQuery() {
    const results = await withRequestEm(this.queryRepo)
      .createQueryBuilder('query')
      .leftJoinAndSelect('query.dynatraceConfig', 'config')
      .orderBy('query.createdAt', 'DESC')
      .getMany();
    return results.map(this.mapEntityToDtoFields);
  }

  async findQueryBySystemAndEnvironment(systemId: string, environment: string, workload?: string) {
    const qb = withRequestEm(this.queryRepo)
      .createQueryBuilder('query')
      .leftJoinAndSelect('query.dynatraceConfig', 'config')
      .where('query.systemUnderTestId = :systemId', { systemId })
      .andWhere('query.testEnvironment = :environment', { environment });
    // workload is optional: SLO pickers are workload-agnostic (a Dynatrace
    // dashboard's panels are identical across workloads), cards still pass it.
    if (workload) qb.andWhere('query.workload = :workload', { workload });
    const results = await qb.orderBy('query.createdAt', 'DESC').getMany();
    return results.map(this.mapEntityToDtoFields);
  }

  private mapEntityToDtoFields(entity: DynatraceQuery) {
    return {
      id: entity.id,
      dynatraceConfigId: entity.dynatraceConfigId,
      systemUnderTestId: entity.systemUnderTestId,
      testEnvironment: entity.testEnvironment,
      workload: entity.workload,
      dashboardLabel: entity.dashboardLabel,
      applicationDashboardId: entity.applicationDashboardId,
      panelTitle: entity.panelTitle,
      panelId: entity.panelId,
      query: entity.query,
      matchMetricPattern: entity.matchMetricPattern,
      omitGroupByVariableFromMetricName: entity.omitGroupByVariableFromMetricName || [],
      templateVariables: entity.templateVariables || {},
      metricUnit: entity.metricUnit,
      metricName: entity.metricName,
      enabled: entity.enabled,
      dynatraceConfig: entity.dynatraceConfig ? {
        id: entity.dynatraceConfig.id,
        host: entity.dynatraceConfig.host,
        label: entity.dynatraceConfig.label,
        dynatraceType: entity.dynatraceConfig.dynatraceType,
      } : undefined,
      organizationId: entity.organizationId,
      createdBy: entity.createdBy,
      updatedBy: entity.updatedBy,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }

  async findQueryById(id: string) {
    const result = await withRequestEm(this.queryRepo)
      .createQueryBuilder('query')
      .leftJoinAndSelect('query.dynatraceConfig', 'config')
      .where('query.id = :id', { id })
      .getOne();
    return result ? this.mapEntityToDtoFields(result) : null;
  }

  async createQuery(dto: CreateDynatraceQueryDto, ownership?: QueryOwnership) {
    const panelId = dto.panelId || this.generatePanelId(dto.dashboardLabel, dto.panelTitle);

    const config = await withRequestEm(this.configRepo).findOne({ where: { id: dto.dynatraceConfigId } });
    const resolvedOrgId = ownership?.organizationId ?? config?.organizationId;
    const metricsSourceId = config && resolvedOrgId
      ? await this.ensureMetricsSourceExists(
          dto.systemUnderTestId,
          dto.testEnvironment,
          dto.workload || '',
          dto.dynatraceConfigId,
          config.label,
          resolvedOrgId,
        )
      : undefined;

    const query = this.queryRepo.create({
      dynatraceConfigId: dto.dynatraceConfigId,
      systemUnderTestId: dto.systemUnderTestId,
      testEnvironment: dto.testEnvironment,
      workload: dto.workload,
      dashboardLabel: dto.dashboardLabel,
      applicationDashboardId: dto.applicationDashboardId,
      metricsSourceId,
      panelTitle: dto.panelTitle,
      panelId: panelId,
      query: dto.query,
      matchMetricPattern: dto.matchMetricPattern,
      omitGroupByVariableFromMetricName: dto.omitGroupByVariableFromMetricName,
      templateVariables: dto.templateVariables,
      metricUnit: dto.metricUnit,
      metricName: dto.metricName,
      enabled: dto.enabled ?? true,
      organizationId: resolvedOrgId,
      createdBy: ownership?.createdBy,
      updatedBy: ownership?.updatedBy ?? ownership?.createdBy,
    });

    const result = await withRequestEm(this.queryRepo).save(query);
    return this.mapEntityToDtoFields(result);
  }

  async updateQuery(id: string, dto: UpdateDynatraceQueryDto, ownership?: QueryOwnership) {
    const updateData: Partial<DynatraceQuery> = {};

    if (ownership?.updatedBy !== undefined) {
      updateData.updatedBy = ownership.updatedBy;
    }
    if (dto.dynatraceConfigId !== undefined) updateData.dynatraceConfigId = dto.dynatraceConfigId;
    if (dto.systemUnderTestId !== undefined) updateData.systemUnderTestId = dto.systemUnderTestId;
    if (dto.testEnvironment !== undefined) updateData.testEnvironment = dto.testEnvironment;
    if (dto.workload !== undefined) updateData.workload = dto.workload;
    if (dto.dashboardLabel !== undefined) updateData.dashboardLabel = dto.dashboardLabel;
    if (dto.applicationDashboardId !== undefined) updateData.applicationDashboardId = dto.applicationDashboardId;
    if (dto.panelTitle !== undefined) updateData.panelTitle = dto.panelTitle;
    if (dto.panelId !== undefined) updateData.panelId = dto.panelId;
    if (dto.query !== undefined) updateData.query = dto.query;
    if (dto.matchMetricPattern !== undefined) updateData.matchMetricPattern = dto.matchMetricPattern;
    if (dto.omitGroupByVariableFromMetricName !== undefined) updateData.omitGroupByVariableFromMetricName = dto.omitGroupByVariableFromMetricName;
    if (dto.templateVariables !== undefined) updateData.templateVariables = dto.templateVariables;
    if (dto.metricUnit !== undefined) updateData.metricUnit = dto.metricUnit;
    if (dto.metricName !== undefined) updateData.metricName = dto.metricName;
    if (dto.enabled !== undefined) updateData.enabled = dto.enabled;

    const renamed = dto.dashboardLabel !== undefined || dto.panelTitle !== undefined;
    const current = renamed || dto.panelId !== undefined ? await this.findQueryById(id) : null;

    // If dashboardLabel or panelTitle are being updated but panelId is not explicitly provided, regenerate it
    if (renamed && dto.panelId === undefined) {
      if (current) {
        const finalDashboardLabel = dto.dashboardLabel !== undefined ? dto.dashboardLabel : current.dashboardLabel;
        const finalPanelTitle = dto.panelTitle !== undefined ? dto.panelTitle : current.panelTitle;
        updateData.panelId = this.generatePanelId(finalDashboardLabel, finalPanelTitle);
      }
    }

    await withRequestEm(this.queryRepo).update(id, updateData as unknown as QueryDeepPartialEntity<DynatraceQuery>);

    const result = await withRequestEm(this.queryRepo).findOne({ where: { id } });
    if (!result) {
      throw new NotFoundException(`Query with id ${id} not found after update`);
    }
    if (current?.applicationDashboardId && updateData.panelId !== undefined && updateData.panelId !== current.panelId) {
      await this.carryPanelIdForward(current.applicationDashboardId, current.panelId, result);
    }
    return this.mapEntityToDtoFields(result);
  }

  /**
   * A renamed query gets a new panel id (generatePanelId hashes label + title), and its new data
   * lands under that id. SLOs and ADAPT compare configs on the old id would find no statistics
   * from then on — an SLO reports "No targets found", which counts as a pass — and a
   * profile-provisioned SLO is never re-provisioned, because its row still exists. So move
   * them with the query. Touches every SLO on the panel, hand-made ones included, and leaves
   * `updated_by` alone so a profile SLO stays profile-owned.
   */
  private async carryPanelIdForward(applicationDashboardId: string, oldPanelId: number, query: DynatraceQuery) {
    const em = withRequestQuery(this.dataSource);
    await em.query(
      `UPDATE benchmarks
          SET panel_title = $4::text,
              configuration = configuration
                || jsonb_build_object('id', $3::text, 'title', $5::text || ' - ' || $4::text),
              updated_at = now()
        WHERE application_dashboard_id = $1 AND configuration->>'id' = $2::text`,
      [applicationDashboardId, String(oldPanelId), String(query.panelId), query.panelTitle, query.dashboardLabel],
    );
    await em.query(
      `UPDATE ds_compare_config c SET panel_id = $3
        WHERE c.application_dashboard_id = $1 AND c.panel_id = $2
          AND NOT EXISTS (SELECT 1 FROM ds_compare_config n WHERE n.application_dashboard_id = $1 AND n.panel_id = $3)`,
      [applicationDashboardId, oldPanelId, query.panelId],
    );
  }

  async deleteQuery(id: string) {
    const current = await withRequestEm(this.queryRepo).findOne({ where: { id } });
    await withRequestEm(this.queryRepo).delete(id);
    if (current?.applicationDashboardId) {
      await this.disableSlosWithoutQuery(current.applicationDashboardId, current.panelId, 'dynatrace-query-deleted');
    }
  }

  /**
   * Switch off the SLOs on an artificial Dynatrace dashboard whose panel no longer has a query
   * behind it (all panels when `panelId` is null): they can never see data again. Disabled,
   * not deleted, so their check results stay. The marker lets grafana-sync switch a
   * profile-provisioned one back on if the host is mapped again; a hand-made one stays off.
   */
  private async disableSlosWithoutQuery(applicationDashboardId: string, panelId: number | null, reason: string) {
    await withRequestQuery(this.dataSource).query(
      `UPDATE benchmarks b
          SET enabled = false,
              metadata = COALESCE(b.metadata, '{}'::jsonb) || jsonb_build_object($3::text, $4::text),
              updated_at = now()
        WHERE b.application_dashboard_id = $1 AND b.enabled
          AND ($2::text IS NULL OR b.configuration->>'id' = $2::text)
          AND NOT EXISTS (
            SELECT 1 FROM dynatrace_queries dq
             WHERE dq.application_dashboard_id = $1 AND dq.panel_id::text = b.configuration->>'id'
          )`,
      [applicationDashboardId, panelId === null ? null : String(panelId), PROVISIONED_SLO_AUTO_DISABLED_KEY, reason],
    );
  }

  /**
   * The artificial dashboard an existing query in THIS scope already hangs off, or null.
   *
   * Scoped by all four columns on purpose. Keyed on `dashboardLabel` alone it matched any
   * query anywhere — `dynatrace_queries` has only a PK, and `copyQueries` deliberately
   * writes the same label into other scopes — so `createQuerySmart` reused another
   * system's or workload's `application_dashboard_id`, and its metrics, ds_compare_config
   * rows and ADAPT verdicts landed on that scope's dashboard. It also short-circuited the
   * deterministic id beside it, which is the only dedupe an artificial dashboard has left
   * since it stopped carrying `grafana_instance_id`. See "An artificial Dynatrace dashboard
   * is per-workload, but its unique constraint is not" in apps/api/CLAUDE.md.
   */
  async findDashboardByLabel(
    dashboardLabel: string,
    systemUnderTestId: string,
    testEnvironment: string,
    workload: string,
  ) {
    const result = await withRequestEm(this.queryRepo).findOne({
      where: { dashboardLabel, systemUnderTestId, testEnvironment, workload },
      // dynatrace_queries has only a PK, so one scope can hold several rows — and while
      // the lookup was unscoped they could hold DIFFERENT applicationDashboardIds. Without
      // an order the reuse arm would still return an arbitrary one of those, which looks
      // scoped and correct. Oldest wins, so the answer is at least stable across calls.
      order: { createdAt: 'ASC' },
      select: ['applicationDashboardId']
    });
    return result?.applicationDashboardId || null;
  }

  async createQueryWithSharedUuid(
    dto: CreateDynatraceQueryDto,
    applicationDashboardId: string,
    ownership?: QueryOwnership,
  ) {
    const panelId = dto.panelId || this.generatePanelId(dto.dashboardLabel, dto.panelTitle);

    const config = await withRequestEm(this.configRepo).findOne({ where: { id: dto.dynatraceConfigId } });
    const resolvedOrgId = ownership?.organizationId ?? config?.organizationId;
    const metricsSourceId = config && resolvedOrgId
      ? await this.ensureMetricsSourceExists(
          dto.systemUnderTestId,
          dto.testEnvironment,
          dto.workload || '',
          dto.dynatraceConfigId,
          config.label,
          resolvedOrgId,
        )
      : undefined;

    const query = this.queryRepo.create({
      dynatraceConfigId: dto.dynatraceConfigId,
      systemUnderTestId: dto.systemUnderTestId,
      testEnvironment: dto.testEnvironment,
      workload: dto.workload,
      dashboardLabel: dto.dashboardLabel,
      applicationDashboardId: applicationDashboardId,
      metricsSourceId,
      panelTitle: dto.panelTitle,
      panelId: panelId,
      query: dto.query,
      matchMetricPattern: dto.matchMetricPattern,
      omitGroupByVariableFromMetricName: dto.omitGroupByVariableFromMetricName,
      templateVariables: dto.templateVariables,
      metricUnit: dto.metricUnit,
      metricName: dto.metricName,
      enabled: dto.enabled ?? true,
      organizationId: resolvedOrgId,
      createdBy: ownership?.createdBy,
      updatedBy: ownership?.updatedBy ?? ownership?.createdBy,
    });

    const result = await withRequestEm(this.queryRepo).save(query);
    return this.mapEntityToDtoFields(result);
  }

  async bulkCreateQueryWithSharedUuid(
    dtoList: CreateDynatraceQueryDto[],
    applicationDashboardId: string,
    ownership?: QueryOwnership,
  ) {
    // All DTOs in a bulk import must share the same config/sut/env/workload — we resolve
    // MetricsSource once from the first DTO and apply it to all rows.
    const firstDto = dtoList[0];
    let metricsSourceId: string | undefined;
    let parentOrgId: string | undefined;

    if (firstDto && dtoList.length > 1) {
      const mismatch = dtoList.find(
        dto =>
          dto.dynatraceConfigId !== firstDto.dynatraceConfigId ||
          dto.systemUnderTestId !== firstDto.systemUnderTestId ||
          dto.testEnvironment !== firstDto.testEnvironment ||
          dto.workload !== firstDto.workload,
      );
      if (mismatch) {
        throw new Error(
          'bulkCreateQueryWithSharedUuid: all DTOs must share the same dynatraceConfigId, systemUnderTestId, testEnvironment, and workload',
        );
      }
    }

    if (firstDto) {
      const config = await withRequestEm(this.configRepo).findOne({ where: { id: firstDto.dynatraceConfigId } });
      if (config) {
        parentOrgId = ownership?.organizationId ?? config.organizationId;
        metricsSourceId = await this.ensureMetricsSourceExists(
          firstDto.systemUnderTestId,
          firstDto.testEnvironment,
          firstDto.workload || '',
          firstDto.dynatraceConfigId,
          config.label,
          parentOrgId,
        );
      }
    }

    const querys = dtoList.map(dto => this.queryRepo.create({
      dynatraceConfigId: dto.dynatraceConfigId,
      systemUnderTestId: dto.systemUnderTestId,
      testEnvironment: dto.testEnvironment,
      workload: dto.workload,
      dashboardLabel: dto.dashboardLabel,
      applicationDashboardId: applicationDashboardId,
      metricsSourceId,
      panelTitle: dto.panelTitle,
      panelId: dto.panelId || this.generatePanelId(dto.dashboardLabel, dto.panelTitle),
      query: dto.query,
      matchMetricPattern: dto.matchMetricPattern,
      omitGroupByVariableFromMetricName: dto.omitGroupByVariableFromMetricName,
      templateVariables: dto.templateVariables,
      metricUnit: dto.metricUnit,
      metricName: dto.metricName,
      organizationId: ownership?.organizationId ?? parentOrgId,
      createdBy: ownership?.createdBy,
      updatedBy: ownership?.updatedBy ?? ownership?.createdBy,
    }));

    const results = await withRequestEm(this.queryRepo).save(querys);
    return results.map(this.mapEntityToDtoFields);
  }

  // SLO Support Methods
  async getDistinctDashboardLabels(systemId: string, environment: string, workload?: string) {
    const qb = withRequestEm(this.queryRepo)
      .createQueryBuilder('query')
      .select('DISTINCT query.dashboardLabel', 'dashboardLabel')
      .where('query.systemUnderTestId = :systemId', { systemId })
      .andWhere('query.testEnvironment = :environment', { environment });
    if (workload) qb.andWhere('query.workload = :workload', { workload });
    const results = await qb.orderBy('query.dashboardLabel', 'ASC').getRawMany();

    // A host dashboard's only carrier of host identity is its label, so join the
    // host's labels back on by name here — every consumer (compare card, report
    // config, report HTML) reads this one endpoint and gets them for free.
    const hostLabels = await this.getHostLabelsByDashboardLabel(systemId, environment, workload);

    return results.map(row => ({
      dashboardLabel: row.dashboardLabel,
      hostLabels: hostLabels[row.dashboardLabel] ?? [],
    }));
  }

  /**
   * `dashboard_label` → the host's labels, for every HOST mapping in scope.
   * Mirrors the label createHostMetricQueries builds; a mapping whose host was
   * never given labels is simply absent.
   */
  async getHostLabelsByDashboardLabel(
    systemId: string,
    environment?: string,
    workload?: string,
  ): Promise<Record<string, string[]>> {
    const qb = withRequestEm(this.entityMappingRepo)
      .createQueryBuilder('mapping')
      .select(['mapping.entityDisplayName', 'mapping.labels'])
      .where('mapping.systemUnderTestId = :systemId', { systemId })
      .andWhere(`mapping.entityType = 'HOST'`)
      .andWhere('cardinality(mapping.labels) > 0');
    if (environment) {
      qb.andWhere('(mapping.testEnvironment IS NULL OR mapping.testEnvironment = :environment)', { environment });
    }
    if (workload) {
      qb.andWhere('(mapping.workload IS NULL OR mapping.workload = :workload)', { workload });
    }

    const map: Record<string, string[]> = {};
    for (const mapping of await qb.getMany()) {
      map[hostDashboardLabel(mapping.entityDisplayName)] = mapping.labels ?? [];
    }
    return map;
  }

  async getPanelTitlesForDashboard(systemId: string, environment: string, workload: string | undefined, dashboardLabel: string) {
    const qb = withRequestEm(this.queryRepo)
      .createQueryBuilder('query')
      .select(['query.panelTitle', 'query.panelId', 'query.applicationDashboardId', 'query.metricsSourceId', 'query.metricUnit'])
      .where('query.systemUnderTestId = :systemId', { systemId })
      .andWhere('query.testEnvironment = :environment', { environment })
      .andWhere('query.dashboardLabel = :dashboardLabel', { dashboardLabel });
    if (workload) qb.andWhere('query.workload = :workload', { workload });
    const results = await qb.orderBy('query.panelTitle', 'ASC').getMany();

    // Remove duplicates based on panel_title
    const uniqueItems = Array.from(
      new Map(results.map(item => [item.panelTitle, item])).values()
    );

    return uniqueItems.map(item => ({
      panelTitle: item.panelTitle,
      panelId: item.panelId,
      applicationDashboardId: item.applicationDashboardId,
      metricsSourceId: item.metricsSourceId,
      metricUnit: item.metricUnit
    }));
  }

  // Entity Mapping Methods
  /**
   * @param accessibleOrgIds - Required on purpose: `null` reads every organization
   *   (global admin, or a system path that authorized its scope already); an array
   *   restricts the read to mappings owned by those organizations, and an empty array
   *   reads nothing. As an optional parameter a forgotten argument would silently
   *   restore the cross-tenant read — there is no RLS backstop on a default deploy.
   */
  async getEntityMappings(
    accessibleOrgIds: string[] | null,
    systemId?: string,
    environment?: string,
    workload?: string,
  ) {
    // `IN (:...orgIds)` on an empty array renders `IN ()`, a syntax error.
    if (accessibleOrgIds !== null && accessibleOrgIds.length === 0) return [];

    const queryBuilder = withRequestEm(this.entityMappingRepo)
      .createQueryBuilder('mapping')
      .leftJoinAndSelect('mapping.dynatraceConfig', 'config')
      .orderBy('mapping.createdAt', 'DESC');

    if (accessibleOrgIds !== null) {
      queryBuilder.andWhere('mapping.organizationId IN (:...accessibleOrgIds)', { accessibleOrgIds });
    }

    if (!systemId) {
      const results = await queryBuilder.getMany();
      return results.map(entity => this.mapEntityMappingToDtoFieldsWithLabel(entity));
    }

    // Hierarchical query - get all levels
    const conditions = [];

    // Level 1: System level
    conditions.push('(mapping.systemUnderTestId = :systemId AND mapping.testEnvironment IS NULL AND mapping.workload IS NULL)');

    // Level 2: Environment level
    if (environment) {
      conditions.push('(mapping.systemUnderTestId = :systemId AND mapping.testEnvironment = :environment AND mapping.workload IS NULL)');

      // Level 3: Workload level
      if (workload) {
        conditions.push('(mapping.systemUnderTestId = :systemId AND mapping.testEnvironment = :environment AND mapping.workload = :workload)');
      }
    }

    queryBuilder.andWhere(`(${conditions.join(' OR ')})`, { systemId, environment, workload });

    const results = await queryBuilder.getMany();

    // Remove duplicates and sort
    const uniqueResults = results.filter((item, index, arr) =>
      arr.findIndex(i => i.id === item.id) === index
    ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return uniqueResults.map(entity => this.mapEntityMappingToDtoFieldsWithLabel(entity));
  }

  async getEntityMappingById(id: string) {
    const result = await withRequestEm(this.entityMappingRepo).findOne({ where: { id } });
    return result ? this.mapEntityMappingToDtoFields(result) : null;
  }

  async createEntityMapping(dto: CreateEntityMappingDto, ownership?: QueryOwnership) {
    let parentOrgId: string | undefined;
    if (!ownership?.organizationId) {
      const parentConfig = await withRequestEm(this.configRepo).findOne({
        where: { id: dto.dynatraceConfigId },
        select: ['organizationId'],
      });
      parentOrgId = parentConfig?.organizationId;
    }

    const mapping = this.entityMappingRepo.create({
      dynatraceConfigId: dto.dynatraceConfigId,
      systemUnderTestId: dto.systemUnderTestId,
      testEnvironment: dto.testEnvironment,
      workload: dto.workload,
      entityId: dto.entityId,
      entityDisplayName: dto.entityDisplayName,
      entityType: dto.entityType,
      level: dto.level,
      labels: dto.labels ?? [],
      organizationId: ownership?.organizationId ?? parentOrgId,
      createdBy: ownership?.createdBy,
      updatedBy: ownership?.updatedBy ?? ownership?.createdBy,
    });

    try {
      const result = await withRequestEm(this.entityMappingRepo).save(mapping);

      // Fetch with joined config to get the label
      const entityWithConfig = await withRequestEm(this.entityMappingRepo)
        .createQueryBuilder('mapping')
        .leftJoinAndSelect('mapping.dynatraceConfig', 'config')
        .where('mapping.id = :id', { id: result.id })
        .getOne();

      return entityWithConfig ? this.mapEntityMappingToDtoFieldsWithLabel(entityWithConfig) : this.mapEntityMappingToDtoFields(result);
    } catch (error) {
      // Check if this is a unique constraint violation
      if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
        // PostgreSQL unique constraint violation error code
        const levelDisplay = dto.level === 'sut' ? 'system' : dto.level === 'sut_testenv' ? 'environment' : 'workload';
        throw new ConflictException(`This entity is already mapped to this ${levelDisplay}. Please remove the existing mapping first.`);
      }
      throw error;
    }
  }

  async deleteEntityMapping(id: string) {
    await withRequestEm(this.entityMappingRepo).delete(id);
  }

  async updateEntityMappingLabels(id: string, labels: string[], updatedBy?: string) {
    await withRequestEm(this.entityMappingRepo).update(id, { labels, updatedBy });
    const result = await withRequestEm(this.entityMappingRepo)
      .createQueryBuilder('mapping')
      .leftJoinAndSelect('mapping.dynatraceConfig', 'config')
      .where('mapping.id = :id', { id })
      .getOne();
    if (!result) {
      throw new NotFoundException(`Dynatrace entity mapping with ID ${id} not found`);
    }
    return this.mapEntityMappingToDtoFieldsWithLabel(result);
  }

  /**
   * Every label ever used, for the add/edit autocomplete. RLS scopes it to the
   * caller's organisations, so no explicit org filter is needed here.
   */
  async getDistinctEntityLabels(): Promise<string[]> {
    const rows = await withRequestEm(this.entityMappingRepo)
      .createQueryBuilder('mapping')
      .select('DISTINCT unnest(mapping.labels)', 'label')
      .orderBy('label', 'ASC')
      .getRawMany<{ label: string }>();
    return rows.map((r) => r.label).filter(Boolean);
  }

  /**
   * Delete the metric queries a HOST mapping owns, plus the ADAPT compare configs
   * created beside them. There is no FK from a query to its host — the link is the
   * deterministic dashboard id built from the host's display name in
   * `createHostMetricQueries` — so this recomputes it and deletes by that.
   *
   * The artificial `application_dashboards` row is deliberately LEFT IN PLACE.
   * Thirteen tables reference it ON DELETE NO ACTION, `ds_metrics` and
   * `ds_metric_statistics` among them, so deleting it fails outright on any host
   * that ever collected a data point — i.e. every host worth deleting. The rows it
   * anchors are that host's history and outlive its mapping; without the queries
   * nothing new is collected, and without the compare configs ADAPT stops
   * evaluating a metric that can no longer produce data.
   */
  async deleteHostMetricQueries(applicationDashboardId: string): Promise<number> {
    const { affected } = await withRequestEm(this.queryRepo).delete({ applicationDashboardId });
    // Same request transaction as the mapping delete, so a rollback takes all of it.
    await withRequestQuery(this.dataSource).query(
      `DELETE FROM ds_compare_config WHERE application_dashboard_id = $1`,
      [applicationDashboardId],
    );
    await this.disableSlosWithoutQuery(applicationDashboardId, null, 'dynatrace-host-unmapped');
    return affected ?? 0;
  }

  /**
   * The organisation a system under test belongs to, or null when the caller
   * cannot see that system at all — RLS scopes the read, so "invisible" and
   * "missing" are the same answer here, which is what the copy endpoints want.
   */
  async getSystemOrganizationId(systemUnderTestId: string): Promise<string | null> {
    const rows = await withRequestQuery(this.dataSource).query<Array<{ organization_id: string }>>(
      `SELECT organization_id FROM systems_under_test WHERE id = $1`,
      [systemUnderTestId],
    );
    return rows?.[0]?.organization_id ?? null;
  }

  /** How many queries already hang off an (artificial) dashboard. */
  async countQueriesForDashboard(applicationDashboardId: string): Promise<number> {
    return withRequestEm(this.queryRepo).count({ where: { applicationDashboardId } });
  }

  private mapEntityMappingToDtoFields(entity: DynatraceEntityMapping) {
    return {
      id: entity.id,
      dynatraceConfigId: entity.dynatraceConfigId,
      systemUnderTestId: entity.systemUnderTestId,
      testEnvironment: entity.testEnvironment,
      workload: entity.workload,
      entityId: entity.entityId,
      entityDisplayName: entity.entityDisplayName,
      entityType: entity.entityType,
      level: entity.level,
      labels: entity.labels ?? [],
      organizationId: entity.organizationId,
      createdBy: entity.createdBy,
      updatedBy: entity.updatedBy,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }

  private mapEntityMappingToDtoFieldsWithLabel(entity: DynatraceEntityMapping) {
    return {
      id: entity.id,
      dynatraceConfigId: entity.dynatraceConfigId,
      dynatraceLabel: entity.dynatraceConfig?.label || null,
      systemUnderTestId: entity.systemUnderTestId,
      testEnvironment: entity.testEnvironment,
      workload: entity.workload,
      entityId: entity.entityId,
      entityDisplayName: entity.entityDisplayName,
      entityType: entity.entityType,
      level: entity.level,
      labels: entity.labels ?? [],
      // Needed by the service to resolve per-row capabilities for _permissions.
      organizationId: entity.organizationId,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }

  /**
   * Generate a deterministic UUID for a Dynatrace dashboard
   * Used by the service to create consistent dashboard IDs
   */
  generateDynatraceDashboardUuid(
    systemUnderTestId: string,
    testEnvironment: string,
    dashboardLabel: string,
    workload: string
  ): string {
    const input = `${systemUnderTestId}-${testEnvironment}-${workload}-dynatrace-${dashboardLabel}`;
    return generateDeterministicUuid(input);
  }

  /**
   * Generate a dashboard UID for Grafana integration
   */
  private generateDynatraceDashboardUid(dashboardLabel: string): string {
    // Sanitize dashboard label for use in UID (lowercase, replace spaces/special chars with hyphens)
    const sanitized = dashboardLabel
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-') // Replace multiple consecutive hyphens with single hyphen
      .replace(/^-|-$/g, ''); // Remove leading/trailing hyphens

    return `dynatrace-${sanitized}`;
  }

  /**
   * Ensure artificial dashboard exists for Dynatrace queries
   * Creates both grafana_dashboards and application_dashboards entries if they don't exist
   * Uses deterministic UUID generation to ensure the same dashboard is reused
   *
   * @param systemUnderTestId - System under test UUID
   * @param testEnvironment - Test environment (e.g., "production")
   * @param workload - Workload identifier
   * @param dashboardLabel - Dashboard label (e.g., "Host: hostname")
   * @param applicationDashboardId - Pre-generated application dashboard ID
   * @returns Promise<void>
   */
  async ensureArtificialDashboardExists(
    systemUnderTestId: string,
    testEnvironment: string,
    workload: string,
    dashboardLabel: string,
    applicationDashboardId: string,
    organizationId: string
  ): Promise<void> {
    const dashboardUid = this.generateDynatraceDashboardUid(dashboardLabel);

    this.logger.log(
      `Ensuring artificial dashboard exists for ${dashboardLabel} (workload: ${workload})`
    );

    // Use a transaction to ensure atomicity
    await this.dataSource.transaction(async (manager) => {
      // Get the first available grafana instance
      const grafanaInstances = await manager.query<Array<{ id: string }>>(
        `SELECT id FROM grafana_instances LIMIT 1`
      );

      if (!grafanaInstances || grafanaInstances.length === 0) {
        throw new Error(
          'No Grafana instances found in database - cannot create Dynatrace dashboard'
        );
      }

      const grafanaInstanceId = grafanaInstances[0]!.id;

      // Check if synthetic grafana_dashboard exists for this UID
      const grafanaDashboardExists = await manager.query(
        `SELECT id FROM grafana_dashboards WHERE uid = $1 AND grafana_instance_id = $2`,
        [dashboardUid, grafanaInstanceId]
      );

      let grafanaDashboardId: string;

      if (!grafanaDashboardExists || grafanaDashboardExists.length === 0) {
        // Create synthetic grafana_dashboard with grafana_id in 800000+ range
        // This distinguishes Dynatrace dashboards from performance test metrics (900000+)
        const syntheticGrafanaId = Math.floor(Math.random() * 100000) + 800000;

        const result = await manager.query<Array<{ id: string }>>(
          `INSERT INTO grafana_dashboards (
            grafana_instance_id, grafana_id, uid, name, panels, organization_id
          ) VALUES ($1, $2, $3, $4, $5, $6)
          RETURNING id`,
          [
            grafanaInstanceId,
            syntheticGrafanaId,
            dashboardUid,
            dashboardLabel,
            JSON.stringify([]), // Empty panels array
            organizationId,
          ]
        );
        grafanaDashboardId = result[0]!.id;
        this.logger.log(
          `Created synthetic grafana_dashboard: ${grafanaDashboardId} (grafana_id: ${syntheticGrafanaId})`
        );
      } else {
        grafanaDashboardId = grafanaDashboardExists[0].id;
      }

      // Check if application_dashboard exists
      const appDashboardExists = await manager.query(
        `SELECT id FROM application_dashboards WHERE id = $1`,
        [applicationDashboardId]
      );

      if (!appDashboardExists || appDashboardExists.length === 0) {
        // grafana_instance_id is deliberately left NULL. A Dynatrace dashboard is
        // per-workload — the id is derived from (system, environment, workload, label) —
        // but uq_application_dashboards_unique is
        // (system, environment, grafana_instance_id, dashboard_uid, dashboard_label),
        // with no workload and a dashboard_uid built from the label alone. Filling the
        // column with "the first Grafana instance" made the second workload's row collide
        // with the first's, the ON CONFLICT swallowed it, and the ds_compare_config insert
        // that reads its organization_id then failed the NOT NULL. NULL never collides in a
        // btree unique, so the per-workload row can finally be written.
        //
        // The price is that `uq_application_dashboards_unique` no longer fires on these rows
        // at all, and `ON CONFLICT (id)` becomes their ONLY dedupe. That is sound only while
        // every caller passes a DETERMINISTIC id — `generateDynatraceDashboardUuid`, which
        // hashes the workload in. `createQuerySmart` and `bulkImportQuery` used `randomUUID()`
        // and were changed with this fix; a new caller that reintroduces one will silently
        // insert a duplicate dashboard per call instead of raising. The target stays named for
        // the same reason: a bare `DO NOTHING` would swallow every other constraint too,
        // which is a quieter version of the bug this comment is about.
        //
        // (The worker has a near-twin of this insert in
        // apps/worker/src/pipelines/helpers/dynatrace-dashboard-manager.ts that also omits the
        // column, but it is NOT a precedent to lean on: nothing outside its own tests calls it
        // — `DynatracePipeline` uses the stored `applicationDashboardId` instead — and its uuid
        // formula differs from this one when the workload is empty.)
        await manager.query(
          `INSERT INTO application_dashboards (
            id, system_under_test_id, test_environment,
            grafana_dashboard_id,
            dashboard_name, dashboard_uid, dashboard_label, organization_id
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (id) DO NOTHING`,
          [
            applicationDashboardId,
            systemUnderTestId,
            testEnvironment,
            grafanaDashboardId,
            dashboardLabel,
            dashboardUid,
            dashboardLabel,
            organizationId,
          ]
        );

        this.logger.log(`Created Dynatrace application_dashboard: ${applicationDashboardId}`);
      }
    });
  }

  /**
   * Create ds_compare_config entry for a Dynatrace metric
   * This enables the metric to be included in anomaly detection and comparison
   *
   * @param systemUnderTestId - System under test UUID
   * @param testEnvironment - Test environment
   * @param workload - Workload identifier
   * @param applicationDashboardId - Application dashboard UUID
   * @param panelId - Panel ID (hash-based)
   * @param panelTitle - Panel title (metric name)
   * @param metricSelector - Dynatrace metric selector (used to determine classification)
   * @returns Promise<void>
   */
  async createDsCompareConfigForMetric(
    systemUnderTestId: string,
    testEnvironment: string,
    workload: string,
    applicationDashboardId: string,
    panelId: number,
    panelTitle: string,
    metricSelector: string
  ): Promise<void> {
    // Determine classification and higherIsBetter based on metric type
    const classification = 'USE_utilization';
    let higherIsBetter: boolean | null = false;

    // Network Traffic is informational (higherIsBetter: null)
    if (metricSelector.includes('builtin:host.net.nic.traffic')) {
      higherIsBetter = null;
    }

    const configData = {
      metricClassification: {
        classification,
        higherIsBetter,
      },
      thresholds: {
        aggregation: 'mean',
        percentageThreshold: 0.10,
        iqrThreshold: 2.0,
        absoluteThreshold: null,
      },
      ignore: false,
      source: DYNATRACE_HOST_COMPARE_SOURCE,
    };

    // Use a transaction to ensure atomicity
    await this.dataSource.transaction(async (manager) => {
      const existingConfig = await manager.query(
        // Scoped exactly like uniq_ds_compare_config_panel — (system, environment,
        // workload, application_dashboard_id, panel_id) WHERE metric_name IS NULL. The
        // dashboard id is per-workload today, but the index is what decides whether the
        // insert below would collide.
        `SELECT id FROM ds_compare_config
         WHERE system_under_test_id = $1
         AND test_environment = $2
         AND workload = $3
         AND application_dashboard_id = $4
         AND panel_id = $5
         AND metric_name IS NULL`,
        [systemUnderTestId, testEnvironment, workload, applicationDashboardId, panelId]
      );

      if (!existingConfig || existingConfig.length === 0) {
        // Ownership is inherited from the parent dashboard (which inherits from its SUT at
        // creation). Read it first rather than as a subquery in the INSERT: a missing or
        // invisible dashboard then says so, instead of quietly substituting NULL and
        // surfacing as `null value in column "organization_id" ... violates not-null`.
        // NOTE: this runs on the plain pooled connection, not withRequestEm — under a
        // least-privilege deploy (no rolbypassrls) the lookup would return zero rows. Same
        // deployment constraint as the documented api_keys carve-out in apps/api/CLAUDE.md.
        const owner = await manager.query<Array<{ organization_id: string; team_id: string | null }>>(
          `SELECT organization_id, team_id FROM application_dashboards WHERE id = $1`,
          [applicationDashboardId]
        );
        if (!owner || owner.length === 0) {
          throw new Error(
            `Cannot create ds_compare_config for ${panelTitle}: application_dashboard ${applicationDashboardId} does not exist`
          );
        }

        await manager.query(
          // The probe above is not atomic under READ COMMITTED, so two concurrent
          // createHostMetricQueries for one host (a double-clicked Add host, or a copy
          // racing a manual add) both reach this insert. The conflict target is
          // uniq_ds_compare_config_panel, partial index and all; the row already being
          // there is the outcome this method wanted anyway.
          `INSERT INTO ds_compare_config (
            system_under_test_id, test_environment, workload,
            application_dashboard_id, panel_id, config_data, organization_id, team_id
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (system_under_test_id, test_environment, workload,
                       application_dashboard_id, panel_id)
            WHERE metric_name IS NULL
            DO NOTHING`,
          [
            systemUnderTestId,
            testEnvironment,
            workload,
            applicationDashboardId,
            panelId,
            JSON.stringify(configData),
            owner[0]!.organization_id,
            owner[0]!.team_id,
          ]
        );

        this.logger.log(
          `Created ds_compare_config for ${panelTitle} (panel_id: ${panelId})`
        );
      } else {
        this.logger.log(
          `ds_compare_config already exists for ${panelTitle} (panel_id: ${panelId})`
        );
      }
    });
  }

  // Metric Names from ds_metrics for Dynatrace Card
  async getMetricNames(testRunId?: string) {
    try {
      // Query panels with JSONB field where panel->description = 'perfana-request-names'
      const panels = await this.panelsRepo
        .createQueryBuilder('panel')
        .select(['panel.test_run_id', 'panel.application_dashboard_id', 'panel.panel_id'])
        .where("panel.panel->>'description' = :description", { description: 'perfana-request-names' })
        .andWhere('panel.test_run_id = :testRunId', { testRunId })
        .getMany();

      if (!panels || panels.length === 0) {
        return [];
      }

      // Build conditions for matching metrics - query for all matching test_run/dashboard/panel combinations
      const conditions = panels.map(panel => ({
        test_run_id: panel.test_run_id,
        application_dashboard_id: panel.application_dashboard_id,
        panel_id: panel.panel_id
      }));

      // Get distinct metric names from matching metrics using safe query builder
      const queryBuilder = this.metricsRepo
        .createQueryBuilder('metric')
        .select('DISTINCT metric.metric_name', 'metric_name');

      // Build OR conditions safely using query builder methods
      queryBuilder.where('1 = 0'); // Start with false condition
      conditions.forEach((condition, index) => {
        queryBuilder.orWhere(
          'metric.test_run_id = :testRunId' + index +
          ' AND metric.application_dashboard_id = :dashboardId' + index +
          ' AND metric.panel_id = :panelId' + index,
          {
            [`testRunId${index}`]: condition.test_run_id,
            [`dashboardId${index}`]: condition.application_dashboard_id,
            [`panelId${index}`]: condition.panel_id,
          }
        );
      });

      const metrics = await queryBuilder
        .orderBy('metric.metric_name', 'ASC')
        .getRawMany();

      // Get unique metric names
      const uniqueMetrics = metrics
        .map((row: { metric_name: string }) => row.metric_name)
        .filter((name): name is string => name != null);

      this.logger.log(`Found ${uniqueMetrics.length} metric names for test run ${testRunId}`);
      return uniqueMetrics;
    } catch (error) {
      this.logger.error(`Error getting metric names for test run ${testRunId}:`, error);
      return [];
    }
  }
}
