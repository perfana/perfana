import { Injectable, Logger, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  AnalyzeFlamegraphDto,
  FlamegraphAnalysisResponseDto,
} from './dto/pyroscope-analysis.dto';
import { validateExternalUrl } from '../../common/security/url-validator';
import { withRequestEm } from '../../common/db/request-em';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { PyroscopeInstance } from '../../entities';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import { AuthorizationService } from '../../common/services/authorization.service';
import { pyroscopeAuthHeaders } from './pyroscope-auth';
import { compareProfiles } from './flamegraph-comparison';

/**
 * Pyroscope profile structure (flamebearer format)
 */
interface PyroscopeProfile {
  flamebearer: {
    names: string[];
    levels: number[][];
    numTicks: number;
    maxSelf: number;
  };
  metadata?: Record<string, unknown>;
}

/** The web sends a short label such as `process_cpu/cpu`; Pyroscope wants the full profile type. */
const PROFILE_TYPES: Record<string, string> = {
  'process_cpu/cpu': 'process_cpu:cpu:nanoseconds:cpu:nanoseconds',
  'memory/alloc_in_new_tlab_bytes': 'memory:alloc_in_new_tlab_bytes:bytes:space:bytes',
  'memory/alloc_in_new_tlab_objects': 'memory:alloc_in_new_tlab_objects:count:space:bytes',
  'mutex/contentions': 'mutex:contentions:count:mutex:count',
  'mutex/delay': 'mutex:delay:nanoseconds:mutex:count',
  'block/contentions': 'block:contentions:count:block:count',
  'block/delay': 'block:delay:nanoseconds:block:count',
};

const fullProfileType = (profilerLabel: string): string => PROFILE_TYPES[profilerLabel] || profilerLabel;

/** What the samples count, the third part of a profile type: `nanoseconds`, `bytes`, `count`. */
const profileUnit = (profilerLabel: string): string => fullProfileType(profilerLabel).split(':')[2] ?? '';

/**
 * Service for analyzing Pyroscope flamegraphs
 * Provides functionality to fetch profiles from Pyroscope API and perform differential analysis
 */
@Injectable()
export class PyroscopeAnalysisService {
  private readonly logger = new Logger(PyroscopeAnalysisService.name);

  constructor(
    @InjectRepository(PyroscopeInstance)
    private readonly pyroscopeInstanceRepo: Repository<PyroscopeInstance>,
    private readonly proxyResolver: ProxyResolverService,
    private readonly authzService: AuthorizationService,
  ) {}

  /**
   * Analyze flamegraphs between baseline and current test runs
   *
   * @param params - Analysis parameters including Pyroscope URL, application, time ranges
   * @returns Flamegraph analysis with function-level differences
   */
  async analyzeFlamegraphs(params: AnalyzeFlamegraphDto, userId: string, roles: string[]): Promise<FlamegraphAnalysisResponseDto> {
    const {
      pyroscopeInstanceId,
      application,
      profilerLabel,
      baselineStartTime,
      baselineEndTime,
      currentStartTime,
      currentEndTime,
    } = params;

    try {
      // Validate time ranges
      if (baselineStartTime >= baselineEndTime) {
        throw new HttpException(
          'Baseline start time must be before baseline end time',
          HttpStatus.BAD_REQUEST
        );
      }
      if (currentStartTime >= currentEndTime) {
        throw new HttpException(
          'Current start time must be before current end time',
          HttpStatus.BAD_REQUEST
        );
      }

      // Scope every instance lookup to the organizations the CALLER can access
      // (closes the cross-tenant SSRF pivot / IDOR). null = global admin.
      const orgIds = await withOrgFilter(userId, roles, this.authzService);

      let instance: PyroscopeInstance | null;
      let backendUrl: string | undefined;
      if (pyroscopeInstanceId) {
        // By id: the only lookup that cannot pick the wrong row. A URL is not unique —
        // two instances (two logins to one hosted Pyroscope) can share it within one org.
        instance = await this.findInstanceById(pyroscopeInstanceId, orgIds);
        if (!instance) {
          // 404, never 403: a 403 would confirm the id exists in another organization.
          throw new NotFoundException('Pyroscope instance not found');
        }
        backendUrl = instance.backendUrl?.trim() || instance.pyroscopeUrl;
      } else {
        // Older clients send only a URL. Kept as a fallback; ambiguity is logged.
        backendUrl = params.backendUrl?.trim();
        instance = backendUrl ? await this.findInstanceByUrl(backendUrl, orgIds) : null;
      }

      if (!backendUrl) {
        this.logger.warn('Backend URL is required for flamegraph analysis');
        return {
          ...this.emptyAnalysis(),
          error: 'Backend URL is required for flamegraph analysis. Please configure the backend API URL for this Pyroscope instance.',
        };
      }

      // Resolve the org proxy and the basic-auth credentials server-side from the matched
      // instance. Credentials only ever go to the URL of the instance they belong to.
      let dispatcher: unknown;
      let authHeaders: Record<string, string> = {};
      if (instance) {
        const agents = await this.proxyResolver.resolve(instance.organizationId, instance.useProxy);
        dispatcher = agents?.dispatcher;
        authHeaders = pyroscopeAuthHeaders(instance);
      }

      // Fetch both profiles in parallel
      this.logger.log(
        `Fetching flamegraphs for ${application} with profiler ${profilerLabel}`
      );

      const [baselineProfile, currentProfile] = await Promise.all([
        this.fetchPyroscopeFlamegraph(
          backendUrl,
          application,
          profilerLabel,
          baselineStartTime,
          baselineEndTime,
          dispatcher,
          authHeaders,
        ),
        this.fetchPyroscopeFlamegraph(
          backendUrl,
          application,
          profilerLabel,
          currentStartTime,
          currentEndTime,
          dispatcher,
          authHeaders,
        ),
      ]);

      const analysis = compareProfiles(
        {
          flamebearer: baselineProfile.flamebearer,
          samples: this.parseFlamebearerToSamples(baselineProfile),
          seconds: (baselineEndTime - baselineStartTime) / 1000,
        },
        {
          flamebearer: currentProfile.flamebearer,
          samples: this.parseFlamebearerToSamples(currentProfile),
          seconds: (currentEndTime - currentStartTime) / 1000,
        },
        profileUnit(profilerLabel),
      );

      this.logger.log(
        `Analysis complete: ${analysis.topFunctionChanges.length} function changes detected`
      );

      return analysis;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      const errorMessage =
        error && typeof error === 'object' && 'message' in error
          ? (error as Error).message
          : 'Unknown error during flamegraph analysis';

      this.logger.error('Failed to analyze flamegraphs:', errorMessage);

      // Return error in response instead of throwing
      return { ...this.emptyAnalysis(), error: errorMessage };
    }
  }

