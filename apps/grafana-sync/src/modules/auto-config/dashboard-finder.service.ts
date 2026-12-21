import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ProfileGrafanaDashboard,
  GrafanaDashboard,
  GrafanaInstance,
  ApplicationDashboard,
  TestRun,
} from '@perfana/shared/entities';
import { RUN_WINDOW_PAD_MS } from '@perfana/shared/database/run-window';
import { DashboardUid } from './dashboard-uid.util';
import { DashboardVariable } from './types';
import { resolveGrafanaInstanceByLabel } from './grafana-instance-resolver';
import { ownerLabel, ownerSutName, ownerTestEnvironment } from './additional-monitoring';

@Injectable()
export class DashboardFinderService {
  private readonly logger = new Logger(DashboardFinderService.name);

  constructor(
    @InjectRepository(ProfileGrafanaDashboard)
    private profileDashboardRepo: Repository<ProfileGrafanaDashboard>,
    @InjectRepository(GrafanaDashboard)
    private grafanaDashboardRepo: Repository<GrafanaDashboard>,
    @InjectRepository(GrafanaInstance)
    private grafanaInstanceRepo: Repository<GrafanaInstance>,
    @InjectRepository(ApplicationDashboard)
    private applicationDashboardRepo: Repository<ApplicationDashboard>,
  ) {}

  async findAutoConfigGrafanaDashboards(
    organizationIds?: string[],
  ): Promise<ProfileGrafanaDashboard[]> {
    try {
      if (organizationIds && organizationIds.length > 0) {
        return await this.profileDashboardRepo
          .createQueryBuilder('pgd')
          .where('(pgd.organization_id IN (:...orgIds) OR pgd.organization_id IS NULL)', {
            orgIds: organizationIds,
          })
          .getMany();
      }
      return (await this.profileDashboardRepo.find()) ?? [];
    } catch (e) {
      this.logger.error('findAutoConfigGrafanaDashboards failed:', e);
      return [];
    }
  }

  /** See {@link resolveGrafanaInstanceByLabel} — scoped, and fails closed on ambiguity. */
  private resolveGrafanaInstanceByLabel(
    label: string,
    organizationId?: string | null,
  ): Promise<GrafanaInstance | null> {
    return resolveGrafanaInstanceByLabel(
      this.grafanaInstanceRepo,
      this.logger,
      label,
      organizationId,
    );
  }

  async findGrafanaDashboardOrNull(
    grafana: string,
    dashboardUids: string[],
    organizationId?: string | null,
  ): Promise<GrafanaDashboard | null> {
    try {
      const grafanaInstance = await this.resolveGrafanaInstanceByLabel(grafana, organizationId);

      if (!grafanaInstance) {
        return null;
      }

      const data = await this.grafanaDashboardRepo
        .createQueryBuilder('gd')
        .where('gd.grafanaInstanceId = :grafanaInstanceId', {
          grafanaInstanceId: grafanaInstance.id,
        })
        .andWhere('gd.uid IN (:...uids)', { uids: dashboardUids })
        .getMany();

      if (!data || data.length === 0) {
        return null;
      }

      if (data.length > 1) {
        throw new Error(
          `Found more than one Grafana dashboard with uid '${dashboardUids}' for Grafana '${grafana}'`,
        );
      }

      const row = data[0];
      // Set grafanaInstance so consumers can access .grafanaInstance.label
      row.grafanaInstance = grafanaInstance;
      return row;
    } catch (e) {
      this.logger.error('findGrafanaDashboardOrNull failed:', e);
      throw e;
    }
  }

  /**
   * Find grafana dashboard (throws if not found)
   */
  async findGrafanaDashboard(grafana: string, dashboardUids: string[]): Promise<GrafanaDashboard> {
    const dashboard = await this.findGrafanaDashboardOrNull(grafana, dashboardUids);
    if (!dashboard) {
      throw new Error(
        `Could not find Grafana dashboard with one of uids '${dashboardUids}' for Grafana '${grafana}'`,
      );
    }
    return dashboard;
  }

