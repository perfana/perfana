import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AlertTagFilter, SystemUnderTest } from '../../entities';
import { withRequestEm } from '../../common/db/request-em';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { OwnedResource } from '@perfana/shared';
import { CreateAlertTagFilterDto, UpdateAlertTagFilterDto } from './dto/alert-tag-filter.dto';

@Injectable()
export class AlertTagFiltersService {
  constructor(
    @InjectRepository(AlertTagFilter)
    private readonly filterRepo: Repository<AlertTagFilter>,
    @InjectRepository(SystemUnderTest)
    private readonly sutRepo: Repository<SystemUnderTest>,
    private readonly authzService: AuthorizationService,
  ) {}

  async findAll(userId: string, roles: string[]): Promise<AlertTagFilter[]> {
    const orgIds = await withOrgFilter(userId, roles, this.authzService);

    const qb = withRequestEm(this.filterRepo)
      .createQueryBuilder('f')
      .orderBy('f.created_at', 'DESC');

    if (orgIds !== null) {
      qb.andWhere(
        'f.organization_id IN (:...orgIds)',
        { orgIds: orgIds.length > 0 ? orgIds : ['00000000-0000-0000-0000-000000000000'] },
      );
    }

    return qb.getMany();
  }

  async findOne(id: string, userId: string, roles: string[]): Promise<AlertTagFilter> {
    const filter = await withRequestEm(this.filterRepo).findOne({ where: { id } });
    if (!filter) {
      throw new NotFoundException(`Alert tag filter ${id} not found`);
    }

    // Delegate the admin / legacy-null-org / membership decision to AuthorizationService.
    // team_id is omitted to preserve the prior behavior of not checking team membership for
    // alert tag filters. created_by is unused by canAccessResource (only canModifyResource reads it).
    const result = await this.authzService.canAccessResource(userId, roles, {
      organization_id: filter.organizationId,
      created_by: '',
    } as OwnedResource);
    if (!result.allowed) {
      throw new NotFoundException(`Alert tag filter ${id} not found`);
    }

    return filter;
  }

  /**
   * The organization a filter belongs to, which decides whose alerts it acts on: the webhook applies
   * only the filters of the alerting system's own organization. So a filter on a system takes that
   * system's organization, whatever the body names; otherwise the named one, else the caller's first.
   *
   * Membership is checked here because RLS does not refuse a caller-named organization on create
   * (apps/api/CLAUDE.md). Unknown and not accessible are the same 404 on purpose.
   */
  private async resolveOrganizationId(
    systemUnderTestId: string | undefined,
    named: string | undefined,
    userId: string,
    roles: string[],
  ): Promise<string> {
    const orgIds = await withOrgFilter(userId, roles, this.authzService);

    if (systemUnderTestId) {
      const sut = await withRequestEm(this.sutRepo).findOne({
        where: { id: systemUnderTestId },
        select: ['id', 'organization_id'],
      });
      if (!sut || (orgIds !== null && !orgIds.includes(sut.organization_id))) {
        throw new NotFoundException(`System under test ${systemUnderTestId} not found`);
      }
      return sut.organization_id;
    }

    if (named) {
      if (orgIds !== null && !orgIds.includes(named)) {
        throw new NotFoundException(`Organization ${named} not found`);
      }
      return named;
    }

    const first = (orgIds ?? (await this.authzService.getAccessibleOrganizations(userId)))[0];
    if (!first) {
      throw new ForbiddenException('No accessible organization found for user');
    }
    return first;
  }

  async create(dto: CreateAlertTagFilterDto, userId: string, roles: string[]): Promise<AlertTagFilter> {
    const organizationId = await this.resolveOrganizationId(
      dto.systemUnderTestId, dto.organizationId, userId, roles,
    );

    const filter = this.filterRepo.create({
      filterType: dto.filterType,
      alertSource: dto.alertSource,
      tagKey: dto.tagKey,
      tagValue: dto.tagValue,
      systemUnderTestId: dto.systemUnderTestId,
      testEnvironment: dto.testEnvironment,
      workload: dto.workload,
      organizationId,
      createdBy: userId,
      updatedBy: userId,
    });

    return withRequestEm(this.filterRepo).save(filter);
  }

  async update(id: string, dto: UpdateAlertTagFilterDto, userId: string, roles: string[]): Promise<AlertTagFilter> {
    const filter = await this.findOne(id, userId, roles);

    if (dto.filterType !== undefined) filter.filterType = dto.filterType;
    if (dto.alertSource !== undefined) filter.alertSource = dto.alertSource;
    if (dto.tagKey !== undefined) filter.tagKey = dto.tagKey;
    if (dto.tagValue !== undefined) filter.tagValue = dto.tagValue;
    if (dto.systemUnderTestId !== undefined) {
      filter.systemUnderTestId = dto.systemUnderTestId;
      filter.organizationId = await this.resolveOrganizationId(
        dto.systemUnderTestId, filter.organizationId, userId, roles,
      );
    }
    if (dto.testEnvironment !== undefined) filter.testEnvironment = dto.testEnvironment;
    if (dto.workload !== undefined) filter.workload = dto.workload;
    filter.updatedBy = userId;

    return withRequestEm(this.filterRepo).save(filter);
  }

  async remove(id: string, userId: string, roles: string[]): Promise<void> {
    await this.findOne(id, userId, roles);
    await withRequestEm(this.filterRepo).delete(id);
  }
}
