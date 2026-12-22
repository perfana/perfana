import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { TestRun, SystemUnderTest, AlertTagFilter, Organization } from '../../entities';
import { withRequestEm } from '../../common/db/request-em';
import { EventsService } from '../events/events.service';
import { GrafanaAlertDto, AlertmanagerPayloadDto, AlertmanagerAlert } from './dto/alert-webhook.dto';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { AlertLabelNames, alertLabelNames, readAlertTarget } from './alert-labels';

interface ParsedAlert {
  title: string;
  description: string;
  tags: Record<string, string>;
  metadata: Record<string, unknown>;
}

/** The system and environment an alert names, and the organizations whose labels read it so. */
interface AlertTarget {
  systemUnderTest: string;
  testEnvironment: string;
  orgIds: string[];
}

type OrgLabels = Map<string, AlertLabelNames>;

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
    @InjectRepository(Organization)
    private readonly orgRepo: Repository<Organization>,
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
    const labels = await this.loadOrgLabels(userId, roles);
    const matched = await this.processAlert(parsed, 'grafana', labels, userId, roles);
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
    const labels = await this.loadOrgLabels(userId, roles);

    for (const alert of dto.alerts) {
      if (alert.status !== 'firing') continue;

      const parsed = this.parseAlertmanagerAlert(alert);
      const matched = await this.processAlert(parsed, 'alertmanager', labels, userId, roles);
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
   * The alert labels of each of the caller's organizations. An organization the query does not
   * return keeps the defaults.
   *
   * A caller with no user (a system call) and a global admin get every organization. Otherwise the
   * explicit system-call arm matters: `withOrgFilter` does not short-circuit on an empty userId, it
   * asks for the memberships of `''` and gets none. See `resolveSystemIdByName` in
   * test-runs-config.service.ts.
   */
  private async loadOrgLabels(userId?: string, roles: string[] = []): Promise<OrgLabels> {
    const orgIds = userId ? await withOrgFilter(userId, roles, this.authzService) : null;
    if (orgIds !== null && orgIds.length === 0) return new Map();
    const orgs = await withRequestEm(this.orgRepo).find({
      select: ['id', 'alert_system_labels', 'alert_environment_labels'],
      ...(orgIds !== null ? { where: { id: In(orgIds) } } : {}),
    });
    const labels: OrgLabels = new Map((orgIds ?? []).map((id) => [id, alertLabelNames()]));
    for (const org of orgs) labels.set(org.id, alertLabelNames(org));
    return labels;
  }

  /** What the alert names under each organization's labels, organizations that agree grouped. */
  static alertTargets(tags: Record<string, string>, labels: OrgLabels): AlertTarget[] {
    const targets = new Map<string, AlertTarget>();
    for (const [orgId, names] of labels) {
      const read = readAlertTarget(tags, names);
      if (!read) continue;
      const key = JSON.stringify([read.systemUnderTest, read.testEnvironment]);
      const known = targets.get(key);
      if (known) known.orgIds.push(orgId);
      else targets.set(key, { ...read, orgIds: [orgId] });
    }
    return [...targets.values()];
  }

  private async processAlert(
    parsed: ParsedAlert,
    source: string,
    labels: OrgLabels,
    userId?: string,
    roles: string[] = [],
  ): Promise<number> {
    if (labels.size === 0) {
      this.logger.warn(`Alert "${parsed.title}" dropped: caller has no organization memberships`);
      return 0;
    }
    const targets = AlertsService.alertTargets(parsed.tags, labels);
    if (targets.length === 0) {
      const names = [...labels.values()];
      const list = (key: keyof AlertLabelNames) => [...new Set(names.flatMap((n) => n[key]))].join(', ');
      this.logger.warn(
        `Alert "${parsed.title}" skipped: it needs a system label (${list('system')}) ` +
          `and an environment label (${list('environment')})`,
      );
      return 0;
    }
    let matched = 0;
    for (const target of targets) {
      matched += await this.processTarget(parsed, target, source, userId, roles);
    }
    return matched;
  }

  /**
   * Core alert processing. The alert reaches the running test runs OF the system and environment it
   * names, and those that monitor that pair through `additionalSutMonitoring` (migration 1837).
   *
   * A monitored system need not exist in Perfana, so its event is recorded on the run's own system
   * and environment, which is where the run's Events card looks. It never aborts the run: an abort
   * filter without a system would otherwise start stopping tests on a shared dependency's alert.
   */
  private async processTarget(
    parsed: ParsedAlert,
    target: AlertTarget,
    source: string,
    userId?: string,
    roles: string[] = [],
  ): Promise<number> {
    // Resolve the system within the organizations whose labels gave this target.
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
    const sut = await withRequestEm(this.sutRepo)
      .createQueryBuilder('sut')
      .where('sut.name = :name', { name: target.systemUnderTest })
      .andWhere('sut.organization_id IN (:...orgIds)', { orgIds: target.orgIds })
      .getOne();

    const ownRuns = sut
      ? await this.runningTestRuns()
          .andWhere('tr.system_under_test_id = :sutId', { sutId: sut.id })
          .andWhere('tr.test_environment = :env', { env: target.testEnvironment })
          .getMany()
      : [];
    const monitoringRuns = await this.runningTestRuns()
      .innerJoinAndSelect('tr.systemUnderTest', 'sut')
      .andWhere('sut.organization_id IN (:...orgIds)', { orgIds: target.orgIds })
      .andWhere('tr.additional_sut_monitoring @> CAST(:pair AS jsonb)', {
        pair: JSON.stringify([
          { systemUnderTest: target.systemUnderTest, testEnvironment: target.testEnvironment },
        ]),
      })
      .getMany();

    if (sut && ownRuns.length > 0) {
      await this.recordEvents(parsed, source, sut, target.testEnvironment, ownRuns, userId, roles);
      await this.checkAbortConditions(parsed, target.testEnvironment, source, sut, ownRuns);
    }

    // One group per owning system and environment. A run that lists its own pair is an own run.
    const groups = new Map<string, TestRun[]>();
    for (const run of monitoringRuns) {
      if (ownRuns.some((own) => own.id === run.id)) continue;
      const key = JSON.stringify([run.systemUnderTestId, run.testEnvironment]);
      groups.set(key, [...(groups.get(key) ?? []), run]);
    }
    let matched = ownRuns.length;
    for (const runs of groups.values()) {
      const [first] = runs;
      if (!first?.systemUnderTest) continue;
      await this.recordEvents(parsed, source, first.systemUnderTest, first.testEnvironment, runs, userId, roles);
      matched += runs.length;
    }

    if (matched === 0) {
      const message = `No running test runs for ${target.systemUnderTest}/${target.testEnvironment}`;
      if (sut) this.logger.debug(message);
      else this.logger.warn(`${message}, and no such system in the caller's organizations`);
    }
    return matched;
  }

  /** Test runs that are going: not completed, end time ahead or at most 30 s ago. */
  private runningTestRuns() {
    return withRequestEm(this.testRunRepo)
      .createQueryBuilder('tr')
      .where('tr.completed = false')
      .andWhere('(tr.end_time IS NULL OR tr.end_time >= :grace)', { grace: new Date(Date.now() - 30_000) });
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
          // webhook still answered 200. The caller is the API key that resolved `sut` above,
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
