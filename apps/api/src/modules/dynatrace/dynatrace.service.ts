import { Injectable, BadRequestException, ConflictException, NotFoundException, ForbiddenException, Logger } from '@nestjs/common';
import { DynatraceRepository, hostDashboardLabel } from './dynatrace.repository';
import { CreateDynatraceConfigDto } from './dto/create-dynatrace-config.dto';
import { UpdateDynatraceConfigDto } from './dto/update-dynatrace-config.dto';
import { CreateDynatraceQueryDto } from './dto/create-dynatrace-query.dto';
import { UpdateDynatraceQueryDto } from './dto/update-dynatrace-query.dto';
import { CreateEntityMappingDto } from './dto/create-entity-mapping.dto';
import { CopyDynatraceDto, CopyResult } from './dto/copy-dynatrace.dto';
import { HostPropertiesResponse, HostMetricsResponse, HostProblemResponse, HostOverviewRow, HostReportRow, TimeSeriesData } from './dto/host.dto';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { OwnedResource, DynatraceQuery, DynatraceEntityMapping } from '@perfana/shared';
import type { DynatraceHostColumn } from '@perfana/shared/types';
import { validateExternalUrl } from '../../common/security/url-validator';
import { attachPermissions } from '../../common/serializers/with-permissions.serializer';
import { Capability } from '../../constants/capabilities.constants';
import { AuditService } from '../audit/audit.service';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import axios from 'axios';
import { randomUUID } from 'crypto';

// Return type of DynatraceService#proxyOpts — spread into every axios config.
type DynatraceProxyOpts = { proxy: { host: string; port: number; protocol: string; auth?: { username: string; password: string } } } | Record<string, never>;

// Rough severity ranking so the overview can surface the "worst" problem per host.
const DT_SEVERITY_RANK: Record<string, number> = {
  AVAILABILITY: 6,
  ERROR: 5,
  PERFORMANCE: 4,
  RESOURCE_CONTENTION: 3,
  CUSTOM_ALERT: 2,
  MONITORING_UNAVAILABLE: 1,
  INFO: 0,
};

function worseSeverity(current: string | null, candidate: string | null): string | null {
  if (!candidate) return current;
  if (!current) return candidate;
  return (DT_SEVERITY_RANK[candidate] ?? -1) > (DT_SEVERITY_RANK[current] ?? -1) ? candidate : current;
}

/**
 * The host metrics Perfana collects for a mapped HOST, and the exact same ones the
 * Dynatrace card's host detail draws. ONE list, because a stored query and the live
 * graph diverging is invisible until someone compares two screens: the card and the
 * collected series carried the same disk selector for a year and still disagreed,
 * because the card silently plotted only the first of several per-disk series.
 *
 * `transform` is everything after the host filter. Two rules behind the values:
 *
 * - Every `builtin:host.disk.*` metric carries a `dt.entity.disk` dimension, so it
 *   returns one series PER DISK unless an explicit `splitBy()` folds them. These
 *   queries are meant as a host-level summary, so they all fold; a user who wants
 *   one disk can edit the query, or drop the `splitBy()` to get them all back.
 * - Latencies average across disks, counts sum. Averaging IOPS across disks would
 *   report a host doing 4000 IOPS on one volume and nothing on three others as 1000.
 *
 * Disk utilization time (`builtin:host.disk.utilTime`) is deliberately NOT here. It
 * is the fraction of wall-clock time a device had at least one request in flight —
 * iostat's %util — which saturates at 100% on any device that services requests in
 * parallel (every SSD, every SAN volume) and then cannot distinguish 2x over
 * capacity from 20x. Latency and IOPS are what move with load.
 *
 * ponytail: the two latency units are ASSUMED to be milliseconds. Dynatrace has
 * shipped both ms and µs for these across versions and the local mock only stubs
 * cpu.usage, so this is unverified — confirm with
 * `GET /api/v2/metrics/builtin:host.disk.readTime` against a real tenant and fix
 * `unit` here if it says MicroSecond. It only affects the axis suffix; a user can
 * also change it per query in the edit dialog.
 */
export const HOST_METRICS = [
  { key: 'cpu', name: 'CPU Usage', metric: 'builtin:host.cpu.usage', transform: 'avg', unit: 'percent' },
  { key: 'memory', name: 'Memory Usage', metric: 'builtin:host.mem.usage', transform: 'avg', unit: 'percent' },
  { key: 'diskReadTime', name: 'Disk Read Latency', metric: 'builtin:host.disk.readTime', transform: 'splitBy():avg', unit: 'ms' },
  { key: 'diskWriteTime', name: 'Disk Write Latency', metric: 'builtin:host.disk.writeTime', transform: 'splitBy():avg', unit: 'ms' },
  { key: 'diskReadOps', name: 'Disk Read Operations', metric: 'builtin:host.disk.readOps', transform: 'splitBy():sum', unit: 'iops' },
  { key: 'diskWriteOps', name: 'Disk Write Operations', metric: 'builtin:host.disk.writeOps', transform: 'splitBy():sum', unit: 'iops' },
  { key: 'diskQueueLength', name: 'Disk Queue Length', metric: 'builtin:host.disk.queueLength', transform: 'splitBy():sum', unit: 'none' },
  // Network traffic rejects :avg; splitBy() alone folds the NICs and leaves the
  // metric's own default aggregation to do the rest.
  { key: 'network', name: 'Network Traffic', metric: 'builtin:host.net.nic.traffic', transform: 'splitBy()', unit: 'bytes' },
] as const satisfies readonly { key: keyof HostMetricsResponse['metrics']; name: string; metric: string; transform: string; unit: string }[];

/** The metric selector for one HOST_METRICS entry, scoped to a single host. */
function hostMetricSelector(spec: { metric: string; transform: string }, hostId: string): string {
  return `${spec.metric}:filter(eq("dt.entity.host","${hostId}")):${spec.transform}`;
}

/**
 * Service responsible for managing Dynatrace configurations, queries, and entity mappings.
 *
 * Authorization:
 * - All methods accept userId and roles parameters for authorization
 * - Currently Dynatrace entities do not have organization_id, so all data is treated as legacy
 * - When organization_id is added to Dynatrace entities (Phase 4), authorization checks will be enabled
 * - Global admins bypass all authorization checks
 */
@Injectable()
export class DynatraceService {
  private readonly logger = new Logger(DynatraceService.name);

  // HTTP timeout constants (in milliseconds)
  private static readonly DEFAULT_TIMEOUT_MS = 10000;  // 10 seconds
  private static readonly ENTITIES_API_TIMEOUT_MS = 15000;  // 15 seconds
  // Max entities-API pages to follow (500 entities/page = 10k entity cap). Bounds
  // the fleet-wide tag scan so a huge environment can't spin forever.
  private static readonly ENTITIES_MAX_PAGES = 20;

  constructor(
    private readonly repository: DynatraceRepository,
    private readonly authzService: AuthorizationService,
    private readonly auditService: AuditService,
    private readonly proxyResolver: ProxyResolverService,
  ) {}

  /**
   * Returns `{ proxy: axiosProxy }` when the org has a proxy configured and
   * useProxy is true, otherwise returns `{}`.  Spread into every axios config.
   */
  private async proxyOpts(cfg: { organizationId: string; useProxy: boolean }): Promise<{ proxy: { host: string; port: number; protocol: string; auth?: { username: string; password: string } } } | Record<string, never>> {
    const agents = await this.proxyResolver.resolve(cfg.organizationId, cfg.useProxy);
    return agents ? { proxy: agents.axiosProxy } : {};
  }

  /**
   * Mask sensitive credentials in a Dynatrace config for API responses.
   * Returns a shallow copy with tokens replaced by '[MASKED]'.
   */
  private maskConfig<T extends { apiToken?: string; platformApiToken?: string }>(config: T): T {
    return {
      ...config,
      apiToken: config.apiToken ? '[MASKED]' : undefined,
      platformApiToken: config.platformApiToken ? '[MASKED]' : undefined,
    } as T;
  }

  private normalizeUrl(url: string): string {
    // Validate URL to prevent SSRF before any outbound request
    const validation = validateExternalUrl(url);
    if (!validation.isValid) {
      throw new BadRequestException(`Invalid Dynatrace URL: ${validation.error}`);
    }
    return url.replace(/\/+$/, '');
  }

  /**
   * Wrap a mapped DTO returned from {@link DynatraceRepository}'s query helpers
   * in an actual {@link DynatraceQuery} instance so that
   * {@link AuditService.dispatch}'s `ref.constructor.auditableFields` lookup
   * succeeds. The repository returns plain objects (via `mapEntityToDtoFields`)
   * for the API response shape; the audit pipeline needs the prototype to
   * resolve the static auditableFields declaration.
   */
  private toQueryAuditRef(dto: object): OwnedResource {
    return Object.assign(new DynatraceQuery(), dto) as unknown as OwnedResource;
  }

  /**
   * Same as {@link toQueryAuditRef} for {@link DynatraceEntityMapping} rows.
   */
  private toMappingAuditRef(dto: object): OwnedResource {
    return Object.assign(new DynatraceEntityMapping(), dto) as unknown as OwnedResource;
  }

  /**
   * Resolve the parent DynatraceConfig's organizationId and verify the caller
   * has IntegrationDynatraceUpdate capability there. Used by every create/bulk
   * path that mints DQL queries or entity mappings under a config — keeps the
   * child rows from being created with `organization_id IS NULL` (which would
   * trip the legacy hatch in the mutation/delete paths).
   *
   * Admin bypass is handled implicitly by `getCapabilities`: global admins
   * receive the full GLOBAL_ADMIN_CAPABILITIES set regardless of the org scope
   * (CapabilitiesService.compute short-circuits on the systemRoles check), so
   * the capability lookup passes for them whether the parent has an org or
   * not. Non-admins under a legacy null-org config get an empty cap set and
   * are properly denied — preserving the original "non-admins cannot mint
   * rows under admin-only configs" rule without a separate `isAdmin` branch.
   *
   * @returns The resolved organizationId (may be undefined for legacy
   *   admin-only configs); the caller forwards it as the persisted ownership.
   */
  private async requireDynatraceMutationCapability(
    dynatraceConfigId: string,
    userId: string,
    roles: string[],
    op: 'create' | 'update' | 'delete',
  ): Promise<string | undefined> {
    const parentConfig = await this.repository.findById(dynatraceConfigId);
    if (!parentConfig) {
      throw new NotFoundException(`Dynatrace configuration with ID ${dynatraceConfigId} not found`);
    }

    const requiredCapability =
      op === 'delete'
        ? Capability.IntegrationDynatraceDelete
        : Capability.IntegrationDynatraceUpdate;
    const caps = await this.authzService.getCapabilities(
      userId,
      roles,
      parentConfig.organizationId,
    );
    if (!caps.includes(requiredCapability)) {
      throw new ForbiddenException(
        `You do not have permission to ${op} resources under this Dynatrace configuration`,
      );
    }
    return parentConfig.organizationId;
  }

  /**
   * Load a Dynatrace configuration by id for a read on the caller's behalf.
   *
   * A config outside the caller's organizations answers the same 404 as a missing
   * one, so existence is not disclosed. Global admins (`withOrgFilter` = null) see
   * every config. There is no RLS backstop on a default deploy, and the config row
   * carries the tenant's Dynatrace host and API token, which the caller would
   * otherwise get the server to use on their behalf.
   */
  private async findConfigForCaller(dynatraceConfigId: string, userId: string, roles: string[]) {
    const notFound = () =>
      new NotFoundException(`Dynatrace configuration with ID ${dynatraceConfigId} not found`);
    const config = await this.repository.findById(dynatraceConfigId);
    if (!config) throw notFound();
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    if (orgIds !== null && !orgIds.includes(config.organizationId)) {
      this.logger.warn(
        `Dynatrace config ${config.id} (org ${config.organizationId}) is outside the access of ${userId || '(none)'}`,
      );
      throw notFound();
    }
    return config;
  }

