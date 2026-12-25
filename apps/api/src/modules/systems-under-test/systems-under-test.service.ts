import { isDeepStrictEqual } from 'node:util';
import { Injectable, Logger, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  SystemUnderTest as SystemUnderTestEntity,
  SystemUnderTestTestEnvironment,
  SystemUnderTestWorkload,
  PyroscopeInstance,
} from '../../entities';
import { OwnedResource } from '@perfana/shared/entities';
import { withRequestEm } from '../../common/db/request-em';
// SystemUnderTestTestEnvironment and SystemUnderTestWorkload are used in transaction manager.create()
import { CreateSystemUnderTestDto, UpdatePyroscopeConfigDto } from './dto';
import { AuthorizationService } from '../../common/services/authorization.service';
import { AuditService } from '../audit/audit.service';
import { Capability, CapabilityValue } from '../../constants/capabilities.constants';
import { parsePagePath } from '../confluence/confluence.client';

export interface SystemSummary {
  id: string;
  name: string;
  organization_id?: string;
  description?: string;
  team_id?: string | null;
  team?: {
    id: string;
    name: string;
  };
  environments: Array<{
    environment: string;
    workloads: string[];
  }>;
  pyroscope_instance_id?: string;
  pyroscope_configurations?: Array<{ application: string; profiler: string }>;
  confluence_parent_pages?: Record<string, string>;
  confluence_space_keys?: Record<string, string>;
  jira_project_keys?: Record<string, string>;
  alert_system_labels?: string[] | null;
  alert_environment_labels?: string[] | null;
  created_at: string;
}

export interface LegacyCreateSystemUnderTestDto {
  name: string;
  description?: string;
  team_id?: string;
  tracing_service?: string;
}

export interface UpdateSystemUnderTestDto {
  name?: string;
  description?: string;
  team_id?: string | null;
  tracing_service?: string;
  confluence_parent_pages?: Record<string, string>;
  confluence_space_keys?: Record<string, string>;
  jira_project_keys?: Record<string, string>;
  alert_system_labels?: string[] | null;
  alert_environment_labels?: string[] | null;
}

/**
 * Service responsible for managing systems under test.
 *
 * Authorization:
 * - Methods accept userId and a pre-resolved isAdmin boolean (resolved at the
 *   controller boundary via `withOrgFilter`). The service no longer calls
 *   `authzService.isGlobalAdmin` directly — Phase 3c C32 boundary push.
 * - Global admins bypass all authorization checks.
 */
@Injectable()
export class SystemsUnderTestService {
  private readonly logger = new Logger(SystemsUnderTestService.name);

