/**
 * Provides database write operations for auto-configuration of Grafana dashboards.
 */

import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import {
  ApplicationDashboard,
  Benchmark,
  GrafanaDashboard,
  GrafanaInstance,
  MetricsSource,
  SystemUnderTest,
  TestRun,
  ProfileBenchmark,
} from '@perfana/shared/entities';
import {
  upsertMetricsSource,
  inferSourceTypeFromDashboardUid,
} from '@perfana/shared/services/metrics-source-upsert';
import type { OwnedResource } from '@perfana/shared/entities';
import { isDuplicateSloTargetError } from '@perfana/shared/utils';
import {
  DYNATRACE_HOSTS_PROFILE_SOURCE,
  DYNATRACE_BENCHMARK_SOURCE,
  SPLUNK_PROFILE_SOURCE,
  SPLUNK_BENCHMARK_SOURCE,
  LOKI_PROFILE_SOURCE,
  LOKI_BENCHMARK_SOURCE,
  ELASTICSEARCH_PROFILE_SOURCE,
  ELASTICSEARCH_BENCHMARK_SOURCE,
  PROVISIONED_SLO_AUTO_DISABLED_KEY,
} from '@perfana/shared/constants';
import { GrafanaSyncAuditService } from '../audit/grafana-sync-audit.service';
import { DashboardVariable } from './types';
import { resolveGrafanaInstanceByLabel } from './grafana-instance-resolver';

/**
 * Application dashboard data for insertion
 */
export interface ApplicationDashboardInsertData {
  application: string;
  testEnvironment: string;
  grafana: string;
  grafanaDashboardId?: string;
  dashboardName: string;
  dashboardLabel: string;
  dashboardId: number;
  dashboardUid: string;
  templateDashboardUid?: string;
  tags?: string[];
  variables?: DashboardVariable[];
  organizationId?: string; // RBAC: inherit organization from test run
}

/**
 * Grafana dashboard data for upsert
 */
export interface GrafanaDashboardUpsertData {
  grafana: string;
  uid: string;
  title: string;
  id: number;
  grafanaJson?: string | any;
  usedBySUT?: string[];
  panels?: any;
  /**
   * Which organization's Grafana `grafana` names. Optional only so a single-org
   * deploy keeps working; every caller should pass it, because `grafana` is a label
   * and labels are not unique across organizations. See
   * {@link resolveGrafanaInstanceByLabel}.
   */
  organizationId?: string | null;
}

@Injectable()
export class AutoConfigUpdatesService {
  private readonly logger = new Logger(AutoConfigUpdatesService.name);

  constructor(
    @InjectRepository(ApplicationDashboard)
    private applicationDashboardRepo: Repository<ApplicationDashboard>,
    @InjectRepository(Benchmark)
    private benchmarkRepo: Repository<Benchmark>,
    @InjectRepository(GrafanaDashboard)
    private grafanaDashboardRepo: Repository<GrafanaDashboard>,
    @InjectRepository(GrafanaInstance)
    private grafanaInstanceRepo: Repository<GrafanaInstance>,
    @InjectRepository(SystemUnderTest)
    private systemUnderTestRepo: Repository<SystemUnderTest>,
    private dataSource: DataSource,
    private auditService: GrafanaSyncAuditService,
  ) {}

  private get metricsSourceRepo(): Repository<MetricsSource> {
    return this.dataSource.getRepository(MetricsSource);
  }

