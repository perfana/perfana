import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { AgentSkill, OwnedResource } from '../../entities';
import { withRequestEm } from '../../common/db/request-em';
import { AuthorizationService } from '../../common/services/authorization.service';
import { withOrgFilter } from '../../common/utils/with-org-filter';
import { AuditService } from '../audit/audit.service';
import { AgentService } from './agent.service';
import { PERFORMANCE_ENGINEER_SKILL, PromptSkills } from './performance-engineer.skill';

const BUILTIN_KEY = 'performance-engineer';
const BUILTIN_NAME = 'Performance engineer';
/** Each skill's name and description is in every chat's instructions, so the list stays short. */
export const MAX_CUSTOM_SKILLS = 20;

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');
/** One form for comparing and storing: a browser textarea or a paste may bring CRLF. */
const normalize = (text: string): string => text.replace(/\r\n/g, '\n').trim();
const BUILTIN_HASH = hashOf(PERFORMANCE_ENGINEER_SKILL);

export interface CustomSkillView {
  id: string;
  name: string;
  description: string;
  content: string;
  enabled: boolean;
  updatedAt: Date;
}

export interface AgentSkillsView {
  builtin: {
    name: string;
    /** What chats use now: the organization's version, or Perfana's. */
    content: string;
    defaultContent: string;
    customized: boolean;
    /** Perfana's own text has changed since the organization saved its version. */
    defaultChanged: boolean;
  };
  skills: CustomSkillView[];
}

export interface CustomSkillInput {
  name: string;
  description: string;
  content: string;
  enabled?: boolean;
}