  constructor(
    @InjectRepository(SystemUnderTestEntity)
    private readonly systemRepo: Repository<SystemUnderTestEntity>,
    @InjectRepository(PyroscopeInstance)
    private readonly pyroscopeInstanceRepo: Repository<PyroscopeInstance>,
    private readonly authzService: AuthorizationService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Create a new system under test with optional pre-seeded environments and workloads.
   *
   * Idempotent: if a SUT with the same name + organizationId already exists, returns it
   * together with a `conflict: true` flag so callers can distinguish upsert from create.
   */
  async createSut(
    dto: CreateSystemUnderTestDto,
    userId: string,
    isAdmin: boolean,
  ): Promise<SystemUnderTestEntity & { conflict?: boolean }> {
    try {
      // Verify org membership before doing any DB work (non-admins only)
      if (!isAdmin) {
        const isMember = await this.authzService.isOrganizationMember(userId, dto.organizationId);
        if (!isMember) {
          throw new NotFoundException(`Organization ${dto.organizationId} not found or access denied`);
        }
      }

      // Idempotency check
      const existing = await withRequestEm(this.systemRepo).findOne({
        where: { name: dto.name, organization_id: dto.organizationId },
        relations: ['team'],
      });

      if (existing) {
        this.logger.log(`createSut: SUT '${dto.name}' already exists in org ${dto.organizationId} — returning existing`);
        const verified = await this.findOne(existing.id, userId, isAdmin);
        return Object.assign(verified, { conflict: true });
      }

      // Create SUT + environments + workloads in a single transaction.
      // Use the request-scoped EM so this nested transaction (savepoint when
      // RLS is on) inherits the interceptor's GUCs.
      let createdSystem: SystemUnderTestEntity | undefined;
      await withRequestEm(this.systemRepo).manager.transaction(async (manager) => {
        const system = manager.create(SystemUnderTestEntity, {
          name: dto.name,
          description: dto.description ?? '',
          organization_id: dto.organizationId,
          team_id: dto.teamId,
          created_by: userId,
          updated_by: userId,
        });
        const savedSystem = await manager.save(system);
        createdSystem = savedSystem;
        this.logger.log(`createSut: Created SUT '${savedSystem.name}' (${savedSystem.id})`);

        if (dto.environments && dto.environments.length > 0) {
          for (const envDto of dto.environments) {
            const env = manager.create(SystemUnderTestTestEnvironment, {
              system_under_test_id: savedSystem.id,
              name: envDto.name,
            });
            const savedEnv = await manager.save(env);

            if (envDto.workloads && envDto.workloads.length > 0) {
              for (const workloadDto of envDto.workloads) {
                const workload = manager.create(SystemUnderTestWorkload, {
                  system_under_test_test_environment_id: savedEnv.id,
                  name: workloadDto.name,
                });
                await manager.save(workload);
              }
            }
          }
        }
      });

      // Phase 5a — log CREATE for the SUT after the transaction commits.
      // Pre-seeded environments + workloads inside the same transaction are
      // not individually audited (bucket-2: cascade noise, implied by the
      // SUT-CREATE row).
      this.auditService.logCreate(createdSystem! as unknown as OwnedResource);

      return await this.findOne(createdSystem!.id, userId, isAdmin);
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      this.logger.error('Failed to create system under test', error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Find all systems under test with organization filtering.
   *
   * @param organizationIds - Pre-resolved by the controller. `null` = global admin
   *   without an explicit org filter (return all). Empty array = non-admin with no
   *   accessible orgs (return nothing). Non-empty array = filter `organization_id IN (...)`.
   *   The controller collapses the explicit-`?organizationId=` query param into a
   *   single-element array so this method does not branch on it.
   * @param userId - Used for the team-restriction filter (separate from org filter).
   *
   * Returns systems filtered by `organizationIds`. Global admins (when `organizationIds === null`)
   * see all systems including those without organization_id; regular users only see systems
   * in their organizations.
   */
  async findAll(organizationIds: string[] | null, userId: string): Promise<SystemUnderTestEntity[]> {
    try {
      this.logger.log(`[findAll] START - userId=${userId}, organizationIds=${organizationIds === null ? 'null (admin)' : `[${organizationIds.join(',')}]`}`);

      if (organizationIds !== null && organizationIds.length === 0) {
        this.logger.log(`[findAll] User has no organizations - returning empty array`);
        return [];
      }

      const orgIds = organizationIds;

      if (orgIds === null) {
        // No filtering - admin without explicit org
        const systems = await withRequestEm(this.systemRepo).find({
          relations: ['team'],
          order: { created_at: 'DESC' },
        });
        this.logger.log(`[findAll] UNFILTERED - Returning ${systems.length} systems`);
        return systems;
      }

      // Get user's team memberships for team-restriction filtering
      const userTeamIds = await this.authzService.getAccessibleTeams(userId);

      // Build query with organization filter + team restriction
      const queryBuilder = withRequestEm(this.systemRepo)
        .createQueryBuilder('system')
        .leftJoinAndSelect('system.team', 'team')
        .where(
          '(' +
            // SUTs without a team: org-level access
            '(system.team_id IS NULL AND system.organization_id IN (:...orgIds))' +
            ' OR ' +
            // SUTs with unrestricted team: org-level access
            '(system.team_id IS NOT NULL AND team.restrict_to_team_members = false AND system.organization_id IN (:...orgIds))' +
            (userTeamIds.length > 0
              ? ' OR ' +
                // SUTs with any team the user is a direct member of (restricted or not)
                '(system.team_id IN (:...userTeamIds))'
              : '') +
          ')',
          { orgIds, ...(userTeamIds.length > 0 ? { userTeamIds } : {}) },
        )
        .orderBy('system.created_at', 'DESC');

      const systems = await queryBuilder.getMany();
      this.logger.log(`[findAll] FILTERED - Returning ${systems.length} systems for orgs: ${orgIds.join(', ')}`);

      return systems;
    } catch (error) {
      this.logger.error('[findAll] ERROR', error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Find a single system under test by ID with access control
   *
   * @param id - The system under test ID
   * @param userId - The user ID for authorization
   * @param isAdmin - Whether the caller is a global admin (resolved at controller boundary)
   *
   * Returns the system if user has access via organization membership.
   * Global admins can access all systems (including those without organization_id).
   * Regular users can only access systems in their organizations (systems without organization_id are denied).
   */
  async findOne(id: string, userId: string, isAdmin: boolean): Promise<SystemUnderTestEntity> {
    try {
      this.logger.debug(`findOne: id=${id}, userId=${userId}, isGlobalAdmin=${isAdmin}`);

      const system = await withRequestEm(this.systemRepo).findOne({
        where: { id },
        relations: ['team'],
      });

      if (!system) {
        throw new NotFoundException(`System under test with ID ${id} not found`);
      }

      // Global admins can access everything
      if (isAdmin) {
        return system;
      }

      // Check organization access
      const isMember = await this.authzService.isOrganizationMember(
        userId,
        system.organization_id,
      );

      if (!isMember) {
        throw new NotFoundException(`System under test with ID ${id} not found`);
      }

      // Check team-level restriction if system belongs to a team
      if (system.team_id) {
        const teamAccess = await this.authzService.canViewTeamResources(userId, system.team_id);
        if (!teamAccess.allowed) {
          throw new NotFoundException(`System under test with ID ${id} not found`);
        }
      }

      return system;
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error(`Failed to fetch system under test ${id}`, error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Load a system for deletion: the visibility check of `findOne`, then `sut:delete`
   * in the system's organization.
   *
   * Visibility alone is not enough. Every member of an organization can see its
   * systems, and deleting one cascades to every test run it holds, so the delete
   * is reserved for org-admins (and global admins, whom `getCapabilities` grants
   * the full set). The order matters: a system the caller cannot see is still a
   * 404, so a 403 never confirms that an id exists in another tenant.
   *
   * API-key principals are exempt, as in `TestRunsMutationService`: a key has no
   * `organization_members` row, so `getCapabilities` is empty for every key, and
   * issuing one already needs `api-key:create`, which only org-admins hold.
   */
  async findOneForDelete(
    id: string,
    userId: string,
    roles: string[],
    isAdmin: boolean,
  ): Promise<SystemUnderTestEntity> {
    const system = await this.findOne(id, userId, isAdmin);
    if (isAdmin || userId.startsWith('api-key:')) return system;

    const caps = await this.authzService.getCapabilities(
      userId,
      roles,
      system.organization_id ?? null,
      system.team_id ?? null,
    );
    if (!caps.includes(Capability.SutDelete)) {
      this.logger.warn(
        `Delete denied: capability=${Capability.SutDelete} userId=${userId} ` +
          `system=${id} orgId=${system.organization_id ?? 'null'}`,
      );
      throw new ForbiddenException(
        'Deleting a system under test requires the organization admin role',
      );
    }
    return system;
  }

  /**
   * Find system summary with environments and workloads
   *
   * @param id - The system under test ID
   * @param userId - The user ID for authorization
   * @param isAdmin - Whether the caller is a global admin (resolved at controller boundary)
   */
  async findSystemSummary(id: string, userId: string, isAdmin: boolean): Promise<SystemSummary | null> {
    try {
      this.logger.debug(`findSystemSummary: id=${id}, userId=${userId}, isGlobalAdmin=${isAdmin}`);

      // Use TypeORM to get system with its test runs and team
      const system = await withRequestEm(this.systemRepo).findOne({
        where: { id },
        relations: ['testRuns', 'team'],
      });

      if (!system) {
        return null;
      }

      // Check organization-based access
      if (!isAdmin) {
        // Check if user is a member of the system's organization
        const isMember = await this.authzService.isOrganizationMember(userId, system.organization_id);
        if (!isMember) {
          this.logger.warn(`Access denied: user ${userId} attempted to access system ${id} in organization ${system.organization_id}`);
          return null;
        }

        // Check team-level restriction if system belongs to a team
        if (system.team_id) {
          const teamAccess = await this.authzService.canViewTeamResources(userId, system.team_id);
          if (!teamAccess.allowed) {
            this.logger.warn(`Access denied: user ${userId} cannot view team-restricted system ${id}`);
            return null;
          }
        }
      }

      // Transform the data to group environments and workloads
      const environmentsMap = new Map<string, Set<string>>();

      // Process test runs to extract environments and workloads
      system.testRuns?.forEach((testRun) => {
        if (!environmentsMap.has(testRun.testEnvironment)) {
          environmentsMap.set(testRun.testEnvironment, new Set<string>());
        }

        environmentsMap.get(testRun.testEnvironment)?.add(testRun.workload);
      });

      // Convert to the desired structure
      const environments = Array.from(environmentsMap.entries())
        .map(([environment, workloadsSet]) => ({
          environment,
          workloads: Array.from(workloadsSet).sort(),
        }))
        .sort((a, b) => a.environment.localeCompare(b.environment));

      return {
        id: system.id,
        name: system.name,
        organization_id: system.organization_id,
        description: system.description,
        environments,
        pyroscope_instance_id: system.pyroscope_instance_id,
        pyroscope_configurations: system.pyroscope_configurations,
        confluence_parent_pages: system.confluence_parent_pages ?? {},
        confluence_space_keys: system.confluence_space_keys ?? {},
        jira_project_keys: system.jira_project_keys ?? {},
        alert_system_labels: system.alert_system_labels ?? [],
        alert_environment_labels: system.alert_environment_labels ?? [],
        created_at: system.created_at.toISOString(),
      };
    } catch (error) {
      this.logger.error(`Failed to fetch system summary for ${id}`, error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Find a system under test by name
   *
   * @param name - The system name
   * @param userId - The user ID for authorization
   * @param isAdmin - Whether the caller is a global admin (resolved at controller boundary)
   */
  async findByName(name: string, userId: string, isAdmin: boolean): Promise<SystemUnderTestEntity | null> {
    try {
      this.logger.debug(`findByName: name=${name}, userId=${userId}, isGlobalAdmin=${isAdmin}`);

      // `uq_system_under_test_name_org` scopes the name PER ORGANIZATION, so `name`
      // alone can match several rows. This method authorizes AFTER resolving, which
      // makes the unscoped version a false NEGATIVE rather than a leak: `findOne`
      // picked an arbitrary row, and if that was another tenant's the membership check
      // below rejected it — so a user's own system became invisible to them while
      // plainly existing. Resolving within the caller's organizations first is what
      // fixes that; the membership and team checks below stay as defence in depth.
      const accessibleOrgIds = isAdmin
        ? null
        : await this.authzService.getAccessibleOrganizations(userId);

      if (accessibleOrgIds !== null && accessibleOrgIds.length === 0) {
        this.logger.warn(`findByName('${name}'): caller has no organization memberships`);
        return null;
      }

      const query = withRequestEm(this.systemRepo)
        .createQueryBuilder('sut')
        .leftJoinAndSelect('sut.team', 'team')
        .where('sut.name = :name', { name });

      if (accessibleOrgIds !== null) {
        query.andWhere('sut.organization_id IN (:...orgIds)', { orgIds: accessibleOrgIds });
      }

      // A global admin, and a user who belongs to two organizations that both use this
      // name, can legitimately match more than one row. Refuse rather than pick: the
      // caller has to disambiguate by id.
      const matches = await query.orderBy('sut.id', 'ASC').take(2).getMany();

      if (matches.length > 1) {
        this.logger.error(
          `System name '${name}' matches ${matches.length} systems visible to ${userId} — refusing to guess. Resolve by id instead.`,
        );
        return null;
      }

      const system = matches[0] ?? null;

      if (!system) {
        return null;
      }

      // Check organization-based access
      if (!isAdmin) {
        // Redundant against the predicate above, and kept: it is the authority the rest
        // of this service authorizes on, and it covers the api-key carve-out that
        // `getAccessibleOrganizations` resolves differently from a membership row.
        const isMember = await this.authzService.isOrganizationMember(userId, system.organization_id);
        if (!isMember) {
          this.logger.warn(`Access denied: user ${userId} attempted to access system '${name}' in organization ${system.organization_id}`);
          return null;
        }

        // Check team-level restriction if system belongs to a team
        if (system.team_id) {
          const teamAccess = await this.authzService.canViewTeamResources(userId, system.team_id);
          if (!teamAccess.allowed) {
            this.logger.warn(`Access denied: user ${userId} cannot view team-restricted system '${name}'`);
            return null;
          }
        }
      }

      return system;
    } catch (error) {
      this.logger.error(`Failed to fetch system by name ${name}`, error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Create a new system under test with ownership tracking
   *
   * @param createDto - The create DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param isAdmin - Whether the caller is a global admin (resolved at controller boundary)
   * @param organizationId - The organization this system belongs to
   *
   * Assigns ownership (created_by, updated_by) and organization_id on creation.
   */
  async create(
    createDto: LegacyCreateSystemUnderTestDto,
    userId: string,
    isAdmin: boolean,
    organizationId?: string,
  ): Promise<SystemUnderTestEntity> {
    try {
      this.logger.debug(`create: userId=${userId}, isGlobalAdmin=${isAdmin}, organizationId=${organizationId}`);

      // Create system with ownership tracking
      const system = this.systemRepo.create({
        ...createDto,
        created_by: userId,
        updated_by: userId,
        organization_id: organizationId,
      });

      const savedSystem = await withRequestEm(this.systemRepo).save(system);

      // Phase 5a — log CREATE on the legacy `create` path. (No controller
      // currently calls this method; createSut is the live endpoint. Kept
      // wired so the lint rule passes and any future caller is audited.)
      this.auditService.logCreate(savedSystem as unknown as OwnedResource);

      this.logger.log(
        `Created system under test: ${savedSystem.name} (${savedSystem.id}) in org ${organizationId}`,
      );

      return await this.findOne(savedSystem.id, userId, isAdmin);
    } catch (error) {
      this.logger.error('Failed to create system under test', error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Update an existing system under test with permission checks
   *
   * @param id - The system under test ID
   * @param updateDto - The update DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param isAdmin - Whether the caller is a global admin (resolved at controller boundary)
   *
   * @param roles - The caller's roles; only needed to change a Jira project or Confluence space
   *
   * Requires user to have access to the system's organization.
   * Updates the updated_by field with the current user.
   */
  async update(id: string, updateDto: UpdateSystemUnderTestDto, userId: string, isAdmin: boolean, roles: string[] = []): Promise<SystemUnderTestEntity> {
    try {
      this.logger.debug(`update: id=${id}, userId=${userId}, isGlobalAdmin=${isAdmin}`);

      // First verify the system exists and user has access
      const system = await this.findOne(id, userId, isAdmin);

      // Check modify permission
      // Global admins can modify anything
      // Regular users need organization membership
      if (!isAdmin) {
        const isMember = await this.authzService.isOrganizationMember(
          userId,
          system.organization_id,
        );

        if (!isMember) {
          throw new NotFoundException(`System under test with ID ${id} not found`);
        }
      }

      // Phase 5a — clone the pre-mutation entity for the audit diff. Reuses
      // the entity prototype so AuditService.dispatch resolves
      // SystemUnderTest.auditableFields = ['name'].
      const systemBefore = Object.assign(new SystemUnderTestEntity(), system);

      // Build update object, handling null values explicitly for TypeORM
      const updateData: Record<string, string | null | undefined | Record<string, string> | string[]> = {};
      if (updateDto.name !== undefined) updateData.name = updateDto.name;
      if (updateDto.description !== undefined) updateData.description = updateDto.description;
      if (updateDto.tracing_service !== undefined) updateData.tracing_service = updateDto.tracing_service;
      if (updateDto.team_id !== undefined) {
        // Explicitly handle null to set column to NULL
        updateData.team_id = updateDto.team_id;
      }

      if (updateDto.confluence_parent_pages !== undefined) {
        updateData.confluence_parent_pages = normalizeConfluenceParentPages(updateDto.confluence_parent_pages ?? {}); // null clears the map
      }

      for (const [column, rule] of Object.entries(CONNECTION_KEYS) as Array<[keyof typeof CONNECTION_KEYS, ConnectionKeyRule]>) {
        if (updateDto[column] === undefined) continue;
        const next = normalizeConnectionKeys(column, updateDto[column] ?? {});
        // The shared account may reach projects and spaces the user may not, so choosing one takes the
        // right to manage the connection. Sending back what is stored does not.
        if (!isAdmin && !isDeepStrictEqual(next, system[column] ?? {})) {
          const caps = await this.authzService.getCapabilities(userId, roles, system.organization_id);
          if (!caps.includes(rule.capability)) throw new ForbiddenException(`Only an organization administrator can change the ${rule.what} of a system`);
        }
        updateData[column] = next;
      }

      if (updateDto.alert_system_labels !== undefined) updateData.alert_system_labels = updateDto.alert_system_labels;
      if (updateDto.alert_environment_labels !== undefined) updateData.alert_environment_labels = updateDto.alert_environment_labels;

      // Always update the updated_by field
      updateData.updated_by = userId;

      // Use TypeORM's update method for direct column updates
      await withRequestEm(this.systemRepo).update(id, updateData);

      this.logger.log(`Updated system under test: ${id} with data: ${JSON.stringify(updateData)}`);

      const systemAfter = await this.findOne(id, userId, isAdmin);

      // Phase 5a — destructive-only scope: rename detection only. Because
      // SystemUnderTest.auditableFields = ['name'], dispatch produces no row
      // when only description / team_id / tracing_service / updated_by
      // change. Routine metadata edits are silently dropped per the PR15
      // brainstorm.
      this.auditService.logUpdate(
        systemBefore as unknown as OwnedResource,
        systemAfter as unknown as OwnedResource,
      );

      return systemAfter;
    } catch (error) {
      this.logger.error(`Failed to update system under test ${id}`, error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Delete a system under test with permission checks
   *
   * @param id - The system under test ID
   * @param userId - The user ID for authorization
   * @param isAdmin - Whether the caller is a global admin (resolved at controller boundary)
   *
   * Requires user to have admin access to the system's organization.
   */
  async remove(id: string, userId: string, isAdmin: boolean): Promise<void> {
    try {
      this.logger.debug(`remove: id=${id}, userId=${userId}, isGlobalAdmin=${isAdmin}`);

      const system = await this.findOne(id, userId, isAdmin);

      // Check delete permission
      // Global admins can delete anything
      // Regular users need organization membership
      if (!isAdmin) {
        const isMember = await this.authzService.isOrganizationMember(
          userId,
          system.organization_id,
        );

        if (!isMember) {
          throw new NotFoundException(`System under test with ID ${id} not found`);
        }
      }

      // Phase 5a — log DELETE before mutation so the audit row captures the
      // pre-delete state. Note: this code path is currently vestigial — the
      // live SUT delete endpoint is wired through DeleteSystemUnderTestHandler
      // (raw-SQL cascade), which performs its own logDelete.
      this.auditService.logDelete(system as unknown as OwnedResource);

      await withRequestEm(this.systemRepo).remove(system);

      this.logger.log(`Deleted system under test: ${system.name} (${id})`);
    } catch (error) {
      this.logger.error(`Failed to delete system under test ${id}`, error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Update Pyroscope profiling configuration for a system under test
   *
   * @param id - System under test UUID
   * @param updateDto - Pyroscope configuration update data
   * @param userId - The user ID for authorization and ownership tracking
   * @param isAdmin - Whether the caller is a global admin (resolved at controller boundary)
   * @returns Updated system under test entity
   * @throws NotFoundException if system not found
   * @throws BadRequestException if Pyroscope instance not found or validation fails
   */
  async updatePyroscopeConfig(
    id: string,
    updateDto: UpdatePyroscopeConfigDto,
    userId: string,
    isAdmin: boolean,
  ): Promise<SystemUnderTestEntity> {
    try {
      this.logger.debug(`updatePyroscopeConfig: id=${id}, userId=${userId}, isGlobalAdmin=${isAdmin}`);

      // 1. Find the system
      const system = await this.findOne(id, userId, isAdmin);

      // NOTE: Permission check will be added here when SystemUnderTest entity has organization_id
      // For now, all systems are modifiable (treated as legacy data)

      // 2. Validate pyroscope_instance_id exists if provided
      if (updateDto.pyroscope_instance_id) {
        const instance = await withRequestEm(this.pyroscopeInstanceRepo).findOne({
          where: { id: updateDto.pyroscope_instance_id },
        });

        if (!instance) {
          throw new BadRequestException(
            `Pyroscope instance with ID ${updateDto.pyroscope_instance_id} not found`,
          );
        }
      }

      // 3. Validation: If instance is set, require at least one configuration
      if (updateDto.pyroscope_instance_id) {
        const configs = updateDto.pyroscope_configurations ?? system.pyroscope_configurations ?? [];

        if (configs.length === 0) {
          throw new BadRequestException(
            'At least one application+profiler combination must be specified when Pyroscope instance is configured',
          );
        }
      }

      // Phase 5a — clone the pre-mutation entity for the audit diff. Pyroscope
      // edits don't touch `name`, so SystemUnderTest.auditableFields = ['name']
      // produces an empty diff and AuditService.dispatch drops the row. The
      // logUpdate call exists to satisfy the audit-mutation-must-log lint rule
      // — it is not expected to materialize an audit row in normal flow.
      const systemBefore = Object.assign(new SystemUnderTestEntity(), system);

      // 4. Update fields - handle explicit null to clear the instance
      if ('pyroscope_instance_id' in updateDto) {
        system.pyroscope_instance_id = updateDto.pyroscope_instance_id ?? undefined;
      }
      if (updateDto.pyroscope_configurations !== undefined) {
        system.pyroscope_configurations = updateDto.pyroscope_configurations;
      }

      // 5. Save and return with relations
      // NOTE: updated_by will be set when Phase 4 adds that column
      const savedSystem = await withRequestEm(this.systemRepo).save(system);

      this.auditService.logUpdate(
        systemBefore as unknown as OwnedResource,
        savedSystem as unknown as OwnedResource,
      );

      this.logger.log(`Updated Pyroscope config for system: ${system.name} (${id})`);

      return await this.findOne(id, userId, isAdmin);
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof BadRequestException) {
        throw error;
      }
      this.logger.error(
        `Failed to update Pyroscope config for system ${id}`,
        error instanceof Error ? error.stack : error,
      );
      throw error;
    }
  }
}

const MAX_PAGE_PATH_LEVELS = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates the connection-id -> page-path map and stores each path as "A / B / C". */
export function normalizeConfluenceParentPages(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [configId, path] of Object.entries(raw)) {
    if (!UUID_RE.test(configId)) throw new BadRequestException(`confluence_parent_pages: "${configId}" is not a connection id`);
    if (path !== null && typeof path !== 'string') throw new BadRequestException('confluence_parent_pages: a page path must be a string');
    const titles = parsePagePath(path);
    if (titles.length === 0) continue;
    if (titles.length > MAX_PAGE_PATH_LEVELS) throw new BadRequestException(`confluence_parent_pages: at most ${MAX_PAGE_PATH_LEVELS} levels`);
    if (titles.some((t) => t.length > 255)) throw new BadRequestException('confluence_parent_pages: a page title is at most 255 characters');
    out[configId.toLowerCase()] = titles.join(' / ');
  }
  return out;
}

interface ConnectionKeyRule {
  pattern: RegExp;
  what: string;
  capability: CapabilityValue;
}

/** The maps of connection id -> key a system may set, with the key rules of the connections themselves. */
const CONNECTION_KEYS = {
  jira_project_keys: { pattern: /^[A-Za-z][A-Za-z0-9_]*$/, what: 'Jira project', capability: Capability.IntegrationJiraUpdate },
  confluence_space_keys: { pattern: /^~?[A-Za-z0-9_-]+$/, what: 'Confluence space', capability: Capability.IntegrationConfluenceUpdate },
} satisfies Record<string, ConnectionKeyRule>;

/** Validates such a map. An empty key removes the entry; Jira project keys are upper case. */
export function normalizeConnectionKeys(column: keyof typeof CONNECTION_KEYS, raw: Record<string, unknown>): Record<string, string> {
  const { pattern, what } = CONNECTION_KEYS[column];
  const out: Record<string, string> = {};
  for (const [configId, value] of Object.entries(raw)) {
    if (!UUID_RE.test(configId)) throw new BadRequestException(`${column}: "${configId}" is not a connection id`);
    if (value !== null && typeof value !== 'string') throw new BadRequestException(`${column}: a key must be a string`);
    const key = value?.trim();
    if (!key) continue;
    if (key.length > 255 || !pattern.test(key)) throw new BadRequestException(`"${key.slice(0, 40)}" is not a ${what} key; enter one such as PERF`);
    out[configId.toLowerCase()] = column === 'jira_project_keys' ? key.toUpperCase() : key;
  }
  return out;
}
