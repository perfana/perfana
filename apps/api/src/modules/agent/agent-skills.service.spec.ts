import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AgentSkill } from '../../entities';
import { AgentSkillsController } from './agent-skills.controller';
import { AgentSkillsService, MAX_CUSTOM_SKILLS } from './agent-skills.service';
import { PERFORMANCE_ENGINEER_SKILL } from './performance-engineer.skill';

const ORG = 'org-1';
const OTHER = 'org-2';

/** Rows in memory behind the few repository calls the service makes. `where` values are literals or IsNull(). */
function setup() {
  const rows: AgentSkill[] = [];
  const matches = (row: AgentSkill, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      const actual = (row as unknown as Record<string, unknown>)[k];
      return v && typeof v === 'object' ? actual == null : actual === v;
    });
  const repo = {
    create: (v: Partial<AgentSkill>) => Object.assign(new AgentSkill(), v),
    save: async (row: AgentSkill) => {
      if (!row.id) {
        row.id = `id-${rows.length + 1}`;
        row.enabled ??= true;
        rows.push(row);
      }
      return row;
    },
    find: async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where)),
    findOne: async ({ where }: { where: Record<string, unknown> }) => rows.find((r) => matches(r, where)) ?? null,
    count: async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where)).length,
    delete: async ({ id }: { id: string }) => void rows.splice(rows.findIndex((r) => r.id === id), 1),
  };
  // 'admin' administers ORG, 'member' only belongs to it, 'outsider' administers OTHER.
  const orgOf = (userId: string) => (userId === 'outsider' ? OTHER : ORG);
  const agent = {
    assertOrgAdmin: async (org: string, userId: string, _roles: string[], notFound = 'Organization not found') => {
      if (orgOf(userId) !== org) throw new NotFoundException(notFound);
      if (userId === 'member') throw new ForbiddenException();
    },
  };
  const authz = {
    isGlobalAdmin: (roles: string[]) => roles.includes('super-admin'),
    getAccessibleOrganizations: async (userId: string) => [orgOf(userId)],
  };
  const audit = { logCreate: jest.fn(), logUpdate: jest.fn(), logDelete: jest.fn() };
  const service = new AgentSkillsService(repo as never, agent as never, authz as never, audit as never);
  return { service, rows, audit };
}

const skill = { name: 'Checkout', description: 'When asked about checkout', content: 'Look at the payment gateway first.' };

describe('AgentSkillsService built-in skill', () => {
  it("serves Perfana's text until the organization saves its own, which chats then use", async () => {
    const { service } = setup();
    expect((await service.list(ORG, 'admin', [])).builtin).toMatchObject({ customized: false, content: PERFORMANCE_ENGINEER_SKILL });
    expect((await service.forPrompt(ORG)).base).toBeUndefined();

    const saved = await service.saveBuiltin(ORG, 'Our way\r\nof working', 'admin', []);
    expect(saved.builtin).toMatchObject({ customized: true, defaultChanged: false, content: 'Our way\nof working' });
    expect((await service.forPrompt(ORG)).base).toBe('Our way\nof working');
    expect((await service.forPrompt(OTHER)).base).toBeUndefined();
  });

  it("removes the organization's version when Perfana's own text is saved, also with CRLF line ends", async () => {
    const { service, rows, audit } = setup();
    await service.saveBuiltin(ORG, 'Ours', 'admin', []);
    const restored = await service.saveBuiltin(ORG, PERFORMANCE_ENGINEER_SKILL.replace(/\n/g, '\r\n'), 'admin', []);
    expect(restored.builtin.customized).toBe(false);
    expect(rows).toHaveLength(0);
    expect(audit.logDelete).toHaveBeenCalledTimes(1);
  });

  it("reports that Perfana's text changed since the save, until it is saved again", async () => {
    const { service, rows } = setup();
    await service.saveBuiltin(ORG, 'Ours', 'admin', []);
    rows[0].builtinHash = 'hash of an earlier release';
    expect((await service.list(ORG, 'admin', [])).builtin.defaultChanged).toBe(true);
    expect((await service.saveBuiltin(ORG, 'Ours, updated', 'admin', [])).builtin.defaultChanged).toBe(false);
  });
});

