import { Injectable, Logger, NotFoundException, ForbiddenException, forwardRef, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { Team, OwnedResource } from '../../entities';
import { AuthorizationService } from '../../common/services/authorization.service';
import { AuditService } from '../audit/audit.service';
import { TeamMembersService } from './team-members.service';
import { CreateTeamDto, UpdateTeamDto } from './dto/team.dto';

/**
 * Service responsible for managing teams.
 *
 * Authorization:
 * - All methods accept userId and isAdmin parameters for authorization
 * - AuthorizationService is injected for membership/admin role checks
 * - Global admins (isAdmin=true) can see and manage all teams; admin
 *   resolution is performed at the controller boundary (Phase 3c C31)
 * - Regular users can only see teams belonging to organizations they are members of
 * - Team creation requires org-admin role for new teams
 * - Team updates/deletes require org-admin OR team-admin privileges
 *
 * Note: Teams belong to organizations. Access to teams is determined by:
 * 1. Organization membership (can view)
 * 2. Organization admin role (can create/update/delete)
 * 3. Team admin role (can update/delete their team)
 */
@Injectable()
export class TeamsService {
  private readonly logger = new Logger(TeamsService.name);

  constructor(
    @InjectRepository(Team)
    private readonly teamRepository: Repository<Team>,
    private readonly authzService: AuthorizationService,
    @Inject(forwardRef(() => TeamMembersService))
    private readonly membersService: TeamMembersService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Find all teams the user has access to.
   *
   * @param organizationIds - Pre-resolved by the controller via `withOrgFilter`.
   *   `null` = global admin (return all teams). Empty array = no accessible orgs
   *   (return nothing). Non-empty array = filter by these org IDs.
   *
   * Authorization:
   * - Global admins see all teams (`organizationIds === null`)
   * - Regular users see only teams in organizations they are members of
   */
  async findAll(organizationIds: string[] | null): Promise<Array<Team & { member_count: number }>> {
    return this.withMemberCounts(await this.loadAll(organizationIds));
  }

  /**
   * Attach `member_count` to each team, from one grouped count. Shared by the
   * list reads so the settings cards never show a hardcoded zero.
   */
  private async withMemberCounts(teams: Team[]): Promise<Array<Team & { member_count: number }>> {
    const counts = await this.membersService.countByTeamIds(teams.map((t) => t.id));
    return teams.map((t) => Object.assign(t, { member_count: counts.get(t.id) ?? 0 }));
  }

  private async loadAll(organizationIds: string[] | null): Promise<Team[]> {
    try {
      if (organizationIds === null) {
        return await this.teamRepository.find({
          relations: ['organization'],
          order: {
            created_at: 'DESC',
          },
        });
      }

      if (organizationIds.length === 0) {
        return [];
      }

      return await this.teamRepository.find({
        where: { organization_id: In(organizationIds) },
        relations: ['organization'],
        order: {
          created_at: 'DESC',
        },
      });
    } catch (error) {
      this.logger.error('Failed to fetch teams', error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Find a single team by ID.
   *
   * @param id - The team ID
   * @param userId - The user ID for authorization
   * @param isAdmin - Whether the caller is a global admin (resolved by controller)
   *
   * Authorization:
   * - Global admins can access any team
   * - Regular users can only access teams in organizations they are members of
   */
  async findOne(
    id: string,
    userId: string = '',
    isAdmin: boolean = false,
  ): Promise<Team> {
    try {
      const team = await this.teamRepository.findOne({
        where: { id },
        relations: ['organization'],
      });

      if (!team) {
        throw new NotFoundException(`Team with ID ${id} not found`);
      }

      // Check authorization (global admins can access any team)
      if (!isAdmin) {
        const isMember = await this.authzService.isOrganizationMember(userId, team.organization_id);
        if (!isMember) {
          // Also check team membership as a fallback
          const isTeamMember = await this.authzService.isTeamMember(userId, id);
          if (!isTeamMember) {
            this.logger.warn(`Access denied: User ${userId} is not a member of team ${id} or its organization`);
            throw new ForbiddenException(`You do not have access to team ${id}`);
          }
        }
      }

      return team;
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ForbiddenException) {
        throw error;
      }
      this.logger.error(`Failed to fetch team ${id}`, error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Find all teams for a specific organization.
   *
   * @param organizationId - The organization ID
   * @param userId - The user ID for authorization
   * @param isAdmin - Whether the caller is a global admin (resolved by controller)
   *
   * Authorization:
   * - Global admins can access teams in any organization
   * - Regular users can only access teams if they are members of the organization
   */
  async findByOrganization(
    organizationId: string,
    userId: string = '',
    isAdmin: boolean = false,
  ): Promise<Team[]> {
    try {
      // Check authorization (global admins can access any org's teams)
      if (!isAdmin) {
        const isMember = await this.authzService.isOrganizationMember(userId, organizationId);
        if (!isMember) {
          this.logger.warn(`Access denied: User ${userId} is not a member of organization ${organizationId}`);
          throw new ForbiddenException(`You do not have access to organization ${organizationId}`);
        }
      }

      return this.withMemberCounts(
        await this.teamRepository.find({
          where: { organization_id: organizationId },
          relations: ['organization'],
          order: {
            created_at: 'DESC',
          },
        }),
      );
    } catch (error) {
      if (error instanceof ForbiddenException) {
        throw error;
      }
      this.logger.error(`Failed to fetch teams for organization ${organizationId}`, error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Create a new team in an organization.
   *
   * @param createDto - The team creation data
   * @param userId - The user ID for authorization and ownership tracking
   * @param isAdmin - Whether the caller is a global admin (resolved by controller)
   *
   * Authorization:
   * - Global admins can create teams in any organization
   * - Regular users must be org admins (org-admin) to create teams
   */
  async create(
    createDto: CreateTeamDto,
    userId: string = '',
    isAdmin: boolean = false,
  ): Promise<Team> {
    try {
      // Check authorization - must be global admin or org admin to create teams
      if (!isAdmin) {
        const isOrgAdmin = await this.authzService.isOrganizationAdmin(userId, createDto.organization_id);
        if (!isOrgAdmin) {
          this.logger.warn(`Create denied: User ${userId} is not an admin of organization ${createDto.organization_id}`);
          throw new ForbiddenException(`You do not have permission to create teams in organization ${createDto.organization_id}`);
        }
      }

      const team = this.teamRepository.create(createDto);
      const savedTeam = await this.teamRepository.save(team);

      this.auditService.logCreate(savedTeam as unknown as OwnedResource);

      this.logger.log(`Created team: ${savedTeam.name} (${savedTeam.id}) in org ${createDto.organization_id} by user ${userId}`);

      // Automatically add the creator as team-admin
      if (userId) {
        await this.membersService.addMember({
          teamId: savedTeam.id,
          userId,
          roles: ['team-admin'],
        });
        this.logger.log(`Added user ${userId} as team-admin of team ${savedTeam.id}`);
      }

      return await this.findOne(savedTeam.id, userId, isAdmin);
    } catch (error) {
      if (error instanceof ForbiddenException) {
        throw error;
      }
      this.logger.error('Failed to create team', error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Update an existing team.
   *
   * @param id - The team ID
   * @param updateDto - The update data
   * @param userId - The user ID for authorization
   * @param isAdmin - Whether the caller is a global admin (resolved by controller)
   *
   * Authorization:
   * - Global admins can update any team
   * - Org admins can update teams in their organization
   * - Team admins can update their team
   */
  async update(
    id: string,
    updateDto: UpdateTeamDto,
    userId: string = '',
    isAdmin: boolean = false,
  ): Promise<Team> {
    try {
      // First verify the team exists
      const team = await this.teamRepository.findOne({
        where: { id },
        relations: ['organization'],
      });

      if (!team) {
        throw new NotFoundException(`Team with ID ${id} not found`);
      }

      // Check authorization - must be global admin, org admin, or team admin
      if (!isAdmin) {
        const isOrgAdmin = await this.authzService.isOrganizationAdmin(userId, team.organization_id);
        const isTeamAdmin = await this.authzService.isTeamAdmin(userId, id);

        if (!isOrgAdmin && !isTeamAdmin) {
          this.logger.warn(`Update denied: User ${userId} is not an admin of team ${id} or its organization`);
          throw new ForbiddenException(`You do not have permission to update team ${id}`);
        }
      }

      // If organization_id is being changed, verify user has admin access to new org
      if (updateDto.organization_id && updateDto.organization_id !== team.organization_id) {
        if (!isAdmin) {
          const isNewOrgAdmin = await this.authzService.isOrganizationAdmin(userId, updateDto.organization_id);
          if (!isNewOrgAdmin) {
            this.logger.warn(`Update denied: User ${userId} cannot move team to organization ${updateDto.organization_id}`);
            throw new ForbiddenException(`You do not have permission to move team to organization ${updateDto.organization_id}`);
          }
        }
      }

      // Snapshot the before-state for the audit diff (clone before Object.assign).
      const before = { ...team } as Team;
      Object.assign(team, updateDto);
      const after = await this.teamRepository.save(team);

      this.auditService.logUpdate(
        before as unknown as OwnedResource,
        after as unknown as OwnedResource,
      );

      this.logger.log(`Updated team: ${team.name} (${id}) by user ${userId}`);

      return await this.findOne(id, userId, isAdmin);
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ForbiddenException) {
        throw error;
      }
      this.logger.error(`Failed to update team ${id}`, error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  /**
   * Delete a team.
   *
   * @param id - The team ID
   * @param userId - The user ID for authorization
   * @param isAdmin - Whether the caller is a global admin (resolved by controller)
   *
   * Authorization:
   * - Global admins can delete any team
   * - Org admins can delete teams in their organization
   * - Team admins can delete their team
   */
  async remove(
    id: string,
    userId: string = '',
    isAdmin: boolean = false,
  ): Promise<void> {
    try {
      // First verify the team exists
      const team = await this.teamRepository.findOne({
        where: { id },
      });

      if (!team) {
        throw new NotFoundException(`Team with ID ${id} not found`);
      }

      // Check authorization - must be global admin, org admin, or team admin
      if (!isAdmin) {
        const isOrgAdmin = await this.authzService.isOrganizationAdmin(userId, team.organization_id);
        const isTeamAdmin = await this.authzService.isTeamAdmin(userId, id);

        if (!isOrgAdmin && !isTeamAdmin) {
          this.logger.warn(`Delete denied: User ${userId} is not an admin of team ${id} or its organization`);
          throw new ForbiddenException(`You do not have permission to delete team ${id}`);
        }
      }

      // Audit DELETE before the row is removed so the entity is still
      // available for the audit envelope.
      this.auditService.logDelete(team as unknown as OwnedResource);
      await this.teamRepository.remove(team);

      this.logger.log(`Deleted team: ${team.name} (${id}) by user ${userId}`);
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ForbiddenException) {
        throw error;
      }
      this.logger.error(`Failed to delete team ${id}`, error instanceof Error ? error.stack : error);
      throw error;
    }
  }
}