  /**
   * Load the config a group of host mappings points at, and refuse it unless it
   * belongs to the same organization as every one of those mappings.
   *
   * A mapping is stamped with its config's organization at creation, so on clean data
   * this never refuses. It is what keeps a mapping from being a pointer into another
   * tenant's Dynatrace (host + API token): the overview reads mappings scoped to the
   * caller and the report reads the run's own system's mappings, so a config whose
   * organization differs from its mapping's is never reached through either.
   */
  private async findConfigForMappings(
    configId: string,
    mappings: ReadonlyArray<{ organizationId?: string }>,
  ) {
    const config = await this.repository.findById(configId);
    if (!config) throw new Error(`Dynatrace configuration ${configId} not found`);
    if (mappings.some((m) => m.organizationId !== config.organizationId)) {
      throw new Error(
        `Dynatrace configuration ${configId} belongs to a different organization than its host mappings`,
      );
    }
    return config;
  }

  /**
   * Resolve a Dynatrace config by HOST for the caller. `host` is not unique — two
   * organizations can configure the same tenant — so the lookup carries the caller's
   * organizations in the query and refuses on ambiguity rather than picking a row.
   *
   * - None in the caller's organizations: 404, the same as a host nobody configured.
   * - Two or more (a global admin, or a member of two organizations that both
   *   configured it): 409, naming the by-id route. Picking either is the bug.
   */
  private async findConfigByHostForCaller(host: string, userId: string, roles: string[]) {
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    const matches = await this.repository.findByHostInOrgs(host, orgIds);
    if (matches.length === 0) {
      throw new NotFoundException(`Dynatrace configuration for host ${host} not found`);
    }
    if (matches.length > 1) {
      this.logger.error(
        `Dynatrace host ${host} matches ${matches.length} configurations visible to ${userId || '(none)'} — refusing to guess`,
      );
      throw new ConflictException(
        `More than one Dynatrace configuration uses host ${host}; address it by id instead`,
      );
    }
    return matches[0]!;
  }

  /**
   * Find all Dynatrace configurations
   *
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Filters results to only show configurations that belong to organizations the user is a member of.
   * Global admins see all configurations. Legacy configs with null organization_id are accessible to all users.
   */
  async findAll(userId: string, roles: string[], organizationId?: string) {
    // Resolve accessible org IDs: null means global admin (no filter needed)
    const orgIds = await withOrgFilter(userId, roles, this.authzService);
    const isGlobalAdmin = orgIds === null;
    this.logger.debug(`findAll: userId=${userId}, isGlobalAdmin=${isGlobalAdmin}, organizationId=${organizationId}`);

    // Get all configs first
    const allConfigs = await this.repository.findAll();

    // Apply organization filtering
    let filteredConfigs: typeof allConfigs;
    if (organizationId) {
      // Explicit org selected — scope to that org only
      filteredConfigs = allConfigs.filter(config =>
        config.organizationId === organizationId
      );
      this.logger.debug(`Returning ${filteredConfigs.length} Dynatrace configs for org ${organizationId} (from ${allConfigs.length} total)`);
    } else if (orgIds !== null) {
      // Non-admin: filter to accessible organizations
      this.logger.debug(`User ${userId} has access to ${orgIds.length} organizations`);
      filteredConfigs = allConfigs.filter(config => orgIds.includes(config.organizationId));
      this.logger.debug(`Returning ${filteredConfigs.length} Dynatrace configs for user ${userId} (from ${allConfigs.length} total)`);
    } else {
      filteredConfigs = allConfigs;
    }

    // Batch capability lookup: M Redis hits for M unique org IDs (not N per config)
    if (isGlobalAdmin) {
      // Global admin can always update/delete everything
      return filteredConfigs.map(c =>
        attachPermissions(this.maskConfig(c), { update: true, delete: true })
      );
    }

    const uniqueOrgIds = Array.from(new Set(filteredConfigs.map(c => c.organizationId)));
    const capsResults = await Promise.all(
      uniqueOrgIds.map(orgId => this.authzService.getCapabilities(userId, roles, orgId))
    );
    const capsByOrg = new Map<string, string[]>();
    uniqueOrgIds.forEach((orgId, i) => capsByOrg.set(orgId, capsResults[i] as string[]));

    return filteredConfigs.map(c => {
      const caps = capsByOrg.get(c.organizationId) ?? [];
      return attachPermissions(this.maskConfig(c), {
        update: caps.includes(Capability.IntegrationDynatraceUpdate),
        delete: caps.includes(Capability.IntegrationDynatraceDelete),
      });
    });
  }

  /**
   * Find a Dynatrace configuration by host
   *
   * @param host - The Dynatrace host URL
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Validates that the user has access to the configuration based on organization membership.
   * @throws NotFoundException if config doesn't exist or user doesn't have access
   */
  async findByHost(host: string, userId: string, roles: string[]) {
    this.logger.debug(`findByHost: host=${host}, userId=${userId}`);

    // Scoped in the query: `host` is not unique, and resolving it bare then
    // authorizing picked an arbitrary row — another org's config made the caller's
    // own read as missing.
    const config = await this.findConfigByHostForCaller(host, userId, roles);

    // Delegate the admin / membership decision to AuthorizationService.
    // team_id is omitted to preserve the prior behavior of not checking team membership.
    // created_by is unused by canAccessResource.
    const accessResult = await this.authzService.canAccessResource(userId, roles, {
      organization_id: config.organizationId,
      created_by: '',
    } as OwnedResource);
    if (!accessResult.allowed) {
      throw new NotFoundException(`Dynatrace configuration for host ${host} not found`);
    }
    const isAdmin = accessResult.reason === 'User has global admin privileges';

    if (isAdmin) {
      return attachPermissions(this.maskConfig(config), { update: true, delete: true });
    }

    const caps = await this.authzService.getCapabilities(userId, roles, config.organizationId) as string[];
    return attachPermissions(this.maskConfig(config), {
      update: caps.includes(Capability.IntegrationDynatraceUpdate),
      delete: caps.includes(Capability.IntegrationDynatraceDelete),
    });
  }

  /**
   * Create a new Dynatrace configuration
   *
   * @param dto - The create DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceConfig entity does not have organization_id or created_by/updated_by yet,
   * The caller may name a target organization in the body. That is checked here:
   * RLS cannot backstop it, because `rls_dynatrace_configs_insert`'s
   * `can_access_resource` creator branch passes for any row the caller created,
   * whatever organization_id it carries. Without this check any authenticated user
   * could plant a config — and its browser-facing clientUrl, which members then
   * follow out of Perfana — into an organization they do not belong to.
   */
  async create(dto: CreateDynatraceConfigDto, userId: string, roles: string[]) {
    // Log authorization context for debugging
    this.logger.debug(`create: userId=${userId}`);

    // The body may name a target organization; default to the caller's own.
    const organizationId =
      dto.organizationId ?? (await this.authzService.getAccessibleOrganizations(userId))[0];
    if (!organizationId) {
      throw new ForbiddenException('User has no accessible organization');
    }

    // getCapabilities is scoped to that organization and already grants global
    // admins the full set, so this is the whole check.
    const caps = await this.authzService.getCapabilities(userId, roles, organizationId);
    if (!caps.includes(Capability.IntegrationDynatraceCreate)) {
      throw new ForbiddenException(
        'You do not have permission to create a Dynatrace configuration in this organization',
      );
    }

    // Normalize URL by removing trailing slash for consistency
    const normalizedHost = this.normalizeUrl(dto.host);

    // Check if configuration already exists
    const existing = await this.repository.findByHost(normalizedHost);
    if (existing) {
      throw new ConflictException(`Configuration for host ${normalizedHost} already exists`);
    }

    // Test the connection using provided API token (optional - don't fail if connection test fails)
    try {
      await this.testConnection(
        normalizedHost,
        dto.apiToken,
        await this.proxyOpts({ organizationId, useProxy: dto.useProxy || false }),
      );
      this.logger.log(`Successfully tested connection to ${normalizedHost}`);
    } catch (error) {
      this.logger.warn(`Connection test failed for ${normalizedHost}, but saving configuration anyway: ${error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error'}`);
      // Continue to save the configuration even if connection test fails
    }

    // Save configuration with API token and deployment type (with normalized URL)
    const config = await this.repository.create({
      host: normalizedHost,
      // Not run through normalizeUrl: that is an SSRF guard for URLs the server
      // calls, and the client URL is only ever opened in the user's browser.
      client_url: dto.clientUrl?.replace(/\/+$/, '') || undefined,
      api_token: dto.apiToken,
      dynatrace_type: dto.dynatraceType || 'saas',
      label: dto.label,
      platform_api_token: dto.platformApiToken,
      use_proxy: dto.useProxy || false,
      created_by: userId,
      updated_by: userId,
      organization_id: organizationId,
    });

    // Phase 5a: DynatraceConfig.organization_id column maps to camelCase property
    // organizationId, which AuditService.dispatch cannot read off ref directly —
    // pass organizationIdOverride so the audit row is org-scoped.
    this.auditService.logCreate(config as unknown as OwnedResource, {
      organizationIdOverride: config.organizationId,
    });

    this.logger.log(`Dynatrace configuration created: ${normalizedHost} by user ${userId}`);
    return this.maskConfig(config);
  }

  /**
   * Update an existing Dynatrace configuration
   *
   * @param id - The Dynatrace configuration ID
   * @param dto - The update DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceConfig entity does not have organization_id yet, so permission checks are not applied.
   * Full permission checks will be enabled when Phase 4 adds organization_id column.
   */
  async update(id: string, dto: UpdateDynatraceConfigDto, userId: string, roles: string[]) {
    this.logger.debug(`update: id=${id}, userId=${userId}`);

    // Check if the configuration exists
    const existing = await this.repository.findById(id);
    if (!existing) {
      throw new NotFoundException(`Dynatrace configuration with ID ${id} not found`);
    }

    // Delegate the admin / legacy-null-org / org-admin decision to AuthorizationService.
    // canModifyResource handles: global admin bypass, legacy null-org bypass, creator-of-resource,
    // org-admin role check, team-admin role check.
    const modifyResult = await this.authzService.canModifyResource(userId, roles, {
      organization_id: existing.organizationId,
      created_by: existing.createdBy ?? '',
    } as OwnedResource);
    if (!modifyResult.allowed) {
      throw new ForbiddenException('You do not have permission to modify this Dynatrace configuration');
    }

    // Ignore the '[MASKED]' sentinel so a masked read can never overwrite the real token.
    const apiToken = dto.apiToken === '[MASKED]' ? undefined : dto.apiToken;
    const platformApiToken = dto.platformApiToken === '[MASKED]' ? undefined : dto.platformApiToken;

    // Update the configuration with the provided attributes
    const updated = await this.repository.update(id, {
      // null and '' both mean "clear it": a client that GETs a config (where an
      // unset value reads back as null) and PATCHes it back must not silently
      // no-op. Only an absent key leaves the stored value alone.
      client_url: dto.clientUrl === null ? '' : dto.clientUrl?.replace(/\/+$/, ''),
      perfana_test_run_id_attribute: dto.perfanaTestRunIdAttribute,
      perfana_request_name_attribute: dto.perfanaRequestNameAttribute,
      label: dto.label,
      api_token: apiToken,
      platform_api_token: platformApiToken,
      use_proxy: dto.useProxy,
      updated_by: userId,
    });

    this.auditService.logUpdate(
      existing as unknown as OwnedResource,
      updated as unknown as OwnedResource,
      { organizationIdOverride: existing.organizationId ?? updated.organizationId },
    );

    this.logger.log(`Dynatrace configuration updated: ${id} by user ${userId}`);
    return this.maskConfig(updated);
  }

