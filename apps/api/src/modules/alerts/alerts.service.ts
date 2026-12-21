import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TestRun, SystemUnderTest, AlertTagFilter } from '../../entities';
import { withRequestEm } from '../../common/db/request-em';
import { EventsService } from '../events/events.service';
import { GrafanaAlertDto, AlertmanagerPayloadDto, AlertmanagerAlert } from './dto/alert-webhook.dto';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';

interface ParsedAlert {
  systemUnderTest: string;
  testEnvironment: string;
  title: string;
  description: string;
  tags: Record<string, string>;
  metadata: Record<string, unknown>;
}

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    @InjectRepository(TestRun)
    private readonly testRunRepo: Repository<TestRun>,
    @InjectRepository(SystemUnderTest)
    private readonly sutRepo: Repository<SystemUnderTest>,
    @InjectRepository(AlertTagFilter)
    private readonly filterRepo: Repository<AlertTagFilter>,
    private readonly eventsService: EventsService,
    private readonly authzService: AuthorizationService,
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
    if (!parsed) {
      this.logger.warn('Grafana alert missing system_under_test or test_environment tags, skipping');
      return { processed: 1, matched: 0 };
    }

    const matched = await this.processAlert(parsed, 'grafana', userId, roles);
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

    for (const alert of dto.alerts) {
      if (alert.status !== 'firing') continue;

      const parsed = this.parseAlertmanagerAlert(alert);
      if (!parsed) {
        this.logger.warn('Alertmanager alert missing system_under_test or test_environment labels, skipping');
        continue;
      }

      const matched = await this.processAlert(parsed, 'alertmanager', userId, roles);
      totalMatched += matched;
    }

    return { processed: dto.alerts.length, matched: totalMatched };
  }

  private parseGrafanaLegacy(dto: GrafanaAlertDto): ParsedAlert | null {
    const tags = dto.tags || {};
    const sut = tags.system_under_test || tags.systemUnderTest;
    const env = tags.test_environment || tags.testEnvironment;

    if (!sut || !env) return null;

    const title = dto.ruleName || dto.title || 'Grafana Alert';
    const description = dto.message || '';

    return {
      systemUnderTest: sut,
      testEnvironment: env,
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

  private parseAlertmanagerAlert(alert: AlertmanagerAlert): ParsedAlert | null {
    const labels = alert.labels || {};
    const sut = labels.system_under_test || labels.systemUnderTest;
    const env = labels.test_environment || labels.testEnvironment;

    if (!sut || !env) return null;

    const annotations = alert.annotations || {};
    const title = labels.alertname || annotations.summary || 'Alert';
    const description = annotations.description || annotations.message || '';

    return {
      systemUnderTest: sut,
      testEnvironment: env,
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
   * Core alert processing: find running test runs, apply filters, create events, check abort.
   */
  private async processAlert(
    parsed: ParsedAlert,
    source: string,
    userId?: string,
    roles: string[] = [],
  ): Promise<number> {
    // 1. Resolve system under test, within the caller's organizations.
    //
    // This is the sharpest of the name-resolution sites: the matched runs reach
    // `checkAbortConditions` below, which can ABORT a running test. The webhook is
    // API-key authenticated, and `getAccessibleOrganizations` carries the api-key
    // carve-out (a key's organization lives on `api_keys`, and keys frequently have no
    // `organization_members` row), so this resolves to exactly the key's own tenant.
    //
    // `uq_system_under_test_name_org` scopes the name per organization, so unscoped,
    // one tenant's Grafana or Alertmanager could abort another tenant's run by naming
    // its system. On an RLS-enabled deploy the lookup was already scoped — but
    // `DB_ENABLE_RLS_ROLE` defaults to 'false' and is set in none of the shipped
    // compose files, so that was never the control.
    // Explicit system-call arm: `withOrgFilter` does not short-circuit on an empty
    // userId, it asks for the memberships of `''` and gets none. See
    // `resolveSystemIdByName` in test-runs-config.service.ts.
    const orgIds = userId ? await withOrgFilter(userId, roles, this.authzService) : null;
    if (orgIds !== null && orgIds.length === 0) {
      this.logger.warn(
        `Alert for "${parsed.systemUnderTest}" dropped: caller has no organization memberships`,
      );
      return 0;
    }

    const sutQuery = withRequestEm(this.sutRepo)
      .createQueryBuilder('sut')
      .where('sut.name = :name', { name: parsed.systemUnderTest });
    if (orgIds !== null) {
      sutQuery.andWhere('sut.organization_id IN (:...orgIds)', { orgIds });
    }
    const sut = await sutQuery.getOne();
    if (!sut) {
      this.logger.warn(
        `No system under test found for name "${parsed.systemUnderTest}"${orgIds !== null ? ' in the caller\'s organizations' : ''}`,
      );
      return 0;
    }

    // 2. Find running test runs (completed = false, endTime still in the future or within 30s grace)
    const now = new Date();
    const graceWindow = new Date(now.getTime() - 30_000);

    const testRuns = await withRequestEm(this.testRunRepo)
      .createQueryBuilder('tr')
      .where('tr.system_under_test_id = :sutId', { sutId: sut.id })
      .andWhere('tr.test_environment = :env', { env: parsed.testEnvironment })
      .andWhere('tr.completed = false')
      .andWhere('(tr.end_time IS NULL OR tr.end_time >= :grace)', { grace: graceWindow })
      .getMany();

    if (testRuns.length === 0) {
      this.logger.debug(`No running test runs for ${parsed.systemUnderTest}/${parsed.testEnvironment}`);
      return 0;
    }

    // 3. Load omit filters scoped to this SUT/env and strip matching tags
    const omitFilters = await withRequestEm(this.filterRepo).find({
      where: { filterType: 'omit', alertSource: source },
    });

    const filteredTags = this.applyOmitFilters(
      parsed.tags, omitFilters, sut, parsed.testEnvironment, testRuns,
    );

    // 4. Create ONE event per workload among the running runs. This used to create one event
    // per running run, so two runs of one workload, or any concurrent workloads, each listed
    // every copy: `GET /events/by-test-run` matches on system, environment and window, and
    // every copy matched. Each event now carries its workload, and that endpoint shows a
    // workload's events only to that workload's runs (an event with no workload to all).
    const eventTags = Object.entries(filteredTags).map(([k, v]) => `${k}=${v}`);
    const timestamp = new Date().toISOString();

    for (const target of AlertsService.eventTargets(testRuns, sut.organization_id)) {
      try {
        await this.eventsService.create(
          {
            title: parsed.title,
            description: parsed.description,
            systemUnderTest: sut.id,
            testEnvironment: parsed.testEnvironment,
            workload: target.workload,
            timestamp,
            source,
            tags: eventTags,
            alertMetadata: parsed.metadata,
            organizationId: target.organizationId,
          },
          // Authorize as the caller, record as 'system:alerts'. `EventsService.create` resolves
          // the system within the authorizing user's organizations (v0.2.97.39), and
          // 'system:alerts' belongs to none, so when it was passed as the user every alert
          // event was refused as "System under test not found", logged at ERROR, while the
          // webhook still answered 200. The caller is the API key that resolved `sut` above,
          // so the same scope finds it again.
          userId ?? '',
          roles,
          'system:alerts',
        );
      } catch (err) {
        this.logger.error(
          `Failed to create alert event for ${parsed.systemUnderTest}/${parsed.testEnvironment}`
            + `${target.workload ? `/${target.workload}` : ''}: ${err}`,
        );
      }
    }

    // 5. Check abort conditions
    await this.checkAbortConditions(parsed, source, sut, testRuns);

    return testRuns.length;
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
    source: string,
    sut: SystemUnderTest,
    testRuns: TestRun[],
  ): Promise<void> {
    const abortFilters = await withRequestEm(this.filterRepo).find({
      where: { filterType: 'abort', alertSource: source },
    });

    if (abortFilters.length === 0) return;

    for (const filter of abortFilters) {
      // Check if filter applies to this system/environment
      if (filter.systemUnderTestId && filter.systemUnderTestId !== sut.id) continue;
      if (filter.testEnvironment && filter.testEnvironment !== parsed.testEnvironment) continue;

      // Check if tag matches
      const tagValue = parsed.tags[filter.tagKey];
      if (tagValue === undefined) continue;
      if (filter.tagValue && tagValue !== filter.tagValue) continue;

      // Tag matches - abort matching test runs
      const abortMessage = `Alert abort: ${parsed.title} (tag ${filter.tagKey}=${tagValue || '*'} from ${source})`;

      for (const testRun of testRuns) {
        if (filter.workload && testRun.workload !== filter.workload) continue;

        try {
          await withRequestEm(this.testRunRepo).update(testRun.id, {
            abort: true,
            abortMessage,
          });
          this.logger.warn(`Test run ${testRun.testRunId} aborted by alert: ${abortMessage}`);
        } catch (err) {
          this.logger.error(`Failed to abort test run ${testRun.id}: ${err}`);
        }
      }
    }
  }
}
