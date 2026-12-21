/**
 * Handles profile benchmark processing for test runs.
 * Creates Benchmark instances from ProfileBenchmark templates.
 */

import { Injectable, Logger } from '@nestjs/common';
import { TestRun, ProfileBenchmark } from '@perfana/shared/entities';
import { TestRunFinderService } from './test-run-finder.service';
import { DashboardFinderService } from './dashboard-finder.service';
import { AutoConfigUpdatesService } from './auto-config-updates.service';
import { validateRegexPattern } from '@perfana/shared/utils';
import type { AdditionalSutMonitoring } from '@perfana/shared/types';
import { dashboardsForCombination } from './additional-monitoring';
import {
  PERF_TEST_PROFILE_SOURCE,
  PERF_TEST_DASHBOARD_UID_PATTERN_DEFAULT,
  DYNATRACE_HOSTS_PROFILE_SOURCE,
  DYNATRACE_HOST_DASHBOARD_UID_PATTERN_DEFAULT,
  dynatraceHostPanelTitle,
  SPLUNK_PROFILE_SOURCE,
  SPLUNK_DASHBOARD_UID_PATTERN_DEFAULT,
  LOKI_PROFILE_SOURCE,
  LOKI_DASHBOARD_UID_PATTERN_DEFAULT,
  ELASTICSEARCH_PROFILE_SOURCE,
  ELASTICSEARCH_DASHBOARD_UID_PATTERN_DEFAULT,
  PROVISIONED_SLO_AUTO_DISABLED_KEY,
} from '@perfana/shared/constants';

@Injectable()
export class BenchmarkProcessorService {
  private readonly logger = new Logger(BenchmarkProcessorService.name);

  constructor(
    private testRunFinderService: TestRunFinderService,
    private dashboardFinderService: DashboardFinderService,
    private updatesService: AutoConfigUpdatesService,
  ) {}

  /**
   * Process profile benchmarks for a test run.
   * Creates Benchmark instances from ProfileBenchmark templates.
   */
  async processProfileBenchmarks(
    testRun: TestRun,
    profileNames: string[],
    profileBenchmarks: ProfileBenchmark[],
    /** An additional monitored combination (additional-monitoring.ts); omitted, the run's own. */
    target?: AdditionalSutMonitoring,
  ): Promise<void> {
    this.logger.log(
      `Processing profile benchmarks for test run: ${testRun.testRunId}` +
        (target ? ` (monitoring ${target.systemUnderTest} / ${target.testEnvironment})` : ''),
    );

    // Filter profile benchmarks that match the test run's profiles
    const matchingBenchmarks = profileBenchmarks.filter((benchmark) =>
      profileNames.includes(benchmark.profile?.name || 'Unknown'),
    );

    this.logger.log(
      `Found ${matchingBenchmarks.length} profile benchmarks for profiles: ${profileNames.join(', ')}`,
    );

    for (const profileBenchmark of matchingBenchmarks) {
      await this.processSingleBenchmark(testRun, profileBenchmark, target);
    }

    this.logger.log(`Completed processing profile benchmarks for test run: ${testRun.testRunId}`);
  }