  /**
   * Delete a Dynatrace configuration
   *
   * @param id - The Dynatrace configuration ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceConfig entity does not have organization_id yet, so permission checks are not applied.
   * Full permission checks will be enabled when Phase 4 adds organization_id column.
   */
  async delete(id: string, userId: string, roles: string[]) {
    this.logger.debug(`delete: id=${id}, userId=${userId}`);

    // Check if the configuration exists and validate permissions
    const existing = await this.repository.findById(id);
    if (!existing) {
      throw new NotFoundException(`Dynatrace configuration with ID ${id} not found`);
    }

    // Same access shape as update — see comment there for the canModifyResource rationale.
    const modifyResult = await this.authzService.canModifyResource(userId, roles, {
      organization_id: existing.organizationId,
      created_by: existing.createdBy ?? '',
    } as OwnedResource);
    if (!modifyResult.allowed) {
      throw new ForbiddenException('You do not have permission to delete this Dynatrace configuration');
    }

    // Phase 5a: log DELETE before the row goes away so the diff captures the
    // pre-delete state. organizationIdOverride bridges the camelCase property
    // / snake_case column mismatch on DynatraceConfig.
    this.auditService.logDelete(existing as unknown as OwnedResource, {
      organizationIdOverride: existing.organizationId,
    });

    await this.repository.delete(id);
    this.logger.log(`Dynatrace configuration ${id} deleted successfully by user ${userId}`);
  }

  /**
   * POST /dynatrace/test-connection. Honours `useProxy` the way collection does: a
   * deploy that can reach Dynatrace only through the organization's proxy used to fail
   * here while the worker collected fine. Reading the organization's proxy is gated on
   * the same capability as creating a configuration in it, which is who uses this form.
   */
  async testConnectionForUser(
    userId: string,
    roles: string[],
    dto: { host: string; apiToken: string; useProxy?: boolean; organizationId?: string },
  ) {
    if (!dto.useProxy) {
      return this.testConnection(dto.host, dto.apiToken);
    }
    const organizationId =
      dto.organizationId ?? (await this.authzService.getAccessibleOrganizations(userId))[0];
    if (!organizationId) {
      throw new ForbiddenException('User has no accessible organization');
    }
    const caps = await this.authzService.getCapabilities(userId, roles, organizationId);
    if (!caps.includes(Capability.IntegrationDynatraceCreate) && !caps.includes(Capability.IntegrationDynatraceUpdate)) {
      throw new ForbiddenException(
        'You do not have permission to test a Dynatrace connection through this organization\'s proxy',
      );
    }
    return this.testConnection(
      dto.host,
      dto.apiToken,
      await this.proxyOpts({ organizationId, useProxy: true }),
    );
  }

