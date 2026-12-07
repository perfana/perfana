import { Injectable, Logger, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PyroscopeInstance as PyroscopeInstanceEntity } from '../../entities';
import { withRequestEm } from '../../common/db/request-em';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { OwnedResource } from '@perfana/shared';
import { AuditService } from '../audit/audit.service';
import {
  CreatePyroscopeInstanceDto,
  UpdatePyroscopeInstanceDto,
  TestPyroscopeConnectionDto,
} from './dto/pyroscope-instance.dto';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import { validateExternalUrl } from '../../common/security/url-validator';
import { pyroscopeAuthHeaders, pyroscopeServerUrl } from './pyroscope-auth';

const TEST_CONNECTION_TIMEOUT_MS = 10_000;

export interface PyroscopeInstance {
  id: string;
  label: string;
  pyroscope_url: string;
  backend_url?: string;
  pyroscope_stand_alone: boolean;
  use_proxy: boolean;
  /** Basic auth username, or null. */
  username: string | null;
  /** Whether a password is stored. The password itself is never returned. */
  has_password: boolean;
  created_at: string;
  updated_at: string;
}

export interface PyroscopeInstanceQuery {
  label?: string;
  pyroscopeStandAlone?: boolean;
}

/**
 * Service responsible for managing Pyroscope instances.
 *
 * Authorization:
 * - Implements organization-based access control (RBAC Phase 3)
 * - Users see only instances from their accessible organizations
 * - Legacy instances (null organization_id) are accessible to all for backward compatibility
 * - Global admins bypass all authorization checks
 * - Requires org-admin privileges for create/update/delete operations
 */
@Injectable()
export class PyroscopeInstancesService {
  private readonly logger = new Logger(PyroscopeInstancesService.name);

  constructor(
    @InjectRepository(PyroscopeInstanceEntity)
    private pyroscopeInstanceRepo: Repository<PyroscopeInstanceEntity>,
    private readonly authzService: AuthorizationService,
    private readonly auditService: AuditService,
    private readonly proxyResolver: ProxyResolverService,
  ) {}

  /**
   * Check if user is org-admin in any of their organizations.
   * Delegates the global-admin / any-org-admin policy to AuthorizationService.canAdministerAnyOrganization.
   * @throws ForbiddenException if user is not authorized
   */
  private async resolveOrganizationId(dtoOrgId: string | undefined, userId: string): Promise<string> {
    if (dtoOrgId) return dtoOrgId;
    const orgs = await this.authzService.getAccessibleOrganizations(userId);
    const first = orgs?.[0];
    if (!first) {
      throw new ForbiddenException('No accessible organization found for user');
    }
    return first;
  }

  private async requireOrgAdmin(userId: string, roles: string[]): Promise<void> {
    const result = await this.authzService.canAdministerAnyOrganization(userId, roles);
    if (!result.allowed) {
      throw new ForbiddenException('Organization admin privileges required to manage pyroscope instances');
    }
  }

  private mapEntityToDto(entity: PyroscopeInstanceEntity): PyroscopeInstance {
    return {
      id: entity.id,
      label: entity.label,
      pyroscope_url: entity.pyroscopeUrl,
      backend_url: entity.backendUrl,
      pyroscope_stand_alone: entity.pyroscopeStandAlone,
      use_proxy: entity.useProxy ?? false,
      username: entity.username ?? null,
      has_password: !!entity.password,
      created_at: entity.createdAt.toISOString(),
      updated_at: entity.updatedAt.toISOString(),
    };
  }

  /**
   * Find all Pyroscope instances
   *
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   * @param query - Optional query filters
   *
   * Filters instances by user's accessible organizations.
   * Global admins see all instances. Legacy instances (null organization_id) are accessible to all.
   */
  async findAll(userId: string, roles: string[], query?: PyroscopeInstanceQuery, organizationId?: string): Promise<PyroscopeInstance[]> {
    try {
      // Resolve accessible org IDs: null means global admin (no filter needed)
      const orgIds = await withOrgFilter(userId, roles, this.authzService);
      this.logger.debug(`findAll: userId=${userId}, isGlobalAdmin=${orgIds === null}, organizationId=${organizationId}`);

      const queryBuilder = withRequestEm(this.pyroscopeInstanceRepo)
        .createQueryBuilder('pi')
        .orderBy('pi.created_at', 'DESC');

      // Organization filtering
      if (organizationId) {
        // Non-admin must have access to the requested org; admin always allowed
        if (orgIds !== null && !orgIds.includes(organizationId)) {
          return [];
        }
        queryBuilder.andWhere('pi.organization_id = :organizationId', { organizationId });
      } else if (orgIds !== null) {
        // Non-admin: filter to accessible orgs. organization_id is NOT NULL since
        // Phase 4, so a null-org escape could only match rows nobody should see.
        queryBuilder.andWhere(
          'pi.organization_id IN (:...orgIds)',
          {
            orgIds: orgIds.length > 0
              ? orgIds
              : ['00000000-0000-0000-0000-000000000000'] // Dummy UUID when user has no orgs
          }
        );
      }

      if (query?.label) {
        queryBuilder.andWhere('pi.label ILIKE :label', { label: `%${query.label}%` });
      }
      if (query?.pyroscopeStandAlone !== undefined) {
        queryBuilder.andWhere('pi.pyroscope_stand_alone = :pyroscopeStandAlone', {
          pyroscopeStandAlone: query.pyroscopeStandAlone
        });
      }

      const entities = await queryBuilder.getMany();
      return entities.map(e => this.mapEntityToDto(e));
    } catch (error) {
      this.logger.error('Failed to fetch Pyroscope instances:', error);
      throw error;
    }
  }

