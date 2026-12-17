import { Injectable, Logger, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TracingInstance as TracingInstanceEntity, OwnedResource } from '@perfana/shared';
import { withRequestEm } from '../../common/db/request-em';
import { AuthorizationService } from '../../common/services/authorization.service';
import { AuditService } from '../audit/audit.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import {
  CreateTracingInstanceDto,
  UpdateTracingInstanceDto,
  TracingInstanceResponseDto,
  TracingInstanceQuery,
  TestConnectionDto,
} from './dto/tracing-instance.dto';

/** scheme://host:port of a URL, or the raw value when it does not parse ('' for none). */
function originOf(url: string | null | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/**
 * Service responsible for managing Tracing instances.
 *
 * Authorization:
 * - Implements organization-based access control (RBAC Phase 3)
 * - Users see only instances from their accessible organizations
 * - Legacy instances (null organization_id) are accessible to all for backward compatibility
 * - Global admins bypass all authorization checks
 * - Requires org-admin privileges for create/update/delete operations
 */
@Injectable()
export class TracingInstancesService {
  private readonly logger = new Logger(TracingInstancesService.name);

  constructor(
    @InjectRepository(TracingInstanceEntity)
    private tracingInstanceRepo: Repository<TracingInstanceEntity>,
    private readonly authzService: AuthorizationService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Check if user is org-admin in any of their organizations.
   * Delegates the global-admin / any-org-admin policy to AuthorizationService.canAdministerAnyOrganization.
   * @throws ForbiddenException if user is not authorized
   */
  private async requireOrgAdmin(userId: string, roles: string[]): Promise<void> {
    const result = await this.authzService.canAdministerAnyOrganization(userId, roles);
    if (!result.allowed) {
      throw new ForbiddenException('Organization admin privileges required to manage tracing instances');
    }
  }

  private async resolveOrganizationId(dtoOrgId: string | undefined, userId: string): Promise<string> {
    if (dtoOrgId) return dtoOrgId;
    const orgs = await this.authzService.getAccessibleOrganizations(userId);
    const first = orgs?.[0];
    if (!first) {
      throw new ForbiddenException('No accessible organization found for user');
    }
    return first;
  }

  /** apiKey/username/password are `select: false` on the entity; load them for masking and for update. */
  private findWithCredentials(id: string): Promise<TracingInstanceEntity | null> {
    return withRequestEm(this.tracingInstanceRepo)
      .createQueryBuilder('ti')
      .addSelect(['ti.apiKey', 'ti.username', 'ti.password'])
      .where('ti.id = :id', { id })
      .getOne();
  }

  private mapEntityToDto(entity: TracingInstanceEntity): TracingInstanceResponseDto {
    return {
      id: entity.id,
      label: entity.label,
      tracing_url: entity.tracingUrl,
      tracing_api_url: entity.tracingApiUrl,
      tracing_ui: entity.tracingUi,
      tracing_iframe_allowed: entity.tracingIframeAllowed,
      use_proxy: entity.useProxy,
      tempo_datasource_uid: entity.tempoDatasourceUid ?? undefined,
      api_key: entity.apiKey ? '[MASKED]' : undefined,
      username: entity.username,
      password: entity.password ? '[MASKED]' : undefined,
      created_at: entity.createdAt.toISOString(),
      updated_at: entity.updatedAt.toISOString(),
    };
  }

  /**
   * Find all Tracing instances
   *
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   * @param query - Optional query filters
   *
   * Filters instances by user's accessible organizations.
   * Global admins see all instances. Legacy instances (null organization_id) are accessible to all.
   */
  async findAll(userId: string, roles: string[], query?: TracingInstanceQuery, organizationId?: string): Promise<TracingInstanceResponseDto[]> {
    try {
      // Resolve accessible org IDs: null means global admin (no filter needed)
      const orgIds = await withOrgFilter(userId, roles, this.authzService);
      this.logger.debug(`findAll: userId=${userId}, isGlobalAdmin=${orgIds === null}, organizationId=${organizationId}`);

      const queryBuilder = withRequestEm(this.tracingInstanceRepo)
        .createQueryBuilder('ti')
        .addSelect(['ti.apiKey', 'ti.username', 'ti.password']) // select: false; read only to mask them
        .orderBy('ti.created_at', 'DESC');

      // Organization filtering
      if (organizationId) {
        // Non-admin must have access to the requested org; admin always allowed
        if (orgIds !== null && !orgIds.includes(organizationId)) {
          return [];
        }
        queryBuilder.andWhere('ti.organization_id = :organizationId', { organizationId });
      } else if (orgIds !== null) {
        // Non-admin: filter to accessible orgs. organization_id is NOT NULL since
        // Phase 4, so a null-org escape could only match rows nobody should see.
        queryBuilder.andWhere(
          'ti.organization_id IN (:...orgIds)',
          {
            orgIds: orgIds.length > 0
              ? orgIds
              : ['00000000-0000-0000-0000-000000000000'] // Dummy UUID when user has no orgs
          }
        );
      }

      if (query?.label) {
        queryBuilder.andWhere('ti.label ILIKE :label', { label: `%${query.label}%` });
      }
      if (query?.tracingUi) {
        queryBuilder.andWhere('ti.tracing_ui = :tracingUi', {
          tracingUi: query.tracingUi
        });
      }

      const entities = await queryBuilder.getMany();
      return entities.map(e => this.mapEntityToDto(e));
    } catch (error) {
      this.logger.error('Failed to fetch tracing instances:', error);
      throw error;
    }
  }

  /**
   * Find a single Tracing instance by ID
   *
   * @param id - The Tracing instance ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Checks if user has access to the instance based on organization membership.
   * Global admins and legacy instances (null organization_id) bypass checks.
   */
  async findOne(id: string, userId: string, roles: string[]): Promise<TracingInstanceResponseDto> {
    try {
      this.logger.debug(`findOne: id=${id}, userId=${userId}`);

      const entity = await this.findWithCredentials(id);

      if (!entity) {
        throw new NotFoundException(`Tracing instance with id ${id} not found`);
      }

      // Delegate the admin / legacy-null-org / membership decision to AuthorizationService.
      // team_id is omitted to preserve the prior behavior of not checking team membership.
      // created_by is unused by canAccessResource.
      const accessResult = await this.authzService.canAccessResource(userId, roles, {
        organization_id: entity.organizationId,
        created_by: '',
      } as OwnedResource);
      if (!accessResult.allowed) {
        throw new NotFoundException(`Tracing instance with id ${id} not found`);
      }

      return this.mapEntityToDto(entity);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error('Failed to find tracing instance:', error);
      throw error;
    }
  }

  /**
   * Create a new Tracing instance
   *
   * @param createDto - The create DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Sets ownership tracking (created_by, updated_by) on the new instance.
   * Requires org-admin privileges.
   */
  async create(createDto: CreateTracingInstanceDto, userId: string, roles: string[]): Promise<TracingInstanceResponseDto> {
    try {
      this.logger.debug(`create: userId=${userId}`);

      // Check if user is org-admin in any organization
      await this.requireOrgAdmin(userId, roles);

      // TracingInstance.organization_id is NOT NULL.
      const organizationId = await this.resolveOrganizationId(createDto.organizationId, userId);

      const entity = this.tracingInstanceRepo.create({
        label: createDto.label,
        tracingUrl: createDto.tracingUrl,
        tracingApiUrl: createDto.tracingApiUrl || undefined,
        tracingUi: createDto.tracingUi,
        tracingIframeAllowed: createDto.tracingIframeAllowed || false,
        useProxy: createDto.useProxy || false,
        tempoDatasourceUid: createDto.tempoDatasourceUid || undefined,
        apiKey: createDto.apiKey || undefined,
        username: createDto.username || undefined,
        password: createDto.password || undefined,
        createdBy: userId,
        updatedBy: userId,
        organizationId,
      });

      const savedEntity = await withRequestEm(this.tracingInstanceRepo).save(entity);

      // Phase 5a: TracingInstance.organization_id maps to camelCase property
      // organizationId, so AuditService.dispatch cannot read it off ref directly —
      // pass organizationIdOverride so the audit row is org-scoped.
      this.auditService.logCreate(savedEntity as unknown as OwnedResource, {
        organizationIdOverride: savedEntity.organizationId,
      });

      this.logger.log(`Tracing instance created: ${createDto.label}`);
      return this.mapEntityToDto(savedEntity);
    } catch (error) {
      this.logger.error('Failed to create tracing instance:', error);
      throw error;
    }
  }

  /**
   * Update an existing Tracing instance
   *
   * @param id - The Tracing instance ID
   * @param updateDto - The update DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Validates user has permission to modify the instance.
   * Sets updated_by to track who made the change.
   */
  async update(id: string, updateDto: UpdateTracingInstanceDto, userId: string, roles: string[]): Promise<TracingInstanceResponseDto> {
    try {
      this.logger.debug(`update: id=${id}, userId=${userId}`);

      // Check if user is org-admin in any organization
      await this.requireOrgAdmin(userId, roles);

      const entity = await this.findWithCredentials(id);

      if (!entity) {
        throw new NotFoundException(`Tracing instance with id ${id} not found`);
      }

      // The original guard used getAccessibleOrganizations + accessibleOrganizations.includes(orgId), which
      // is read-membership semantics — same shape as canAccessResource (NOT canModifyResource, which would
      // tighten to org-admin role). Preserves prior observable behavior.
      const accessResult = await this.authzService.canAccessResource(userId, roles, {
        organization_id: entity.organizationId,
        created_by: '',
      } as OwnedResource);
      if (!accessResult.allowed) {
        throw new NotFoundException(`Tracing instance with id ${id} not found`);
      }

      // Capture pre-update snapshot for the audit diff. The mutation that
      // follows mutates `entity` in place, so we clone via Object.assign onto
      // a fresh prototype to keep `before.constructor.auditableFields`
      // resolvable.
      const before = Object.assign(new TracingInstanceEntity(), entity);

      // A stored secret follows the API URL it was entered for. Moving the URL to another
      // origin while keeping it would let anyone who can edit the instance send the key to a
      // server of their choosing, so the move must re-supply every stored secret (or remove it).
      if (updateDto.tracingApiUrl !== undefined && originOf(updateDto.tracingApiUrl) !== originOf(entity.tracingApiUrl)) {
        const resupplied = (v: string | undefined) => v !== undefined && v !== '[MASKED]';
        if ((entity.apiKey && !resupplied(updateDto.apiKey)) || (entity.password && !resupplied(updateDto.password))) {
          throw new BadRequestException(
            'The Backend API URL moved to another host: enter the API key and password again, or remove them.',
          );
        }
      }

      // Update only provided fields
      if (updateDto.label !== undefined) entity.label = updateDto.label;
      if (updateDto.tracingUrl !== undefined) entity.tracingUrl = updateDto.tracingUrl;
      if (updateDto.tracingApiUrl !== undefined) entity.tracingApiUrl = updateDto.tracingApiUrl || undefined;
      if (updateDto.tracingUi !== undefined) entity.tracingUi = updateDto.tracingUi;
      if (updateDto.tracingIframeAllowed !== undefined) entity.tracingIframeAllowed = updateDto.tracingIframeAllowed;
      if (updateDto.useProxy !== undefined) entity.useProxy = updateDto.useProxy;
      // '' clears it (null, so TypeORM writes the NULL); omitted keeps the stored value.
      if (updateDto.tempoDatasourceUid !== undefined) entity.tempoDatasourceUid = updateDto.tempoDatasourceUid || null;
      // Ignore the '[MASKED]' sentinel so a masked read can never overwrite the real secret.
      // An empty apiKey removes the stored key (null, so TypeORM writes it), as for Grafana.
      if (updateDto.apiKey !== undefined && updateDto.apiKey !== '[MASKED]') entity.apiKey = updateDto.apiKey || (null as unknown as undefined);
      if (updateDto.username !== undefined) entity.username = updateDto.username || (null as unknown as undefined);
      if (updateDto.password !== undefined && updateDto.password !== '[MASKED]') entity.password = updateDto.password || (null as unknown as undefined);

      // Track who updated the instance
      entity.updatedBy = userId;

      const updatedEntity = await withRequestEm(this.tracingInstanceRepo).save(entity);

      this.auditService.logUpdate(
        before as unknown as OwnedResource,
        updatedEntity as unknown as OwnedResource,
        { organizationIdOverride: before.organizationId ?? updatedEntity.organizationId },
      );

      this.logger.log(`Tracing instance updated: ${id}`);
      return this.mapEntityToDto(updatedEntity);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error('Failed to update tracing instance:', error);
      throw error;
    }
  }

  /**
   * Delete a Tracing instance
   *
   * @param id - The Tracing instance ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Validates user has permission to delete the instance based on organization membership.
   */
  async remove(id: string, userId: string, roles: string[]): Promise<void> {
    try {
      this.logger.debug(`remove: id=${id}, userId=${userId}`);

      // Check if user is org-admin in any organization
      await this.requireOrgAdmin(userId, roles);

      const entity = await withRequestEm(this.tracingInstanceRepo).findOne({ where: { id } });

      if (!entity) {
        throw new NotFoundException(`Tracing instance with id ${id} not found`);
      }

      // Same access shape as update — see comment there for the canAccessResource rationale.
      const accessResult = await this.authzService.canAccessResource(userId, roles, {
        organization_id: entity.organizationId,
        created_by: '',
      } as OwnedResource);
      if (!accessResult.allowed) {
        throw new NotFoundException(`Tracing instance with id ${id} not found`);
      }

      // Phase 5a: log DELETE before the row is removed so the diff captures the
      // pre-delete state. organizationIdOverride bridges the camelCase property /
      // snake_case column mismatch.
      this.auditService.logDelete(entity as unknown as OwnedResource, {
        organizationIdOverride: entity.organizationId,
      });

      await withRequestEm(this.tracingInstanceRepo).remove(entity);

      this.logger.log(`Tracing instance ${id} deleted successfully`);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error('Failed to delete tracing instance:', error);
      throw error;
    }
  }

  /**
   * Test connection to a Tracing instance
   *
   * @param id - The Tracing instance ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Note: TracingInstance entity does not have organization_id yet, so access checks are not applied.
   * Full access permission checks will be enabled when Phase 4 adds organization_id column.
   */
  async testConnection(id: string, userId: string, roles: string[]): Promise<{ success: boolean; message: string }> {
    try {
      this.logger.debug(`testConnection: id=${id}, userId=${userId}`);

      const instance = await this.findOne(id, userId, roles);

      // TODO: Implement actual tracing instance connection test based on UI type
      // For now, return success if instance exists
      return {
        success: true,
        message: `Connection test for ${instance.label} successful`
      };
    } catch (error) {
      this.logger.error('Failed to test tracing connection:', error);
      return {
        success: false,
        message: (error && typeof error === 'object' && 'message' in error ? (error as Error).message : null) || 'Connection test failed'
      };
    }
  }

  /**
   * Test Tracing connection with provided parameters (without saving)
   *
   * @param params - Connection parameters
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Note: This method validates connection parameters without accessing stored data,
   * so no resource-level authorization is needed. Basic authentication is still required.
   */
  async testConnectionWithParams(
    params: TestConnectionDto,
    userId: string,
    _roles: string[],
  ): Promise<{ success: boolean; message: string }> {
    try {
      this.logger.debug(`testConnectionWithParams: userId=${userId}`);

      // Validate required fields
      if (!params.tracingUrl) {
        throw new Error('Tracing URL is required');
      }
      if (!params.tracingUi) {
        throw new Error('Tracing UI type is required');
      }

      // TODO: Implement actual tracing instance connection test with provided parameters
      // For now, just validate that required fields are present
      return {
        success: true,
        message: 'Connection test successful'
      };
    } catch (error) {
      this.logger.error('Failed to test tracing connection with params:', error);
      return {
        success: false,
        message: (error && typeof error === 'object' && 'message' in error ? (error as Error).message : null) || 'Connection test failed'
      };
    }
  }
}