  private emptyAnalysis(): FlamegraphAnalysisResponseDto {
    return {
      summary: {
        baselineTotal: 0,
        currentTotal: 0,
        totalDelta: 0,
        totalDeltaPercent: 0,
        unit: '',
        baselinePerSecond: 0,
        currentPerSecond: 0,
        perSecondDeltaPercent: 0,
      },
      topFunctionChanges: [],
      regressions: [],
      improvements: [],
      newHotspots: [],
      improvedFunctions: [],
      tableReport: '',
    };
  }

  /**
   * Look an instance up by id within the caller's organizations.
   * `orgIds === null` is a global admin; an empty list matches nothing.
   */
  private async findInstanceById(id: string, orgIds: string[] | null): Promise<PyroscopeInstance | null> {
    if (orgIds !== null && orgIds.length === 0) return null;
    const where = orgIds === null ? { id } : { id, organizationId: In(orgIds) };
    return withRequestEm(this.pyroscopeInstanceRepo).findOne({ where });
  }

  /**
   * Legacy lookup for clients that send only a URL: match the backend URL first, else the
   * Pyroscope URL (the web client sends `backend_url || pyroscope_url`), within the caller's
   * organizations. A URL is not unique, so more than one candidate is ambiguous: the first
   * (oldest) is used, as before, and the ambiguity is logged so it can be traced.
   */
  private async findInstanceByUrl(url: string, orgIds: string[] | null): Promise<PyroscopeInstance | null> {
    if (orgIds !== null && orgIds.length === 0) return null;
    const normalized = url.replace(/\/+$/, '');
    const scope = orgIds === null ? {} : { organizationId: In(orgIds) };
    const repo = withRequestEm(this.pyroscopeInstanceRepo);
    const order = { createdAt: 'ASC' as const, id: 'ASC' as const };

    let candidates = await repo.find({ where: { ...scope, backendUrl: normalized }, order, take: 2 });
    let matchedOn = 'backend URL';
    if (candidates.length === 0) {
      candidates = await repo.find({ where: { ...scope, pyroscopeUrl: normalized }, order, take: 2 });
      matchedOn = 'Pyroscope URL';
    }
    const chosen = candidates[0] ?? null;
    if (chosen && candidates.length > 1) {
      this.logger.warn(
        `Flamegraph analysis without pyroscopeInstanceId: more than one Pyroscope instance matches ` +
        `${matchedOn} ${JSON.stringify(normalized)} in the caller's organizations ` +
        `(${candidates.map(c => c.id).join(', ')}, ...); using ${chosen.id}. ` +
        `Update the web client so it sends the instance id.`,
      );
    }
    return chosen;
  }