  /**
   * Find application dashboards for system under test.
   * RBAC: Scoped by organization when present on the test run.
   */
  async findApplicationDashboardsForSystemUnderTest(
    testRun: TestRun,
    grafana: string,
    dashboardUid: string,
    dashboardLabel: string | null = null,
  ): Promise<ApplicationDashboard[]> {
    try {
      // The OWNER's SUT/env: a monitoring run (additional-monitoring.ts) stores its dashboards
      // under the run's own system and environment, labelled for the monitored combination.
      const systemUnderTestName = ownerSutName(testRun);
      const testEnvironment = ownerTestEnvironment(testRun);
      if (dashboardLabel) dashboardLabel = ownerLabel(testRun, dashboardLabel);
      this.logger.log(
        `Querying application_dashboards: sut=${systemUnderTestName}, env=${testEnvironment}, grafana=${grafana}, uid=${dashboardUid}, label=${dashboardLabel}, org=${testRun.organizationId}`,
      );

      let query = this.applicationDashboardRepo
        .createQueryBuilder('ad')
        .innerJoin('ad.systemUnderTest', 'sut')
        .innerJoin('ad.grafanaInstance', 'gi')
        .where('sut.name = :sutName', { sutName: systemUnderTestName })
        .andWhere('ad.testEnvironment = :testEnvironment', { testEnvironment })
        .andWhere('gi.label = :grafanaLabel', { grafanaLabel: grafana })
        .andWhere('ad.dashboardUid = :dashboardUid', { dashboardUid });

      // RBAC: Filter by organization if present (backward compatible with NULL)
      if (testRun.organizationId) {
        query = query.andWhere(
          '(ad.organization_id = :organizationId OR ad.organization_id IS NULL)',
          { organizationId: testRun.organizationId },
        );
      }

      if (dashboardLabel) {
        query = query.andWhere('ad.dashboardLabel = :dashboardLabel', {
          dashboardLabel,
        });
      }

      const data = await query.getMany();

      this.logger.log(`Found ${data ? data.length : 0} application dashboards`);
      return data || [];
    } catch (e) {
      this.logger.error('findApplicationDashboardsForSystemUnderTest failed:', e);
      throw e;
    }
  }

  /**
   * Find existing grafana dashboards by grafana instance and UIDs
   */
  async findExistingGrafanaDashboards(
    grafana: string,
    dashboardUids: string[],
    organizationId?: string | null,
  ): Promise<GrafanaDashboard[]> {
    try {
      const grafanaInstance = await this.resolveGrafanaInstanceByLabel(grafana, organizationId);

      if (!grafanaInstance) {
        return [];
      }

      const data = await this.grafanaDashboardRepo
        .createQueryBuilder('gd')
        .where('gd.grafanaInstanceId = :grafanaInstanceId', {
          grafanaInstanceId: grafanaInstance.id,
        })
        .andWhere('gd.uid IN (:...uids)', { uids: dashboardUids })
        .getMany();

      // Set grafanaInstance on each row so consumers can access .grafanaInstance.label
      return (data || []).map((row) => {
        row.grafanaInstance = grafanaInstance;
        return row;
      });
    } catch (e) {
      this.logger.error('findExistingGrafanaDashboards failed:', e);
      throw e;
    }
  }

  /**
   * Find grafana configuration by label, within one organization.
   *
   * See resolveGrafanaInstanceByLabel — this is the site whose result reaches the
   * dashboard builder as `server_url` + API key, so it is the one that mattered most.
   */
  async findGrafanaConfiguration(
    grafana: string,
    organizationId?: string | null,
  ): Promise<GrafanaInstance | null> {
    try {
      return await this.resolveGrafanaInstanceByLabel(grafana, organizationId);
    } catch (e) {
      this.logger.error('findGrafanaConfiguration failed:', e);
      return null;
    }
  }