/** The skills of the in-app agent per organization: its version of the built-in one, and its own. */
@Injectable()
export class AgentSkillsService {
  constructor(
    @InjectRepository(AgentSkill) private readonly repo: Repository<AgentSkill>,
    private readonly agent: AgentService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  /**
   * What a chat's instructions need. No access check: the caller passes the organization
   * AgentService.chatOrganization resolved for the signed-in user.
   */
  async forPrompt(organizationId: string | null): Promise<PromptSkills> {
    if (!organizationId) return { custom: [] };
    const rows = await withRequestEm(this.repo).find({ where: { organizationId, enabled: true }, order: { name: 'ASC' } });
    return {
      base: rows.find((r) => r.builtinKey === BUILTIN_KEY)?.content,
      custom: rows.filter((r) => !r.builtinKey).map(({ id, name, description }) => ({ id, name, description })),
    };
  }

  /** One enabled skill for the agent's load_skill tool, for any member of its organization. */
  async load(id: string, userId: string, roles: string[]): Promise<{ name: string; content: string }> {
    const row = await withRequestEm(this.repo).findOne({ where: { id, enabled: true, builtinKey: IsNull() } });
    const orgIds = await withOrgFilter(userId, roles, this.authz); // null: a global admin, who can chat about any run
    if (!row || (orgIds !== null && !orgIds.includes(row.organizationId))) {
      throw new NotFoundException('Skill not found');
    }
    return { name: row.name, content: row.content };
  }

  async list(organizationId: string, userId: string, roles: string[]): Promise<AgentSkillsView> {
    await this.agent.assertOrgAdmin(organizationId, userId, roles);
    const rows = await withRequestEm(this.repo).find({ where: { organizationId }, order: { name: 'ASC' } });
    const own = rows.find((r) => r.builtinKey === BUILTIN_KEY);
    return {
      builtin: {
        name: BUILTIN_NAME,
        content: own?.content ?? PERFORMANCE_ENGINEER_SKILL,
        defaultContent: PERFORMANCE_ENGINEER_SKILL,
        customized: !!own,
        defaultChanged: !!own && own.builtinHash !== BUILTIN_HASH,
      },
      skills: rows.filter((r) => !r.builtinKey).map((r) => this.view(r)),
    };
  }

  /** Saves the organization's version of the built-in skill. Perfana's own text removes that version, so later releases apply again. */
  async saveBuiltin(organizationId: string, rawContent: string, userId: string, roles: string[]): Promise<AgentSkillsView> {
    await this.agent.assertOrgAdmin(organizationId, userId, roles);
    const content = this.requireText(rawContent, 'Instructions');
    const existing = await withRequestEm(this.repo).findOne({ where: { organizationId, builtinKey: BUILTIN_KEY } });
    if (content === PERFORMANCE_ENGINEER_SKILL) {
      if (existing) {
        await withRequestEm(this.repo).delete({ id: existing.id });
        this.audit.logDelete(existing as unknown as OwnedResource, { organizationIdOverride: organizationId, resourceName: existing.name });
      }
    } else if (existing) {
      await this.update(existing, { content, builtinHash: BUILTIN_HASH }, userId);
    } else {
      await this.insert({ organizationId, name: BUILTIN_NAME, content, builtinKey: BUILTIN_KEY, builtinHash: BUILTIN_HASH }, userId);
    }
    return this.list(organizationId, userId, roles);
  }

  async create(organizationId: string, dto: CustomSkillInput, userId: string, roles: string[]): Promise<CustomSkillView> {
    await this.agent.assertOrgAdmin(organizationId, userId, roles);
    const name = this.requireText(dto.name, 'Name');
    const description = this.requireText(dto.description, 'Description');
    const content = this.requireText(dto.content, 'Instructions');
    const count = await withRequestEm(this.repo).count({ where: { organizationId, builtinKey: IsNull() } });
    if (count >= MAX_CUSTOM_SKILLS) throw new BadRequestException(`An organization can have at most ${MAX_CUSTOM_SKILLS} skills`);
    await this.assertNameFree(organizationId, name);
    return this.view(await this.insert({ organizationId, name, description, content, enabled: dto.enabled ?? true }, userId));
  }

  async updateCustom(id: string, dto: Partial<CustomSkillInput>, userId: string, roles: string[]): Promise<CustomSkillView> {
    const row = await this.loadCustom(id, userId, roles);
    const patch: Partial<AgentSkill> = {};
    // `!= null`: class-validator's IsOptional lets a null through, which means "keep" here too.
    if (dto.name != null) {
      patch.name = this.requireText(dto.name, 'Name');
      await this.assertNameFree(row.organizationId, patch.name, id);
    }
    if (dto.description != null) patch.description = this.requireText(dto.description, 'Description');
    if (dto.content != null) patch.content = this.requireText(dto.content, 'Instructions');
    if (dto.enabled != null) patch.enabled = dto.enabled;
    return this.view(await this.update(row, patch, userId));
  }

  async remove(id: string, userId: string, roles: string[]): Promise<void> {
    const row = await this.loadCustom(id, userId, roles);
    await withRequestEm(this.repo).delete({ id });
    this.audit.logDelete(row as unknown as OwnedResource, { organizationIdOverride: row.organizationId, resourceName: row.name });
  }

  private async loadCustom(id: string, userId: string, roles: string[]): Promise<AgentSkill> {
    const row = await withRequestEm(this.repo).findOne({ where: { id, builtinKey: IsNull() } });
    if (!row) throw new NotFoundException('Skill not found');
    await this.agent.assertOrgAdmin(row.organizationId, userId, roles, 'Skill not found');
    return row;
  }

  /** Probed first: a unique violation would abort the request's RLS transaction. `save` still maps the race. */
  private async assertNameFree(organizationId: string, name: string, exceptId?: string): Promise<void> {
    const rows = await withRequestEm(this.repo).find({ where: { organizationId }, select: { id: true, name: true } });
    const taken = name.toLowerCase() === BUILTIN_NAME.toLowerCase() || rows.some((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase());
    if (taken) throw new ConflictException(`A skill named "${name}" already exists in this organization`);
  }

  private async insert(values: Partial<AgentSkill>, userId: string): Promise<AgentSkill> {
    const saved = await this.save(this.repo.create({ ...values, createdBy: userId, updatedBy: userId }));
    this.audit.logCreate(saved as unknown as OwnedResource, { organizationIdOverride: saved.organizationId, resourceName: saved.name });
    return saved;
  }

  private async update(row: AgentSkill, patch: Partial<AgentSkill>, userId: string): Promise<AgentSkill> {
    const before = this.repo.create({ ...row });
    const saved = await this.save(Object.assign(row, patch, { updatedBy: userId }));
    this.audit.logUpdate(before as unknown as OwnedResource, saved as unknown as OwnedResource, {
      organizationIdOverride: saved.organizationId,
      resourceName: saved.name,
    });
    return saved;
  }

  // audit-skip: insert() and update() are the only callers, and each logs what it saved.
  private async save(row: AgentSkill): Promise<AgentSkill> {
    try {
      return await withRequestEm(this.repo).save(row);
    } catch (err) {
      if (err && typeof err === 'object' && (err as { code?: string }).code === '23505') {
        throw new ConflictException(`A skill named "${row.name}" already exists in this organization`);
      }
      throw err;
    }
  }

  private requireText(value: string, label: string): string {
    const text = normalize(value);
    if (!text) throw new BadRequestException(`${label} cannot be empty`);
    return text;
  }

  private view({ id, name, description, content, enabled, updatedAt }: AgentSkill): CustomSkillView {
    return { id, name, description, content, enabled, updatedAt };
  }
}
