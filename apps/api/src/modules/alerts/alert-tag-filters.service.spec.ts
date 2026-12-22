import { NotFoundException } from '@nestjs/common';
import { AlertTagFiltersService } from './alert-tag-filters.service';

// The webhook applies only the filters of the alerting system's organization, so a filter saved
// under another one never acts, and one planted in a foreign organization acts on its test runs.
describe('AlertTagFiltersService: the organization a filter belongs to', () => {
  const systems: Record<string, string> = { 'sut-b': 'org-b', 'sut-x': 'org-x' };
  const dto = { filterType: 'abort', alertSource: 'alertmanager', tagKey: 'severity' };

  function build(stored?: Record<string, unknown>) {
    const save = jest.fn(async (f: unknown) => f);
    const service = new AlertTagFiltersService(
      { create: (f: unknown) => f, save, findOne: async () => stored } as never,
      {
        findOne: async ({ where }: { where: { id: string } }) =>
          systems[where.id] ? { id: where.id, organization_id: systems[where.id] } : null,
      } as never,
      {
        isGlobalAdmin: (roles: string[]) => roles.includes('admin'),
        getAccessibleOrganizations: async () => ['org-a', 'org-b'],
        canAccessResource: async () => ({ allowed: true }),
      } as never,
    );
    return { service, save };
  }

  it.each([
    ["the system's, not the caller's first", { systemUnderTestId: 'sut-b' }, 'org-b'],
    ["the system's, over a named one", { systemUnderTestId: 'sut-b', organizationId: 'org-a' }, 'org-b'],
    ['the named one without a system', { organizationId: 'org-b' }, 'org-b'],
    ["the caller's first when neither is given", {}, 'org-a'],
  ])('is %s', async (_name, scope, expected) => {
    const { service } = build();
    await expect(service.create({ ...dto, ...scope }, 'user', [])).resolves.toMatchObject({ organizationId: expected });
  });

  it.each([{ organizationId: 'org-x' }, { systemUnderTestId: 'sut-x' }, { systemUnderTestId: 'gone' }])(
    'refuses %j, which the caller cannot reach', async (scope) => {
      const { service, save } = build();
      await expect(service.create({ ...dto, ...scope }, 'user', [])).rejects.toThrow(NotFoundException);
      expect(save).not.toHaveBeenCalled();
    });

  it('lets a global admin name any organization', async () => {
    await expect(build().service.create({ ...dto, organizationId: 'org-x' }, 'user', ['admin']))
      .resolves.toMatchObject({ organizationId: 'org-x' });
  });

  it('follows the system on an update, and refuses one out of reach', async () => {
    const stored = () => ({ id: 'f-1', organizationId: 'org-a' });
    await expect(build(stored()).service.update('f-1', { systemUnderTestId: 'sut-b' }, 'user', []))
      .resolves.toMatchObject({ systemUnderTestId: 'sut-b', organizationId: 'org-b' });
    const { service, save } = build(stored());
    await expect(service.update('f-1', { systemUnderTestId: 'sut-x' }, 'user', [])).rejects.toThrow(NotFoundException);
    expect(save).not.toHaveBeenCalled();
  });
});