  /**
   * Find application dashboards by template dashboard UID.
   * RBAC: Scoped by organization when provided.
   */
  async findApplicationDashboardsByTemplateDashboardUid(
    dashboardUid: string,
    application: string,
    testEnvironment: string,
    organizationId?: string,
  ): Promise<ApplicationDashboard[]> {
    try {
      let query = this.applicationDashboardRepo
        .createQueryBuilder('ad')
        .innerJoin('ad.systemUnderTest', 'sut')
        .where('ad.templateDashboardUid = :templateUid', {
          templateUid: dashboardUid,
        })
        .andWhere('sut.name = :application', { application })
        .andWhere('ad.testEnvironment = :testEnvironment', { testEnvironment });

      // RBAC: Filter by organization if present (backward compatible with NULL)
      if (organizationId) {
        query = query.andWhere(
          '(ad.organization_id = :organizationId OR ad.organization_id IS NULL)',
          { organizationId },
        );
      }

      const data = await query.getMany();

      return data || [];
    } catch (e) {
      this.logger.error('findApplicationDashboardsByTemplateDashboardUid failed:', e);
      throw e;
    }
  }

  /**
   * Perf-test dashboards are written by the worker with no template uid, so a
   * `performance-metrics` profile benchmark matches them by a regex over the uid.
   * The regex runs in Postgres (`~`), so an invalid one throws here rather than matching nothing.
   */
  async findApplicationDashboardsByUidPattern(
    uidPattern: string,
    application: string,
    testEnvironment: string,
    organizationId: string | undefined,
    run: { testRunId: string; startTime?: Date | null },
  ): Promise<ApplicationDashboard[]> {
    // SUT names are unique per organization only; without the org the name could vouch
    // for another org's SUT. No legacy NULL-org rows exist, so fail closed.
    if (!organizationId) return [];
    // ponytail: no start_time means no ds_metrics bound; the next 2-minute pass retries.
    if (!run.startTime) return [];
    return (
      this.applicationDashboardRepo
        .createQueryBuilder('ad')
        .innerJoin('ad.systemUnderTest', 'sut')
        // The regex can only narrow the perf-test set: a stray `.` must not fan an SLO out
        // over the SUT's Grafana and Dynatrace dashboards.
        .where("ad.dashboardUid LIKE 'performance-test-metrics-%'")
        .andWhere('ad.dashboardUid ~ :uidPattern', { uidPattern })
        .andWhere('sut.name = :application', { application })
        .andWhere('ad.testEnvironment = :testEnvironment', { testEnvironment })
        .andWhere('ad.organization_id = :organizationId', { organizationId })
        // Scenario dashboards outlive the runs that created them, so the SUT/env scope
        // alone returns every scenario any earlier run had. Keep only those this run has
        // written data to. The `time` bound is a bind parameter so chunk exclusion
        // happens at plan time (root CLAUDE.md, Common Issues #56).
        .andWhere(
          `EXISTS (SELECT 1 FROM ds_metrics m
                    WHERE m.test_run_id = :testRunId
                      AND m.application_dashboard_id = ad.id
                      AND m.time >= :fromTime)`,
          {
            testRunId: run.testRunId,
            fromTime: new Date(new Date(run.startTime).getTime() - RUN_WINDOW_PAD_MS),
          },
        )
        .getMany()
    );
  }

  /**
   * The artificial `Dynatrace host metrics <host>` dashboards of a system whose uid matches
   * `uidPattern`, each paired with the id of its panel titled `panelTitle`.
   *
   * A host panel's id is hashed from the host's dashboard label, so it differs per host and a
   * profile benchmark cannot carry it; it is read from the host's own `dynatrace_queries` row.
   * Host dashboards are per workload (their id hashes the workload in) while
   * `application_dashboards` has no workload column, so the scope comes from the query row.
   * A disabled query collects nothing, so an SLO on it could only ever read as no data.
   */
  async findDynatraceHostPanelsByUidPattern(
    uidPattern: string,
    panelTitle: string,
    application: string,
    testEnvironment: string,
    workload: string,
    organizationId: string | undefined,
  ): Promise<Array<{ applicationDashboard: ApplicationDashboard; panelId: number }>> {
    return this.findQueryPanelsByUidPattern(
      { table: 'dynatrace_queries', uidLike: 'dynatrace-%' },
      uidPattern,
      panelTitle,
      application,
      testEnvironment,
      workload,
      organizationId,
    );
  }