  /**
   * Find a single Pyroscope instance by ID
   *
   * @param id - The Pyroscope instance ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Checks if user has access to the instance based on organization membership.
   * Global admins and legacy instances (null organization_id) bypass checks.
   */
  async findOne(id: string, userId: string, roles: string[]): Promise<PyroscopeInstance> {
    try {
      this.logger.debug(`findOne: id=${id}, userId=${userId}`);

      const entity = await withRequestEm(this.pyroscopeInstanceRepo).findOne({
        where: { id }
      });

      if (!entity) {
        throw new NotFoundException(`Pyroscope instance with id ${id} not found`);
      }

      // Delegate the admin / legacy-null-org / membership decision to AuthorizationService.
      // team_id is omitted to preserve the prior behavior of not checking team membership.
      // created_by is unused by canAccessResource.
      const accessResult = await this.authzService.canAccessResource(userId, roles, {
        organization_id: entity.organizationId,
        created_by: '',
      } as OwnedResource);
      if (!accessResult.allowed) {
        throw new NotFoundException(`Pyroscope instance with id ${id} not found`);
      }

      return this.mapEntityToDto(entity);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error('Failed to find Pyroscope instance:', error);
      throw error;
    }
  }

  /**
   * Create a new Pyroscope instance
   *
   * @param createDto - The create DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Sets ownership tracking (created_by, updated_by) on the new instance.
   * Requires org-admin privileges.
   */
  async create(createDto: CreatePyroscopeInstanceDto, userId: string, roles: string[]): Promise<PyroscopeInstance> {
    try {
      this.logger.debug(`create: userId=${userId}`);

      // Check if user is org-admin in any organization
      await this.requireOrgAdmin(userId, roles);

      // PyroscopeInstance.organization_id is NOT NULL.
      const organizationId = await this.resolveOrganizationId(createDto.organizationId, userId);

      const entity = this.pyroscopeInstanceRepo.create({
        label: createDto.label,
        pyroscopeUrl: createDto.pyroscopeUrl,
        backendUrl: createDto.backendUrl || undefined,
        pyroscopeStandAlone: createDto.pyroscopeStandAlone || false,
        useProxy: createDto.useProxy || false,
        username: createDto.username?.trim() || null,
        password: createDto.password || null,
        createdBy: userId,
        updatedBy: userId,
        organizationId,
      });

      const savedEntity = await withRequestEm(this.pyroscopeInstanceRepo).save(entity);

      // Phase 5a: PyroscopeInstance.organization_id maps to camelCase property
      // organizationId, so AuditService.dispatch cannot read it off ref directly —
      // pass organizationIdOverride so the audit row is org-scoped.
      this.auditService.logCreate(savedEntity as unknown as OwnedResource, {
        organizationIdOverride: savedEntity.organizationId,
      });

      this.logger.log(`Pyroscope instance created: ${createDto.label}`);
      return this.mapEntityToDto(savedEntity);
    } catch (error) {
      this.logger.error('Failed to create Pyroscope instance:', error);
      throw error;
    }
  }

