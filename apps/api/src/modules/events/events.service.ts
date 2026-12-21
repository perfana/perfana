import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Event, SystemUnderTest, ApplicationDashboard, GrafanaInstance, TestRun } from '../../entities';
import { withRequestEm } from '../../common/db/request-em';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { OwnedResource } from '@perfana/shared';
import { GrafanaClientService, toGrafanaInstance } from '../grafana/grafana-client.service';
import { CreateEventDto, UpdateEventDto, EventQueryDto } from './dto/event.dto';

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    @InjectRepository(Event)
    private readonly eventRepo: Repository<Event>,
    @InjectRepository(SystemUnderTest)
    private readonly sutRepo: Repository<SystemUnderTest>,
    @InjectRepository(ApplicationDashboard)
    private readonly appDashboardRepo: Repository<ApplicationDashboard>,
    @InjectRepository(GrafanaInstance)
    private readonly grafanaInstanceRepo: Repository<GrafanaInstance>,
    private readonly authzService: AuthorizationService,
    private readonly grafanaClient: GrafanaClientService,
  ) {}

  async findAll(userId: string, roles: string[], query?: EventQueryDto): Promise<Event[]> {
    const orgIds = await withOrgFilter(userId, roles, this.authzService);

    const qb = this.eventRepo
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.systemUnderTest', 'sut')
      .orderBy('e.timestamp', 'DESC');

    if (orgIds !== null) {
      qb.andWhere(
        'e.organization_id IN (:...orgIds)',
        { orgIds: orgIds.length > 0 ? orgIds : ['00000000-0000-0000-0000-000000000000'] },
      );
    }

    if (query?.systemUnderTestId) {
      qb.andWhere('e.system_under_test_id = :sutId', { sutId: query.systemUnderTestId });
    }
    if (query?.testEnvironment) {
      qb.andWhere('e.test_environment = :env', { env: query.testEnvironment });
    }
    if (query?.from) {
      qb.andWhere('e.timestamp >= :from', { from: query.from });
    }
    if (query?.to) {
      qb.andWhere('e.timestamp <= :to', { to: query.to });
    }

    return qb.getMany();
  }

  async findByTestRun(testRunId: string, userId: string, roles: string[]): Promise<Event[]> {
    // Load test run info to get system + env + time window
    // Support both UUID (id) and human-readable test_run_id
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(testRunId);
    const testRun = await this.eventRepo.manager.getRepository(TestRun).findOne({
      where: isUuid ? { id: testRunId } : { testRunId },
      select: ['id', 'systemUnderTestId', 'testEnvironment', 'workload', 'startTime', 'endTime'],
    });

    if (!testRun) {
      throw new NotFoundException(`Test run ${testRunId} not found`);
    }

    // A run that has not started has no window to place events in. Without this guard the
    // time predicate below was simply skipped, and such a run listed every event ever recorded
    // for its system and environment.
    if (!testRun.startTime) {
      return [];
    }

    const orgIds = await withOrgFilter(userId, roles, this.authzService);

    const qb = this.eventRepo
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.systemUnderTest', 'sut')
      .where('e.system_under_test_id = :sutId', { sutId: testRun.systemUnderTestId })
      .andWhere('e.test_environment = :env', { env: testRun.testEnvironment })
      .orderBy('e.timestamp', 'ASC');

    // Workload: an event that names one belongs to that workload's runs only; an event with
    // no workload (a deploy posted by CI for the whole environment, or one created before the
    // dialog sent it) applies to every workload. Without this, two workloads running at once
    // on the same system and environment saw each other's events.
    if (testRun.workload) {
      qb.andWhere('(e.workload IS NULL OR e.workload = :workload)', { workload: testRun.workload });
    }

    // Time window: startTime - 120s to endTime + 120s (or now if no endTime)
    const from = new Date(new Date(testRun.startTime).getTime() - 120_000);
    const to = testRun.endTime
      ? new Date(new Date(testRun.endTime).getTime() + 120_000)
      : new Date();
    qb.andWhere('e.timestamp BETWEEN :from AND :to', { from, to });

    // Filter out auto-generated test start/end events
    qb.andWhere("e.title NOT IN ('Test start', 'Test end')");

    if (orgIds !== null) {
      qb.andWhere(
        'e.organization_id IN (:...orgIds)',
        { orgIds: orgIds.length > 0 ? orgIds : ['00000000-0000-0000-0000-000000000000'] },
      );
    }

    return qb.getMany();
  }

  async findOne(id: string, userId: string, roles: string[]): Promise<Event> {
    const event = await this.eventRepo.findOne({
      where: { id },
      relations: ['systemUnderTest'],
    });

    if (!event) {
      throw new NotFoundException(`Event ${id} not found`);
    }

    // Delegate the admin / legacy-null-org / membership decision to AuthorizationService.
    // team_id is omitted to preserve the prior behavior of not checking team membership for
    // events. created_by is unused by canAccessResource (only canModifyResource reads it).
    const result = await this.authzService.canAccessResource(userId, roles, {
      organization_id: event.organizationId,
      created_by: '',
    } as OwnedResource);
    if (!result.allowed) {
      throw new NotFoundException(`Event ${id} not found`);
    }

    return event;
  }

  /**
   * `userId`/`roles` decide which systems the event may be placed on; `createdBy` is who it is
   * recorded as. They differ for alert events: the webhook's API key authorizes the write, but
   * the event is recorded as `system:alerts`, so only an admin can modify it (`assertCanModify`).
   */
  async create(
    dto: CreateEventDto,
    userId: string,
    roles: string[],
    createdBy: string = userId,
  ): Promise<Event> {
    // Resolve system under test by UUID or name, within the caller's organizations.
    //
    // BOTH arms needed the filter, not just the name one. `uq_system_under_test_name_org`
    // scopes the name per organization, so a bare name is ambiguous across tenants — but
    // a caller-supplied UUID is no safer: it is a value from the request body, and
    // `can_access_resource`'s `created_by` fallback means RLS does not refuse an INSERT
    // that references it (see "RLS does not backstop a caller-named organization_id on
    // create" in apps/api/CLAUDE.md). Unscoped, either arm plants an event on another
    // organization's system. `roles` used to arrive here as `_roles` and be discarded.
    const orgIds = await withOrgFilter(userId ?? '', roles, this.authzService);
    if (orgIds !== null && orgIds.length === 0) {
      throw new NotFoundException(`System under test "${dto.systemUnderTest}" not found`);
    }

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dto.systemUnderTest);
    const sutQuery = withRequestEm(this.sutRepo)
      .createQueryBuilder('sut')
      .where(isUuid ? 'sut.id = :key' : 'sut.name = :key', { key: dto.systemUnderTest });
    if (orgIds !== null) {
      sutQuery.andWhere('sut.organization_id IN (:...orgIds)', { orgIds });
    }
    const sut: SystemUnderTest | null = await sutQuery.getOne();

    // Not found and not accessible are the same 404 on purpose — a distinguishable
    // refusal would confirm another tenant owns that name or id.
    if (!sut) {
      throw new NotFoundException(`System under test "${dto.systemUnderTest}" not found`);
    }

    const event = this.eventRepo.create({
      title: dto.title,
      description: dto.description,
      systemUnderTestId: sut.id,
      testEnvironment: dto.testEnvironment,
      workload: dto.workload,
      timestamp: dto.timestamp ? new Date(dto.timestamp) : new Date(),
      source: dto.source || 'manual',
      tags: dto.tags,
      alertMetadata: dto.alertMetadata,
      organizationId: dto.organizationId || sut.organization_id,
      createdBy,
      updatedBy: createdBy,
    });

    const saved = await this.eventRepo.save(event);

    // Best-effort Grafana annotation creation
    await this.syncGrafanaAnnotations(saved);

    return this.eventRepo.findOne({ where: { id: saved.id }, relations: ['systemUnderTest'] }) as Promise<Event>;
  }

  /**
   * Editing or deleting an event needs more than reading it: its creator, an admin of its team
   * or organization, or a global admin (`canModifyResource`). Until v0.2.97.134 any member of
   * the organization could delete any event, including another user's notes and the alert
   * events the webhook records. Alert events are created by `system:alerts`, so only an
   * admin can remove those.
   */
  private async assertCanModify(event: Event, userId: string, roles: string[], action: string): Promise<void> {
    const result = await this.authzService.canModifyResource(userId, roles, {
      organization_id: event.organizationId,
      team_id: event.teamId,
      created_by: event.createdBy ?? '',
    } as OwnedResource);
    if (!result.allowed) {
      throw new ForbiddenException(
        `Only the event's creator or an organization or team admin can ${action} this event`,
      );
    }
  }

  async update(id: string, dto: UpdateEventDto, userId: string, roles: string[]): Promise<Event> {
    const event = await this.findOne(id, userId, roles);
    await this.assertCanModify(event, userId, roles, 'edit');

    // The annotation carries the timestamp, the tags and the text (title + description), so a
    // change to any of them has to reach Grafana. Only a timestamp change used to.
    const sameTags = (a?: string[], b?: string[]) =>
      JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
    const annotationChanged =
      (dto.timestamp !== undefined && new Date(dto.timestamp).getTime() !== event.timestamp.getTime())
      || (dto.title !== undefined && dto.title !== event.title)
      || (dto.description !== undefined && (dto.description || '') !== (event.description || ''))
      || (dto.tags !== undefined && !sameTags(dto.tags, event.tags));

    if (dto.title !== undefined) event.title = dto.title;
    if (dto.description !== undefined) event.description = dto.description;
    if (dto.timestamp !== undefined) event.timestamp = new Date(dto.timestamp);
    if (dto.tags !== undefined) event.tags = dto.tags;
    event.updatedBy = userId;

    const saved = await this.eventRepo.save(event);

    // Re-create the annotations from the saved event (delete + create, the same calls create
    // and remove already make, so no Grafana permission beyond theirs is needed).
    if (annotationChanged) {
      await this.deleteGrafanaAnnotations(event);
      // Forget the old ids first: if every re-create fails, keeping them would point a later
      // delete at annotations that are already gone.
      saved.grafanaAnnotationIds = {};
      await this.eventRepo.update(saved.id, { grafanaAnnotationIds: {} });
      await this.syncGrafanaAnnotations(saved);
    }

    return this.eventRepo.findOne({ where: { id: saved.id }, relations: ['systemUnderTest'] }) as Promise<Event>;
  }

  async remove(id: string, userId: string, roles: string[]): Promise<void> {
    const event = await this.findOne(id, userId, roles);
    await this.assertCanModify(event, userId, roles, 'delete');

    // Best-effort Grafana annotation cleanup
    await this.deleteGrafanaAnnotations(event);

    await this.eventRepo.remove(event);
  }

  /**
   * Create Grafana annotations for all matching application dashboards (best-effort)
   */
  private async syncGrafanaAnnotations(event: Event): Promise<void> {
    try {
      const appDashboards = await withRequestEm(this.appDashboardRepo).find({
        where: {
          systemUnderTestId: event.systemUnderTestId,
          testEnvironment: event.testEnvironment,
        },
        relations: ['grafanaInstance'],
      });

      if (appDashboards.length === 0) return;

      const annotationIds: Record<string, number> = {};
      const timestamp = event.timestamp.getTime();
      let failed = 0;

      for (const appDash of appDashboards) {
        if (!appDash.grafanaInstance || !appDash.dashboardUid) continue;

        const instance = appDash.grafanaInstance;
        const key = `${instance.id}:${appDash.dashboardUid}`;

        try {
          const result = await this.grafanaClient.createAnnotation(toGrafanaInstance(instance), {
            dashboardUID: appDash.dashboardUid,
            time: timestamp,
            tags: event.tags || [],
            text: `${event.title}${event.description ? '\n' + event.description : ''}`,
          });

          annotationIds[key] = result.id;
        } catch (err) {
          failed++;
          // Keep the reason: a configuration error (an instance with no usable
          // credentials) is indistinguishable from a Grafana outage without it, and the
          // summary below reports only a count.
          this.logger.debug(
            `Grafana annotation failed for event ${event.id} on instance ${instance.label}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }

      if (failed > 0) {
        this.logger.warn(`Grafana annotations: ${Object.keys(annotationIds).length} created, ${failed} failed for event ${event.id}`);
      }

      if (Object.keys(annotationIds).length > 0) {
        await this.eventRepo.update(event.id, { grafanaAnnotationIds: annotationIds });
        event.grafanaAnnotationIds = annotationIds;
      }
    } catch (err) {
      this.logger.warn(`Failed to sync Grafana annotations for event ${event.id}: ${err}`);
    }
  }

  /**
   * Delete all stored Grafana annotations for an event (best-effort)
   */
  private async deleteGrafanaAnnotations(event: Event): Promise<void> {
    if (!event.grafanaAnnotationIds || Object.keys(event.grafanaAnnotationIds).length === 0) return;

    let deleted = 0;
    let failed = 0;

    for (const [key, annotationId] of Object.entries(event.grafanaAnnotationIds)) {
      const [instanceId] = key.split(':');
      try {
        const instance = await withRequestEm(this.grafanaInstanceRepo).findOne({ where: { id: instanceId } });
        if (!instance) continue;

        await this.grafanaClient.deleteAnnotation(toGrafanaInstance(instance), annotationId);
        deleted++;
      } catch (err) {
        failed++;
        this.logger.debug(
          `Grafana annotation cleanup failed for event ${event.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    if (failed > 0) {
      this.logger.warn(`Grafana annotation cleanup: ${deleted} deleted, ${failed} failed for event ${event.id}`);
    }
  }
}