  /**
   * Insert application dashboard.
   * RBAC: Filters SystemUnderTest by organization when present.
   */
  async insertApplicationDashboard(
    applicationDashboard: ApplicationDashboardInsertData,
  ): Promise<{ insertedId: string }> {
    try {
      this.logger.log(
        `Upserting application dashboard for: ${applicationDashboard.application}, org: ${applicationDashboard.organizationId}`,
      );

      // Get system_under_test_id with organization filtering
      const sutWhere: any = { name: applicationDashboard.application };
      if (applicationDashboard.organizationId) {
        // RBAC: Filter by organization to ensure we get the correct SUT for this organization
        sutWhere.organization_id = applicationDashboard.organizationId;
      }

      const sut = await this.systemUnderTestRepo.findOne({
        where: sutWhere,
      });

      if (!sut) {
        throw new Error(
          `System under test '${applicationDashboard.application}' not found for organization ${applicationDashboard.organizationId}`,
        );
      }

      // Get grafana_instance_id, scoped to the SAME organization the system-under-test
      // lookup above was scoped to. Unscoped, this is the site that handed org A's
      // system org B's grafana_instance_id — and with it org B's server_url and API
      // key. See resolveGrafanaInstanceByLabel.
      const grafanaInstance = await resolveGrafanaInstanceByLabel(
        this.grafanaInstanceRepo,
        this.logger,
        applicationDashboard.grafana,
        applicationDashboard.organizationId,
      );

      if (!grafanaInstance) {
        throw new Error(
          `Grafana instance '${applicationDashboard.grafana}' not found for organization ${applicationDashboard.organizationId}`,
        );
      }

      // Get grafana_dashboard_id if template dashboard UID is provided
      let grafanaDashboardId = null;
      if (applicationDashboard.templateDashboardUid) {
        const grafanaDashboard = await this.grafanaDashboardRepo.findOne({
          where: {
            uid: applicationDashboard.templateDashboardUid,
            grafanaInstanceId: grafanaInstance.id,
          },
        });

        if (grafanaDashboard) {
          grafanaDashboardId = grafanaDashboard.id;
        } else {
          this.logger.warn('Template dashboard not found in grafana_dashboards table');
        }
      }

      // Check if application dashboard already exists to prevent duplicates
      const existingDashboard = await this.applicationDashboardRepo.findOne({
        where: {
          systemUnderTestId: sut.id,
          testEnvironment: applicationDashboard.testEnvironment,
          grafanaInstanceId: grafanaInstance.id,
          dashboardUid: applicationDashboard.dashboardUid,
          dashboardLabel: applicationDashboard.dashboardLabel,
        },
      });

      const dashboard: Partial<ApplicationDashboard> = {
        systemUnderTestId: sut.id,
        testEnvironment: applicationDashboard.testEnvironment,
        grafanaInstanceId: grafanaInstance.id,
        grafanaDashboardId: grafanaDashboardId,
        dashboardName: applicationDashboard.dashboardName,
        dashboardLabel: applicationDashboard.dashboardLabel,
        dashboardId: applicationDashboard.dashboardId,
        dashboardUid: applicationDashboard.dashboardUid,
        templateDashboardUid: applicationDashboard.templateDashboardUid,
        tags: applicationDashboard.tags || [],
        variables:
          (applicationDashboard.variables as unknown as Record<string, unknown> | null) || null,
        organizationId: applicationDashboard.organizationId || null, // RBAC: inherit from test run
      };

      let result;
      if (existingDashboard) {
        // Update existing dashboard
        this.logger.log(`Updating existing application dashboard with ID: ${existingDashboard.id}`);
        // Use save with id to update
        result = await this.applicationDashboardRepo.save({
          ...dashboard,
          id: existingDashboard.id,
        } as ApplicationDashboard);
      } else {
        // Insert new dashboard
        this.logger.log('Inserting new dashboard data:', dashboard);
        result = await this.applicationDashboardRepo.save(dashboard as ApplicationDashboard);
      }

      this.logger.log(`Successfully upserted application dashboard with ID: ${result.id}`);

      // Dual-write: also create/update corresponding MetricsSource
      // Failures must not block ApplicationDashboard creation
      try {
        const sourceType = inferSourceTypeFromDashboardUid(applicationDashboard.dashboardUid);
        const metricsSourceId = await upsertMetricsSource(this.metricsSourceRepo, {
          systemUnderTestId: sut.id,
          testEnvironment: applicationDashboard.testEnvironment,
          sourceType,
          sourceConfigId: sourceType === 'grafana' ? grafanaInstance.id : undefined,
          externalRef: applicationDashboard.dashboardUid,
          displayName: applicationDashboard.dashboardName,
          displayLabel: applicationDashboard.dashboardLabel,
          tags: applicationDashboard.tags,
          organizationId: applicationDashboard.organizationId,
        });

        // Set forward link on ApplicationDashboard
        if (metricsSourceId && result.metricsSourceId !== metricsSourceId) {
          await this.applicationDashboardRepo.update(result.id, {
            metricsSourceId,
          });
        }

        this.logger.log(
          `Dual-write: MetricsSource ${metricsSourceId} for ApplicationDashboard ${result.id}`,
        );
      } catch (msError) {
        this.logger.error(
          `MetricsSource dual-write failed for ApplicationDashboard ${result.id} (non-blocking):`,
          msError,
        );
      }

      return { insertedId: result.id };
    } catch (e) {
      this.logger.error('insertApplicationDashboard failed:', e);
      throw e;
    }
  }

