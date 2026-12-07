import { Injectable, Logger, NotFoundException, BadRequestException, ForbiddenException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import {
  Organization,
  Profile,
  ProfileGrafanaDashboard,
  ProfileBenchmark,
  GrafanaInstance,
  GrafanaDashboard,
  GenericDeepLink,
  ProvisionedTemplateDsCompareConfig,
} from '../../entities';
import { withRequestEm, withRequestQuery } from '../../common/db/request-em';
import { OwnedResource } from '@perfana/shared/entities';
import {
  PERF_TEST_PROFILE_SOURCE,
  PERF_TEST_DASHBOARD_UID_PATTERN_DEFAULT,
  PERF_TEST_PROFILE_PANELS,
  DYNATRACE_HOSTS_PROFILE_SOURCE,
  DYNATRACE_HOST_DASHBOARD_UID_PATTERN_DEFAULT,
  DYNATRACE_HOST_PROFILE_PANELS,
  SPLUNK_PROFILE_SOURCE,
  SPLUNK_DASHBOARD_UID_PATTERN_DEFAULT,
  LOKI_PROFILE_SOURCE,
  LOKI_DASHBOARD_UID_PATTERN_DEFAULT,
  ELASTICSEARCH_PROFILE_SOURCE,
  ELASTICSEARCH_DASHBOARD_UID_PATTERN_DEFAULT,
  PROVISIONED_SLO_AUTO_DISABLED_KEY,
  dynatraceHostPanelTitle,
} from '@perfana/shared/constants';
import { validateRegexPattern, isDuplicateSloTargetError, DUPLICATE_TARGET_MESSAGE } from '@perfana/shared/utils';
import { CreateProfileDto, UpdateProfileDto } from './dto/profile.dto';
import { CreateProfileDashboardDto, UpdateProfileDashboardDto } from './dto/profile-dashboard.dto';
import { CreateProfileBenchmarkDto, UpdateProfileBenchmarkDto, ProfileBenchmarkResponse, PATTERN_PROFILE_BENCHMARK_SOURCES } from './dto/profile-benchmark.dto';
import { AuthorizationService } from '../../common/services/authorization.service';
import { AuditService } from '../audit/audit.service';
import { deleteOwnedProvisionedRules, profileRuleIdsOf } from './provisioned-grouping-rules';

/**
 * Profile benchmark sources whose panels are user-authored per workload (Splunk, Loki, Elasticsearch): keyed on the
 * panel TITLE, with each workload's panel id read from its query table by grafana-sync.
 * `table` is a constant interpolated into SQL below, never user input.
 */
const TITLE_KEYED_SOURCES: Record<string, { name: string; table: string; defaultPattern: string }> = {
  [SPLUNK_PROFILE_SOURCE]: { name: 'Splunk', table: 'splunk_queries', defaultPattern: SPLUNK_DASHBOARD_UID_PATTERN_DEFAULT },
  [LOKI_PROFILE_SOURCE]: { name: 'Loki', table: 'loki_queries', defaultPattern: LOKI_DASHBOARD_UID_PATTERN_DEFAULT },
  [ELASTICSEARCH_PROFILE_SOURCE]: { name: 'Elasticsearch', table: 'elasticsearch_queries', defaultPattern: ELASTICSEARCH_DASHBOARD_UID_PATTERN_DEFAULT },
};
const isTitleKeyed = (source: string | null | undefined): boolean => !!source && source in TITLE_KEYED_SOURCES;

export interface ProfileResponse {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  readOnly?: boolean;
  dashboardCount: number;
  sloCount: number;
  deepLinksCount: number;
  /**
   * ADAPT (compare-config) templates of this profile, provisioned ones included. Deleting the profile
   * deletes them too (`profile_id` ON DELETE CASCADE), which is what the delete confirmation names.
   */
  adaptTemplateCount: number;
  createdAt: string;
  updatedAt: string;
}

interface DashboardVariable {
  name: string;
  values: string[];
}

export interface ProfileDashboardResponse {
  id: string;
  profile: string;
  dashboardName: string;
  dashboardUid: string;
  grafanaLabel: string;
  tags?: string[];
  createSeparateDashboardForVariable?: string;
  setHardcodedValueForVariables?: DashboardVariable[];
  matchRegexForVariables?: Record<string, string>;
  readOnly?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Strip CR/LF from a caller-supplied id before it reaches a log line (Express percent-decodes path segments). */
export const forLog = (value: string): string => value.replace(/[\r\n]/g, '');

/**
 * Service responsible for managing profiles and their associated dashboards and benchmarks.
 *
 * Authorization — there is no RLS backstop on a default deploy (`DB_ENABLE_RLS_ROLE` is off),
 * so this service is the tenant boundary:
 * - Every by-id method takes `accessibleOrgIds`, resolved once per request at the controller
 *   via `withOrgFilter` (`null` = global admin). It is REQUIRED on purpose: an optional one
 *   silently restores the cross-tenant behaviour when a caller forgets it.
 * - A profile outside those organizations answers exactly like a missing one — 404, or `null`
 *   from `findOne` — because a 403 would confirm the id exists in another tenant.
 * - Writes (the profile, its dashboards, its benchmarks) need org-admin in the PROFILE'S OWN
 *   organization, not in any organization. Global admins bypass.
 * - Child rows are always read through their scoped parent (`profile` name for dashboards,
 *   `profile_id` for benchmarks), so a child id from another profile is a 404 too.
 */
@Injectable()
export class ProfilesService {
  private readonly logger = new Logger(ProfilesService.name);

  constructor(
    @InjectRepository(Profile)
    private profileRepo: Repository<Profile>,
    @InjectRepository(ProfileGrafanaDashboard)
    private profileDashboardRepo: Repository<ProfileGrafanaDashboard>,
    @InjectRepository(ProfileBenchmark)
    private profileBenchmarkRepo: Repository<ProfileBenchmark>,
    @InjectRepository(GrafanaInstance)
    private grafanaInstanceRepo: Repository<GrafanaInstance>,
    @InjectRepository(GrafanaDashboard)
    private grafanaDashboardRepo: Repository<GrafanaDashboard>,
    @InjectRepository(GenericDeepLink)
    private genericDeepLinkRepo: Repository<GenericDeepLink>,
    private readonly authzService: AuthorizationService,
    private readonly auditService: AuditService,
    @InjectRepository(ProvisionedTemplateDsCompareConfig)
    private compareTemplateRepo: Repository<ProvisionedTemplateDsCompareConfig>,
    @InjectRepository(Organization)
    private organizationRepo: Repository<Organization>,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Load a profile the caller may see, or `null` when it does not exist OR belongs to an
   * organization outside `accessibleOrgIds`. The two are indistinguishable to the caller on
   * purpose; only the server log tells them apart.
   */
  private async findScopedProfile(
    id: string,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<Profile | null> {
    const profile = await withRequestEm(this.profileRepo).findOne({ where: { id } });
    if (!profile) {
      return null;
    }
    if (accessibleOrgIds !== null && !accessibleOrgIds.includes(profile.organizationId)) {
      this.logger.warn(`Cross-tenant access refused for profile ${forLog(id)} (user ${forLog(userId)})`);
      return null;
    }
    return profile;
  }

  /** {@link findScopedProfile}, answering 404 for a missing or out-of-scope profile. */
  private async requireScopedProfile(
    id: string,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<Profile> {
    const profile = await this.findScopedProfile(id, userId, accessibleOrgIds);
    if (!profile) {
      throw new NotFoundException(`Profile ${forLog(id)} not found`);
    }
    return profile;
  }

  /**
   * Require org-admin in `organizationId` — the organization of the profile being written —
   * unless the caller is a global admin (`accessibleOrgIds === null`).
   *
   * `isOrganizationAdmin` reads `organization_members` only, like the
   * `isOrgAdminInAnyOrganization` check it replaced, so an `api-key:` principal without a
   * membership row is refused here exactly as it was before; one carrying a global-admin
   * role still bypasses through `withOrgFilter`.
   */
  private async requireOrgAdmin(
    userId: string,
    organizationId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<void> {
    if (accessibleOrgIds === null) {
      return;
    }
    const isOrgAdmin = await this.authzService.isOrganizationAdmin(userId, organizationId);
    if (!isOrgAdmin) {
      throw new ForbiddenException('Organization admin privileges required to manage profiles');
    }
  }

  /**
   * A profile dashboard under a profile the caller may see, for the dashboard's series grouping
   * rules (`ProfileSeriesGroupingService`). A missing or out-of-scope profile, and a dashboard of
   * another profile, are both 404. With `write`, org-admin in the profile's organization is
   * required too, checked after the scoping so a 403 only reaches someone who can see the profile.
   */
  async requireProfileDashboard(
    profileId: string,
    dashboardId: string,
    userId: string,
    accessibleOrgIds: string[] | null,
    write: boolean,
  ): Promise<{ profile: Profile; dashboard: ProfileGrafanaDashboard }> {
    const profile = await this.requireScopedProfile(profileId, userId, accessibleOrgIds);
    if (write) await this.requireOrgAdmin(userId, profile.organizationId, accessibleOrgIds);
    const dashboard = await withRequestEm(this.profileDashboardRepo).findOne({
      where: { id: dashboardId, profile: profile.name },
    });
    if (!dashboard) {
      throw new NotFoundException(`Dashboard ${forLog(dashboardId)} not found for profile ${profile.name}`);
    }
    return { profile, dashboard };
  }

  /**
   * The organization a new profile is created in. It decides which runs the profile's ADAPT
   * templates reach, so the caller should name it (`dto.organizationId`):
   *
   * - **Named.** A global admin (`accessibleOrgIds === null`) may name any organization that
   *   exists: `profiles.organization_id` has no foreign key, so a missing one would otherwise be
   *   stored as an orphan, and it answers 404. Anyone else must belong to it AND be org-admin
   *   there. The membership half is not optional: RLS does not backstop a caller-named
   *   `organization_id` on create (the insert policy's `created_by` fallback admits any row the
   *   caller writes; apps/api/CLAUDE.md). Both refusals answer the same 403, so it does not
   *   reveal whether the caller belongs to the organization or whether it exists.
   * - **Omitted.** One of the caller's own: a global admin's first accessible organization, for
   *   anyone else the first in which they are org-admin. Taking the first accessible one and
   *   checking admin there would refuse an admin of org B whose org-A membership is listed first.
   */
  private async resolveCreateOrganization(
    userId: string,
    accessibleOrgIds: string[] | null,
    requestedOrganizationId: string | undefined,
  ): Promise<string> {
    if (requestedOrganizationId !== undefined) {
      return this.resolveNamedCreateOrganization(userId, accessibleOrgIds, requestedOrganizationId);
    }
    const accessible = accessibleOrgIds ?? (await this.authzService.getAccessibleOrganizations(userId)) ?? [];
    if (accessible.length === 0) {
      throw new ForbiddenException('No accessible organization found for user');
    }
    // `getAccessibleOrganizations` has no ORDER BY and is Redis-cached, so its order is whatever
    // the membership query returned when the cache was last filled, and can change once it
    // expires. Sorted, a caller with several organizations always lands in the same one.
    const candidates = [...accessible].sort();
    if (accessibleOrgIds === null) {
      return candidates[0]!;
    }
    for (const organizationId of candidates) {
      if (await this.authzService.isOrganizationAdmin(userId, organizationId)) {
        return organizationId;
      }
    }
    throw new ForbiddenException('Organization admin privileges required to manage profiles');
  }

  /** {@link resolveCreateOrganization} for an organization the request named. */
  private async resolveNamedCreateOrganization(
    userId: string,
    accessibleOrgIds: string[] | null,
    requestedOrganizationId: string,
  ): Promise<string> {
    // `@IsUUID()` accepts upper-case hex; Postgres hands ids back lower-case, and the membership
    // list below holds them in that form.
    const organizationId = requestedOrganizationId.trim().toLowerCase();
    if (accessibleOrgIds === null) {
      const organization = await withRequestEm(this.organizationRepo).findOne({ where: { id: organizationId } });
      if (!organization) {
        throw new NotFoundException(`Organization ${forLog(organizationId)} not found`);
      }
      return organization.id;
    }
    const refused = new ForbiddenException('Organization admin privileges required in the named organization');
    if (!accessibleOrgIds.some((id) => id.toLowerCase() === organizationId)) {
      this.logger.warn(
        `Profile create in organization ${forLog(organizationId)} refused for user ${forLog(userId)}: not a member`,
      );
      throw refused;
    }
    if (!(await this.authzService.isOrganizationAdmin(userId, organizationId))) {
      this.logger.warn(
        `Profile create in organization ${forLog(organizationId)} refused for user ${forLog(userId)}: not an org-admin`,
      );
      throw refused;
    }
    return organizationId;
  }

  /**
   * Find all profiles.
   *
   * @param organizationIds - Pre-resolved by the controller. `null` = global admin
   *   without an explicit org filter (return all). Empty array = non-admin with no
   *   accessible orgs (return nothing). Non-empty array = filter `organization_id IN (...)`.
   *   The controller intersects an explicit `?organizationId=` with the caller's own
   *   organizations before it gets here, so this method does not branch on it — and must
   *   never be handed a caller-named organization unchecked.
   */
  async findAll(organizationIds: string[] | null): Promise<ProfileResponse[]> {
    try {
      this.logger.debug(`findAll: organizationIds=${organizationIds === null ? 'null (admin)' : `[${organizationIds.join(',')}]`}`);

      if (organizationIds !== null && organizationIds.length === 0) {
        return [];
      }

      const queryBuilder = withRequestEm(this.profileRepo)
        .createQueryBuilder('profile')
        .orderBy('profile.name', 'ASC');

      if (organizationIds) {
        // No null-org escape (NOT NULL since Phase 4). The sentinel keeps the SQL
        // valid for a user with zero memberships, who correctly sees nothing.
        queryBuilder.where(
          'profile.organization_id IN (:...orgIds)',
          {
            orgIds: organizationIds.length > 0
              ? organizationIds
              : ['00000000-0000-0000-0000-000000000000'],
          },
        );
      }

      const profiles = await queryBuilder.getMany();

      this.logger.debug(`Found ${profiles.length} profiles`);

      // Get dashboard counts for all profiles
      const dashboardCounts = await withRequestEm(this.profileDashboardRepo)
        .createQueryBuilder('dashboard')
        .select('dashboard.profile', 'profile')
        .addSelect('COUNT(*)', 'count')
        .groupBy('dashboard.profile')
        .getRawMany();

      // Get benchmark (SLO) counts for all profiles
      const benchmarkCounts = await withRequestEm(this.profileBenchmarkRepo)
        .createQueryBuilder('benchmark')
        .select('benchmark.profile_id', 'profile_id')
        .addSelect('COUNT(*)', 'count')
        .groupBy('benchmark.profile_id')
        .getRawMany();

      // Get deep link counts for all profiles
      const deepLinkCounts = await withRequestEm(this.genericDeepLinkRepo)
        .createQueryBuilder('deepLink')
        .select('deepLink.profile', 'profile')
        .addSelect('COUNT(*)', 'count')
        .groupBy('deepLink.profile')
        .getRawMany();

      const adaptTemplateCounts: Array<{ profile_id: string; count: string }> = await withRequestEm(this.compareTemplateRepo)
        .createQueryBuilder('template')
        .select('template.profile_id', 'profile_id')
        .addSelect('COUNT(*)', 'count')
        .where('template.profile_id IS NOT NULL AND template.system_under_test_id IS NULL')
        .groupBy('template.profile_id')
        .getRawMany();
      const adaptTemplateCountMap = new Map(adaptTemplateCounts.map((r) => [r.profile_id, parseInt(r.count, 10)]));

      // Create maps for counts
      const dashboardCountMap = new Map<string, number>();
      dashboardCounts.forEach((item) => {
        dashboardCountMap.set(item.profile, parseInt(item.count, 10));
      });

      const benchmarkCountMap = new Map<string, number>();
      benchmarkCounts.forEach((item) => {
        benchmarkCountMap.set(item.profile_id, parseInt(item.count, 10));
      });

      const deepLinkCountMap = new Map<string, number>();
      deepLinkCounts.forEach((item) => {
        deepLinkCountMap.set(item.profile, parseInt(item.count, 10));
      });

      return profiles.map(profile => ({
        id: profile.id,
        name: profile.name,
        description: profile.description,
        tags: profile.tags,
        readOnly: profile.readOnly,
        dashboardCount: dashboardCountMap.get(profile.name) || 0,
        sloCount: benchmarkCountMap.get(profile.id) || 0,
        deepLinksCount: deepLinkCountMap.get(profile.name) || 0,
        adaptTemplateCount: adaptTemplateCountMap.get(profile.id) || 0,
        createdAt: profile.createdAt.toISOString(),
        updatedAt: profile.updatedAt.toISOString(),
      }));
    } catch (error) {
      this.logger.error('Failed to fetch profiles:', error);
      throw error;
    }
  }

  /**
   * Find a single profile by ID
   *
   * @param id - The profile ID
   * @param userId - The user ID, for the refusal log
   * @param accessibleOrgIds - The caller's organizations (`null` = global admin), resolved at the controller
   * @returns `null` when the profile does not exist or is outside `accessibleOrgIds` — the
   *   controller turns both into the same 404
   */
  async findOne(id: string, userId: string, accessibleOrgIds: string[] | null): Promise<ProfileResponse | null> {
    try {
      this.logger.debug(`findOne: id=${forLog(id)}, userId=${forLog(userId)}, globalAdmin=${accessibleOrgIds === null}`);

      const profile = await this.findScopedProfile(id, userId, accessibleOrgIds);
      if (!profile) {
        return null;
      }

      // Get dashboard count for this profile
      const dashboardCount = await withRequestEm(this.profileDashboardRepo).count({
        where: { profile: profile.name },
      });

      // Get benchmark (SLO) count for this profile
      const sloCount = await withRequestEm(this.profileBenchmarkRepo).count({
        where: { profile_id: profile.id },
      });

      // Get deep link count for this profile
      const deepLinksCount = await withRequestEm(this.genericDeepLinkRepo).count({
        where: { profile: profile.name },
      });

      const adaptTemplateCount = await withRequestEm(this.compareTemplateRepo).count({
        where: { profile_id: profile.id, system_under_test_id: IsNull() },
      });

      return {
        id: profile.id,
        name: profile.name,
        description: profile.description,
        tags: profile.tags,
        readOnly: profile.readOnly,
        dashboardCount,
        sloCount,
        deepLinksCount,
        adaptTemplateCount,
        createdAt: profile.createdAt.toISOString(),
        updatedAt: profile.updatedAt.toISOString(),
      };
    } catch (error) {
      this.logger.error(`Failed to fetch profile ${forLog(id)}:`, error);
      return null;
    }
  }

  /**
   * Find all dashboards for a profile
   *
   * @param id - The profile ID
   * @param userId - The user ID, for the refusal log
   * @param accessibleOrgIds - The caller's organizations (`null` = global admin), resolved at the controller
   * @throws NotFoundException when the profile does not exist or is outside `accessibleOrgIds`
   */
  async findDashboardsByProfileId(
    id: string,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<ProfileDashboardResponse[]> {
    try {
      this.logger.debug(`findDashboardsByProfileId: id=${forLog(id)}, userId=${forLog(userId)}, globalAdmin=${accessibleOrgIds === null}`);

      // First, get the profile to get its name
      const profile = await this.requireScopedProfile(id, userId, accessibleOrgIds);

      this.logger.debug(`Fetching dashboards for profile: ${profile.name}`);

      // Get all dashboards for this profile
      const dashboards = await withRequestEm(this.profileDashboardRepo).find({
        where: { profile: profile.name },
        order: {
          dashboardName: 'ASC',
        },
      });

      this.logger.debug(`Found ${dashboards.length} dashboards for profile ${profile.name}`);

      // Get all unique Grafana labels and dashboard UIDs
      const grafanaLabels = [...new Set(dashboards.map(d => d.grafanaLabel))];
      const dashboardUids = [...new Set(dashboards.map(d => d.dashboardUid))];

      // Fetch Grafana instances for these labels
      const grafanaInstances = await withRequestEm(this.grafanaInstanceRepo).find({
        where: grafanaLabels.map(label => ({ label })),
      });

      // Create a map of label to instance ID
      const instanceIdMap = new Map<string, string>();
      grafanaInstances.forEach(instance => {
        instanceIdMap.set(instance.label, instance.id);
      });

      // Fetch actual Grafana dashboards to get tags
      // We need to match by both UID and Grafana instance ID
      // Skip query if there are no dashboard UIDs (empty IN clause causes SQL error)
      let grafanaDashboards: GrafanaDashboard[] = [];
      if (dashboardUids.length > 0) {
        grafanaDashboards = await withRequestEm(this.grafanaDashboardRepo)
          .createQueryBuilder('dashboard')
          .where('dashboard.uid IN (:...uids)', { uids: dashboardUids })
          .getMany();
      }

      // Create a map of (instanceId, uid) -> dashboard for tags lookup
      const dashboardTagsMap = new Map<string, string[]>();
      grafanaDashboards.forEach(gd => {
        const key = `${gd.grafanaInstanceId}:${gd.uid}`;
        dashboardTagsMap.set(key, gd.tags || []);
      });

      // Map dashboards to response format
      return dashboards.map(dashboard => {
        const instanceId = instanceIdMap.get(dashboard.grafanaLabel);
        const tagsKey = instanceId ? `${instanceId}:${dashboard.dashboardUid}` : '';
        const tags = tagsKey ? dashboardTagsMap.get(tagsKey) : undefined;

        return {
          id: dashboard.id,
          profile: dashboard.profile,
          dashboardName: dashboard.dashboardName,
          dashboardUid: dashboard.dashboardUid,
          grafanaLabel: dashboard.grafanaLabel,
          tags: tags || [],
          createSeparateDashboardForVariable: dashboard.createSeparateDashboardForVariable,
          setHardcodedValueForVariables: dashboard.setHardcodedValueForVariables ?? undefined,
          matchRegexForVariables: dashboard.matchRegexForVariables ?? undefined,
          readOnly: dashboard.readOnly,
          createdAt: dashboard.createdAt.toISOString(),
          updatedAt: dashboard.updatedAt.toISOString(),
        };
      });
    } catch (error) {
      this.logger.error(`Failed to fetch dashboards for profile ${forLog(id)}:`, error);
      throw error;
    }
  }

  /**
   * Create a new dashboard association for a profile
   *
   * @param profileId - The profile ID
   * @param createDto - The dashboard creation DTO
   * @param userId - The user ID for authorization
   * @param accessibleOrgIds - The caller's organizations (`null` = global admin), resolved at the controller
   *
   * The new row inherits the profile's organization and team. Requires org-admin in the
   * profile's organization; a profile outside `accessibleOrgIds` is a 404.
   */
  async createDashboard(
    profileId: string,
    createDto: CreateProfileDashboardDto,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<ProfileDashboardResponse> {
    try {
      this.logger.debug(`createDashboard: profileId=${forLog(profileId)}, userId=${forLog(userId)}, globalAdmin=${accessibleOrgIds === null}`);

      // Get the profile to retrieve its name — scoped first, so a foreign profile is a 404, not a 403
      const profile = await this.requireScopedProfile(profileId, userId, accessibleOrgIds);
      await this.requireOrgAdmin(userId, profile.organizationId, accessibleOrgIds);

      // Validate that the Grafana dashboard exists
      const grafanaInstance = await withRequestEm(this.grafanaInstanceRepo).findOne({
        where: { label: createDto.grafanaLabel },
      });

      if (!grafanaInstance) {
        throw new BadRequestException(`Grafana instance with label '${createDto.grafanaLabel}' not found`);
      }

      const grafanaDashboard = await withRequestEm(this.grafanaDashboardRepo).findOne({
        where: {
          uid: createDto.dashboardUid,
          grafanaInstanceId: grafanaInstance.id,
        },
      });

      if (!grafanaDashboard) {
        throw new BadRequestException(
          `Dashboard with UID '${createDto.dashboardUid}' not found in Grafana instance '${createDto.grafanaLabel}'`
        );
      }

      // Create the new dashboard association — inherit org/team from parent profile
      // (ProfileGrafanaDashboard.organization_id is NOT NULL).
      const dashboard = this.profileDashboardRepo.create({
        profile: profile.name,
        dashboardName: grafanaDashboard.name,
        dashboardUid: createDto.dashboardUid,
        grafanaLabel: createDto.grafanaLabel,
        createSeparateDashboardForVariable: createDto.createSeparateDashboardForVariable,
        setHardcodedValueForVariables: createDto.setHardcodedValueForVariables,
        matchRegexForVariables: createDto.matchRegexForVariables,
        readOnly: createDto.readOnly || false,
        organizationId: profile.organizationId,
        teamId: profile.teamId,
      });

      const savedDashboard = await withRequestEm(this.profileDashboardRepo).save(dashboard);

      // Phase 5a — ProfileGrafanaDashboard.organization_id is mapped via
      // camelCase property `organizationId`, so AuditService.dispatch cannot
      // read it off ref directly — pass organizationIdOverride.
      this.auditService.logCreate(savedDashboard as unknown as OwnedResource, {
        organizationIdOverride: savedDashboard.organizationId,
      });

      this.logger.debug(`Created dashboard association ${savedDashboard.id} for profile ${profile.name}`);

      return {
        id: savedDashboard.id,
        profile: savedDashboard.profile,
        dashboardName: savedDashboard.dashboardName,
        dashboardUid: savedDashboard.dashboardUid,
        grafanaLabel: savedDashboard.grafanaLabel,
        tags: grafanaDashboard.tags || [],
        createSeparateDashboardForVariable: savedDashboard.createSeparateDashboardForVariable,
        setHardcodedValueForVariables: savedDashboard.setHardcodedValueForVariables ?? undefined,
        matchRegexForVariables: savedDashboard.matchRegexForVariables ?? undefined,
        readOnly: savedDashboard.readOnly,
        createdAt: savedDashboard.createdAt.toISOString(),
        updatedAt: savedDashboard.updatedAt.toISOString(),
      };
    } catch (error) {
      this.logger.error(`Failed to create dashboard for profile ${forLog(profileId)}:`, error);
      throw error;
    }
  }

  /**
   * Update a dashboard association for a profile
   *
   * @param profileId - The profile ID
   * @param dashboardId - The dashboard ID
   * @param updateDto - The dashboard update DTO
   * @param userId - The user ID for authorization
   * @param accessibleOrgIds - The caller's organizations (`null` = global admin), resolved at the controller
   *
   * Requires org-admin in the profile's organization. The dashboard is looked up under the
   * scoped profile, so another profile's dashboard id is a 404.
   */
  async updateDashboard(
    profileId: string,
    dashboardId: string,
    updateDto: UpdateProfileDashboardDto,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<ProfileDashboardResponse> {
    try {
      this.logger.debug(`updateDashboard: profileId=${forLog(profileId)}, dashboardId=${forLog(dashboardId)}, userId=${forLog(userId)}, globalAdmin=${accessibleOrgIds === null}`);

      // Get the profile to retrieve its name — scoped first, so a foreign profile is a 404, not a 403
      const profile = await this.requireScopedProfile(profileId, userId, accessibleOrgIds);
      await this.requireOrgAdmin(userId, profile.organizationId, accessibleOrgIds);

      // Get the existing dashboard association — only one that belongs to this profile
      const dashboard = await withRequestEm(this.profileDashboardRepo).findOne({
        where: { id: dashboardId, profile: profile.name },
      });

      if (!dashboard) {
        throw new NotFoundException(
          `Dashboard ${dashboardId} not found for profile ${profile.name}`
        );
      }

      // Phase 5a — clone the pre-mutation state for the audit diff. Reuses the
      // entity prototype so AuditService.dispatch resolves auditableFields.
      const dashboardBefore = Object.assign(new ProfileGrafanaDashboard(), dashboard);

      // Validate dashboard UID and Grafana instance if they're being updated
      if (updateDto.dashboardUid || updateDto.grafanaLabel) {
        const grafanaLabel = updateDto.grafanaLabel || dashboard.grafanaLabel;
        const dashboardUid = updateDto.dashboardUid || dashboard.dashboardUid;

        const grafanaInstance = await withRequestEm(this.grafanaInstanceRepo).findOne({
          where: { label: grafanaLabel },
        });

        if (!grafanaInstance) {
          throw new BadRequestException(`Grafana instance with label '${grafanaLabel}' not found`);
        }

        const grafanaDashboard = await withRequestEm(this.grafanaDashboardRepo).findOne({
          where: {
            uid: dashboardUid,
            grafanaInstanceId: grafanaInstance.id,
          },
        });

        if (!grafanaDashboard) {
          throw new BadRequestException(
            `Dashboard with UID '${dashboardUid}' not found in Grafana instance '${grafanaLabel}'`
          );
        }

        // Update dashboard name if dashboard UID changed
        if (updateDto.dashboardUid) {
          dashboard.dashboardName = grafanaDashboard.name;
        }
      }

      // Update the dashboard properties
      // A uid is unique only within one Grafana (root CLAUDE.md #43), so a new instance label on the
      // same uid points at another template as surely as a new uid does.
      const retargeted =
        (updateDto.dashboardUid !== undefined && updateDto.dashboardUid !== dashboard.dashboardUid) ||
        (updateDto.grafanaLabel !== undefined && updateDto.grafanaLabel !== dashboard.grafanaLabel);
      if (updateDto.dashboardUid !== undefined) {
        dashboard.dashboardUid = updateDto.dashboardUid;
      }
      if (updateDto.grafanaLabel !== undefined) {
        dashboard.grafanaLabel = updateDto.grafanaLabel;
      }
      if (updateDto.createSeparateDashboardForVariable !== undefined) {
        dashboard.createSeparateDashboardForVariable = updateDto.createSeparateDashboardForVariable;
      }
      if (updateDto.setHardcodedValueForVariables !== undefined) {
        // Convert empty arrays to null for proper deletion
        // TypeORM's update() method ignores undefined values, so we use null to clear the column
        const newValue =
          Array.isArray(updateDto.setHardcodedValueForVariables) && updateDto.setHardcodedValueForVariables.length === 0
            ? null
            : updateDto.setHardcodedValueForVariables;

        this.logger.debug(
          `Updating setHardcodedValueForVariables: ${JSON.stringify(dashboard.setHardcodedValueForVariables)} -> ${JSON.stringify(newValue)}`
        );
        dashboard.setHardcodedValueForVariables = newValue as DashboardVariable[] | null;
      }
      if (updateDto.matchRegexForVariables !== undefined) {
        // Convert empty objects to null for proper deletion
        // TypeORM's update() method ignores undefined values, so we use null to clear the column
        const newValue =
          updateDto.matchRegexForVariables && typeof updateDto.matchRegexForVariables === 'object' && Object.keys(updateDto.matchRegexForVariables).length === 0
            ? null
            : updateDto.matchRegexForVariables;

        this.logger.debug(
          `Updating matchRegexForVariables: ${JSON.stringify(dashboard.matchRegexForVariables)} -> ${JSON.stringify(newValue)}`
        );
        dashboard.matchRegexForVariables = newValue as Record<string, string> | null;
      }
      if (updateDto.readOnly !== undefined) {
        dashboard.readOnly = updateDto.readOnly;
      }

      // Force TypeORM to detect changes by using update() for JSONB fields
      // save() doesn't always detect JSONB column changes properly
      const updateData = {
        dashboardUid: dashboard.dashboardUid,
        dashboardName: dashboard.dashboardName,
        grafanaLabel: dashboard.grafanaLabel,
        createSeparateDashboardForVariable: dashboard.createSeparateDashboardForVariable,
        setHardcodedValueForVariables: dashboard.setHardcodedValueForVariables,
        matchRegexForVariables: dashboard.matchRegexForVariables,
        readOnly: dashboard.readOnly,
      };

      this.logger.debug(`[Service] About to update dashboard ${dashboard.id} with data: ${JSON.stringify(updateData, null, 2)}`);

      await withRequestEm(this.profileDashboardRepo).update(dashboard.id, updateData);

      // Re-pointed at another template. The unedited copies its series grouping rules made sit on
      // the OLD template's application dashboards, which this profile dashboard no longer stands
      // for: remove them. A panel-scoped rule's panel id was picked from the old template and may
      // name an unrelated panel on the new one, so it is disabled (as a retargeted profile SLO is),
      // never provisioned blind; an all-panels rule stays valid and follows on the next matching run.
      if (retargeted) {
        const q = withRequestQuery(this.dataSource);
        const unprovisioned = await deleteOwnedProvisionedRules(
          q,
          profile.organizationId,
          await profileRuleIdsOf(q, [dashboard.id]),
        );
        const disabled = affectedCount(
          await q.query(
            `UPDATE profile_series_grouping_rules SET enabled = false, updated_by = $2, updated_at = now()
              WHERE profile_dashboard_id = $1 AND panel_id IS NOT NULL AND enabled`,
            [dashboard.id, userId],
          ),
        );
        if (unprovisioned + disabled > 0) {
          this.logger.log(
            `Re-pointed profile dashboard ${forLog(dashboardId)}: deleted ${unprovisioned} provisioned series grouping rule(s), disabled ${disabled} panel rule(s)`,
          );
        }
      }

      // Fetch the saved dashboard to return
      const savedDashboard = await withRequestEm(this.profileDashboardRepo).findOne({
        where: { id: dashboard.id },
      });

      if (!savedDashboard) {
        throw new NotFoundException(`Dashboard ${dashboardId} not found after update`);
      }

      this.auditService.logUpdate(
        dashboardBefore as unknown as OwnedResource,
        savedDashboard as unknown as OwnedResource,
        { organizationIdOverride: savedDashboard.organizationId },
      );

      this.logger.debug(`[Service] Updated dashboard association ${savedDashboard.id} for profile ${profile.name}`);
      this.logger.debug(`[Service] Dashboard after update - matchRegexForVariables: ${JSON.stringify(savedDashboard.matchRegexForVariables)}`);
      this.logger.debug(`[Service] Dashboard after update - setHardcodedValueForVariables: ${JSON.stringify(savedDashboard.setHardcodedValueForVariables)}`);

      // Fetch the Grafana dashboard for tags
      const grafanaInstance = await withRequestEm(this.grafanaInstanceRepo).findOne({
        where: { label: savedDashboard.grafanaLabel },
      });

      const grafanaDashboard = grafanaInstance
        ? await withRequestEm(this.grafanaDashboardRepo).findOne({
            where: {
              uid: savedDashboard.dashboardUid,
              grafanaInstanceId: grafanaInstance.id,
            },
          })
        : null;

      return {
        id: savedDashboard.id,
        profile: savedDashboard.profile,
        dashboardName: savedDashboard.dashboardName,
        dashboardUid: savedDashboard.dashboardUid,
        grafanaLabel: savedDashboard.grafanaLabel,
        tags: grafanaDashboard?.tags || [],
        createSeparateDashboardForVariable: savedDashboard.createSeparateDashboardForVariable,
        setHardcodedValueForVariables: savedDashboard.setHardcodedValueForVariables ?? undefined,
        matchRegexForVariables: savedDashboard.matchRegexForVariables ?? undefined,
        readOnly: savedDashboard.readOnly,
        createdAt: savedDashboard.createdAt.toISOString(),
        updatedAt: savedDashboard.updatedAt.toISOString(),
      };
    } catch (error) {
      this.logger.error(`Failed to update dashboard ${forLog(dashboardId)} for profile ${forLog(profileId)}:`, error);
      throw error;
    }
  }

  /**
   * Delete a dashboard association from a profile
   *
   * @param profileId - The profile ID
   * @param dashboardId - The dashboard ID
   * @param userId - The user ID for authorization
   * @param accessibleOrgIds - The caller's organizations (`null` = global admin), resolved at the controller
   *
   * Requires org-admin in the profile's organization. The dashboard is looked up under the
   * scoped profile, so another profile's dashboard id is a 404.
   */
  async deleteDashboard(
    profileId: string,
    dashboardId: string,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<void> {
    try {
      this.logger.debug(`deleteDashboard: profileId=${forLog(profileId)}, dashboardId=${forLog(dashboardId)}, userId=${forLog(userId)}, globalAdmin=${accessibleOrgIds === null}`);

      // Get the profile to retrieve its name — scoped first, so a foreign profile is a 404, not a 403
      const profile = await this.requireScopedProfile(profileId, userId, accessibleOrgIds);
      await this.requireOrgAdmin(userId, profile.organizationId, accessibleOrgIds);

      // Get the dashboard association — only one that belongs to this profile
      const dashboard = await withRequestEm(this.profileDashboardRepo).findOne({
        where: { id: dashboardId, profile: profile.name },
      });

      if (!dashboard) {
        throw new NotFoundException(
          `Dashboard ${dashboardId} not found for profile ${profile.name}`
        );
      }

      // Phase 5a — log DELETE before mutation so the audit row captures the
      // pre-delete state. organizationIdOverride bridges the camelCase property
      // / snake_case column gap.
      this.auditService.logDelete(dashboard as unknown as OwnedResource, {
        organizationIdOverride: dashboard.organizationId,
      });

      // Its series grouping rules go with it (ON DELETE CASCADE). Their ids are collected first, the
      // copies deleted by id after the cascade (see deleteOwnedProvisionedRules for why that order).
      const q = withRequestQuery(this.dataSource);
      const ruleIds = await profileRuleIdsOf(q, [dashboard.id]);

      // Delete the dashboard association
      await withRequestEm(this.profileDashboardRepo).remove(dashboard);

      const unprovisioned = await deleteOwnedProvisionedRules(q, profile.organizationId, ruleIds);
      if (unprovisioned > 0) {
        this.logger.log(`Deleted ${unprovisioned} series grouping rule(s) provisioned from profile dashboard ${forLog(dashboardId)}`);
      }

      this.logger.debug(`Deleted dashboard association ${forLog(dashboardId)} from profile ${profile.name}`);
    } catch (error) {
      this.logger.error(`Failed to delete dashboard ${forLog(dashboardId)} for profile ${forLog(profileId)}:`, error);
      throw error;
    }
  }

  /**
   * Find all benchmarks for a profile
   *
   * @param profileId - The profile ID
   * @param userId - The user ID, for the refusal log
   * @param accessibleOrgIds - The caller's organizations (`null` = global admin), resolved at the controller
   * @throws NotFoundException when the profile does not exist or is outside `accessibleOrgIds`
   */
  async findBenchmarksByProfileId(
    profileId: string,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<ProfileBenchmarkResponse[]> {
    try {
      this.logger.debug(`findBenchmarksByProfileId: profileId=${forLog(profileId)}, userId=${forLog(userId)}, globalAdmin=${accessibleOrgIds === null}`);

      // Get the profile to validate it exists and is in scope
      const profile = await this.requireScopedProfile(profileId, userId, accessibleOrgIds);

      this.logger.debug(`Fetching benchmarks for profile: ${profile.name}`);

      // Get all benchmarks for this profile
      const benchmarks = await withRequestEm(this.profileBenchmarkRepo).find({
        where: { profile_id: profileId },
        order: {
          createdAt: 'DESC',
        },
      });

      this.logger.debug(`Found ${benchmarks.length} benchmarks for profile ${profile.name}`);

      // Map benchmarks to response format
      return benchmarks.map(benchmark => ({
        id: benchmark.id,
        profileId: benchmark.profile_id,
        profileDashboardId: benchmark.profile_dashboard_id,
        workloadPattern: benchmark.workload_pattern,
        source: benchmark.source,
        grafanaInstance: benchmark.grafana_instance,
        dashboardUid: benchmark.dashboard_uid,
        panelId: benchmark.panel_id,
        panelTitle: benchmark.panel_title,
        panelType: benchmark.panel_type,
        panelDescription: benchmark.panel_description,
        evaluateType: benchmark.evaluate_type,
        metricUnit: benchmark.metric_unit,
        requirementOperator: benchmark.requirement_operator,
        requirementValue: benchmark.requirement_value !== null && benchmark.requirement_value !== undefined ? Number(benchmark.requirement_value) : undefined,
        excludeRampUpTime: benchmark.exclude_ramp_up_time,
        averageAll: benchmark.average_all,
        matchPattern: benchmark.match_pattern,
        validateWithDefaultIfNoData: benchmark.validate_with_default_if_no_data,
        validateWithDefaultIfNoDataValue: benchmark.validate_with_default_if_no_data_value !== null && benchmark.validate_with_default_if_no_data_value !== undefined ? Number(benchmark.validate_with_default_if_no_data_value) : undefined,
        tags: benchmark.tags,
        metadata: benchmark.metadata,
        readOnly: benchmark.read_only,
        createdAt: benchmark.createdAt.toISOString(),
        updatedAt: benchmark.updatedAt.toISOString(),
      }));
    } catch (error) {
      this.logger.error(`Failed to fetch benchmarks for profile ${forLog(profileId)}:`, error);
      throw error;
    }
  }

  /**
   * The dashboard-side columns of a profile benchmark depend on its source. A perf-test
   * (or Dynatrace hosts) benchmark has no Grafana template: it matches app dashboards by a uid regex, so
   * `profile_dashboard_id` and `grafana_instance` are NULL and `dashboard_uid` is the
   * pattern (validated here, because grafana-sync hands it straight to Postgres `~`).
   * Anything else needs a profile dashboard of this profile. Shared by create and update
   * so a benchmark switched between sources by PUT ends up in the same state a POST would.
   */
  private async resolveDashboardColumns(
    source: string,
    dto: { profileDashboardId?: string; grafanaInstance?: string; dashboardUid?: string; panelId?: number; panelTitle?: string },
    profileName: string,
  ): Promise<{
    profile_dashboard_id: string | null;
    grafana_instance: string | null;
    dashboard_uid: string | null;
  }> {
    // null, not undefined, for a cleared column: TypeORM's save() skips undefined
    // properties, so a switched row would keep its old template label / uid.
    if (source === PERF_TEST_PROFILE_SOURCE) {
      const pattern = dto.dashboardUid || PERF_TEST_DASHBOARD_UID_PATTERN_DEFAULT;
      const check = validateRegexPattern(pattern, { maxLength: 255 });
      if (!check.safe) {
        throw new BadRequestException(`dashboardUid must be a valid regex: ${check.error}`);
      }
      if (dto.panelId !== undefined && !PERF_TEST_PROFILE_PANELS.some((p) => p.id === dto.panelId)) {
        throw new BadRequestException(`panelId ${dto.panelId} is not a performance-test panel`);
      }
      return { profile_dashboard_id: null, grafana_instance: null, dashboard_uid: pattern };
    }
    // Same shape for the Dynatrace host dashboards. A host panel's real id differs per host
    // (hashed from the host's dashboard label), so `panelId` is one of the synthetic ids in
    // DYNATRACE_HOST_PROFILE_PANELS and grafana-sync resolves it by title per host.
    if (source === DYNATRACE_HOSTS_PROFILE_SOURCE) {
      const pattern = dto.dashboardUid || DYNATRACE_HOST_DASHBOARD_UID_PATTERN_DEFAULT;
      const check = validateRegexPattern(pattern, { maxLength: 255 });
      if (!check.safe) {
        throw new BadRequestException(`dashboardUid must be a valid regex: ${check.error}`);
      }
      if (dto.panelId !== undefined && !DYNATRACE_HOST_PROFILE_PANELS.some((p) => p.id === dto.panelId)) {
        throw new BadRequestException(`panelId ${dto.panelId} is not a Dynatrace host panel`);
      }
      return { profile_dashboard_id: null, grafana_instance: null, dashboard_uid: pattern };
    }
    // And for the Splunk dashboards. Splunk panels are user-authored per workload, so there is no
    // fixed panel list to check an id against: the title is the key, and grafana-sync reads each
    // workload's panel id from its splunk_queries row with that title.
    // Loki and Elasticsearch panels are the same: user-authored per workload, keyed on the title.
    if (isTitleKeyed(source)) {
      const keyed = TITLE_KEYED_SOURCES[source]!;
      const pattern = dto.dashboardUid || keyed.defaultPattern;
      const check = validateRegexPattern(pattern, { maxLength: 255 });
      if (!check.safe) {
        throw new BadRequestException(`dashboardUid must be a valid regex: ${check.error}`);
      }
      if (!dto.panelTitle?.trim()) {
        throw new BadRequestException(`panelTitle is required for a ${keyed.name} panel SLO`);
      }
      return { profile_dashboard_id: null, grafana_instance: null, dashboard_uid: pattern };
    }
    if (!dto.profileDashboardId) {
      throw new BadRequestException('profileDashboardId is required');
    }
    await this.assertProfileDashboard(dto.profileDashboardId, profileName);
    return {
      profile_dashboard_id: dto.profileDashboardId,
      grafana_instance: dto.grafanaInstance ?? null,
      dashboard_uid: dto.dashboardUid ?? null,
    };
  }

  private async assertProfileDashboard(profileDashboardId: string, profileName: string): Promise<void> {
    const profileDashboard = await withRequestEm(this.profileDashboardRepo).findOne({
      where: { id: profileDashboardId },
    });
    if (!profileDashboard) {
      throw new BadRequestException(`Profile dashboard with ID '${profileDashboardId}' not found`);
    }
    if (profileDashboard.profile !== profileName) {
      throw new BadRequestException(
        `Profile dashboard '${profileDashboardId}' does not belong to profile '${profileName}'`
      );
    }
  }

  /**
   * Create a new benchmark for a profile
   *
   * @param profileId - The profile ID
   * @param createDto - The benchmark creation DTO
   * @param userId - The user ID for authorization
   * @param accessibleOrgIds - The caller's organizations (`null` = global admin), resolved at the controller
   *
   * The new row inherits the profile's organization and team. Requires org-admin in the
   * profile's organization; a profile outside `accessibleOrgIds` is a 404.
   */
  async createBenchmark(
    profileId: string,
    createDto: CreateProfileBenchmarkDto,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<ProfileBenchmarkResponse> {
    try {
      this.logger.debug(`createBenchmark: profileId=${forLog(profileId)}, userId=${forLog(userId)}, globalAdmin=${accessibleOrgIds === null}`);

      // Get the profile — scoped first, so a foreign profile is a 404, not a 403
      const profile = await this.requireScopedProfile(profileId, userId, accessibleOrgIds);
      await this.requireOrgAdmin(userId, profile.organizationId, accessibleOrgIds);

      const source = createDto.source || 'grafana';
      const dashboardColumns = await this.resolveDashboardColumns(source, createDto, profile.name);

      // Create the new benchmark — inherit org/team from parent profile
      // (ProfileBenchmark.organization_id is NOT NULL).
      const benchmark = this.profileBenchmarkRepo.create({
        profile_id: profileId,
        workload_pattern: createDto.workloadPattern || '.*',
        source,
        profile_dashboard_id: dashboardColumns.profile_dashboard_id,
        // An insert writes NULL for undefined; only update needs the explicit null.
        grafana_instance: dashboardColumns.grafana_instance ?? undefined,
        dashboard_uid: dashboardColumns.dashboard_uid ?? undefined,
        // A Splunk panel SLO is keyed on its title; an id would name one workload's panel only.
        panel_id: isTitleKeyed(source) ? undefined : createDto.panelId,
        panel_title: isTitleKeyed(source) ? createDto.panelTitle?.trim() : createDto.panelTitle,
        panel_type: createDto.panelType,
        panel_description: createDto.panelDescription,
        evaluate_type: createDto.evaluateType,
        // A trend is % of the series mean per hour whatever the panel measures (see BenchmarkMutationService).
        metric_unit: createDto.evaluateType === 'trend' ? '%/h' : createDto.metricUnit,
        requirement_operator: createDto.requirementOperator,
        requirement_value: createDto.requirementValue,
        exclude_ramp_up_time: createDto.excludeRampUpTime ?? true,
        average_all: createDto.averageAll ?? false,
        match_pattern: createDto.matchPattern,
        validate_with_default_if_no_data: createDto.validateWithDefaultIfNoData ?? false,
        validate_with_default_if_no_data_value: createDto.validateWithDefaultIfNoDataValue,
        tags: createDto.tags || [],
        metadata: createDto.metadata || {},
        read_only: createDto.readOnly || false,
        organizationId: profile.organizationId,
        teamId: profile.teamId,
      });

      const savedBenchmark = await withRequestEm(this.profileBenchmarkRepo).save(benchmark);

      // Phase 5a — ProfileBenchmark.organization_id is mapped via camelCase
      // property `organizationId` (the snake_case columns above are the entity's
      // own property naming, not TypeORM's `name:` mapping), so dispatch
      // cannot read it off ref directly — pass organizationIdOverride.
      this.auditService.logCreate(savedBenchmark as unknown as OwnedResource, {
        organizationIdOverride: savedBenchmark.organizationId,
      });

      this.logger.debug(`Created benchmark ${savedBenchmark.id} for profile ${profile.name}`);

      return {
        id: savedBenchmark.id,
        profileId: savedBenchmark.profile_id,
        profileDashboardId: savedBenchmark.profile_dashboard_id,
        workloadPattern: savedBenchmark.workload_pattern,
        source: savedBenchmark.source,
        grafanaInstance: savedBenchmark.grafana_instance,
        dashboardUid: savedBenchmark.dashboard_uid,
        panelId: savedBenchmark.panel_id,
        panelTitle: savedBenchmark.panel_title,
        panelType: savedBenchmark.panel_type,
        panelDescription: savedBenchmark.panel_description,
        evaluateType: savedBenchmark.evaluate_type,
        metricUnit: savedBenchmark.metric_unit,
        requirementOperator: savedBenchmark.requirement_operator,
        requirementValue: savedBenchmark.requirement_value !== null && savedBenchmark.requirement_value !== undefined ? Number(savedBenchmark.requirement_value) : undefined,
        excludeRampUpTime: savedBenchmark.exclude_ramp_up_time,
        averageAll: savedBenchmark.average_all,
        matchPattern: savedBenchmark.match_pattern,
        validateWithDefaultIfNoData: savedBenchmark.validate_with_default_if_no_data,
        validateWithDefaultIfNoDataValue: savedBenchmark.validate_with_default_if_no_data_value !== null && savedBenchmark.validate_with_default_if_no_data_value !== undefined ? Number(savedBenchmark.validate_with_default_if_no_data_value) : undefined,
        tags: savedBenchmark.tags,
        metadata: savedBenchmark.metadata,
        readOnly: savedBenchmark.read_only,
        createdAt: savedBenchmark.createdAt.toISOString(),
        updatedAt: savedBenchmark.updatedAt.toISOString(),
      };
    } catch (error) {
      this.logger.error(`Failed to create benchmark for profile ${forLog(profileId)}:`, error);
      throw error;
    }
  }

  /**
   * Update a benchmark for a profile
   *
   * @param profileId - The profile ID
   * @param benchmarkId - The benchmark ID
   * @param updateDto - The benchmark update DTO
   * @param userId - The user ID for authorization
   * @param accessibleOrgIds - The caller's organizations (`null` = global admin), resolved at the controller
   *
   * Requires org-admin in the profile's organization. The benchmark is looked up under the
   * scoped profile, so another profile's benchmark id is a 404.
   */
  async updateBenchmark(
    profileId: string,
    benchmarkId: string,
    updateDto: UpdateProfileBenchmarkDto,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<ProfileBenchmarkResponse> {
    try {
      this.logger.debug(`updateBenchmark: profileId=${forLog(profileId)}, benchmarkId=${forLog(benchmarkId)}, userId=${forLog(userId)}, globalAdmin=${accessibleOrgIds === null}`);

      // Get the profile — scoped first, so a foreign profile is a 404, not a 403
      const profile = await this.requireScopedProfile(profileId, userId, accessibleOrgIds);
      await this.requireOrgAdmin(userId, profile.organizationId, accessibleOrgIds);

      // Get the existing benchmark — only one that belongs to this profile
      const benchmark = await withRequestEm(this.profileBenchmarkRepo).findOne({
        where: { id: benchmarkId, profile_id: profileId },
      });

      if (!benchmark) {
        throw new NotFoundException(
          `Benchmark ${benchmarkId} not found for profile ${profile.name}`
        );
      }

      // Phase 5a — clone the pre-mutation state for the audit diff.
      const benchmarkBefore = Object.assign(new ProfileBenchmark(), benchmark);

      // Dashboard-side columns are resolved against the effective source and the merged
      // values, so a PUT that switches source cannot leave a Grafana template on a perf-test
      // row or strip the template from a Grafana one. Only touched when one of them is sent.
      const source = updateDto.source ?? benchmark.source;
      // resolveDashboardColumns checks the synthetic host panel id, but a PUT that sends only
      // `panelId` never reaches it.
      if (
        source === DYNATRACE_HOSTS_PROFILE_SOURCE &&
        updateDto.panelId !== undefined &&
        !DYNATRACE_HOST_PROFILE_PANELS.some((p) => p.id === updateDto.panelId)
      ) {
        throw new BadRequestException(`panelId ${updateDto.panelId} is not a Dynatrace host panel`);
      }
      if (
        updateDto.source !== undefined ||
        updateDto.profileDashboardId !== undefined ||
        updateDto.grafanaInstance !== undefined ||
        updateDto.dashboardUid !== undefined
      ) {
        const merged = {
          profileDashboardId: updateDto.profileDashboardId ?? benchmark.profile_dashboard_id ?? undefined,
          grafanaInstance: updateDto.grafanaInstance ?? benchmark.grafana_instance,
          dashboardUid: updateDto.dashboardUid ?? benchmark.dashboard_uid,
          panelId: updateDto.panelId ?? benchmark.panel_id,
          panelTitle: updateDto.panelTitle ?? benchmark.panel_title,
        };
        // A stored uid regex is not a Grafana template uid and vice versa: drop it on a switch.
        if (updateDto.source !== undefined && updateDto.source !== benchmark.source) {
          merged.dashboardUid = updateDto.dashboardUid;
          merged.grafanaInstance = updateDto.grafanaInstance;
          if (PATTERN_PROFILE_BENCHMARK_SOURCES.includes(updateDto.source)) {
            merged.profileDashboardId = undefined;
          }
        }
        const cols = await this.resolveDashboardColumns(source, merged, profile.name);
        benchmark.source = source;
        benchmark.profile_dashboard_id = cols.profile_dashboard_id;
        benchmark.grafana_instance = cols.grafana_instance as unknown as undefined; // null on purpose, see resolveDashboardColumns
        benchmark.dashboard_uid = cols.dashboard_uid as unknown as undefined;
      }
      if (updateDto.workloadPattern !== undefined) {
        benchmark.workload_pattern = updateDto.workloadPattern;
      }
      if (updateDto.panelId !== undefined) {
        benchmark.panel_id = updateDto.panelId;
      }
      if (updateDto.panelTitle !== undefined) {
        benchmark.panel_title = updateDto.panelTitle;
      }
      if (updateDto.panelType !== undefined) {
        benchmark.panel_type = updateDto.panelType;
      }
      // A Splunk panel SLO is keyed on its title (see resolveDashboardColumns), which a PUT
      // sending only `panelTitle` never reaches; any id is dropped (null: save() skips undefined).
      if (isTitleKeyed(benchmark.source)) {
        const title = benchmark.panel_title?.trim();
        if (!title) {
          throw new BadRequestException(`panelTitle is required for a ${TITLE_KEYED_SOURCES[benchmark.source]!.name} panel SLO`);
        }
        benchmark.panel_title = title;
        benchmark.panel_id = null as unknown as undefined;
      }
      if (updateDto.panelDescription !== undefined) {
        benchmark.panel_description = updateDto.panelDescription;
      }
      if (updateDto.evaluateType !== undefined) {
        benchmark.evaluate_type = updateDto.evaluateType;
      }
      if (updateDto.metricUnit !== undefined) {
        benchmark.metric_unit = updateDto.metricUnit;
      }
      if (benchmark.evaluate_type === 'trend') {
        benchmark.metric_unit = '%/h';
      } else if (benchmark.metric_unit === '%/h' && updateDto.metricUnit === undefined) {
        // null, not undefined: save() skips undefined and would leave '%/h' on a scalar SLO.
        benchmark.metric_unit = null as unknown as undefined; // switched away from trend; the panel unit must be resent
      }
      if (updateDto.requirementOperator !== undefined) {
        benchmark.requirement_operator = updateDto.requirementOperator;
      }
      if (updateDto.requirementValue !== undefined) {
        benchmark.requirement_value = updateDto.requirementValue;
      }
      if (updateDto.excludeRampUpTime !== undefined) {
        benchmark.exclude_ramp_up_time = updateDto.excludeRampUpTime;
      }
      if (updateDto.averageAll !== undefined) {
        benchmark.average_all = updateDto.averageAll;
      }
      if (updateDto.matchPattern !== undefined) {
        benchmark.match_pattern = updateDto.matchPattern;
      }
      if (updateDto.validateWithDefaultIfNoData !== undefined) {
        benchmark.validate_with_default_if_no_data = updateDto.validateWithDefaultIfNoData;
      }
      if (updateDto.validateWithDefaultIfNoDataValue !== undefined) {
        benchmark.validate_with_default_if_no_data_value = updateDto.validateWithDefaultIfNoDataValue;
      }
      if (updateDto.tags !== undefined) {
        benchmark.tags = updateDto.tags;
      }
      if (updateDto.metadata !== undefined) {
        benchmark.metadata = updateDto.metadata;
      }
      if (updateDto.readOnly !== undefined) {
        benchmark.read_only = updateDto.readOnly;
      }

      this.logger.debug(`Updating benchmark ${benchmark.id} for profile ${profile.name}`);

      // Before the save: with RLS off there is no request transaction, so a 409 here must
      // leave the profile row unchanged too.
      await this.propagateToProvisioned(benchmarkBefore, benchmark);

      const savedBenchmark = await withRequestEm(this.profileBenchmarkRepo).save(benchmark);

      this.auditService.logUpdate(
        benchmarkBefore as unknown as OwnedResource,
        savedBenchmark as unknown as OwnedResource,
        { organizationIdOverride: savedBenchmark.organizationId },
      );

      this.logger.debug(`Updated benchmark ${savedBenchmark.id} for profile ${profile.name}`);

      return {
        id: savedBenchmark.id,
        profileId: savedBenchmark.profile_id,
        profileDashboardId: savedBenchmark.profile_dashboard_id,
        workloadPattern: savedBenchmark.workload_pattern,
        source: savedBenchmark.source,
        grafanaInstance: savedBenchmark.grafana_instance,
        dashboardUid: savedBenchmark.dashboard_uid,
        panelId: savedBenchmark.panel_id,
        panelTitle: savedBenchmark.panel_title,
        panelType: savedBenchmark.panel_type,
        panelDescription: savedBenchmark.panel_description,
        evaluateType: savedBenchmark.evaluate_type,
        metricUnit: savedBenchmark.metric_unit,
        requirementOperator: savedBenchmark.requirement_operator,
        requirementValue: savedBenchmark.requirement_value !== null && savedBenchmark.requirement_value !== undefined ? Number(savedBenchmark.requirement_value) : undefined,
        excludeRampUpTime: savedBenchmark.exclude_ramp_up_time,
        averageAll: savedBenchmark.average_all,
        matchPattern: savedBenchmark.match_pattern,
        validateWithDefaultIfNoData: savedBenchmark.validate_with_default_if_no_data,
        validateWithDefaultIfNoDataValue: savedBenchmark.validate_with_default_if_no_data_value !== null && savedBenchmark.validate_with_default_if_no_data_value !== undefined ? Number(savedBenchmark.validate_with_default_if_no_data_value) : undefined,
        tags: savedBenchmark.tags,
        metadata: savedBenchmark.metadata,
        readOnly: savedBenchmark.read_only,
        createdAt: savedBenchmark.createdAt.toISOString(),
        updatedAt: savedBenchmark.updatedAt.toISOString(),
      };
    } catch (error) {
      this.logger.error(`Failed to update benchmark ${forLog(benchmarkId)} for profile ${forLog(profileId)}:`, error);
      throw error;
    }
  }

  /**
   * Switch off every SLO grafana-sync provisioned from profile benchmark `id` that nobody has
   * edited since (`updated_by IS NULL`: the sweep never sets it, every API write does). A row a
   * person tweaked is theirs and is left alone. Disabled, never deleted: the rows' check results
   * are run history. The marker lets the sweep turn a row back on if the profile SLO still
   * matches its dashboard (see PROVISIONED_SLO_AUTO_DISABLED_KEY).
   *
   * Scoped to the profile's organization: provisioning matches profiles by NAME, so a profile's
   * rows can sit in another organization's runs, and an org admin's request must not write those.
   * There is no RLS backstop on a default deploy. Such rows keep the old behaviour (TODOS.md).
   */
  private async disableProvisioned(id: string, organizationId: string, reason: string): Promise<number> {
    const res = await withRequestQuery(this.dataSource).query(
      `UPDATE benchmarks
          SET enabled = false,
              metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object($2::text, $3::text),
              updated_at = now()
        WHERE generic_check_id = $1 AND organization_id = $4 AND updated_by IS NULL AND enabled`,
      [id, PROVISIONED_SLO_AUTO_DISABLED_KEY, reason, organizationId],
    );
    return affectedCount(res);
  }

  /**
   * Carry an edit of profile benchmark `before` -> `after` to the SLOs provisioned from it.
   * Same ownership rule as disableProvisioned: only rows with `updated_by IS NULL`.
   *
   * - A retarget (source, template/uid pattern, workload pattern) cannot be applied in place:
   *   which dashboards the profile SLO covers is decided by the sweep. The rows are disabled
   *   with the marker, and the next sweep re-enables and re-syncs the ones still matched.
   * - A panel change moves the rows in place. A `dynatrace-hosts` row's panel id differs per
   *   host, so it is read from that host's `dynatrace_queries` row; a host without the new
   *   panel has its row disabled.
   * - Threshold, operator, evaluate type, unit, match pattern and the other evaluation fields
   *   are written in place, in the same shape the sweep writes them.
   *
   * A move onto a panel that already carries an enabled SLO for the same series and
   * aggregation is refused by uq_benchmarks_active_metric_target; that is a 409 and rolls the
   * whole request back.
   */
  private async propagateToProvisioned(before: ProfileBenchmark, after: ProfileBenchmark): Promise<void> {
    const differs = (a: unknown, b: unknown) => String(a ?? '') !== String(b ?? '');
    const retargeted = (
      ['source', 'dashboard_uid', 'grafana_instance', 'profile_dashboard_id', 'workload_pattern'] as const
    ).some((k) => differs(before[k], after[k]));
    if (retargeted) {
      const n = await this.disableProvisioned(after.id, after.organizationId, 'profile-slo-retargeted');
      if (n > 0) this.logger.log(`Disabled ${n} provisioned SLO(s) of retargeted profile benchmark ${after.id}`);
      return;
    }
    const panelChanged = (['panel_id', 'panel_title', 'panel_type'] as const).some((k) => differs(before[k], after[k]));
    const valuesChanged = (
      [
        'requirement_operator', 'requirement_value', 'evaluate_type', 'metric_unit', 'match_pattern',
        'average_all', 'exclude_ramp_up_time', 'validate_with_default_if_no_data',
        'validate_with_default_if_no_data_value',
      ] as const
    ).some((k) => differs(before[k], after[k]));
    if (!panelChanged && !valuesChanged) return;

    const em = withRequestQuery(this.dataSource);
    try {
      const perDashboardPanel =
        after.source === DYNATRACE_HOSTS_PROFILE_SOURCE
          ? {
              table: 'dynatrace_queries',
              title: dynatraceHostPanelTitle(after.panel_id) ?? after.panel_title ?? '',
              // The '<dashboard label> - <panel>' shape the SUT edit dialog matches a Dynatrace SLO on.
              configTitle: `b.dashboard_label || ' - ' || $2::text`,
            }
          : isTitleKeyed(after.source)
            ? { table: TITLE_KEYED_SOURCES[after.source]!.table, title: after.panel_title ?? '', configTitle: '$2::text' }
            : null;
      if (panelChanged && perDashboardPanel) {
        // A host's (or a workload's Splunk) panel id differs per dashboard: read it from that
        // dashboard's query row with the new title. `table` and `configTitle` are constants above.
        const { table, title, configTitle } = perDashboardPanel;
        await em.query(
          `UPDATE benchmarks b
              SET panel_title = $2::text,
                  configuration = b.configuration
                    || jsonb_build_object('id', dq.panel_id::text, 'title', ${configTitle}),
                  updated_at = now()
             FROM ${table} dq
            WHERE b.generic_check_id = $1 AND b.organization_id = $3 AND b.updated_by IS NULL
              AND dq.application_dashboard_id = b.application_dashboard_id
              AND dq.system_under_test_id = b.system_under_test_id
              AND dq.test_environment = b.test_environment
              AND dq.workload = b.workload
              AND dq.panel_title = $2::text AND dq.enabled`,
          [after.id, title, after.organizationId],
        );
        // Dashboards without the new panel kept the old title: nothing left for them to judge.
        await em.query(
          `UPDATE benchmarks
              SET enabled = false,
                  metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object($3::text, 'profile-slo-panel-missing'),
                  updated_at = now()
            WHERE generic_check_id = $1 AND organization_id = $4 AND updated_by IS NULL AND enabled
              AND panel_title IS DISTINCT FROM $2::text`,
          [after.id, title, PROVISIONED_SLO_AUTO_DISABLED_KEY, after.organizationId],
        );
      } else if (panelChanged) {
        await em.query(
          `UPDATE benchmarks
              SET panel_title = $2::text,
                  configuration = configuration
                    || jsonb_build_object('id', $3::text, 'title', $2::text, 'type', $4::text),
                  updated_at = now()
            WHERE generic_check_id = $1 AND organization_id = $5 AND updated_by IS NULL`,
          [after.id, after.panel_title ?? null, after.panel_id?.toString() ?? null, after.panel_type ?? null, after.organizationId],
        );
      }
      if (valuesChanged) {
        const matchPattern = after.match_pattern || null;
        await em.query(
          `UPDATE benchmarks
              SET requirement_operator = $2::text, requirement_value = $3::numeric, evaluate_type = $4::text, metric_unit = $5::text,
                  match_pattern = $6::text, average_all = $7, exclude_ramp_up_time = $8,
                  validate_with_default_if_no_data = $9, validate_with_default_if_no_data_value = $10,
                  configuration = (configuration - 'matchPattern')
                    || jsonb_build_object('evaluateType', $4::text,
                         'requirement', jsonb_build_object('operator', $2::text, 'value', $3::numeric))
                    || CASE WHEN $6::text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('matchPattern', $6::text) END
                    || CASE WHEN configuration ? 'yAxesFormat' THEN jsonb_build_object('yAxesFormat', $5::text) ELSE '{}'::jsonb END,
                  updated_at = now()
            WHERE generic_check_id = $1 AND organization_id = $11 AND updated_by IS NULL`,
          [
            after.id, after.requirement_operator ?? null, after.requirement_value ?? null,
            after.evaluate_type ?? null, after.metric_unit ?? null, matchPattern,
            after.average_all ?? false, after.exclude_ramp_up_time ?? true,
            after.validate_with_default_if_no_data ?? false, after.validate_with_default_if_no_data_value ?? null,
            after.organizationId,
          ],
        );
      }
    } catch (error) {
      if (isDuplicateSloTargetError(error)) {
        throw new ConflictException(
          `This change would move an SLO provisioned from this profile onto a panel that already has one. ${DUPLICATE_TARGET_MESSAGE}`,
        );
      }
      throw error;
    }
  }

  /**
   * Delete a benchmark from a profile
   *
   * @param profileId - The profile ID
   * @param benchmarkId - The benchmark ID
   * @param userId - The user ID for authorization
   * @param accessibleOrgIds - The caller's organizations (`null` = global admin), resolved at the controller
   *
   * Requires org-admin in the profile's organization. The benchmark is looked up under the
   * scoped profile, so another profile's benchmark id is a 404.
   */
  async deleteBenchmark(
    profileId: string,
    benchmarkId: string,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<void> {
    try {
      this.logger.debug(`deleteBenchmark: profileId=${forLog(profileId)}, benchmarkId=${forLog(benchmarkId)}, userId=${forLog(userId)}, globalAdmin=${accessibleOrgIds === null}`);

      // Get the profile — scoped first, so a foreign profile is a 404, not a 403
      const profile = await this.requireScopedProfile(profileId, userId, accessibleOrgIds);
      await this.requireOrgAdmin(userId, profile.organizationId, accessibleOrgIds);

      // Get the benchmark — only one that belongs to this profile
      const benchmark = await withRequestEm(this.profileBenchmarkRepo).findOne({
        where: { id: benchmarkId, profile_id: profileId },
      });

      if (!benchmark) {
        throw new NotFoundException(
          `Benchmark ${benchmarkId} not found for profile ${profile.name}`
        );
      }

      // Phase 5a — log DELETE before mutation so the audit row captures the
      // pre-delete state.
      this.auditService.logDelete(benchmark as unknown as OwnedResource, {
        organizationIdOverride: benchmark.organizationId,
      });

      const disabled = await this.disableProvisioned(benchmark.id, benchmark.organizationId, 'profile-slo-deleted');
      if (disabled > 0) {
        this.logger.log(`Disabled ${disabled} SLO(s) provisioned from profile benchmark ${forLog(benchmarkId)}`);
      }

      // Delete the benchmark
      await withRequestEm(this.profileBenchmarkRepo).remove(benchmark);

      this.logger.debug(`Deleted benchmark ${forLog(benchmarkId)} from profile ${profile.name}`);
    } catch (error) {
      this.logger.error(`Failed to delete benchmark ${forLog(benchmarkId)} for profile ${forLog(profileId)}:`, error);
      throw error;
    }
  }

  // ─── Profile CRUD ───────────────────────────────────────────────────

  /**
   * Create a profile in the organization `dto.organizationId` names, or in one of the caller's
   * own when it names none (see `resolveCreateOrganization`). The organization is resolved, and
   * org-admin there checked, before the name lookup, so a caller who may not create learns
   * nothing about which names exist.
   */
  async createProfile(dto: CreateProfileDto, userId: string, accessibleOrgIds: string[] | null): Promise<ProfileResponse> {
    // Profile.organization_id is NOT NULL; the web app sends the organization the user is working in.
    const organizationId = await this.resolveCreateOrganization(userId, accessibleOrgIds, dto.organizationId);

    // Check uniqueness. `profiles_name_key` is install-wide, not per organization, and
    // `profile_grafana_dashboards.profile` keys on the name, so this cannot be scoped.
    const existing = await withRequestEm(this.profileRepo).findOne({ where: { name: dto.name } });
    if (existing) {
      throw new BadRequestException(`Profile with name '${dto.name}' already exists`);
    }

    const profile = this.profileRepo.create({
      name: dto.name,
      description: dto.description,
      tags: dto.tags,
      readOnly: dto.readOnly ?? false,
      createdBy: userId,
      updatedBy: userId,
      organizationId,
    });

    const saved = await withRequestEm(this.profileRepo).save(profile);

    // Phase 5a — Profile.organization_id is mapped via camelCase property
    // `organizationId`, so dispatch needs the override to org-scope the row.
    this.auditService.logCreate(saved as unknown as OwnedResource, {
      organizationIdOverride: saved.organizationId,
    });

    this.logger.log(`Profile '${saved.name}' created by ${userId}`);

    return {
      id: saved.id,
      name: saved.name,
      description: saved.description,
      tags: saved.tags,
      readOnly: saved.readOnly,
      dashboardCount: 0,
      sloCount: 0,
      deepLinksCount: 0,
      adaptTemplateCount: 0,
      createdAt: saved.createdAt.toISOString(),
      updatedAt: saved.updatedAt.toISOString(),
    };
  }

  /**
   * Update a profile. Requires org-admin in the profile's own organization; a profile outside
   * `accessibleOrgIds` is a 404. A tags edit decides which runs the profile's ADAPT templates
   * reach, so this check is what keeps another tenant from steering them.
   */
  async updateProfile(
    id: string,
    dto: UpdateProfileDto,
    userId: string,
    accessibleOrgIds: string[] | null,
  ): Promise<ProfileResponse> {
    const profile = await this.requireScopedProfile(id, userId, accessibleOrgIds);
    await this.requireOrgAdmin(userId, profile.organizationId, accessibleOrgIds);

    if (profile.readOnly) {
      throw new BadRequestException('Cannot update a read-only profile');
    }

    // If renaming, check uniqueness
    if (dto.name && dto.name !== profile.name) {
      const existing = await withRequestEm(this.profileRepo).findOne({ where: { name: dto.name } });
      if (existing) {
        throw new BadRequestException(`Profile with name '${dto.name}' already exists`);
      }
    }

    // Phase 5a — clone the pre-mutation state for the audit diff.
    const profileBefore = Object.assign(new Profile(), profile);

    if (dto.name !== undefined) profile.name = dto.name;
    if (dto.description !== undefined) profile.description = dto.description;
    if (dto.tags !== undefined) profile.tags = dto.tags;
    if (dto.readOnly !== undefined) profile.readOnly = dto.readOnly;
    profile.updatedBy = userId;

    const saved = await withRequestEm(this.profileRepo).save(profile);

    this.auditService.logUpdate(
      profileBefore as unknown as OwnedResource,
      saved as unknown as OwnedResource,
      { organizationIdOverride: saved.organizationId },
    );

    this.logger.log(`Profile '${saved.name}' updated by ${userId}`);

    // Re-fetch counts
    const full = await this.findOne(id, userId, accessibleOrgIds);
    return full!;
  }

  /**
   * Delete a profile. Requires org-admin in the profile's own organization; a profile outside
   * `accessibleOrgIds` is a 404. The delete cascades to the profile's dashboards, benchmarks
   * and ADAPT templates (`provisioned_template_ds_compare_configs.profile_id` ON DELETE CASCADE).
   */
  async deleteProfile(id: string, userId: string, accessibleOrgIds: string[] | null): Promise<void> {
    const profile = await this.requireScopedProfile(id, userId, accessibleOrgIds);
    await this.requireOrgAdmin(userId, profile.organizationId, accessibleOrgIds);

    if (profile.readOnly) {
      throw new BadRequestException('Cannot delete a read-only profile');
    }

    // Phase 5a — log DELETE before mutation so the audit row captures the
    // pre-delete state. Cascaded child rows (ProfileGrafanaDashboard,
    // ProfileBenchmark, and since migration 1823 the profile's compare-config
    // templates, provisioned ones included) are intentionally not
    // individually audited — they are implied by the Profile-DELETE row. The
    // web's delete confirmation names how many templates go with it (D14).
    this.auditService.logDelete(profile as unknown as OwnedResource, {
      organizationIdOverride: profile.organizationId,
    });

    // Profile dashboards key on the profile's NAME with no foreign key, so they outlive the profile.
    // Their series grouping rules must not: a profile created later under the same name (names are
    // install-wide, so possibly in another organization) would otherwise inherit and provision them.
    // The rules go first and their copies by id after (see deleteOwnedProvisionedRules).
    const q = withRequestQuery(this.dataSource);
    const dashboards = await withRequestEm(this.profileDashboardRepo).find({ where: { profile: profile.name }, select: { id: true } });
    let removedRules: Array<{ id: string }> = [];
    if (dashboards.length) {
      // TypeORM's postgres driver answers a DELETE ... RETURNING with [rows, rowCount].
      const res = (await q.query(
        `DELETE FROM profile_series_grouping_rules WHERE profile_dashboard_id = ANY($1::uuid[]) RETURNING id`,
        [dashboards.map((d) => d.id)],
      )) as unknown[];
      removedRules = (Array.isArray(res[0]) ? res[0] : res) as Array<{ id: string }>;
    }
    const unprovisioned = await deleteOwnedProvisionedRules(
      q,
      profile.organizationId,
      removedRules.map((r) => r.id),
    );
    if (removedRules.length + unprovisioned > 0) {
      this.logger.log(
        `Profile '${profile.name}': deleted ${removedRules.length} series grouping rule(s) and ${unprovisioned} provisioned cop(ies)`,
      );
    }

    await withRequestEm(this.profileRepo).remove(profile);
    this.logger.log(`Profile '${profile.name}' deleted by ${userId}`);
  }
}

/** Row count of a raw UPDATE: TypeORM's postgres driver returns `[rows, rowCount]` for one. */
function affectedCount(res: unknown): number {
  return Array.isArray(res) && typeof res[1] === 'number' ? res[1] : 0;
}