describe('AgentSkillsService custom skills', () => {
  it('gives chats the name and description of enabled skills only', async () => {
    const { service } = setup();
    const created = await service.create(ORG, skill, 'admin', []);
    expect((await service.forPrompt(ORG)).custom).toEqual([{ id: created.id, name: skill.name, description: skill.description }]);
    await service.updateCustom(created.id, { enabled: false }, 'admin', []);
    expect((await service.forPrompt(ORG)).custom).toEqual([]);
    await expect(service.load(created.id, 'member', [])).rejects.toThrow(NotFoundException);
  });

  it('lets a member load a skill, and a global admin, but nobody from another organization', async () => {
    const { service } = setup();
    const { id } = await service.create(ORG, skill, 'admin', []);
    await expect(service.load(id, 'member', [])).resolves.toEqual({ name: skill.name, content: skill.content });
    await expect(service.load(id, 'outsider', ['super-admin'])).resolves.toMatchObject({ name: skill.name });
    await expect(service.load(id, 'outsider', [])).rejects.toThrow(NotFoundException);
  });

  it('refuses every write to a non-admin, and answers 404 to another organization', async () => {
    const { service } = setup();
    const { id } = await service.create(ORG, skill, 'admin', []);
    await expect(service.create(ORG, { ...skill, name: 'B' }, 'member', [])).rejects.toThrow(ForbiddenException);
    await expect(service.saveBuiltin(ORG, 'x', 'member', [])).rejects.toThrow(ForbiddenException);
    await expect(service.remove(id, 'member', [])).rejects.toThrow(ForbiddenException);
    await expect(service.updateCustom(id, { content: 'x' }, 'outsider', [])).rejects.toThrow('Skill not found');
  });

  it('refuses a name already in use, whatever its case, and the built-in name', async () => {
    const { service } = setup();
    const { id } = await service.create(ORG, skill, 'admin', []);
    await expect(service.create(ORG, { ...skill, name: 'CHECKOUT' }, 'admin', [])).rejects.toThrow(ConflictException);
    await expect(service.create(ORG, { ...skill, name: 'performance Engineer' }, 'admin', [])).rejects.toThrow(ConflictException);
    await expect(service.updateCustom(id, { name: 'checkout' }, 'admin', [])).resolves.toMatchObject({ name: 'checkout' });
  });

  it('does not reach the built-in version through the custom routes', async () => {
    const { service, rows } = setup();
    await service.saveBuiltin(ORG, 'Ours', 'admin', []);
    await expect(service.remove(rows[0].id, 'admin', [])).rejects.toThrow(NotFoundException);
  });

  it('refuses blank text and more than the maximum number of skills', async () => {
    const { service } = setup();
    await expect(service.create(ORG, { ...skill, content: '  \n ' }, 'admin', [])).rejects.toThrow('Instructions cannot be empty');
    for (let i = 0; i < MAX_CUSTOM_SKILLS; i++) await service.create(ORG, { ...skill, name: `s${i}` }, 'admin', []);
    await expect(service.create(ORG, skill, 'admin', [])).rejects.toThrow('at most');
  });
});

describe('AgentSkillsController', () => {
  it('refuses the agent itself on every write', async () => {
    const skills = { saveBuiltin: jest.fn(), create: jest.fn(), updateCustom: jest.fn(), remove: jest.fn() };
    const c = new AgentSkillsController(skills as never);
    const ctx = { userId: 'admin', roles: [], viaAgent: true } as never;
    await expect(c.saveBuiltin(ctx, ORG, { content: 'x' })).rejects.toThrow(ForbiddenException);
    await expect(c.create(ctx, ORG, skill)).rejects.toThrow(ForbiddenException);
    await expect(c.update(ctx, 'id', {})).rejects.toThrow(ForbiddenException);
    await expect(c.remove(ctx, 'id')).rejects.toThrow(ForbiddenException);
    for (const fn of Object.values(skills)) expect(fn).not.toHaveBeenCalled();
  });
});