  /**
   * Update application dashboard variables
   */
  async updateApplicationDashboardVariables(
    applicationDashboard: ApplicationDashboard,
  ): Promise<{ modifiedCount: number }> {
    try {
      await this.applicationDashboardRepo.update(applicationDashboard.id, {
        variables: applicationDashboard.variables,
      });

      return { modifiedCount: 1 };
    } catch (e) {
      this.logger.error('updateApplicationDashboardVariables failed:', e);
      throw e;
    }
  }

  /**
   * Upsert grafana dashboard
   */
  async upsertGrafanaDashboard(
    grafanaDashboard: GrafanaDashboardUpsertData,
  ): Promise<{ value: GrafanaDashboard }> {
    try {
      // Get grafana_instance_id. See resolveGrafanaInstanceByLabel — the label alone
      // is ambiguous across organizations, and this result decides which instance's
      // row the dashboard JSON is written against.
      const grafanaInstance = await resolveGrafanaInstanceByLabel(
        this.grafanaInstanceRepo,
        this.logger,
        grafanaDashboard.grafana,
        grafanaDashboard.organizationId,
      );

      if (!grafanaInstance) {
        throw new Error(`Grafana instance '${grafanaDashboard.grafana}' not found`);
      }

      // Check if dashboard exists
      const existing = await this.grafanaDashboardRepo.findOne({
        where: {
          grafanaInstanceId: grafanaInstance.id,
          uid: grafanaDashboard.uid,
        },
      });

      const dashboardData = {
        grafanaInstanceId: grafanaInstance.id,
        uid: grafanaDashboard.uid,
        name: grafanaDashboard.title,
        grafanaId: grafanaDashboard.id,
        grafanaJson: grafanaDashboard.grafanaJson
          ? typeof grafanaDashboard.grafanaJson === 'string'
            ? JSON.parse(grafanaDashboard.grafanaJson)
            : grafanaDashboard.grafanaJson
          : null,
        usedBySut: grafanaDashboard.usedBySUT || null,
        panels: grafanaDashboard.panels || null,
        organizationId: grafanaInstance.organizationId || null,
      };

      let result;
      if (existing) {
        // Update existing
        await this.grafanaDashboardRepo.update(existing.id, dashboardData);
        result = await this.grafanaDashboardRepo.findOne({ where: { id: existing.id } });
      } else {
        // Insert new
        result = await this.grafanaDashboardRepo.save(dashboardData);
      }

      if (!result) {
        throw new Error('Failed to upsert grafana dashboard');
      }

      return { value: result };
    } catch (e) {
      this.logger.error('upsertGrafanaDashboard failed:', e);
      throw e;
    }
  }

