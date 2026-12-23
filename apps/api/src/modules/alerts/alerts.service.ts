import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TestRun, SystemUnderTest, AlertTagFilter } from '../../entities';
import { withRequestEm } from '../../common/db/request-em';
import { EventsService } from '../events/events.service';
import { TestRunsMutationService } from '../test-runs/services/test-runs-mutation.service';
import { GrafanaAlertDto, AlertmanagerPayloadDto, AlertmanagerAlert } from './dto/alert-webhook.dto';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { alertNames } from './alert-labels';

interface ParsedAlert {
  title: string;
  description: string;
  tags: Record<string, string>;
  metadata: Record<string, unknown>;
}

/** The run's `additionalSutMonitoring` pairs (jsonb, so checked). */
const monitoredPairs = (run: TestRun): { systemUnderTest: string; testEnvironment: string }[] =>
  (Array.isArray(run.additionalSutMonitoring) ? run.additionalSutMonitoring : [])
    .filter((e) => !!e?.systemUnderTest && !!e.testEnvironment);

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    @InjectRepository(TestRun)
    private readonly testRunRepo: Repository<TestRun>,
    @InjectRepository(AlertTagFilter)
    private readonly filterRepo: Repository<AlertTagFilter>,
    private readonly eventsService: EventsService,
    private readonly authzService: AuthorizationService,
    private readonly testRunsMutationService: TestRunsMutationService,
  ) {}

  /**
   * Process a Grafana legacy alert webhook payload.
   */
  async processGrafanaAlert(
    dto: GrafanaAlertDto,
    userId?: string,
    roles: string[] = [],
  ): Promise<{ processed: number; matched: number }> {
    const parsed = this.parseGrafanaLegacy(dto);
    const running = await this.loadRunning(userId, roles);
    const matched = await this.processAlert(parsed, 'grafana', running, userId, roles);
    return { processed: 1, matched };
  }

  /**
   * Process an Alertmanager / Grafana unified alerting webhook payload.
   */
  async processAlertmanagerPayload(
    dto: AlertmanagerPayloadDto,
    userId?: string,
    roles: string[] = [],
  ): Promise<{ processed: number; matched: number }> {
    let totalMatched = 0;
    const running = await this.loadRunning(userId, roles);

    for (const alert of dto.alerts) {
      if (alert.status !== 'firing') continue;

      const parsed = this.parseAlertmanagerAlert(alert);
      const matched = await this.processAlert(parsed, 'alertmanager', running, userId, roles);
      totalMatched += matched;
    }

    return { processed: dto.alerts.length, matched: totalMatched };
  }

  private parseGrafanaLegacy(dto: GrafanaAlertDto): ParsedAlert {
    const tags = dto.tags || {};
    const title = dto.ruleName || dto.title || 'Grafana Alert';
    const description = dto.message || '';

    return {
      title,
      description,
      tags,
      metadata: {
        ruleId: dto.ruleId,
        ruleUrl: dto.ruleUrl,
        state: dto.state,
        dashboardId: dto.dashboardId,
        panelId: dto.panelId,
        evalMatches: dto.evalMatches,
      },
    };
  }

  private parseAlertmanagerAlert(alert: AlertmanagerAlert): ParsedAlert {
    const labels = alert.labels || {};
    const annotations = alert.annotations || {};
    const title = labels.alertname || annotations.summary || 'Alert';
    const description = annotations.description || annotations.message || '';

    return {
      title,
      description,
      tags: labels,
      metadata: {
        generatorUrl: alert.generatorURL,
        panelUrl: alert.panelURL,
        dashboardUrl: alert.dashboardURL,
        startsAt: alert.startsAt,
        fingerprint: alert.fingerprint,
        status: alert.status,
      },
    };
  }

  /**
   * The test runs that are going in the caller's organizations, with their system: not completed,
   * end time ahead or at most 30 s ago. An alert is matched against these, because which of its
   * labels name a system is that system's setting.
   *
   * This is the sharpest of the organization scopes: a matched run can be ABORTED. The webhook is
   * API-key authenticated, and `getAccessibleOrganizations` carries the api-key carve-out (a key's
   * organization lives on `api_keys`, and keys frequently have no `organization_members` row), so
   * this is exactly the key's own tenant. That holds for a key with a global admin role too, which
   * `withOrgFilter` would let through to every organization: its alert would then reach, and could
   * abort, each tenant's run of a system with that name. System names are unique per organization only, so
   * unscoped, one tenant's Grafana or Alertmanager could abort another tenant's run by naming its
   * system. RLS is no backstop: `DB_ENABLE_RLS_ROLE` defaults to 'false' and is set in none of the
   * shipped compose files.
   *
   * Explicit system-call arm: `withOrgFilter` does not short-circuit on an empty userId, it asks
   * for the memberships of `''` and gets none. See `resolveSystemIdByName` in
   * test-runs-config.service.ts.
   */
  private async loadRunning(userId?: string, roles: string[] = []): Promise<TestRun[]> {
    let orgIds: string[] | null = null;
    if (userId?.startsWith('api-key:')) orgIds = await this.authzService.getAccessibleOrganizations(userId);
    else if (userId) orgIds = await withOrgFilter(userId, roles, this.authzService);
    if (orgIds !== null && orgIds.length === 0) {
      this.logger.warn('Alerts dropped: caller has no organization memberships');
      return [];
    }

    const runQuery = withRequestEm(this.testRunRepo)
      .createQueryBuilder('tr')
      .innerJoinAndSelect('tr.systemUnderTest', 'sut')
      .where('tr.completed = false')
      .andWhere('(tr.end_time IS NULL OR tr.end_time >= :grace)', { grace: new Date(Date.now() - 30_000) });
    if (orgIds !== null) runQuery.andWhere('sut.organization_id IN (:...orgIds)', { orgIds });
    return runQuery.getMany();
  }

  /**
   * Core alert processing. The alert reaches the running test runs OF the system and environment it
   * names, and those that monitor that pair through `additionalSutMonitoring` (migration 1837).
   *
   * The alert labels that may hold those names are a setting of the system the run tests, for its
   * own system and environment and for the ones it monitors.
   *
   * A monitored system need not exist in Perfana, so its event is recorded on the run's own system
   * and environment, which is where the run's Events card looks. It never aborts the run: an abort
   * filter without a system would otherwise start stopping tests on a shared dependency's alert.
   */
  private async processAlert(
    parsed: ParsedAlert,
    source: string,
    running: TestRun[],
    userId?: string,
    roles: string[] = [],
  ): Promise<number> {
    // One group per system and environment of the runs, own and monitoring runs apart.
    const groups = new Map<string, { own: boolean; sut: SystemUnderTest; env: string; testRuns: TestRun[] }>();
    for (const run of running) {
      const sut = run.systemUnderTest;
      if (!sut) continue;
      const own = alertNames(parsed.tags, sut, sut.name, run.testEnvironment);
      const matches = own || monitoredPairs(run).some((pair) =>
        alertNames(parsed.tags, sut, pair.systemUnderTest, pair.testEnvironment));
      if (!matches) continue;
      const key = JSON.stringify([own, sut.id, run.testEnvironment]);
      const group = groups.get(key) ?? { own, sut, env: run.testEnvironment, testRuns: [] };
      group.testRuns.push(run);
      groups.set(key, group);
    }

    if (groups.size === 0 && running.length > 0) {
      this.logger.log(
        `Alert "${parsed.title}" names the system and environment of none of the ${running.length} running test run(s)`,
      );
    }

    let matched = 0;
    for (const { own, sut, env, testRuns } of groups.values()) {
      await this.recordEvents(parsed, source, sut, env, testRuns, userId, roles);
      if (own) await this.checkAbortConditions(parsed, env, source, sut, testRuns);
      matched += testRuns.length;
    }
    return matched;
  }

  /** Records the alert on a system and environment, for the workloads of its given running runs. */
  private async recordEvents(
    parsed: ParsedAlert,
    source: string,
    sut: SystemUnderTest,
    testEnvironment: string,
    testRuns: TestRun[],
    userId?: string,
    roles: string[] = [],
  ): Promise<void> {
    // Load omit filters scoped to this SUT/env and strip matching tags
    const omitFilters = await withRequestEm(this.filterRepo).find({
      where: { filterType: 'omit', alertSource: source, organizationId: sut.organization_id },
    });

    const filteredTags = this.applyOmitFilters(
      parsed.tags, omitFilters, sut, testEnvironment, testRuns,
    );

    // Create ONE event per workload among the running runs. This used to create one event
    // per running run, so two runs of one workload, or any concurrent workloads, each listed
    // every copy: `GET /events/by-test-run` matches on system, environment and window, and
    // every copy matched. Each event now carries its workload, and that endpoint shows a
    // workload's events only to that workload's runs (an event with no workload to all).
    const eventTags = Object.entries(filteredTags).map(([k, v]) => `${k}=${v}`);
    const timestamp = new Date().toISOString();

    for (const { workload, organizationId } of AlertsService.eventTargets(testRuns, sut.organization_id)) {
      try {
        await this.eventsService.create(
          {
            title: parsed.title,
            description: parsed.description,
            systemUnderTest: sut.id,
            testEnvironment,
            workload,
            timestamp,
            source,
            tags: eventTags,
            alertMetadata: parsed.metadata,
            organizationId,
          },
          // Authorize as the caller, record as 'system:alerts'. `EventsService.create` resolves
          // the system within the authorizing user's organizations (v0.2.97.39), and
          // 'system:alerts' belongs to none, so when it was passed as the user every alert
          // event was refused as "System under test not found", logged at ERROR, while the
          // webhook still answered 200. The caller is the API key whose scope found `sut`,
          // so the same scope finds it again.
          userId ?? '',
          roles,
          'system:alerts',
        );
      } catch (err) {
        this.logger.error(
          `Failed to create alert event for ${sut.name}/${testEnvironment}`
            + `${workload ? `/${workload}` : ''}: ${err}`,
        );
      }
    }
  }

  /**
   * The distinct (workload, organization) pairs among the running runs: one alert event each.
   * A run with no workload yields an event with none, which every workload's runs show.
   */
  static eventTargets(
    testRuns: Array<Pick<TestRun, 'workload' | 'organizationId'>>,
    fallbackOrganizationId: string,
  ): Array<{ workload?: string; organizationId: string }> {
    const seen = new Map<string, { workload?: string; organizationId: string }>();
    for (const run of testRuns) {
      const workload = run.workload || undefined;
      const organizationId = run.organizationId || fallbackOrganizationId;
      const key = `${workload ?? ''}\u0000${organizationId}`;
      if (!seen.has(key)) seen.set(key, { workload, organizationId });
    }
    return Array.from(seen.values());
  }

  /**
   * Strip tags that match omit filters scoped to this SUT/env/workload.
   * Returns a new tags object with matching keys removed.
   */
  private applyOmitFilters(
    tags: Record<string, string>,
    filters: AlertTagFilter[],
    sut: SystemUnderTest,
    testEnvironment: string,
    testRuns: TestRun[],
  ): Record<string, string> {
    const workloads = new Set(testRuns.map(tr => tr.workload).filter(Boolean));
    const result = { ...tags };

    for (const filter of filters) {
      // Check SUT/env/workload scope
      if (filter.systemUnderTestId && filter.systemUnderTestId !== sut.id) continue;
      if (filter.testEnvironment && filter.testEnvironment !== testEnvironment) continue;
      if (filter.workload && !workloads.has(filter.workload)) continue;

      const tagValue = result[filter.tagKey];
      if (tagValue === undefined) continue;

      // If filter has no tagValue, any value matches; otherwise exact match
      if (!filter.tagValue || tagValue === filter.tagValue) {
        delete result[filter.tagKey];
        this.logger.debug(`Omitted tag ${filter.tagKey} from alert for ${sut.name}`);
      }
    }

    return result;
  }

  private async checkAbortConditions(
    parsed: ParsedAlert,
    testEnvironment: string,
    source: string,
    sut: SystemUnderTest,
    testRuns: TestRun[],
  ): Promise<void> {
    // Only the filters of the system's own organization: a filter that names no system applies to
    // all of them, so unscoped, one tenant's broad filter aborts another tenant's run.
    const abortFilters = await withRequestEm(this.filterRepo).find({
      where: { filterType: 'abort', alertSource: source, organizationId: sut.organization_id },
    });

    if (abortFilters.length === 0) return;

    for (const filter of abortFilters) {
      // Check if filter applies to this system/environment
      if (filter.systemUnderTestId && filter.systemUnderTestId !== sut.id) continue;
      if (filter.testEnvironment && filter.testEnvironment !== testEnvironment) continue;

      // Check if tag matches
      const tagValue = parsed.tags[filter.tagKey];
      if (tagValue === undefined) continue;
      if (filter.tagValue && tagValue !== filter.tagValue) continue;

      // Tag matches - abort matching test runs
      const abortMessage = `Alert abort: ${parsed.title} (tag ${filter.tagKey}=${tagValue || '*'} from ${source})`;

      for (const testRun of testRuns) {
        if (filter.workload && testRun.workload !== filter.workload) continue;
        // Closed by an earlier rule, or by an earlier alert in the same payload.
        if (testRun.completed) continue;

        try {
          await this.testRunsMutationService.abortTestRunOnAlert(testRun, abortMessage);
          this.logger.warn(`Test run ${testRun.testRunId} aborted by alert: ${abortMessage}`);
        } catch (err) {
          this.logger.error(`Failed to abort test run ${testRun.id}: ${err}`);
        }
      }
    }
  }
}
