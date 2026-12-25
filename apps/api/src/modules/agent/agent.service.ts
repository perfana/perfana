import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { decrypt, encrypt } from '@perfana/shared';
import { Organization, OwnedResource } from '../../entities';
import { AuthorizationService } from '../../common/services/authorization.service';
import { Capability } from '../../constants/capabilities.constants';
import { AuditService } from '../audit/audit.service';
import { TestRunsService } from '../test-runs/test-runs.service';
import { AgentConfig, AgentProvider, isAgentProvider, parseBaseUrl, resolveAgentConfig } from './agent-config';

export interface AgentSettingsView {
  organizationId: string;
  provider: AgentProvider | null;
  model: string | null;
  baseUrl: string | null;
  hasApiKey: boolean;
  /** What a chat in this organization uses right now, or why it cannot run. */
  effective: { available: true; provider: AgentProvider; model: string; source: AgentConfig['source'] } | { available: false; reason: string };
}

export interface UpdateAgentSettings {
  /** null hands the organization back to the deployment default. */
  provider: AgentProvider | null;
  model?: string | null;
  baseUrl?: string | null;
  /** A string sets it, null clears it, absent keeps the stored one. */
  apiKey?: string | null;
}

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(
    @InjectRepository(Organization) private readonly orgRepo: Repository<Organization>,
    private readonly authz: AuthorizationService,
    private readonly testRuns: TestRunsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The organization a chat runs in: the run's when it names one (after the run's own access
   * check, which answers 404 for a run outside the caller's organizations), else the caller's first.
   */
  async chatOrganization(userId: string, roles: string[], testRunId?: string): Promise<string | null> {
    if (testRunId) {
      const run = await this.testRuns.getTestRunByTestRunId(testRunId, userId, roles);
      if (!run) throw new NotFoundException('Test run not found');
      if (run.organizationId) return run.organizationId;
    }
    return (await this.authz.getAccessibleOrganizations(userId))[0] ?? null;
  }

  /** The resolved model config for an organization (null: deployment default only). */
  async configFor(organizationId: string | null): Promise<ReturnType<typeof resolveAgentConfig>> {
    return resolveAgentConfig(organizationId ? await this.loadRow(organizationId) : null);
  }

  async getSettings(organizationId: string, userId: string, roles: string[]): Promise<AgentSettingsView> {
    await this.assertOrgAdmin(organizationId, userId, roles);
    return this.view(organizationId);
  }

  async updateSettings(organizationId: string, dto: UpdateAgentSettings, userId: string, roles: string[]): Promise<AgentSettingsView> {
    await this.assertOrgAdmin(organizationId, userId, roles);
    if (dto.provider !== null && !isAgentProvider(dto.provider)) throw new BadRequestException('Unknown provider');
    if (dto.baseUrl) {
      const parsed = parseBaseUrl(dto.baseUrl);
      if (!parsed.ok) throw new BadRequestException(parsed.error);
    }
    const before = await this.orgRepo.findOne({ where: { id: organizationId } });
    if (!before) throw new NotFoundException('Organization not found');

    const patch: Partial<Organization> = {
      agent_provider: dto.provider,
      agent_model: dto.provider === null ? null : (dto.model?.trim() || null),
      agent_base_url: dto.provider === null ? null : (dto.baseUrl?.trim() || null),
    };
    if (dto.provider === null || dto.apiKey === null || dto.apiKey === '') patch.agent_api_key = null;
    else if (typeof dto.apiKey === 'string') {
      try {
        patch.agent_api_key = encrypt(dto.apiKey.trim());
      } catch {
        throw new ServiceUnavailableException('ENCRYPTION_KEY is not set on the API, so a key cannot be stored');
      }
    }
    await this.orgRepo.update({ id: organizationId }, patch);
    this.audit.logUpdate(before as unknown as OwnedResource, { ...before, ...patch, agent_api_key: undefined } as unknown as OwnedResource, {
      organizationIdOverride: organizationId,
    });
    this.logger.log(`AI agent settings of organization ${organizationId} set to ${dto.provider ?? 'deployment default'} by ${userId}`);
    return this.view(organizationId);
  }

  private async view(organizationId: string): Promise<AgentSettingsView> {
    const row = await this.loadRow(organizationId);
    const resolved = resolveAgentConfig(row);
    return {
      organizationId,
      provider: isAgentProvider(row.agent_provider) ? row.agent_provider : null,
      model: row.agent_model ?? null,
      baseUrl: row.agent_base_url ?? null,
      hasApiKey: !!row.agent_api_key,
      effective: resolved.ok
        ? { available: true, provider: resolved.config.provider, model: resolved.config.model, source: resolved.config.source }
        : { available: false, reason: resolved.reason },
    };
  }

  /** The organization's agent columns with the key decrypted (an undecryptable key reads as none). */
  private async loadRow(organizationId: string) {
    const row = await this.orgRepo
      .createQueryBuilder('o')
      .select(['o.id', 'o.agent_provider', 'o.agent_model', 'o.agent_base_url'])
      .addSelect('o.agent_api_key')
      .where('o.id = :id', { id: organizationId })
      .getOne();
    if (!row) throw new NotFoundException('Organization not found');
    let apiKey: string | null = null;
    if (row.agent_api_key) {
      try {
        apiKey = decrypt(row.agent_api_key);
      } catch {
        this.logger.error(`AI agent key of organization ${organizationId} cannot be decrypted with ENCRYPTION_KEY; treating it as unset`);
      }
    }
    return { ...row, agent_api_key: apiKey };
  }

  /** 404 for an organization outside the caller's (a 403 would confirm it exists), then the capability. */
  async assertOrgAdmin(organizationId: string, userId: string, roles: string[], notFound = 'Organization not found'): Promise<void> {
    const caps = await this.authz.getCapabilities(userId, roles, organizationId);
    if (caps.includes(Capability.AgentManage)) return;
    if (!(await this.authz.getAccessibleOrganizations(userId)).includes(organizationId)) throw new NotFoundException(notFound);
    throw new ForbiddenException('Only an organization admin can change the AI agent settings');
  }
}