  async testConnection(host: string, apiToken: string, proxyOpts: DynatraceProxyOpts = {}) {
    try {
      // Ensure host ends without trailing slash
      const baseUrl = this.normalizeUrl(host);

      // Test connection by fetching cluster version from Environment API v2
      // This is a more reliable endpoint that works with both SaaS and Managed
      const response = await axios.get(`${baseUrl}/api/v2/entities`, {
        headers: {
          Authorization: `Api-Token ${apiToken}`,
          'Content-Type': 'application/json',
        },
        params: {
          pageSize: 1, // Just fetch 1 entity to verify connection
          entitySelector: 'type("SERVICE")', // Required parameter for entities API
        },
        timeout: DynatraceService.DEFAULT_TIMEOUT_MS,
        ...proxyOpts,
      });

      if (!response.data) {
        throw new BadRequestException('Invalid response from Dynatrace API');
      }

      // Return success with entity count info
      return {
        success: true,
        version: `Entities API v2 (${response.data.totalCount || 0} entities available)`
      };
    } catch (error) {
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new BadRequestException('Invalid API token');
        } else if (error.response?.status === 403) {
          throw new BadRequestException('API token lacks required permissions');
        } else if (error.response?.status === 404) {
          throw new BadRequestException('Dynatrace API endpoint not found. Please verify the Dynatrace URL (e.g., https://YOUR_TENANT.live.dynatrace.com)');
        } else if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
          throw new BadRequestException('Cannot connect to Dynatrace server. Please check the URL and network connectivity.');
        }
      }
      throw new BadRequestException('Failed to connect to Dynatrace: ' + (error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error'));
    }
  }

  /**
   * Fetch entities from Dynatrace
   *
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   * @param entityType - Optional entity type filter
   * @param entityName - Optional entity name filter
   * @param dynatraceConfigId - Optional specific Dynatrace configuration ID
   *
   * The config is scoped to the caller's organizations; one outside them answers 404.
   */
  async fetchEntities(userId: string, roles: string[], entityType?: string, entityName?: string, dynatraceConfigId?: string, tagKey?: string, tagValue?: string) {
    // Log authorization context for debugging
    this.logger.debug(`fetchEntities: userId=${userId}, dynatraceConfigId=${dynatraceConfigId}`);

    let config;

    if (dynatraceConfigId) {
      // Scoped to the caller's organizations: 404 for a config outside them.
      config = await this.findConfigForCaller(dynatraceConfigId, userId, roles);
    } else {
      // Fallback to the first configured Dynatrace instance, for backward
      // compatibility — but the first one the CALLER can reach. Unscoped this was the
      // oldest-host row of the whole table, whichever tenant owned it.
      const configs = await this.repository.findAllInOrgs(
        await withOrgFilter(userId, roles, this.authzService),
      );
      if (configs.length === 0 || !configs[0]) {
        throw new BadRequestException('No Dynatrace instance configured. Please configure a Dynatrace instance first.');
      }
      config = configs[0];
    }

    return this.fetchEntitiesFromHost(config, entityType, entityName, tagKey, tagValue);
  }

  private async fetchEntitiesFromHost(config: { host: string; apiToken: string; organizationId: string; useProxy: boolean }, entityType?: string, entityName?: string, tagKey?: string, tagValue?: string) {
    const { host, apiToken } = config;
    try {
      const baseUrl = this.normalizeUrl(host);

      // Build dynamic entitySelector based on entityType and entityName
      let entitySelector = 'type("SERVICE")'; // Default to SERVICE entities only

      const conditions = [];

      if (entityType) {
        conditions.push(`type("${entityType}")`);
      }

      if (entityName) {
        // Sanitize entityName to prevent injection by escaping quotes and backslashes
        const sanitizedEntityName = entityName.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        conditions.push(`entityName.contains("${sanitizedEntityName}")`);
      }

      if (tagKey) {
        // Filter server-side across the whole fleet instead of the fetched page.
        // Dynatrace tag syntax: tag("key:value") for key+value, tag("key") for key only.
        const sanitize = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const tag = tagValue ? `${sanitize(tagKey)}:${sanitize(tagValue)}` : sanitize(tagKey);
        conditions.push(`tag("${tag}")`);
      }

      if (conditions.length > 0) {
        entitySelector = conditions.join(','); // Using comma as AND operator in Dynatrace
      }

      const requestUrl = `${baseUrl}/api/v2/entities`;
      this.logger.debug('Dynatrace API call', {
        baseUrl,
        requestUrl,
        entityType,
        entityName,
        entitySelector,
        hasToken: !!apiToken,
        hasTokenLength: apiToken ? apiToken.length : 0
      });

      const proxyOpts = await this.proxyOpts(config);
      const headers = {
        Authorization: `Api-Token ${apiToken}`,
        'Content-Type': 'application/json',
      };

      // Dynatrace v2 paging: the FIRST request carries the query params; every
      // follow-up request must send ONLY nextPageKey (passing entitySelector/
      // pageSize/fields alongside it returns 400). Follow the cursor so the tag
      // key/value dropdowns and host list reflect the whole fleet, not just the
      // first 500-entity page — previously the tag suggestions were parsed from
      // page 1 only, so a value living on a later page was never offered.
      const entities: Record<string, unknown>[] = [];
      let totalCount = 0;
      let nextPageKey: string | null = null;
      let page = 0;

      do {
        const params: Record<string, string | number> = nextPageKey
          ? { nextPageKey }
          : {
              pageSize: 500,
              entitySelector,
              // v2 entities API omits tags unless requested; '+tags' adds to the default fields
              fields: '+tags',
            };

        const response = await axios.get(requestUrl, {
          headers,
          timeout: DynatraceService.ENTITIES_API_TIMEOUT_MS,
          params,
          ...proxyOpts,
        });

        if (!response.data) {
          throw new BadRequestException('Invalid response from Dynatrace entities API');
        }

        entities.push(...(response.data.entities || []));
        totalCount = response.data.totalCount || totalCount;
        nextPageKey = response.data.nextPageKey || null;
        page++;
      } while (nextPageKey && page < DynatraceService.ENTITIES_MAX_PAGES);

      if (nextPageKey) {
        this.logger.warn(
          `Dynatrace entities fetch hit the ${DynatraceService.ENTITIES_MAX_PAGES}-page cap ` +
            `(${entities.length} of ${totalCount}); tag suggestions may be incomplete — narrow with a tag filter.`,
          { entitySelector },
        );
      }

      this.logger.debug('Dynatrace entities API response', {
        totalCount,
        entitiesCount: entities.length,
        pages: page,
      });

      // Return the response in the expected format. nextPageKey is null because
      // the loop already exhausted (or capped) the cursor server-side.
      return {
        entities,
        totalCount,
        pageSize: entities.length,
        nextPageKey: null,
      };
    } catch (error) {
      if (axios.isAxiosError(error)) {
        this.logger.error('Dynatrace API error', {
          status: error.response?.status,
          statusText: error.response?.statusText,
          data: error.response?.data,
          url: error.config?.url,
          method: error.config?.method,
        });

        if (error.response?.status === 401) {
          throw new BadRequestException('Invalid API token for Dynatrace entities API');
        } else if (error.response?.status === 403) {
          throw new BadRequestException('API token lacks required permissions for entities API');
        } else if (error.response?.status === 404) {
          // Check if Dynatrace provided a suggested URL in the error response
          const errorMessage = error.response?.data?.error?.message || '';
          const suggestedUrlMatch = errorMessage.match(/go to '([^']+)'/);
          const suggestedUrl = suggestedUrlMatch ? suggestedUrlMatch[1] : null;

          let errorMsg = `Dynatrace API endpoint not found (404). URL: ${error.config?.url}. `;

          if (suggestedUrl) {
            errorMsg += `Dynatrace suggests using: ${suggestedUrl} instead. `;
            errorMsg += `Please update your Dynatrace configuration to use the correct URL.`;
          } else {
            errorMsg += `This may indicate an incorrect Dynatrace URL or deployment type. `;
            errorMsg += `Please verify the Dynatrace URL is correct (e.g., https://YOUR_TENANT.live.dynatrace.com for SaaS).`;
          }

          throw new BadRequestException(errorMsg);
        } else if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
          throw new BadRequestException('Cannot connect to Dynatrace server for entities API');
        }
      }
      throw new BadRequestException('Failed to fetch entities from Dynatrace: ' + (error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error'));
    }
  }

  /**
   * Fetch request attributes from Dynatrace
   *
   * @param host - The Dynatrace host URL
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * The config is scoped to the caller's organizations; one outside them answers 404.
   */
  async fetchRequestAttributes(host: string, userId: string, roles: string[]) {
    // Log authorization context for debugging
    this.logger.debug(`fetchRequestAttributes: host=${host}, userId=${userId}`);

    // Normalize URL by removing trailing slash for consistency
    const normalizedHost = this.normalizeUrl(host);

    // The config for this host, within the caller's organizations (404 outside them,
    // 409 when more than one matches).
    const config = await this.findConfigByHostForCaller(normalizedHost, userId, roles);

    return this.fetchRequestAttributesWithConfig(config);
  }

  private async fetchRequestAttributesWithConfig(config: { host: string; apiToken: string; organizationId: string; useProxy: boolean }) {
    const normalizedHost = this.normalizeUrl(config.host);
    try {
      const response = await axios.get(`${normalizedHost}/api/config/v1/service/requestAttributes`, {
        headers: {
          Authorization: `Api-Token ${config.apiToken}`,
          'Content-Type': 'application/json',
        },
        timeout: DynatraceService.DEFAULT_TIMEOUT_MS,
        ...(await this.proxyOpts(config)),
      });

      if (!response.data?.values) {
        return [];
      }

      // Look for perfana-specific attributes
      const perfanaAttributes = response.data.values.filter((attr: { name?: string }) =>
        attr.name?.toLowerCase().includes('perfana')
      );

      return {
        all: response.data.values,
        perfanaAttributes,
      };
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throw new BadRequestException('Failed to fetch request attributes: ' + (error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error'));
      }
      throw new BadRequestException('Failed to fetch request attributes: ' + (error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error'));
    }
  }

  /**
   * Get request attributes for a specific Dynatrace configuration
   *
   * @param id - The Dynatrace configuration ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * The config is scoped to the caller's organizations; one outside them answers 404.
   */
  async getRequestAttributesForConfig(id: string, userId: string, roles: string[]) {
    // Log authorization context for debugging
    this.logger.debug(`getRequestAttributesForConfig: id=${id}, userId=${userId}`);

    // Scoped to the caller's organizations: 404 for a config outside them.
    const config = await this.findConfigForCaller(id, userId, roles);

    // Query with THIS config's token. Re-resolving by host (as this did) could land on
    // another organization's row for the same tenant, since `host` is not unique.
    return this.fetchRequestAttributesWithConfig(config);
  }

  // DQL Methods


  /**
   * Attach `_permissions` to DQL query / entity-mapping rows.
   *
   * PR #187 closed the backend authz bypass on these two sub-resources — a
   * non-admin now correctly gets 403 on PATCH/DELETE. The frontend had no way to
   * know that, so the user only discovered the denial after clicking. This is the
   * same enrichment the parent `DynatraceConfig` already gets in `findAll`, and it
   * reads the *same* capabilities the mutation paths enforce, so the button state
   * and the eventual 403 cannot disagree.
   *
   * Batched the same way as `findAll`: one capability lookup per unique org, not
   * per row.
   */
  private async attachSubResourcePermissions<T extends { organizationId?: string }>(
    rows: T[],
    userId: string,
    roles: string[],
  ): Promise<T[]> {
    if (rows.length === 0) return rows;

    // No isGlobalAdmin branch: getCapabilities already returns the full
    // GLOBAL_ADMIN_CAPABILITIES set for a global admin regardless of org scope
    // (CapabilitiesService.compute short-circuits on systemRoles), so admins fall
    // out of the normal path with both flags true.
    const uniqueOrgIds = Array.from(new Set(rows.map(r => r.organizationId ?? null)));
    const capsResults = await Promise.all(
      uniqueOrgIds.map(orgId => this.authzService.getCapabilities(userId, roles, orgId)),
    );
    const capsByOrg = new Map<string | null, string[]>();
    uniqueOrgIds.forEach((orgId, i) => capsByOrg.set(orgId, capsResults[i] as string[]));

    return rows.map(row => {
      const caps = capsByOrg.get(row.organizationId ?? null) ?? [];
      return attachPermissions(row, {
        update: caps.includes(Capability.IntegrationDynatraceUpdate),
        delete: caps.includes(Capability.IntegrationDynatraceDelete),
      }) as T;
    });
  }

  /**
   * Find all Dynatrace DQL queries
   *
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Rows are RLS-scoped by `rls_dynatrace_queries_select`; this adds the
   * `_permissions` the UI needs to disable edit/delete before the user clicks.
   */
  async findAllQuery(userId: string, roles: string[]) {
    this.logger.debug(`findAllQuery: userId=${userId}`);

    return this.attachSubResourcePermissions(await this.repository.findAllQuery(), userId, roles);
  }

  /**
   * Find Dynatrace DQL queries by system, environment, and workload
   *
   * @param systemId - The system under test ID
   * @param environment - The test environment
   * @param workload - The workload
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   */
  async findQueryBySystemAndEnvironment(systemId: string, environment: string, workload: string | undefined, userId: string, roles: string[]) {
    this.logger.debug(`findQueryBySystemAndEnvironment: systemId=${systemId}, environment=${environment}, workload=${workload}, userId=${userId}`);

    return this.attachSubResourcePermissions(
      await this.repository.findQueryBySystemAndEnvironment(systemId, environment, workload),
      userId,
      roles,
    );
  }

  /**
   * Find a Dynatrace DQL query by ID
   *
   * @param id - The query ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   */
  async findQueryById(id: string, userId: string, roles: string[]) {
    this.logger.debug(`findQueryById: id=${id}, userId=${userId}`);

    const query = await this.repository.findQueryById(id);
    if (!query) {
      throw new NotFoundException(`Dynatrace DQL query with ID ${id} not found`);
    }

    const [enriched] = await this.attachSubResourcePermissions([query], userId, roles);
    return enriched;
  }

  /**
   * Create a new Dynatrace DQL query
   *
   * @param dto - The create DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceQuery entity does not have organization_id or created_by/updated_by yet,
   * so ownership tracking is not applied. Full ownership assignment will be enabled when
   * Phase 4 adds the ownership columns.
   */
  async createQuery(dto: CreateDynatraceQueryDto, userId: string, roles: string[]) {
    this.logger.debug(`createQuery: userId=${userId}`);

    // No id from the caller: derive the deterministic one, exactly as query/smart does. A
    // client-minted random id put queries under one label on different artificial dashboards.
    //
    // Neither path writes ds_compare_config rows, on purpose. createHostMetricQueries seeds
    // them because it knows what each host metric measures; a hand-written query can be
    // anything (throughput, an error count), and the host default (USE_utilization, lower is
    // better) would turn an improvement into a regression. Without a row ADAPT applies
    // DEFAULT_COMPARE_CONFIG (unclassified: changes are reported, never a regression), as for
    // a Grafana panel; classify it on the anomaly card or with a compare-config template.
    if (!dto.applicationDashboardId) {
      return this.createQuerySmart(dto, userId, roles);
    }

    const parentOrgId = await this.requireDynatraceMutationCapability(
      dto.dynatraceConfigId,
      userId,
      roles,
      'create',
    );

    if (dto.systemUnderTestId && dto.testEnvironment && dto.dashboardLabel && dto.applicationDashboardId && parentOrgId) {
      await this.repository.ensureArtificialDashboardExists(
        dto.systemUnderTestId,
        dto.testEnvironment,
        dto.workload || '',
        dto.dashboardLabel,
        dto.applicationDashboardId,
        parentOrgId
      );
    }

    const result = await this.repository.createQuery(dto, {
      organizationId: parentOrgId,
      createdBy: userId,
      updatedBy: userId,
    });
    this.auditService.logCreate(this.toQueryAuditRef(result), {
      organizationIdOverride: result.organizationId,
    });
    return result;
  }

  /**
   * Create a Dynatrace DQL query with smart UUID handling
   *
   * @param dto - The create DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceQuery entity does not have organization_id or created_by/updated_by yet,
   * so ownership tracking is not applied. Full ownership assignment will be enabled when
   * Phase 4 adds the ownership columns.
   */
  async createQuerySmart(dto: CreateDynatraceQueryDto, userId: string, roles: string[]) {
    this.logger.debug(`createQuerySmart: userId=${userId}`);

    const parentOrgId = await this.requireDynatraceMutationCapability(
      dto.dynatraceConfigId,
      userId,
      roles,
      'create',
    );

    // Scoped to this system/environment/workload: a label repeats across scopes by design
    // (copyQueries writes it), so an unscoped match borrowed another scope's dashboard and
    // bypassed the deterministic id below.
    // All three scope fields, not two: TypeORM DROPS an undefined key from a `where`, so a
    // caller that bypassed DTO validation would get the unscoped lookup back rather than no
    // lookup. The DTO marks all three @IsNotEmpty, so this is unreachable from the one live
    // caller — it exists so that stays true if an internal one appears.
    const existingUuid =
      dto.systemUnderTestId && dto.testEnvironment && dto.workload
        ? await this.repository.findDashboardByLabel(
            dto.dashboardLabel,
            dto.systemUnderTestId,
            dto.testEnvironment,
            dto.workload,
          )
        : null;

    // The fallback must be the DETERMINISTIC id, not a fresh one. Since the artificial
    // dashboard row stopped carrying grafana_instance_id, `ON CONFLICT (id) DO NOTHING` is
    // the only thing deduplicating this insert — uq_application_dashboards_unique cannot
    // do it, because it has no workload column and NULLs never collide there. A randomUUID
    // therefore inserts a second row for the same logical dashboard on every call that
    // misses the lookup above. See "An artificial Dynatrace dashboard is per-workload" in
    // apps/api/CLAUDE.md.
    const applicationDashboardId =
      existingUuid ??
      (dto.systemUnderTestId && dto.testEnvironment && dto.dashboardLabel
        ? this.repository.generateDynatraceDashboardUuid(
            dto.systemUnderTestId,
            dto.testEnvironment,
            dto.dashboardLabel,
            dto.workload || '',
          )
        : randomUUID());

    if (dto.systemUnderTestId && dto.testEnvironment && dto.dashboardLabel && parentOrgId) {
      await this.repository.ensureArtificialDashboardExists(
        dto.systemUnderTestId,
        dto.testEnvironment,
        dto.workload || '',
        dto.dashboardLabel,
        applicationDashboardId,
        parentOrgId
      );
    }

    const result = await this.repository.createQueryWithSharedUuid(
      dto,
      applicationDashboardId,
      {
        organizationId: parentOrgId,
        createdBy: userId,
        updatedBy: userId,
      },
    );
    this.auditService.logCreate(this.toQueryAuditRef(result), {
      organizationIdOverride: result.organizationId,
    });
    return result;
  }

  /**
   * Bulk import Dynatrace DQL queries
   *
   * @param dtoList - List of create DTOs
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   * @param generateSharedUuid - Whether to generate a shared UUID for all queries
   *
   * Note: DynatraceQuery entity does not have organization_id or created_by/updated_by yet,
   * so ownership tracking is not applied. Full ownership assignment will be enabled when
   * Phase 4 adds the ownership columns.
   */
  async bulkImportQuery(dtoList: CreateDynatraceQueryDto[], userId: string, roles: string[], generateSharedUuid = true) {
    this.logger.debug(`bulkImportQuery: count=${dtoList.length}, userId=${userId}`);

    if (dtoList.length === 0) {
      return [];
    }

    // bulkCreate path requires the same parent config across all DTOs (the
    // repository enforces this). Validate the caller's mutation capability
    // against that single parent up front so we fail fast on a single 403
    // instead of writing some rows before discovering the gap.
    const firstDto = dtoList[0]!;
    const parentOrgId = await this.requireDynatraceMutationCapability(
      firstDto.dynatraceConfigId,
      userId,
      roles,
      'create',
    );

    if (generateSharedUuid) {
      // Deterministic, for the same reason as createQuerySmart above: `ON CONFLICT (id)`
      // is the artificial dashboard's only dedupe now, so a randomUUID here made every
      // repeat import of the same (system, environment, workload, label) insert another
      // application_dashboards row. Deriving it also repairs an older failure on this
      // path — the previous conflict target swallowed the insert instead, leaving these
      // queries pointing at a sharedUuid with no row behind it.
      const sharedUuid =
        firstDto.systemUnderTestId && firstDto.testEnvironment && firstDto.dashboardLabel
          ? this.repository.generateDynatraceDashboardUuid(
              firstDto.systemUnderTestId,
              firstDto.testEnvironment,
              firstDto.dashboardLabel,
              firstDto.workload || '',
            )
          : randomUUID();

      if (firstDto.systemUnderTestId && firstDto.testEnvironment && firstDto.dashboardLabel && parentOrgId) {
        await this.repository.ensureArtificialDashboardExists(
          firstDto.systemUnderTestId,
          firstDto.testEnvironment,
          firstDto.workload || '',
          firstDto.dashboardLabel,
          sharedUuid,
          parentOrgId
        );
      }

      const created = await this.repository.bulkCreateQueryWithSharedUuid(
        dtoList,
        sharedUuid,
        {
          organizationId: parentOrgId,
          createdBy: userId,
          updatedBy: userId,
        },
      );
      // One audit row per persisted query — bulk imports are still per-row
      // history for compliance reconstruction.
      for (const row of created) {
        this.auditService.logCreate(this.toQueryAuditRef(row), {
          organizationIdOverride: row.organizationId,
        });
      }
      return created;
    } else {
      const results = [];
      for (const dto of dtoList) {
        // createQuerySmart emits its own logCreate per row.
        const result = await this.createQuerySmart(dto, userId, roles);
        results.push(result);
      }
      return results;
    }
  }

  /**
   * Update an existing Dynatrace DQL query
   *
   * @param id - The query ID
   * @param dto - The update DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceQuery entity does not have organization_id yet, so permission checks are not applied.
   * Full permission checks will be enabled when Phase 4 adds organization_id column.
   */
  async updateQuery(id: string, dto: UpdateDynatraceQueryDto, userId: string, roles: string[]) {
    this.logger.debug(`updateQuery: id=${id}, userId=${userId}`);

    const existing = await this.repository.findQueryById(id);
    if (!existing) {
      throw new NotFoundException(`Dynatrace DQL query with ID ${id} not found`);
    }

    // Capability check scoped to the row's org. Pre-backfill rows have
    // organizationId === null; getCapabilities(userId, roles, null) returns
    // [] for non-admins (so the cap check fails and they're denied) but
    // returns GLOBAL_ADMIN_CAPABILITIES for admins (so the cap check passes).
    // The backfill migration (1777600000000) is the only path that re-opens
    // null-org rows for non-admins.
    const caps = await this.authzService.getCapabilities(
      userId,
      roles,
      existing.organizationId,
    );
    if (!caps.includes(Capability.IntegrationDynatraceUpdate)) {
      throw new ForbiddenException(
        'You do not have permission to modify this Dynatrace query',
      );
    }

    const updated = await this.repository.updateQuery(id, dto, { updatedBy: userId });
    this.auditService.logUpdate(
      this.toQueryAuditRef(existing),
      this.toQueryAuditRef(updated),
      { organizationIdOverride: existing.organizationId ?? updated.organizationId },
    );
    this.logger.log(`Dynatrace DQL query updated: ${id} by user ${userId}`);
    return updated;
  }

  /**
   * Delete a Dynatrace DQL query
   *
   * @param id - The query ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceQuery entity does not have organization_id yet, so permission checks are not applied.
   * Full permission checks will be enabled when Phase 4 adds organization_id column.
   */
  async deleteQuery(id: string, userId: string, roles: string[]) {
    this.logger.debug(`deleteQuery: id=${id}, userId=${userId}`);

    const existing = await this.repository.findQueryById(id);
    if (!existing) {
      throw new NotFoundException(`Dynatrace DQL query with ID ${id} not found`);
    }

    // See updateQuery for the null-org / admin-bypass semantics.
    const caps = await this.authzService.getCapabilities(
      userId,
      roles,
      existing.organizationId,
    );
    if (!caps.includes(Capability.IntegrationDynatraceDelete)) {
      throw new ForbiddenException(
        'You do not have permission to delete this Dynatrace query',
      );
    }

    this.auditService.logDelete(this.toQueryAuditRef(existing), {
      organizationIdOverride: existing.organizationId,
    });
    await this.repository.deleteQuery(id);
    this.logger.log(`Dynatrace DQL query ${id} deleted successfully by user ${userId}`);
  }

  // SLO Support Methods

  /**
   * Get distinct dashboard labels for a system, environment, and workload
   *
   * @param systemId - The system under test ID
   * @param environment - The test environment
   * @param workload - The workload
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceQuery entity does not have organization_id yet, so access checks are not applied.
   * Full access permission checks will be enabled when Phase 4 adds organization_id column.
   */
  async getDistinctDashboardLabels(systemId: string, environment: string, workload: string | undefined, userId: string, _roles: string[]) {
    // Log authorization context for debugging
    this.logger.debug(`getDistinctDashboardLabels: systemId=${systemId}, environment=${environment}, workload=${workload}, userId=${userId}`);

    // NOTE: Access permission check will be added here when DynatraceQuery entity has organization_id
    // For now, all dashboards are accessible (treated as legacy data)

    const dashboards = await this.repository.getDistinctDashboardLabels(systemId, environment, workload);
    this.logger.debug('Retrieved distinct dashboard labels', {
      systemId,
      environment,
      workload,
      count: dashboards.length,
      dashboards: dashboards.map(d => d.dashboardLabel)
    });
    return dashboards.map(dashboard => ({
      dashboardLabel: dashboard.dashboardLabel
    }));
  }

  /**
   * Get panel titles for a dashboard
   *
   * @param systemId - The system under test ID
   * @param environment - The test environment
   * @param workload - The workload
   * @param dashboardLabel - The dashboard label
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceQuery entity does not have organization_id yet, so access checks are not applied.
   * Full access permission checks will be enabled when Phase 4 adds organization_id column.
   */
  async getPanelTitlesForDashboard(systemId: string, environment: string, workload: string | undefined, dashboardLabel: string, userId: string, _roles: string[]) {
    // Log authorization context for debugging
    this.logger.debug(`getPanelTitlesForDashboard: systemId=${systemId}, environment=${environment}, workload=${workload}, dashboardLabel=${dashboardLabel}, userId=${userId}`);

    // NOTE: Access permission check will be added here when DynatraceQuery entity has organization_id
    // For now, all panels are accessible (treated as legacy data)

    const metrics = await this.repository.getPanelTitlesForDashboard(systemId, environment, workload, dashboardLabel);
    this.logger.debug('Retrieved panel titles for dashboard', {
      systemId,
      environment,
      workload,
      dashboardLabel,
      count: metrics.length,
      metrics: metrics.map(m => ({
        panelTitle: m.panelTitle,
        panelId: m.panelId,
        metricsSourceId: m.metricsSourceId,
        metricUnit: m.metricUnit
      }))
    });
    return metrics.map(metric => ({
      panelTitle: metric.panelTitle,
      panelId: metric.panelId,
      applicationDashboardId: metric.applicationDashboardId,
      metricsSourceId: metric.metricsSourceId,
      metricUnit: metric.metricUnit
    }));
  }

  // Entity Mapping Methods

  /**
   * Get entity mappings with optional filters
   *
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   * @param systemId - Optional system under test ID filter
   * @param environment - Optional test environment filter
   * @param workload - Optional workload filter
   *
   * Mappings have no update endpoint — only delete — but the enrichment emits both
   * flags for a uniform shape; the UI reads `_permissions.delete`.
   */
  async getEntityMappings(userId: string, roles: string[], systemId?: string, environment?: string, workload?: string) {
    this.logger.debug(`getEntityMappings: userId=${userId}, systemId=${systemId}, environment=${environment}, workload=${workload}`);

    // Scoped to the caller's organizations in the query itself (`null` = global admin).
    const accessibleOrgIds = await withOrgFilter(userId, roles, this.authzService);
    return this.attachSubResourcePermissions(
      await this.repository.getEntityMappings(accessibleOrgIds, systemId, environment, workload),
      userId,
      roles,
    );
  }

  /**
   * Create a new entity mapping
   *
   * @param dto - The create DTO
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceEntityMapping entity does not have organization_id or created_by/updated_by yet,
   * so ownership tracking is not applied. Full ownership assignment will be enabled when
   * Phase 4 adds the ownership columns.
   */
  async createEntityMapping(dto: CreateEntityMappingDto, userId: string, roles: string[]) {
    this.logger.debug(`createEntityMapping: userId=${userId}`);

    const parentOrgId = await this.requireDynatraceMutationCapability(
      dto.dynatraceConfigId,
      userId,
      roles,
      'create',
    );

    try {
      const result = await this.repository.createEntityMapping(dto, {
        organizationId: parentOrgId,
        createdBy: userId,
        updatedBy: userId,
      });
      this.auditService.logCreate(this.toMappingAuditRef(result), {
        organizationIdOverride: parentOrgId,
      });
      this.logger.log(`Dynatrace entity mapping created: ${result.id} by user ${userId}`);
      return result;
    } catch (error) {
      if (error && typeof error === 'object' && 'message' in error) {
        const message = (error as Error).message;
        if (message.includes('already mapped')) {
          throw new ConflictException(message);
        }
      }
      throw error;
    }
  }

  /**
   * Delete an entity mapping
   *
   * @param id - The entity mapping ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * Note: DynatraceEntityMapping entity does not have organization_id yet, so permission checks are not applied.
   * Full permission checks will be enabled when Phase 4 adds organization_id column.
   */
  async deleteEntityMapping(id: string, userId: string, roles: string[]) {
    this.logger.debug(`deleteEntityMapping: id=${id}, userId=${userId}`);

    const existing = await this.repository.getEntityMappingById(id);
    if (!existing) {
      throw new NotFoundException(`Dynatrace entity mapping with ID ${id} not found`);
    }

    // See updateQuery for the null-org / admin-bypass semantics.
    const caps = await this.authzService.getCapabilities(
      userId,
      roles,
      existing.organizationId,
    );
    if (!caps.includes(Capability.IntegrationDynatraceDelete)) {
      throw new ForbiddenException(
        'You do not have permission to delete this Dynatrace entity mapping',
      );
    }

    this.auditService.logDelete(this.toMappingAuditRef(existing), {
      organizationIdOverride: existing.organizationId,
    });
    await this.repository.deleteEntityMapping(id);

    // A HOST mapping owns the eight metric queries (one per HOST_METRICS entry) that
    // createHostMetricQueries made for it. Leaving them behind keeps Perfana collecting metrics for a host nobody
    // mapped any more. The artificial dashboard itself stays — see
    // deleteHostMetricQueries for why it cannot be removed.
    if (existing.entityType === 'HOST' && existing.testEnvironment && existing.workload) {
      const applicationDashboardId = this.repository.generateDynatraceDashboardUuid(
        existing.systemUnderTestId,
        existing.testEnvironment,
        hostDashboardLabel(existing.entityDisplayName),
        existing.workload,
      );
      const removed = await this.repository.deleteHostMetricQueries(applicationDashboardId);
      this.logger.log(`Deleted ${removed} host metric queries for ${existing.entityDisplayName}`);
    }

    this.logger.log(`Dynatrace entity mapping ${id} deleted successfully by user ${userId}`);
  }

  /**
   * Replace an entity mapping's labels. Labels are presentation-only, but the
   * write goes through the same capability gate as any other mapping mutation.
   */
  async updateEntityMappingLabels(id: string, labels: string[], userId: string, roles: string[]) {
    const existing = await this.repository.getEntityMappingById(id);
    if (!existing) {
      throw new NotFoundException(`Dynatrace entity mapping with ID ${id} not found`);
    }

    const caps = await this.authzService.getCapabilities(userId, roles, existing.organizationId);
    if (!caps.includes(Capability.IntegrationDynatraceUpdate)) {
      throw new ForbiddenException(
        'You do not have permission to update this Dynatrace entity mapping',
      );
    }

    // Trim, drop blanks, de-duplicate — the autocomplete is free-solo, so
    // "appserver " and "appserver" would otherwise become two labels.
    const clean = Array.from(
      new Set(labels.map((l) => l.trim()).filter((l) => l.length > 0)),
    );

    const result = await this.repository.updateEntityMappingLabels(id, clean, userId);
    this.auditService.logUpdate(this.toMappingAuditRef(existing), this.toMappingAuditRef(result), {
      organizationIdOverride: existing.organizationId,
    });
    return result;
  }

  /** Every label already in use, for the label autocomplete. RLS scopes it to the caller. */
  async getDistinctEntityLabels(): Promise<string[]> {
    return this.repository.getDistinctEntityLabels();
  }

  // Metric Names for Dynatrace Card

  /**
   * Get metric names with optional test run filter
   *
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   * @param testRunId - Optional test run ID filter
   *
   * Note: This queries Dynatrace metrics which do not have organization_id yet, so org filtering is not applied.
   * Full org filtering will be enabled when Phase 4 adds organization_id column.
   */
  async getMetricNames(userId: string, _roles: string[], testRunId?: string) {
    // Log authorization context for debugging
    this.logger.debug(`getMetricNames: userId=${userId}, testRunId=${testRunId}`);

    // NOTE: Org filtering will be added here when metrics have organization_id
    // For now, all metrics are returned (treated as legacy data)

    const metricNames = await this.repository.getMetricNames(testRunId);
    this.logger.debug('Retrieved metric names', {
      testRunId,
      count: metricNames.length,
      sampleMetrics: metricNames.slice(0, 10)
    });
    return metricNames;
  }

  // Host-related Methods

  /**
   * Fetch host properties from Dynatrace Entities API
   *
   * @param hostId - The Dynatrace host entity ID
   * @param dynatraceConfigId - The Dynatrace configuration ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * The config is scoped to the caller's organizations (`findConfigForCaller`):
   * one outside them answers 404, like a missing one.
   */
  async fetchHostProperties(hostId: string, dynatraceConfigId: string, userId: string, roles: string[]): Promise<HostPropertiesResponse> {
    // Log authorization context for debugging
    this.logger.debug(`fetchHostProperties: hostId=${hostId}, dynatraceConfigId=${dynatraceConfigId}, userId=${userId}`);

    // Scoped to the caller's organizations: 404 for a config outside them.
    const config = await this.findConfigForCaller(dynatraceConfigId, userId, roles);

    try {
      const baseUrl = this.normalizeUrl(config.host);
      const response = await axios.get(`${baseUrl}/api/v2/entities/${hostId}`, {
        headers: {
          Authorization: `Api-Token ${config.apiToken}`,
          'Content-Type': 'application/json',
        },
        timeout: DynatraceService.ENTITIES_API_TIMEOUT_MS,
        ...(await this.proxyOpts(config)),
      });

      const entity = response.data;

      // Transform Dynatrace entity response to our format
      return {
        entityId: entity.entityId,
        displayName: entity.displayName,
        properties: {
          cpuCores: entity.properties?.cpuCores,
          osType: entity.properties?.osType,
          osArchitecture: entity.properties?.osArchitecture,
          bitness: entity.properties?.bitness,
          monitoringMode: entity.properties?.monitoringMode,
          hostName: entity.properties?.hostName,
          ipAddresses: entity.properties?.ipAddresses,
          cloudType: entity.properties?.cloudType,
          memoryTotal: entity.properties?.memoryTotal,
        },
        lastSeenTimestamp: entity.lastSeenTms,
      };
    } catch (error) {
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 404) {
          throw new NotFoundException(`Host entity ${hostId} not found in Dynatrace`);
        }
        if (error.response?.status === 401) {
          throw new BadRequestException('Invalid API token for Dynatrace entities API');
        }
        if (error.response?.status === 403) {
          throw new BadRequestException('API token lacks required permissions for entities API');
        }
        throw new BadRequestException(`Failed to fetch host properties: ${error.message}`);
      }
      throw new BadRequestException('Failed to fetch host properties: ' + (error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error'));
    }
  }

  /**
   * Fetch host performance metrics from Dynatrace Metrics API
   * Returns CPU, memory, disk, and network metrics for the specified time range
   *
   * @param hostId - The Dynatrace host entity ID
   * @param startTime - Start time for the metrics query
   * @param endTime - End time for the metrics query
   * @param dynatraceConfigId - The Dynatrace configuration ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * The config is scoped to the caller's organizations (`findConfigForCaller`):
   * one outside them answers 404, like a missing one.
   */
  async fetchHostMetrics(
    hostId: string,
    startTime: Date,
    endTime: Date,
    dynatraceConfigId: string,
    userId: string,
    roles: string[]
  ): Promise<HostMetricsResponse> {
    // Log authorization context for debugging
    this.logger.debug(`fetchHostMetrics: hostId=${hostId}, dynatraceConfigId=${dynatraceConfigId}, userId=${userId}`);

    // Scoped to the caller's organizations: 404 for a config outside them.
    const config = await this.findConfigForCaller(dynatraceConfigId, userId, roles);

    const baseUrl = this.normalizeUrl(config.host);

    // Convert dates to ISO strings for Dynatrace API
    const from = startTime.toISOString();
    const to = endTime.toISOString();

    // Same list the stored collection queries are built from — see HOST_METRICS.
    const metrics = HOST_METRICS.map((spec) => ({
      ...spec,
      selector: hostMetricSelector(spec, hostId),
    }));

    const result: HostMetricsResponse = {
      entityId: hostId,
      metrics: Object.fromEntries(
        HOST_METRICS.map((spec) => [spec.key, [] as TimeSeriesData[]]),
      ) as unknown as HostMetricsResponse['metrics'],
    };

    const proxyOpts = await this.proxyOpts(config);

    try {
      // Fetch all metrics concurrently
      const metricPromises = metrics.map(async (metric) => {
        try {
          const response = await axios.get(`${baseUrl}/api/v2/metrics/query`, {
            headers: {
              Authorization: `Api-Token ${config.apiToken}`,
              'Content-Type': 'application/json',
            },
            params: {
              metricSelector: metric.selector,
              from,
              to,
              // Use auto-resolution based on time range for proper time-series data
            },
            timeout: DynatraceService.DEFAULT_TIMEOUT_MS,
            ...proxyOpts,
          });

          const timeSeriesData: TimeSeriesData = {
            metricName: metric.name,
            unit: metric.unit,
            dataPoints: [],
          };

          // Extract data points from Dynatrace response
          // Dynatrace returns parallel arrays: timestamps[] and values[]
          if (response.data?.result?.[0]?.data?.[0]) {
            const dataPoint = response.data.result[0].data[0];
            if (dataPoint.timestamps && dataPoint.values) {
              timeSeriesData.dataPoints = dataPoint.timestamps.map((ts: number, i: number) => ({
                timestamp: new Date(ts).toISOString(),
                value: dataPoint.values[i] ?? 0,
              }));
            }
          }

          return { key: metric.key, data: timeSeriesData };
        } catch (metricError) {
          this.logger.warn(`Failed to fetch ${metric.name} for host ${hostId}`, {
            error: metricError && typeof metricError === 'object' && 'message' in metricError ? (metricError as Error).message : 'Unknown error'
          });
          // Return empty data for this metric
          return {
            key: metric.key,
            data: { metricName: metric.name, unit: metric.unit, dataPoints: [] }
          };
        }
      });

      const metricResults = await Promise.all(metricPromises);

      // Populate result object
      metricResults.forEach(({ key, data }) => {
        result.metrics[key] = [data];
      });

      return result;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new BadRequestException('Invalid API token for Dynatrace metrics API');
        }
        if (error.response?.status === 403) {
          throw new BadRequestException('API token lacks required permissions for metrics API');
        }
        throw new BadRequestException(`Failed to fetch host metrics: ${error.message}`);
      }
      throw new BadRequestException('Failed to fetch host metrics: ' + (error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error'));
    }
  }

  /**
   * Fetch host problems from Dynatrace Problems API
   * Returns problems associated with the host for the specified time range
   *
   * @param hostId - The Dynatrace host entity ID
   * @param startTime - Start time for the problems query
   * @param endTime - End time for the problems query
   * @param dynatraceConfigId - The Dynatrace configuration ID
   * @param userId - The user ID for authorization
   * @param roles - The user's roles for authorization checks
   *
   * The config is scoped to the caller's organizations (`findConfigForCaller`):
   * one outside them answers 404, like a missing one.
   */
  async fetchHostProblems(
    hostId: string,
    startTime: Date,
    endTime: Date,
    dynatraceConfigId: string,
    userId: string,
    roles: string[]
  ): Promise<HostProblemResponse[]> {
    // Log authorization context for debugging
    this.logger.debug(`fetchHostProblems: hostId=${hostId}, dynatraceConfigId=${dynatraceConfigId}, userId=${userId}`);

    // Scoped to the caller's organizations: 404 for a config outside them.
    const config = await this.findConfigForCaller(dynatraceConfigId, userId, roles);

    try {
      const baseUrl = this.normalizeUrl(config.host);
      const from = startTime.toISOString();
      const to = endTime.toISOString();

      const response = await axios.get(`${baseUrl}/api/v2/problems`, {
        headers: {
          Authorization: `Api-Token ${config.apiToken}`,
          'Content-Type': 'application/json',
        },
        params: {
          entitySelector: `type("HOST"),entityId("${hostId}")`,
          from,
          to,
        },
        timeout: DynatraceService.DEFAULT_TIMEOUT_MS,
        ...(await this.proxyOpts(config)),
      });

      // Transform Dynatrace problems to our format
      const problems: HostProblemResponse[] = (response.data?.problems || []).map((problem: { problemId: string; title: string; status: 'OPEN' | 'RESOLVED'; severityLevel: string; startTime: number; endTime?: number; impactLevel?: string }) => ({
        problemId: problem.problemId,
        title: problem.title,
        status: problem.status,
        severityLevel: problem.severityLevel,
        startTime: new Date(problem.startTime).toISOString(),
        endTime: problem.endTime ? new Date(problem.endTime).toISOString() : undefined,
        impactLevel: problem.impactLevel,
      }));

      return problems;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new BadRequestException('Invalid API token for Dynatrace problems API');
        }
        if (error.response?.status === 403) {
          throw new BadRequestException('API token lacks required permissions for problems API');
        }
        throw new BadRequestException(`Failed to fetch host problems: ${error.message}`);
      }
      throw new BadRequestException('Failed to fetch host problems: ' + (error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error'));
    }
  }

  /**
   * Batch host overview for the Hosts tab: one row per HOST entity mapped to the
   * given system/environment/workload, with average CPU/mem over [startTime,endTime]
   * and a count of problems overlapping the window. Hosts are grouped by their own
   * Dynatrace instance config; each config costs 2 Dynatrace calls. Fails soft per
   * config so one bad instance never blanks the whole table.
   *
   * `hostId` narrows the answer to a single host so the Hosts tab can fan out one
   * request per host and fill the table as replies arrive, instead of waiting for
   * one selector covering every host.
   */
  async fetchHostsOverview(
    systemId: string,
    environment: string,
    workload: string,
    startTime: Date,
    endTime: Date,
    userId: string,
    roles: string[],
    hostId?: string,
  ): Promise<HostOverviewRow[]> {
    const mappings = await this.getEntityMappings(userId, roles, systemId, environment, workload);
    const hosts = (mappings ?? []).filter(
      (m: { entityType: string; entityId: string }) =>
        m.entityType === 'HOST' && (!hostId || m.entityId === hostId),
    ) as Array<{
      entityId: string;
      entityDisplayName: string;
      dynatraceConfigId: string;
      organizationId?: string;
    }>;
    if (hosts.length === 0) return [];

    // ponytail: 2 Dynatrace calls per DISTINCT config. Usually one config → 2 total.
    const byConfig = new Map<string, typeof hosts>();
    for (const h of hosts) {
      const list = byConfig.get(h.dynatraceConfigId) ?? [];
      list.push(h);
      byConfig.set(h.dynatraceConfigId, list);
    }

    const from = startTime.toISOString();
    const to = endTime.toISOString();
    const rows: HostOverviewRow[] = [];

    for (const [configId, configHosts] of byConfig) {
      const base = configHosts.map((h) => ({
        hostId: h.entityId,
        displayName: h.entityDisplayName,
        dynatraceConfigId: configId,
      }));
      try {
        const config = await this.findConfigForMappings(configId, configHosts);

        const baseUrl = this.normalizeUrl(config.host);
        const proxyOpts = await this.proxyOpts(config);
        const entityIds = configHosts.map((h) => `"${h.entityId}"`).join(',');
        const entitySelector = `type("HOST"),entityId(${entityIds})`;

        const [cpuMap, memMap, problemsMap] = await Promise.all([
          this.queryHostMetricAverages(baseUrl, config.apiToken, 'builtin:host.cpu.usage', entitySelector, from, to, proxyOpts),
          this.queryHostMetricAverages(baseUrl, config.apiToken, 'builtin:host.mem.usage', entitySelector, from, to, proxyOpts),
          this.queryHostProblemCounts(baseUrl, config.apiToken, entitySelector, from, to, proxyOpts),
        ]);

        for (const b of base) {
          const p = problemsMap.get(b.hostId);
          rows.push({
            ...b,
            cpuAvg: cpuMap.get(b.hostId) ?? null,
            memAvg: memMap.get(b.hostId) ?? null,
            problemCount: p?.count ?? 0,
            worstSeverity: p?.worst ?? null,
          });
        }
      } catch (error) {
        this.logger.warn(`fetchHostsOverview: failed for config ${configId}`, {
          error: error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error',
        });
        for (const b of base) {
          rows.push({ ...b, cpuAvg: null, memAvg: null, problemCount: 0, worstSeverity: null });
        }
      }
    }

    return rows;
  }

  /**
   * Rows for the report's "Dynatrace Hosts" section — the Hosts tab plus the host detail
   * page's extra columns, in one batch per Dynatrace config. Not authorization-gated: report
   * rendering runs as the system (empty userId) after the run itself was authorized, so it
   * reads the mappings straight from the repository. Fails soft per config like the tab.
   */
  async fetchHostsReport(
    systemId: string,
    environment: string,
    workload: string,
    startTime: Date,
    endTime: Date,
    opts: { hostIds?: string[]; columns: readonly DynatraceHostColumn[] },
  ): Promise<HostReportRow[]> {
    const wanted = new Set(opts.columns);
    const only = opts.hostIds && opts.hostIds.length > 0 ? new Set(opts.hostIds) : null;
    // Report rendering: the report service has authorized the run this scope came from.
    const mappings = await this.repository.getEntityMappings(null, systemId, environment, workload);
    const hosts = (mappings ?? []).filter(
      (m) => m.entityType === 'HOST' && (!only || only.has(m.entityId)),
    );
    if (hosts.length === 0) return [];

    const byConfig = new Map<string, typeof hosts>();
    for (const h of hosts) byConfig.set(h.dynatraceConfigId, [...(byConfig.get(h.dynatraceConfigId) ?? []), h]);

    const from = startTime.toISOString();
    const to = endTime.toISOString();
    const rows: HostReportRow[] = [];

    for (const [configId, configHosts] of byConfig) {
      const base: HostReportRow[] = configHosts.map((h) => ({
        hostId: h.entityId,
        displayName: h.entityDisplayName,
        labels: h.labels ?? [],
      }));
      try {
        const config = await this.findConfigForMappings(configId, configHosts);
        const baseUrl = this.normalizeUrl(config.host);
        const proxyOpts = await this.proxyOpts(config);
        const entitySelector = `type("HOST"),entityId(${configHosts.map((h) => `"${h.entityId}"`).join(',')})`;
        // Each column fails on its own, like the host detail page: one metric the tenant
        // does not serve leaves a dash in that column, not a dash in every column.
        const soft = <T>(name: string, p: Promise<T>): Promise<T | null> =>
          p.catch((error: unknown) => {
            this.logger.warn(`fetchHostsReport: ${name} failed for config ${configId}`, {
              error: error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error',
            });
            return null;
          });
        const avg = (metric: string, aggregation = 'avg') =>
          soft(metric, this.queryHostMetricAverages(baseUrl, config.apiToken, metric, entitySelector, from, to, proxyOpts, aggregation));

        const [cpu, mem, disk, diskReadTime, diskWriteTime, diskReadOps, diskWriteOps, net, problems, props] = await Promise.all([
          wanted.has('cpu') ? avg('builtin:host.cpu.usage') : null,
          wanted.has('memory') ? avg('builtin:host.mem.usage') : null,
          // `disk` is utilTime, kept only for templates that already selected it — see
          // DYNATRACE_HOST_COLUMNS. diskLatency / diskIops are what to reach for.
          wanted.has('disk') ? avg('builtin:host.disk.utilTime') : null,
          // queryHostMetricAverages splits by dt.entity.host ONLY, so the aggregation
          // folds the host's disks for us: avg for a latency, sum for a rate. Averaging
          // the ops would report a host doing 4000 IOPS on one volume and nothing on
          // three others as 1000.
          wanted.has('diskLatency') ? avg('builtin:host.disk.readTime') : null,
          wanted.has('diskLatency') ? avg('builtin:host.disk.writeTime') : null,
          wanted.has('diskIops') ? avg('builtin:host.disk.readOps', 'sum') : null,
          wanted.has('diskIops') ? avg('builtin:host.disk.writeOps', 'sum') : null,
          // Same selector shape as the host detail page: this metric rejects :avg.
          wanted.has('network') ? avg('builtin:host.net.nic.traffic', '') : null,
          wanted.has('problems')
            ? soft('problems', this.queryHostProblemCounts(baseUrl, config.apiToken, entitySelector, from, to, proxyOpts))
            : null,
          wanted.has('cpu') || wanted.has('memory')
            ? soft('properties', this.queryHostProperties(baseUrl, config.apiToken, entitySelector, proxyOpts))
            : null,
        ]);

        for (const b of base) {
          const p = props?.get(b.hostId);
          const pr = problems?.get(b.hostId);
          rows.push({
            ...b,
            ...(wanted.has('cpu') && { cpuAvg: cpu?.get(b.hostId) ?? null, cpuCores: p?.cpuCores ?? null }),
            ...(wanted.has('memory') && { memAvg: mem?.get(b.hostId) ?? null, memoryTotal: p?.memoryTotal ?? null }),
            ...(wanted.has('disk') && { diskAvg: disk?.get(b.hostId) ?? null }),
            ...(wanted.has('diskLatency') && {
              diskReadTimeAvg: diskReadTime?.get(b.hostId) ?? null,
              diskWriteTimeAvg: diskWriteTime?.get(b.hostId) ?? null,
            }),
            ...(wanted.has('diskIops') && {
              diskReadOpsAvg: diskReadOps?.get(b.hostId) ?? null,
              diskWriteOpsAvg: diskWriteOps?.get(b.hostId) ?? null,
            }),
            ...(wanted.has('network') && { networkAvg: net?.get(b.hostId) ?? null }),
            ...(wanted.has('problems') && { problemCount: pr?.count ?? 0, worstSeverity: pr?.worst ?? null }),
          });
        }
      } catch (error) {
        this.logger.warn(`fetchHostsReport: failed for config ${configId}`, {
          error: error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error',
        });
        rows.push(...base);
      }
    }
    return rows;
  }

  /** One /entities call → Map<hostId, {cpuCores, memoryTotal}> for every host in the selector. */
  private async queryHostProperties(
    baseUrl: string,
    apiToken: string,
    entitySelector: string,
    proxyOpts: DynatraceProxyOpts,
  ): Promise<Map<string, { cpuCores?: number; memoryTotal?: number }>> {
    const map = new Map<string, { cpuCores?: number; memoryTotal?: number }>();
    const response = await axios.get(`${baseUrl}/api/v2/entities`, {
      headers: { Authorization: `Api-Token ${apiToken}`, 'Content-Type': 'application/json' },
      params: { entitySelector, fields: '+properties.cpuCores,+properties.memoryTotal', pageSize: 500 },
      timeout: DynatraceService.ENTITIES_API_TIMEOUT_MS,
      ...proxyOpts,
    });
    for (const e of response.data?.entities ?? []) {
      if (e?.entityId) map.set(e.entityId, { cpuCores: e.properties?.cpuCores, memoryTotal: e.properties?.memoryTotal });
    }
    return map;
  }

  /** One /metrics/query call → Map<hostId, avgValue> over the window (resolution=Inf gives one value per host). */
  private async queryHostMetricAverages(
    baseUrl: string,
    apiToken: string,
    metric: string,
    entitySelector: string,
    from: string,
    to: string,
    proxyOpts: DynatraceProxyOpts,
    aggregation = 'avg',
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    const response = await axios.get(`${baseUrl}/api/v2/metrics/query`, {
      headers: { Authorization: `Api-Token ${apiToken}`, 'Content-Type': 'application/json' },
      params: {
        metricSelector: `${metric}:splitBy("dt.entity.host")${aggregation ? `:${aggregation}` : ''}`,
        entitySelector,
        from,
        to,
        resolution: 'Inf',
      },
      timeout: DynatraceService.DEFAULT_TIMEOUT_MS,
      ...proxyOpts,
    });

    const series = response.data?.result?.[0]?.data ?? [];
    for (const s of series) {
      const hostId: string | undefined = s?.dimensionMap?.['dt.entity.host'] ?? s?.dimensions?.[0];
      if (!hostId) continue;
      const value = (s?.values ?? []).find((v: number | null) => v !== null && v !== undefined);
      if (typeof value === 'number') map.set(hostId, value);
    }
    return map;
  }

  /** One /problems call → Map<hostId, {count, worst}> for problems overlapping the window. */
  private async queryHostProblemCounts(
    baseUrl: string,
    apiToken: string,
    entitySelector: string,
    from: string,
    to: string,
    proxyOpts: DynatraceProxyOpts,
  ): Promise<Map<string, { count: number; worst: string | null }>> {
    const map = new Map<string, { count: number; worst: string | null }>();
    const response = await axios.get(`${baseUrl}/api/v2/problems`, {
      headers: { Authorization: `Api-Token ${apiToken}`, 'Content-Type': 'application/json' },
      params: { entitySelector, from, to, fields: '+affectedEntities' },
      timeout: DynatraceService.DEFAULT_TIMEOUT_MS,
      ...proxyOpts,
    });

    const problems = response.data?.problems ?? [];
    for (const problem of problems) {
      const severity: string | null = problem?.severityLevel ?? null;
      const affected = problem?.affectedEntities ?? [];
      for (const e of affected) {
        const id: string | undefined = e?.entityId?.id;
        if (!id) continue;
        const cur = map.get(id) ?? { count: 0, worst: null };
        cur.count += 1;
        cur.worst = worseSeverity(cur.worst, severity);
        map.set(id, cur);
      }
    }
    return map;
  }

  /**
   * Create Dynatrace metric queries for host monitoring
   * Creates one query per HOST_METRICS entry (eight): CPU Usage, Memory Usage, Disk Read/Write
   * Latency, Disk Read/Write Operations, Disk Queue Length and Network Traffic
   * These queries are used to display host performance metrics in the Dynatrace card
   *
   * Structure:
   * - dashboardLabel: "Dynatrace host metrics" (shared across all hosts)
   * - panelTitle: host display name (e.g., "demo-master1")
   * - metricName: metric type (e.g., "CPU Usage", "Memory Usage")
   *
   * Also creates:
   * - grafana_dashboards entries (synthetic)
   * - application_dashboards entries
   * - ds_compare_config entries with USE_utilization classification
   *
   * @param dynatraceConfigId - The Dynatrace configuration ID
   * @param systemUnderTestId - The system under test ID
   * @param testEnvironment - The test environment
   * @param workload - The workload
   * @param hostId - The Dynatrace host entity ID
   * @param hostDisplayName - The display name for the host
   * @param userId - The user ID for authorization and ownership tracking
   * @param roles - The user's roles for authorization checks
   *
   * Note: Dynatrace entities do not have organization_id or created_by/updated_by yet,
   * so ownership tracking is not applied. Full ownership assignment will be enabled when
   * Phase 4 adds the ownership columns.
   */
  async createHostMetricQueries(
    dynatraceConfigId: string,
    systemUnderTestId: string,
    testEnvironment: string,
    workload: string,
    hostId: string,
    hostDisplayName: string,
    userId: string,
    roles: string[]
  ): Promise<void> {
    this.logger.debug(`createHostMetricQueries: dynatraceConfigId=${dynatraceConfigId}, hostId=${hostId}, userId=${userId}`);

    const parentOrgId = await this.requireDynatraceMutationCapability(
      dynatraceConfigId,
      userId,
      roles,
      'create',
    );

    // Each host gets its own dashboard label (Dashboard: Dynatrace host metrics {hostName})
    const dashboardLabel = hostDashboardLabel(hostDisplayName);

    // Generate deterministic UUID for the application dashboard
    // Each host gets its own dashboard
    const applicationDashboardId = this.repository.generateDynatraceDashboardUuid(
      systemUnderTestId,
      testEnvironment,
      dashboardLabel,
      workload
    );

    this.logger.log(`Creating ${HOST_METRICS.length} metric queries for host ${hostDisplayName} (${hostId})`, {
      dynatraceConfigId,
      systemUnderTestId,
      testEnvironment,
      workload,
      dashboardLabel,
      applicationDashboardId,
    });

    // Ensure artificial dashboard exists before creating queries
    try {
      await this.repository.ensureArtificialDashboardExists(
        systemUnderTestId,
        testEnvironment,
        workload,
        dashboardLabel,
        applicationDashboardId,
        parentOrgId!
      );
      this.logger.log(`Ensured artificial dashboard exists for ${dashboardLabel}`);
    } catch (error) {
      const errorMessage = error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error';
      this.logger.error(`Failed to ensure artificial dashboard exists: ${errorMessage}`);
      throw error;
    }

    // Create all metric queries with the same dashboard ID
    // Panel title is the metric name (CPU Usage, Memory Usage, etc.)
    const results = [];
    for (const metric of HOST_METRICS) {
      try {
        this.logger.log(`Creating query for metric: ${metric.name} on host ${hostDisplayName}`);
        const result = await this.createQuery({
          dynatraceConfigId,
          systemUnderTestId,
          testEnvironment,
          workload,
          dashboardLabel,
          applicationDashboardId,
          panelTitle: metric.name,  // Metric name as panel title (CPU Usage, etc.)
          query: hostMetricSelector(metric, hostId),
          metricUnit: metric.unit,
          metricName: metric.name,  // Explicit metric name (CPU Usage, etc.)
        }, userId, roles);
        this.logger.log(`Created query for ${metric.name} on ${hostDisplayName}: ${result.id}`);
        results.push(result);

        // Create ds_compare_config for this metric
        await this.repository.createDsCompareConfigForMetric(
          systemUnderTestId,
          testEnvironment,
          workload,
          applicationDashboardId,
          result.panelId,
          metric.name,
          metric.metric,
        );
        this.logger.log(`Created ds_compare_config for ${metric.name}`);
      } catch (error) {
        const errorMessage = error && typeof error === 'object' && 'message' in error ? (error as Error).message : 'Unknown error';
        this.logger.error(`Failed to create query for ${metric.name}: ${errorMessage}`);
        throw error; // Re-throw to let caller know
      }
    }

    this.logger.log(`Successfully created ${results.length} metric queries for host ${hostDisplayName}`);
  }

  // ---------------------------------------------------------------------------
  // Copy to another scope
  // ---------------------------------------------------------------------------

  /**
   * A Dynatrace query and an entity mapping both carry the Dynatrace connection
   * they were made against. Copying them into a system that belongs to another
   * organisation would leave rows pointing at a connection that org cannot see,
   * so both copy paths refuse it up front rather than writing half of it.
   *
   * Returns the target system's organisation id. RLS scopes the lookup, so a
   * system the caller cannot see is indistinguishable from one that is gone.
   */
  private async requireCopyTargetOrg(
    targetSystemUnderTestId: string,
    sourceOrgIds: Set<string | undefined>,
  ): Promise<string> {
    const targetOrgId = await this.repository.getSystemOrganizationId(targetSystemUnderTestId);
    if (!targetOrgId) {
      throw new NotFoundException(`System under test with ID ${targetSystemUnderTestId} not found`);
    }
    for (const orgId of sourceOrgIds) {
      if (orgId && orgId !== targetOrgId) {
        throw new BadRequestException(
          'The Dynatrace connection behind these items belongs to a different organization than the target system',
        );
      }
    }
    return targetOrgId;
  }

  /**
   * Copy Dynatrace queries into another system / environment / workload.
   *
   * The target gets its own artificial dashboard: `applicationDashboardId` is
   * re-derived from the target scope, never carried over, or the copied queries
   * would write their metrics onto the source's dashboard.
   *
   * Conflict key is `dashboardLabel` + `panelTitle` — the pair a user sees in the
   * Queries tab.
   */
  async copyQueries(dto: CopyDynatraceDto, userId: string, roles: string[]): Promise<CopyResult> {
    let sourceQueries = await this.repository.findQueryBySystemAndEnvironment(
      dto.sourceSystemUnderTestId,
      dto.sourceTestEnvironment,
      dto.sourceWorkload,
    );
    if (dto.ids && dto.ids.length > 0) {
      const idSet = new Set(dto.ids);
      sourceQueries = sourceQueries.filter((q) => idSet.has(q.id));
    }

    const total = sourceQueries.length;
    if (total === 0) return { copied: 0, skipped: 0, total: 0 };

    await this.requireCopyTargetOrg(
      dto.targetSystemUnderTestId,
      new Set(sourceQueries.map((q) => q.organizationId)),
    );

    const existing = await this.repository.findQueryBySystemAndEnvironment(
      dto.targetSystemUnderTestId,
      dto.targetTestEnvironment,
      dto.targetWorkload,
    );
    const existingByKey = new Map(existing.map((q) => [`${q.dashboardLabel}\u0000${q.panelTitle}`, q]));

    let copied = 0;
    let skipped = 0;

    for (const source of sourceQueries) {
      const conflict = existingByKey.get(`${source.dashboardLabel}\u0000${source.panelTitle}`);
      if (conflict && dto.conflictStrategy === 'skip') {
        skipped++;
        continue;
      }

      const payload = {
        query: source.query,
        matchMetricPattern: source.matchMetricPattern,
        omitGroupByVariableFromMetricName: source.omitGroupByVariableFromMetricName,
        templateVariables: source.templateVariables,
        metricUnit: source.metricUnit,
        metricName: source.metricName,
        enabled: source.enabled,
      };

      if (conflict) {
        await this.updateQuery(conflict.id, payload, userId, roles);
        copied++;
        continue;
      }

      await this.createQuery(
        {
          ...payload,
          dynatraceConfigId: source.dynatraceConfigId,
          systemUnderTestId: dto.targetSystemUnderTestId,
          testEnvironment: dto.targetTestEnvironment,
          workload: dto.targetWorkload,
          dashboardLabel: source.dashboardLabel,
          applicationDashboardId: this.repository.generateDynatraceDashboardUuid(
            dto.targetSystemUnderTestId,
            dto.targetTestEnvironment,
            source.dashboardLabel,
            dto.targetWorkload,
          ),
          panelTitle: source.panelTitle,
        },
        userId,
        roles,
      );
      copied++;
    }

    this.logger.log(`Copied ${copied} Dynatrace queries, skipped ${skipped} of ${total} total`);
    return { copied, skipped, total };
  }

  /**
   * Copy Dynatrace entity mappings into another system / environment / workload.
   *
   * A HOST mapping is not useful on its own — the eight metric queries created
   * beside it are what actually collect anything — so a copied HOST gets them
   * too, exactly as adding the host by hand would. That is skipped when the
   * target dashboard already holds queries, so a repeated copy does not
   * duplicate them.
   *
   * Each mapping keeps its own `level`: a system-level mapping stays
   * system-level in the target (no environment, no workload).
   */
  async copyEntityMappings(dto: CopyDynatraceDto, userId: string, roles: string[]): Promise<CopyResult> {
    // Read the source within the caller's organizations: a source the caller cannot
    // see copies nothing (and no counts about it come back).
    let sourceMappings = await this.repository.getEntityMappings(
      await withOrgFilter(userId, roles, this.authzService),
      dto.sourceSystemUnderTestId,
      dto.sourceTestEnvironment,
      dto.sourceWorkload,
    );
    if (dto.ids && dto.ids.length > 0) {
      const idSet = new Set(dto.ids);
      sourceMappings = sourceMappings.filter((m) => idSet.has(m.id));
    }

    const total = sourceMappings.length;
    if (total === 0) return { copied: 0, skipped: 0, total: 0 };

    await this.requireCopyTargetOrg(
      dto.targetSystemUnderTestId,
      new Set(sourceMappings.map((m) => m.organizationId)),
    );

    const existing = await this.repository.getEntityMappings(
      null,
      dto.targetSystemUnderTestId,
      dto.targetTestEnvironment,
      dto.targetWorkload,
    );

    let copied = 0;
    let skipped = 0;

    for (const source of sourceMappings) {
      // The unique index is (system, environment, workload, entity) with NULLs
      // collapsed to '', so the conflict key has to be scoped the same way.
      const testEnvironment = source.level === 'sut' ? undefined : dto.targetTestEnvironment;
      const workload =
        source.level === 'sut' || source.level === 'sut_testenv' ? undefined : dto.targetWorkload;

      const conflict = existing.find(
        (m) =>
          m.entityId === source.entityId &&
          (m.testEnvironment ?? undefined) === testEnvironment &&
          (m.workload ?? undefined) === workload,
      );
      if (conflict) {
        skipped++;
        continue;
      }

      await this.createEntityMapping(
        {
          dynatraceConfigId: source.dynatraceConfigId,
          systemUnderTestId: dto.targetSystemUnderTestId,
          testEnvironment,
          workload,
          entityId: source.entityId,
          entityDisplayName: source.entityDisplayName,
          entityType: source.entityType,
          level: source.level as CreateEntityMappingDto['level'],
          labels: source.labels ?? [],
        },
        userId,
        roles,
      );
      copied++;

      if (source.entityType === 'HOST' && testEnvironment && workload) {
        const applicationDashboardId = this.repository.generateDynatraceDashboardUuid(
          dto.targetSystemUnderTestId,
          testEnvironment,
          hostDashboardLabel(source.entityDisplayName),
          workload,
        );
        if ((await this.repository.countQueriesForDashboard(applicationDashboardId)) === 0) {
          await this.createHostMetricQueries(
            source.dynatraceConfigId,
            dto.targetSystemUnderTestId,
            testEnvironment,
            workload,
            source.entityId,
            source.entityDisplayName,
            userId,
            roles,
          );
        }
      }
    }

    this.logger.log(`Copied ${copied} Dynatrace entity mappings, skipped ${skipped} of ${total} total`);
    return { copied, skipped, total };
  }
}