  /**
   * Process a single profile benchmark
   */
  private async processSingleBenchmark(
    testRun: TestRun,
    profileBenchmark: ProfileBenchmark,
    target?: AdditionalSutMonitoring,
  ): Promise<void> {
    try {
      // Match workload pattern against test run workload/test type
      if (!this.matchesWorkloadPattern(testRun, profileBenchmark)) {
        return;
      }

      // Perf-test, Dynatrace host and Splunk dashboards are the run's own (written by the worker
      // from its own collection), never a monitored combination's: the run's own pass covers them.
      if (
        target &&
        [
          PERF_TEST_PROFILE_SOURCE,
          DYNATRACE_HOSTS_PROFILE_SOURCE,
          SPLUNK_PROFILE_SOURCE,
          LOKI_PROFILE_SOURCE,
          ELASTICSEARCH_PROFILE_SOURCE,
        ].includes(profileBenchmark.source)
      ) {
        return;
      }

      this.logger.log(
        `Processing profile benchmark: ${profileBenchmark.panel_title || profileBenchmark.id}`,
      );

      // RBAC: Pass organizationId to filter dashboards by organization
      const systemUnderTestName = testRun.systemUnderTest?.name || testRun.systemUnderTestId;

      if (
        profileBenchmark.source === DYNATRACE_HOSTS_PROFILE_SOURCE ||
        profileBenchmark.source === SPLUNK_PROFILE_SOURCE ||
        profileBenchmark.source === LOKI_PROFILE_SOURCE ||
        profileBenchmark.source === ELASTICSEARCH_PROFILE_SOURCE
      ) {
        await this.processQueryPanelBenchmark(testRun, profileBenchmark, systemUnderTestName);
        return;
      }

      const isPerfTest = profileBenchmark.source === PERF_TEST_PROFILE_SOURCE;
      // A perf-test benchmark has no Grafana template: `dashboard_uid` is a regex over
      // the worker-written `performance-test-metrics-<scenario>` uids, so one profile row
      // fans out to every scenario dashboard this run has written data to.
      const lookup = isPerfTest
        ? profileBenchmark.dashboard_uid || PERF_TEST_DASHBOARD_UID_PATTERN_DEFAULT
        : profileBenchmark.dashboard_uid!;
      if (isPerfTest) {
        // The API validates on write; rows written before it did (or by SQL) reach Postgres `~` here.
        const check = validateRegexPattern(lookup, { maxLength: 255 });
        if (!check.safe) {
          this.logger.warn(
            `Profile benchmark ${profileBenchmark.id} has an unsafe uid pattern '${lookup}': ${check.error} - skipping`,
          );
          return;
        }
      }
      const found = isPerfTest
        ? await this.dashboardFinderService.findApplicationDashboardsByUidPattern(
            lookup,
            systemUnderTestName,
            testRun.testEnvironment,
            testRun.organizationId,
            testRun,
          )
        : await this.dashboardFinderService.findApplicationDashboardsByTemplateDashboardUid(
            lookup,
            systemUnderTestName,
            testRun.testEnvironment,
            testRun.organizationId,
          );
      // A template's dashboards under this SUT/env include those of every monitored combination;
      // each pass keeps its own, so a combination gets only its own profile's SLOs.
      const applicationDashboards = isPerfTest
        ? found
        : dashboardsForCombination(found, testRun, target);

      this.logger.log(
        `Found ${applicationDashboards.length} application dashboards for ${isPerfTest ? 'uid pattern' : 'template uid'} ${lookup}`,
      );

      // For each matching application dashboard, create a benchmark if it doesn't exist.
      // A perf-test row fans out to N scenarios; one failure must not skip the rest.
      for (const applicationDashboard of applicationDashboards) {
        try {
          await this.createBenchmarkIfNotExists(testRun, profileBenchmark, applicationDashboard);
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          this.logger.error(
            `Failed to provision profile benchmark ${profileBenchmark.id} on dashboard ${applicationDashboard.id}: ${msg}`,
          );
        }
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.stack : String(error);
      this.logger.error(`Error processing profile benchmark ${profileBenchmark.id}:`, errorMessage);
    }
  }

  /**
   * A `dynatrace-hosts` or `splunk-panels` benchmark: like a perf-test one, `dashboard_uid` is a
   * regex, over the `dynatrace-dynatrace-host-metrics-<host>` / `splunk-<label>` uids, so one
   * profile row fans out to every mapped host / every Splunk dashboard, including ones added
   * later. Unlike perf-test the panel id differs per dashboard, so the benchmark names its panel
   * by title (for a host via the synthetic profile panel id) and each dashboard's real id is read
   * from its `dynatrace_queries` / `splunk_queries` row in the run's workload.
   */
  private async processQueryPanelBenchmark(
    testRun: TestRun,
    profileBenchmark: ProfileBenchmark,
    systemUnderTestName: string,
  ): Promise<void> {
    const isSplunk = profileBenchmark.source === SPLUNK_PROFILE_SOURCE;
    const isLoki = profileBenchmark.source === LOKI_PROFILE_SOURCE;
    const isElasticsearch = profileBenchmark.source === ELASTICSEARCH_PROFILE_SOURCE;
    const isTitleKeyed = isSplunk || isLoki || isElasticsearch;
    const kind = isSplunk
      ? 'Splunk'
      : isLoki
        ? 'Loki'
        : isElasticsearch
          ? 'Elasticsearch'
          : 'Dynatrace host';
    const lookup =
      profileBenchmark.dashboard_uid ||
      (isSplunk
        ? SPLUNK_DASHBOARD_UID_PATTERN_DEFAULT
        : isLoki
          ? LOKI_DASHBOARD_UID_PATTERN_DEFAULT
          : isElasticsearch
            ? ELASTICSEARCH_DASHBOARD_UID_PATTERN_DEFAULT
            : DYNATRACE_HOST_DASHBOARD_UID_PATTERN_DEFAULT);
    // The API validates on write; rows written before it did (or by SQL) reach Postgres `~` here.
    const check = validateRegexPattern(lookup, { maxLength: 255 });
    if (!check.safe) {
      this.logger.warn(
        `Profile benchmark ${profileBenchmark.id} has an unsafe uid pattern '${lookup}': ${check.error} - skipping`,
      );
      return;
    }
    // A Splunk / Loki / Elasticsearch panel SLO is keyed on its title alone: their panel ids are assigned per workload.
    const panelTitle = isTitleKeyed
      ? profileBenchmark.panel_title
      : (dynatraceHostPanelTitle(profileBenchmark.panel_id) ?? profileBenchmark.panel_title);
    if (!panelTitle) {
      this.logger.warn(
        `Profile benchmark ${profileBenchmark.id} names no ${kind} panel (panel_id ${profileBenchmark.panel_id}) - skipping`,
      );
      return;
    }

    const finderArgs = [
      lookup,
      panelTitle,
      systemUnderTestName,
      testRun.testEnvironment,
      testRun.workload,
      testRun.organizationId,
    ] as const;
    const panels = isSplunk
      ? await this.dashboardFinderService.findSplunkPanelsByUidPattern(...finderArgs)
      : isLoki
        ? await this.dashboardFinderService.findLokiPanelsByUidPattern(...finderArgs)
        : isElasticsearch
          ? await this.dashboardFinderService.findElasticsearchPanelsByUidPattern(...finderArgs)
          : await this.dashboardFinderService.findDynatraceHostPanelsByUidPattern(...finderArgs);
    this.logger.log(
      `Found ${panels.length} ${kind} dashboards with panel '${panelTitle}' for uid pattern ${lookup}`,
    );

    // One failing dashboard must not skip the rest.
    for (const { applicationDashboard, panelId } of panels) {
      try {
        await this.createBenchmarkIfNotExists(testRun, profileBenchmark, applicationDashboard, {
          panelId,
          panelTitle,
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Failed to provision profile benchmark ${profileBenchmark.id} on dashboard ${applicationDashboard.id}: ${msg}`,
        );
      }
    }
  }

  /**
   * Check if test run workload matches the benchmark's workload pattern
   */
  private matchesWorkloadPattern(testRun: TestRun, profileBenchmark: ProfileBenchmark): boolean {
    // Validate regex pattern for ReDoS safety
    const validationResult = validateRegexPattern(profileBenchmark.workload_pattern, {
      flags: 'i',
    });

    if (!validationResult.safe || !validationResult.regex) {
      this.logger.warn(
        `Invalid or unsafe regex pattern in profile benchmark "${profileBenchmark.id}": ${profileBenchmark.workload_pattern} - ${validationResult.error}`,
      );
      return false;
    }

    const workloadToMatch = testRun.workload || '';

    if (!validationResult.regex.test(workloadToMatch)) {
      this.logger.log(
        `Profile benchmark ${profileBenchmark.id} workload pattern '${profileBenchmark.workload_pattern}' does not match workload '${workloadToMatch}', skipping`,
      );
      return false;
    }

    return true;
  }

  /**
   * Create the benchmark if it does not exist yet. An existing row is left alone — a person may
   * have tweaked it, and their version wins — unless the system switched it off
   * (PROVISIONED_SLO_AUTO_DISABLED_KEY: the profile SLO was retargeted, or the host query was
   * unmapped) and nobody has edited it since: then this profile SLO still matches the
   * dashboard, so the row is re-synced from it and switched back on.
   */
  private async createBenchmarkIfNotExists(
    testRun: TestRun,
    profileBenchmark: ProfileBenchmark,
    applicationDashboard: any,
    panel?: { panelId: number; panelTitle: string },
  ): Promise<void> {
    const existingBenchmark =
      await this.testRunFinderService.findBenchmarkForApplicationDashboardOrNull(
        applicationDashboard,
        profileBenchmark.id,
        testRun.workload,
      );

    const autoDisabled =
      !!existingBenchmark &&
      !existingBenchmark.enabled &&
      !existingBenchmark.updated_by &&
      !!existingBenchmark.metadata?.[PROVISIONED_SLO_AUTO_DISABLED_KEY];

    if (!existingBenchmark || autoDisabled) {
      await this.updatesService.insertBenchmarkBasedOnProfileBenchmark(
        profileBenchmark,
        testRun,
        applicationDashboard,
        panel,
      );
      this.logger.log(
        `${autoDisabled ? 'Re-enabled' : 'Created'} benchmark for profile benchmark ${panel?.panelTitle ?? (profileBenchmark.panel_title || profileBenchmark.id)} on dashboard ${applicationDashboard.id}`,
      );
    } else {
      this.logger.debug(
        `Benchmark already exists for profile benchmark '${profileBenchmark.id}' and test run '${testRun.testRunId}'`,
      );
    }
  }
}