  /**
   * Update template dashboard's usedBySUT field
   */
  async updateUsedBySut(
    templateDashboard: { id: string },
    application: string,
  ): Promise<{ modifiedCount: number }> {
    try {
      const postgresId = templateDashboard.id;
      this.logger.log(
        `Updating usedBySut for dashboard PostgreSQL ID: ${postgresId}, application: ${application}`,
      );

      // Get current dashboard
      const dashboard = await this.grafanaDashboardRepo.findOne({ where: { id: postgresId } });

      if (!dashboard) {
        throw new Error(`Dashboard not found with ID: ${postgresId}`);
      }

      const usedBySUT = dashboard.usedBySut || [];

      // Add application if not already present
      if (!usedBySUT.includes(application)) {
        usedBySUT.push(application);
        this.logger.log(`Adding ${application} to usedBySUT array`);
      } else {
        this.logger.log(`${application} already in usedBySUT array`);
      }

      await this.grafanaDashboardRepo.update(postgresId, { usedBySut: usedBySUT });

      this.logger.log(`Successfully updated usedBySut`);
      return { modifiedCount: 1 };
    } catch (e) {
      this.logger.error('updateUsedBySut failed:', e);
      throw e;
    }
  }

  /**
   * Insert benchmark based on profile benchmark
   */
  async insertBenchmarkBasedOnProfileBenchmark(
    profileBenchmark: ProfileBenchmark,
    testRun: TestRun,
    applicationDashboard: ApplicationDashboard,
    // A `dynatrace-hosts` profile row carries a synthetic panel id; the caller resolves the
    // host's real panel id and title and passes them here.
    panel?: { panelId: number; panelTitle: string },
  ): Promise<{ insertedId: string; wasCreated?: boolean; skippedDuplicateTarget?: boolean }> {
    try {
      this.logger.log(
        `Upserting benchmark for profile benchmark ${profileBenchmark.id} and test run ${testRun.testRunId}`,
      );
      // debug: a perf-test row fans out to every scenario, and this runs once per scenario.
      this.logger.debug(`Profile benchmark data: ${JSON.stringify(profileBenchmark)}`);
      this.logger.debug(`Test run data: ${JSON.stringify(testRun)}`);
      this.logger.log(`Application dashboard ID: ${applicationDashboard.id}`);

      // Get system_under_test_id with organization filtering
      const systemUnderTestName = testRun.systemUnderTest?.name || testRun.systemUnderTestId;
      this.logger.log(`Looking for SUT: ${systemUnderTestName}, org: ${testRun.organizationId}`);
      const sutWhere: any = { name: systemUnderTestName };
      if (testRun.organizationId) {
        // RBAC: Filter by organization to ensure we get the correct SUT for this organization
        sutWhere.organization_id = testRun.organizationId;
      }

      const sut = await this.systemUnderTestRepo.findOne({
        where: sutWhere,
      });

      if (!sut) {
        throw new Error(
          `System under test '${systemUnderTestName}' not found for organization ${testRun.organizationId}`,
        );
      }

      // Check if benchmark already exists (UPSERT pattern)
      const existingBenchmark = await this.benchmarkRepo.findOne({
        where: {
          system_under_test_id: sut.id,
          test_environment: testRun.testEnvironment,
          workload: testRun.workload,
          application_dashboard_id: applicationDashboard.id,
          generic_check_id: profileBenchmark.id,
        },
      });

      const isDynatraceHosts = profileBenchmark.source === DYNATRACE_HOSTS_PROFILE_SOURCE;
      const isSplunk = profileBenchmark.source === SPLUNK_PROFILE_SOURCE;
      const isLoki = profileBenchmark.source === LOKI_PROFILE_SOURCE;
      const isElasticsearch = profileBenchmark.source === ELASTICSEARCH_PROFILE_SOURCE;
      // The `benchmarks.source` a provisioned SLO is stored with, when it differs from the
      // profile row's: a host / Splunk / Loki / Elasticsearch SLO is an ordinary one of its kind from here on.
      const provisionedSource = isDynatraceHosts
        ? DYNATRACE_BENCHMARK_SOURCE
        : isSplunk
          ? SPLUNK_BENCHMARK_SOURCE
          : isLoki
            ? LOKI_BENCHMARK_SOURCE
            : isElasticsearch
              ? ELASTICSEARCH_BENCHMARK_SOURCE
              : undefined;
      const panelId = panel?.panelId ?? profileBenchmark.panel_id;
      const panelTitle = panel?.panelTitle ?? profileBenchmark.panel_title;

      // Resolve grafana_instance
      let grafanaInstanceValue: string | undefined;
      if (isDynatraceHosts) {
        // What the SUT SLO dialog stores for a hand-made Dynatrace SLO.
        grafanaInstanceValue = 'Dynatrace';
      } else if (isSplunk) {
        grafanaInstanceValue = 'Splunk';
      } else if (isLoki) {
        grafanaInstanceValue = 'Loki';
      } else if (isElasticsearch) {
        grafanaInstanceValue = 'Elasticsearch';
      } else if (typeof applicationDashboard.grafanaInstance === 'string') {
        grafanaInstanceValue = applicationDashboard.grafanaInstance;
      } else if (applicationDashboard.grafanaInstance) {
        grafanaInstanceValue = applicationDashboard.grafanaInstance.label;
      } else if (profileBenchmark.grafana_instance) {
        grafanaInstanceValue = profileBenchmark.grafana_instance;
      }

      // Prepare benchmark data
      // Note: config_id, config_type, and config_title are generated columns:
      // - config_id = configuration ->> 'id'
      // - config_type = configuration ->> 'type'
      // - config_title = configuration ->> 'title'
      // We populate the configuration object instead of setting these columns directly
      const benchmarkData = {
        system_under_test: sut,
        test_environment: testRun.testEnvironment,
        workload: testRun.workload,
        // A provisioned host SLO is an ordinary Dynatrace SLO from here on, so the run view
        // and the SUT edit dialog treat it like one made by hand.
        source: provisionedSource ?? profileBenchmark.source,
        grafana_instance: grafanaInstanceValue,
        dashboard_label: applicationDashboard.dashboardLabel,
        dashboard_id: applicationDashboard.dashboardId,
        dashboard_uid: applicationDashboard.dashboardUid,
        application_dashboard_id: applicationDashboard.id,
        generic_check_id: profileBenchmark.id,
        panel_title: panelTitle,
        configuration: {
          id: panelId?.toString(),
          dashboardUid: applicationDashboard.dashboardUid,
          type: provisionedSource ?? profileBenchmark.panel_type,
          // A hand-made Dynatrace SLO is titled '<dashboard label> - <panel title>' and the SUT
          // edit dialog finds its dashboard and panel by splitting on ' - ', so match that shape.
          title: isDynatraceHosts
            ? `${applicationDashboard.dashboardLabel} - ${panelTitle}`
            : panelTitle,
          ...(provisionedSource ? { yAxesFormat: profileBenchmark.metric_unit ?? null } : {}),
          evaluateType: profileBenchmark.evaluate_type,
          requirement: {
            operator: profileBenchmark.requirement_operator,
            value: profileBenchmark.requirement_value,
          },
          // The worker and the SLO edit dialog read the pattern from here, not from the
          // match_pattern column (which is kept below for the API's benchmark response).
          ...(profileBenchmark.match_pattern
            ? { matchPattern: profileBenchmark.match_pattern }
            : {}),
        },
        // FIX: requirement_operator and requirement_value are NOT generated columns
        // They must be set directly from the profile benchmark
        requirement_operator: profileBenchmark.requirement_operator,
        requirement_value: profileBenchmark.requirement_value,
        // The worker reads the column (`benchmark.evaluate_type || 'mean'`), never
        // configuration.evaluateType — left unset, a `max` profile SLO was judged as an average.
        evaluate_type: profileBenchmark.evaluate_type,
        metric_unit: profileBenchmark.metric_unit,
        exclude_ramp_up_time: profileBenchmark.exclude_ramp_up_time,
        average_all: profileBenchmark.average_all,
        match_pattern: profileBenchmark.match_pattern,
        validate_with_default_if_no_data: profileBenchmark.validate_with_default_if_no_data,
        validate_with_default_if_no_data_value:
          profileBenchmark.validate_with_default_if_no_data_value,
        tags: profileBenchmark.tags || [],
        enabled: true,
        valid: true,
        organizationId: testRun.organizationId,
      };

      let savedBenchmark: Benchmark;
      let wasCreated: boolean;

      if (existingBenchmark) {
        // UPDATE existing benchmark
        this.logger.log(`Updating existing benchmark with ID: ${existingBenchmark.id}`);
        // Snapshot the pre-save state so the audit diff sees a faithful before
        // row resolved against Benchmark.auditableFields.
        const beforeSnapshot = Object.assign(new Benchmark(), existingBenchmark);
        // Reached only for a row the system switched off (see BenchmarkProcessorService):
        // switching it back on drops the marker.
        const { [PROVISIONED_SLO_AUTO_DISABLED_KEY]: _autoDisabled, ...metadata } =
          existingBenchmark.metadata ?? {};
        savedBenchmark = await this.benchmarkRepo.save({
          ...benchmarkData,
          metadata,
          id: existingBenchmark.id,
        });
        wasCreated = false;
        this.logger.log(`Successfully updated benchmark with ID: ${savedBenchmark.id}`);
        this.auditService.logUpdate(
          beforeSnapshot as unknown as OwnedResource,
          savedBenchmark as unknown as OwnedResource,
          { organizationIdOverride: testRun.organizationId },
        );
      } else {
        // INSERT new benchmark
        this.logger.log('Creating new benchmark');
        const benchmark = this.benchmarkRepo.create(benchmarkData);
        savedBenchmark = await this.benchmarkRepo.save(benchmark);
        wasCreated = true;
        this.logger.log(`Successfully inserted new benchmark with ID: ${savedBenchmark.id}`);
        this.auditService.logCreate(savedBenchmark as unknown as OwnedResource, {
          organizationIdOverride: testRun.organizationId,
        });
      }

      return { insertedId: savedBenchmark.id, wasCreated };
    } catch (e) {
      // A profile SLO can land on a panel that already carries an *enabled manual* SLO with
      // the same series and aggregation. The existence probe above keys on
      // `generic_check_id`, which a manually-created SLO never has, so that row is invisible
      // to it and only `uq_benchmarks_active_metric_target` catches the overlap. Rethrowing
      // would abort provisioning for the whole dashboard over one collision — the v0.2.89.0
      // "one rejected dashboard aborts the sweep" shape. Skip this benchmark instead, and say
      // why in terms an operator can act on: the fix is to remove the manual SLO the profile
      // now supersedes. Expected during a manual-to-profile cutover.
      if (isDuplicateSloTargetError(e)) {
        this.logger.warn(
          `Skipped profile benchmark ${profileBenchmark.id} on dashboard ${applicationDashboard.id} ` +
            `(panel ${panel?.panelId ?? profileBenchmark.panel_id ?? 'unknown'}): an enabled SLO already evaluates the ` +
            'same series with the same aggregation on this panel. Remove or disable that manual SLO ' +
            'for the profile SLO to take over.',
        );
        return { insertedId: '', wasCreated: false, skippedDuplicateTarget: true };
      }
      this.logger.error('insertBenchmarkBasedOnProfileBenchmark failed:');
      const error = e as any;
      this.logger.error(`Error message: ${error?.message}`);
      this.logger.error(`Error name: ${error?.name}`);
      if (error?.stack) {
        this.logger.error(`Stack trace: ${error.stack}`);
      }
      if (error?.detail) {
        this.logger.error(`Error detail: ${error.detail}`);
      }
      throw e;
    }
  }
}