  /**
   * Update an existing Pyroscope instance
   *
   * @param id - The Pyroscope instance ID
   * @param updateDto - The update DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Validates user has permission to modify the instance.
   * Sets updated_by to track who made the change.
   */
  async update(id: string, updateDto: UpdatePyroscopeInstanceDto, userId: string, roles: string[]): Promise<PyroscopeInstance> {
    try {
      this.logger.debug(`update: id=${id}, userId=${userId}`);

      // Check if user is org-admin in any organization
      await this.requireOrgAdmin(userId, roles);

      const entity = await withRequestEm(this.pyroscopeInstanceRepo).findOne({ where: { id } });

      if (!entity) {
        throw new NotFoundException(`Pyroscope instance with id ${id} not found`);
      }

      // The original guard used getAccessibleOrganizations + accessibleOrganizations.includes(orgId), which
      // is read-membership semantics — same shape as canAccessResource (NOT canModifyResource, which would
      // tighten to org-admin role). Preserves prior observable behavior.
      const accessResult = await this.authzService.canAccessResource(userId, roles, {
        organization_id: entity.organizationId,
        created_by: '',
      } as OwnedResource);
      if (!accessResult.allowed) {
        throw new NotFoundException(`Pyroscope instance with id ${id} not found`);
      }

      // Capture pre-update snapshot for the audit diff. The mutation that
      // follows mutates `entity` in place, so we clone via Object.assign onto
      // a fresh prototype to keep `before.constructor.auditableFields`
      // resolvable.
      const before = Object.assign(new PyroscopeInstanceEntity(), entity);

      // Never send a stored password to a server it was not entered for: changing the URL
      // Perfana calls needs the password again (or an explicit clear), as for Splunk.
      const urlBefore = pyroscopeServerUrl(entity);

      // Update only provided fields
      if (updateDto.label !== undefined) entity.label = updateDto.label;
      if (updateDto.pyroscopeUrl !== undefined) entity.pyroscopeUrl = updateDto.pyroscopeUrl;
      // null and '' both clear; an absent key leaves the stored value.
      if (updateDto.backendUrl !== undefined) entity.backendUrl = (updateDto.backendUrl || null) as string | undefined;
      if (entity.password && updateDto.password === undefined && pyroscopeServerUrl(entity) !== urlBefore) {
        throw new BadRequestException('Changing the Pyroscope URL needs the password entered again');
      }
      if (updateDto.username !== undefined) entity.username = updateDto.username?.trim() || null;
      if (updateDto.password !== undefined) entity.password = updateDto.password || null;
      if (updateDto.pyroscopeStandAlone !== undefined) entity.pyroscopeStandAlone = updateDto.pyroscopeStandAlone;
      if (updateDto.useProxy !== undefined) entity.useProxy = updateDto.useProxy;

      // Track who updated the instance
      entity.updatedBy = userId;

      const updatedEntity = await withRequestEm(this.pyroscopeInstanceRepo).save(entity);

      this.auditService.logUpdate(
        before as unknown as OwnedResource,
        updatedEntity as unknown as OwnedResource,
        { organizationIdOverride: before.organizationId ?? updatedEntity.organizationId },
      );

      this.logger.log(`Pyroscope instance updated: ${id}`);
      return this.mapEntityToDto(updatedEntity);
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof BadRequestException) {
        throw error;
      }
      this.logger.error('Failed to update Pyroscope instance:', error);
      throw error;
    }
  }

  /**
   * Delete a Pyroscope instance
   *
   * @param id - The Pyroscope instance ID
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

      const entity = await withRequestEm(this.pyroscopeInstanceRepo).findOne({ where: { id } });

      if (!entity) {
        throw new NotFoundException(`Pyroscope instance with id ${id} not found`);
      }

      // Same access shape as update — see comment there for the canAccessResource rationale.
      const accessResult = await this.authzService.canAccessResource(userId, roles, {
        organization_id: entity.organizationId,
        created_by: '',
      } as OwnedResource);
      if (!accessResult.allowed) {
        throw new NotFoundException(`Pyroscope instance with id ${id} not found`);
      }

      // Phase 5a: log DELETE before the row is removed so the diff captures the
      // pre-delete state. organizationIdOverride bridges the camelCase property /
      // snake_case column mismatch.
      this.auditService.logDelete(entity as unknown as OwnedResource, {
        organizationIdOverride: entity.organizationId,
      });

      await withRequestEm(this.pyroscopeInstanceRepo).remove(entity);

      this.logger.log(`Pyroscope instance ${id} deleted successfully`);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error('Failed to delete Pyroscope instance:', error);
      throw error;
    }
  }

  /**
   * Test a saved Pyroscope instance with its stored URL, credentials and proxy.
   */
  async testConnection(id: string, userId: string, roles: string[]): Promise<{ success: boolean; message: string }> {
    try {
      this.logger.debug(`testConnection: id=${id}, userId=${userId}`);
      const entity = await this.loadAccessible(id, userId, roles);
      return await this.probe(pyroscopeServerUrl(entity), entity, entity.organizationId, entity.useProxy);
    } catch (error) {
      this.logger.error('Failed to test Pyroscope connection:', error);
      return {
        success: false,
        message: (error && typeof error === 'object' && 'message' in error ? (error as Error).message : null) || 'Connection test failed'
      };
    }
  }

  /**
   * Test Pyroscope connection settings without saving them.
   *
   * With `instanceId` (the edit dialog), a username or password left out of the request falls back
   * to the stored one, but only while the URL Perfana would call is the stored one: a stored
   * password is never sent to a server it was not entered for.
   */
  async testConnectionWithParams(
    params: TestPyroscopeConnectionDto,
    userId: string,
    roles: string[],
  ): Promise<{ success: boolean; message: string }> {
    try {
      this.logger.debug(`testConnectionWithParams: userId=${userId}`);

      if (!params.pyroscopeUrl) {
        throw new Error('Pyroscope URL is required');
      }

      const url = pyroscopeServerUrl({ backendUrl: params.backendUrl, pyroscopeUrl: params.pyroscopeUrl });
      let username = params.username ?? null;
      let password = params.password ?? null;
      let organizationId: string | undefined;
      let storedWithheld = false;

      if (params.instanceId) {
        const stored = await this.loadAccessible(params.instanceId, userId, roles);
        organizationId = stored.organizationId;
        if (url === pyroscopeServerUrl(stored)) {
          if (params.username === undefined) username = stored.username ?? null;
          if (params.password === undefined) password = stored.password ?? null;
        } else if (params.password === undefined && stored.password) {
          storedWithheld = true;
        }
      } else {
        const orgIds = await withOrgFilter(userId, roles, this.authzService);
        if (params.organizationId && orgIds !== null && !orgIds.includes(params.organizationId)) {
          throw new ForbiddenException('No access to that organization');
        }
        organizationId = params.organizationId
          ?? (await this.authzService.getAccessibleOrganizations(userId))?.[0];
      }

      const result = await this.probe(url, { username, password }, organizationId, params.useProxy ?? false);
      if (!result.success && storedWithheld) {
        result.message += ' The stored password is not sent to a changed URL: enter it again to test.';
      }
      return result;
    } catch (error) {
      this.logger.error('Failed to test Pyroscope connection with params:', error);
      return {
        success: false,
        message: (error && typeof error === 'object' && 'message' in error ? (error as Error).message : null) || 'Connection test failed'
      };
    }
  }

  /** Same access rule as findOne, returning the entity (with its decrypted password) for internal use. */
  private async loadAccessible(id: string, userId: string, roles: string[]): Promise<PyroscopeInstanceEntity> {
    const entity = await withRequestEm(this.pyroscopeInstanceRepo).findOne({ where: { id } });
    if (!entity) {
      throw new NotFoundException(`Pyroscope instance with id ${id} not found`);
    }
    const accessResult = await this.authzService.canAccessResource(userId, roles, {
      organization_id: entity.organizationId,
      created_by: '',
    } as OwnedResource);
    if (!accessResult.allowed) {
      throw new NotFoundException(`Pyroscope instance with id ${id} not found`);
    }
    return entity;
  }

  /**
   * One small render query over the last five minutes against the same endpoint the flame graph
   * analysis reads (`/pyroscope/render`), with the same credentials and proxy. An empty profile
   * still answers 200, so success means "reachable and accepted", not "has data".
   */
  private async probe(
    baseUrl: string,
    creds: { username?: string | null; password?: string | null },
    organizationId: string | undefined,
    useProxy: boolean,
  ): Promise<{ success: boolean; message: string }> {
    const validation = validateExternalUrl(baseUrl);
    if (!validation.isValid) {
      return { success: false, message: `Invalid Pyroscope URL: ${validation.error}` };
    }

    const until = Math.floor(Date.now() / 1000);
    const query = encodeURIComponent('process_cpu:cpu:nanoseconds:cpu:nanoseconds{}');
    const url = `${baseUrl}/pyroscope/render?query=${query}&from=${until - 300}&until=${until}&format=json`;
    const agents = organizationId ? await this.proxyResolver.resolve(organizationId, useProxy) : null;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json', ...pyroscopeAuthHeaders(creds) },
        signal: AbortSignal.timeout(TEST_CONNECTION_TIMEOUT_MS),
        ...(agents?.dispatcher ? { dispatcher: agents.dispatcher } : {}),
      } as RequestInit & { dispatcher?: unknown });
    } catch (error) {
      const msg = error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error';
      return { success: false, message: `Could not reach Pyroscope at ${baseUrl}: ${msg}` };
    }

    if (response.ok) {
      return { success: true, message: `Connected to Pyroscope at ${baseUrl}` };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        success: false,
        message: creds.username && creds.password
          ? `Pyroscope refused the username and password (HTTP ${response.status})`
          : `Pyroscope requires a login (HTTP ${response.status}): enter a username and password`,
      };
    }
    if (response.status === 404) {
      return {
        success: false,
        message: `No Pyroscope API at ${baseUrl}/pyroscope/render (HTTP 404). Check the Backend API URL.`,
      };
    }
    return { success: false, message: `Pyroscope answered HTTP ${response.status} ${response.statusText}`.trim() };
  }
}