  /**
   * The artificial Splunk dashboards of a system whose uid matches `uidPattern`, each paired with
   * the id of its panel titled `panelTitle` in the run's workload. Same shape and rules as
   * findDynatraceHostPanelsByUidPattern: a Splunk panel's id is assigned per workload
   * (`nextPanelId`), so it is read from that workload's `splunk_queries` row.
   */
  async findSplunkPanelsByUidPattern(
    uidPattern: string,
    panelTitle: string,
    application: string,
    testEnvironment: string,
    workload: string,
    organizationId: string | undefined,
  ): Promise<Array<{ applicationDashboard: ApplicationDashboard; panelId: number }>> {
    return this.findQueryPanelsByUidPattern(
      { table: 'splunk_queries', uidLike: 'splunk-%' },
      uidPattern,
      panelTitle,
      application,
      testEnvironment,
      workload,
      organizationId,
    );
  }

  /** The Loki twin of findSplunkPanelsByUidPattern, over `loki_queries` and the `perfana-loki-` uids. */
  async findLokiPanelsByUidPattern(
    uidPattern: string,
    panelTitle: string,
    application: string,
    testEnvironment: string,
    workload: string,
    organizationId: string | undefined,
  ): Promise<Array<{ applicationDashboard: ApplicationDashboard; panelId: number }>> {
    return this.findQueryPanelsByUidPattern(
      { table: 'loki_queries', uidLike: 'perfana-loki-%' },
      uidPattern,
      panelTitle,
      application,
      testEnvironment,
      workload,
      organizationId,
    );
  }

  /** The Elasticsearch twin, over `elasticsearch_queries` and the `perfana-elasticsearch-` uids. */
  async findElasticsearchPanelsByUidPattern(
    uidPattern: string,
    panelTitle: string,
    application: string,
    testEnvironment: string,
    workload: string,
    organizationId: string | undefined,
  ): Promise<Array<{ applicationDashboard: ApplicationDashboard; panelId: number }>> {
    return this.findQueryPanelsByUidPattern(
      { table: 'elasticsearch_queries', uidLike: 'perfana-elasticsearch-%' },
      uidPattern,
      panelTitle,
      application,
      testEnvironment,
      workload,
      organizationId,
    );
  }

  /** `source` is one of the constants above; it is interpolated, never caller input. */
  private async findQueryPanelsByUidPattern(
    source: {
      table: 'dynatrace_queries' | 'splunk_queries' | 'loki_queries' | 'elasticsearch_queries';
      uidLike: 'dynatrace-%' | 'splunk-%' | 'perfana-loki-%' | 'perfana-elasticsearch-%';
    },
    uidPattern: string,
    panelTitle: string,
    application: string,
    testEnvironment: string,
    workload: string,
    organizationId: string | undefined,
  ): Promise<Array<{ applicationDashboard: ApplicationDashboard; panelId: number }>> {
    // Same fail-closed rule as findApplicationDashboardsByUidPattern.
    if (!organizationId) return [];
    const { entities, raw } = await this.applicationDashboardRepo
      .createQueryBuilder('ad')
      .innerJoin('ad.systemUnderTest', 'sut')
      .innerJoin(
        source.table,
        'dq',
        'dq.application_dashboard_id = ad.id AND dq.system_under_test_id = sut.id',
      )
      .addSelect('dq.panel_id', 'dq_panel_id')
      // The regex can only narrow this source's set: a stray `.` must not fan an SLO out
      // over the SUT's Grafana and other generated dashboards.
      .where(`ad.dashboardUid LIKE '${source.uidLike}'`)
      .andWhere('ad.dashboardUid ~ :uidPattern', { uidPattern })
      .andWhere('sut.name = :application', { application })
      .andWhere('ad.testEnvironment = :testEnvironment', { testEnvironment })
      .andWhere('ad.organization_id = :organizationId', { organizationId })
      .andWhere('dq.test_environment = :testEnvironment', { testEnvironment })
      .andWhere('dq.workload = :workload', { workload })
      .andWhere('dq.panel_title = :panelTitle', { panelTitle })
      .andWhere('dq.enabled = true')
      .orderBy('ad.id')
      .addOrderBy('dq.panel_id')
      .getRawAndEntities();

    // One SLO per dashboard: a host added twice can carry the same query twice, and two Splunk
    // panels of one workload may share a title (the lowest panel id wins, ordered below).
    const byDashboard = new Map<
      string,
      { applicationDashboard: ApplicationDashboard; panelId: number }
    >();
    const entityById = new Map(entities.map((e) => [e.id, e]));
    raw.forEach((row: { ad_id?: string; dq_panel_id?: number | string }) => {
      const applicationDashboard = row.ad_id ? entityById.get(row.ad_id) : undefined;
      const panelId = Number(row.dq_panel_id);
      if (
        !applicationDashboard ||
        !Number.isFinite(panelId) ||
        byDashboard.has(applicationDashboard.id)
      )
        return;
      byDashboard.set(applicationDashboard.id, { applicationDashboard, panelId });
    });
    return [...byDashboard.values()];
  }