  /**
   * Fetch flamegraph data from Pyroscope API
   *
   * @param pyroscopeUrl - Pyroscope instance URL
   * @param application - Application name
   * @param profilerLabel - Profiler type label
   * @param from - Start time (Unix timestamp in milliseconds)
   * @param until - End time (Unix timestamp in milliseconds)
   * @returns Pyroscope profile data
   */
  private async fetchPyroscopeFlamegraph(
    pyroscopeUrl: string,
    application: string,
    profilerLabel: string,
    from: number,
    until: number,
    dispatcher?: unknown,
    authHeaders: Record<string, string> = {},
  ): Promise<PyroscopeProfile> {
    const profileType = fullProfileType(profilerLabel);

    // Build Pyroscope query: profile-type{label-matchers}
    const query = `${profileType}{service_name="${application}"}`;

    // Convert milliseconds to seconds for Pyroscope API
    const fromSeconds = Math.floor(from / 1000);
    const untilSeconds = Math.floor(until / 1000);

    // Validate URL to prevent SSRF
    const urlValidation = validateExternalUrl(pyroscopeUrl);
    if (!urlValidation.isValid) {
      throw new HttpException(
        `Invalid Pyroscope URL: ${urlValidation.error}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    // Normalize the base URL (remove trailing slash)
    const baseUrl = pyroscopeUrl.replace(/\/$/, '');

    // Build API URL
    const url = `${baseUrl}/pyroscope/render?query=${encodeURIComponent(
      query
    )}&from=${fromSeconds}&until=${untilSeconds}&format=json`;

    this.logger.debug(`Fetching profile from: ${url}`);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        ...(dispatcher ? { dispatcher } : {}),
      } as RequestInit & { dispatcher?: unknown });

      if (!response.ok) {
        const errorText = await response.text();
        throw new HttpException(
          `Pyroscope API error: ${response.status} ${response.statusText} - ${errorText}`,
          HttpStatus.BAD_GATEWAY
        );
      }

      const data = await response.json();
      return data as PyroscopeProfile;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      const errorMessage =
        error && typeof error === 'object' && 'message' in error
          ? (error as Error).message
          : 'Unknown error fetching from Pyroscope API';

      throw new HttpException(
        `Failed to fetch Pyroscope profile: ${errorMessage}`,
        HttpStatus.BAD_GATEWAY
      );
    }
  }

  /**
   * Parse Pyroscope flamebearer format to function sample counts
   *
   * @param profile - Pyroscope profile data
   * @returns Map of function names to sample counts
   */
  private parseFlamebearerToSamples(profile: PyroscopeProfile): Map<string, number> {
    const { names, levels } = profile.flamebearer;
    const samples = new Map<string, number>();

    this.logger.debug(`Parsing flamebearer: ${names.length} names, ${levels.length} levels`);

    // The first name is usually "total" which is the root aggregation node - get its index
    const totalIndex = names.indexOf('total');
    this.logger.debug(`Total function index: ${totalIndex}`);

    let totalProcessed = 0;
    let totalSkipped = 0;
    let totalWithSamples = 0;

    // Flamebearer format: levels array contains arrays of [offset, total, self, nameIndex]
    // Each entry is 4 values: offset, total samples, self samples, name index
    // We care about 'self' samples which represent CPU time in that specific function
    for (const level of levels) {
      for (let i = 0; i < level.length; i += 4) {
        // Skip offset and total for now (may be used in future enhancements)
        // const offset = level[i];
        // const total = level[i + 1];
        const self = level[i + 2];
        const nameIndex = level[i + 3]; // Name index is the 4th value

        totalProcessed++;

        // Skip the root "total" aggregation node (nameIndex equals totalIndex)
        if (nameIndex === totalIndex) {
          if (self !== undefined && self > 0) {
            totalSkipped++;
          }
          continue;
        }

        if (
          nameIndex !== undefined &&
          self !== undefined &&
          nameIndex < names.length &&
          self > 0
        ) {
          totalWithSamples++;
          const functionName = names[nameIndex];

          if (functionName) {
            const currentSamples = samples.get(functionName) || 0;
            samples.set(functionName, currentSamples + self);
          }
        }
      }
    }

    this.logger.log(
      `Parsed flamegraph: processed=${totalProcessed}, withSamples=${totalWithSamples}, ` +
      `skippedTotal=${totalSkipped}, unique functions=${samples.size}`
    );

    // Log top 5 functions for debugging
    const topFunctions = Array.from(samples.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    this.logger.log(`Top 5 functions: ${JSON.stringify(topFunctions.map(([name, count]) => [name.substring(0, 50), count]))}`);

    return samples;
  }
}