  /**
   * Find application dashboards via the generated dashboard uid
   */
  async findApplicationDashboards(
    grafanaFromTemplate: string,
    testRun: TestRun,
    autoConfigDashboard: ProfileGrafanaDashboard,
    applicationDashboardVariables: DashboardVariable[],
  ): Promise<any[]> {
    // When createSeparateDashboardForVariable is set, we need to use the variable-specific UID
    const dashboardUid = this.resolveDashboardUid(
      testRun,
      autoConfigDashboard,
      applicationDashboardVariables,
    );

    // For separate dashboards, we need to find by specific dashboard label
    const dashboardLabel = this.resolveDashboardLabel(
      autoConfigDashboard,
      applicationDashboardVariables,
    );

    this.logger.log(`Looking for application dashboards with label: "${dashboardLabel}"`);

    let applicationDashboards: any[] = [];
    if (grafanaFromTemplate) {
      applicationDashboards = await this.findApplicationDashboardsForSystemUnderTest(
        testRun,
        grafanaFromTemplate,
        dashboardUid,
        dashboardLabel,
      );
    }

    if (applicationDashboards.length > 0) {
      this.logger.log(`Determined dashboard uid: ${dashboardUid}`);
    }

    return applicationDashboards;
  }

  /**
   * Find existing grafana dashboards by resolved UID
   */
  async findExistingGrafanaDashboardsByResolvedUid(
    grafanaTemplateDashboard: GrafanaDashboard,
    testRun: TestRun,
    autoConfigDashboard: ProfileGrafanaDashboard,
    applicationDashboardVariables: DashboardVariable[],
  ): Promise<any[]> {
    const dashboardUid = this.resolveDashboardUid(
      testRun,
      autoConfigDashboard,
      applicationDashboardVariables,
    );

    const grafanaDashboards = await this.findExistingGrafanaDashboards(
      grafanaTemplateDashboard.grafanaInstance?.label || '',
      [dashboardUid],
    );

    return grafanaDashboards;
  }

  /**
   * Resolve dashboard UID based on createSeparateDashboardForVariable setting
   */
  private resolveDashboardUid(
    testRun: TestRun,
    autoConfigDashboard: ProfileGrafanaDashboard,
    applicationDashboardVariables: DashboardVariable[],
  ): string {
    if (autoConfigDashboard.createSeparateDashboardForVariable) {
      // Use the utility function that includes variables in the UID
      return DashboardUid.legacyFrom(testRun, autoConfigDashboard, applicationDashboardVariables)
        .dashboardUid;
    } else {
      return DashboardUid.from(testRun, autoConfigDashboard).dashboardUid;
    }
  }

  /**
   * Resolve dashboard label based on createSeparateDashboardForVariable setting
   */
  private resolveDashboardLabel(
    autoConfigDashboard: ProfileGrafanaDashboard,
    applicationDashboardVariables: DashboardVariable[],
  ): string {
    let dashboardLabel = autoConfigDashboard.dashboardName;

    if (autoConfigDashboard.createSeparateDashboardForVariable) {
      const separateVariable = applicationDashboardVariables.find(
        (v) => v.name === autoConfigDashboard.createSeparateDashboardForVariable,
      );
      if (separateVariable && separateVariable.values.length > 0) {
        // For separate dashboards, construct the label with the first variable value
        dashboardLabel = `${autoConfigDashboard.dashboardName} ${separateVariable.values[0]}`;
      }
    }

    return dashboardLabel;
  }
}
