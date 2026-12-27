import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { TrendsPresetsController } from './trends-presets.controller';
import { UpdateTrendsPresetDto } from './dto/update-trends-preset.dto';

describe('TrendsPresetsController', () => {
  const service = { findAll: jest.fn(), findOne: jest.fn(), update: jest.fn(), remove: jest.fn() };
  const authz = { isGlobalAdmin: jest.fn(), getAccessibleOrganizations: jest.fn() };
  const controller = new TrendsPresetsController(service as never, authz as never);
  const ctx = { userId: 'u1', roles: [] } as never;

  beforeEach(() => {
    jest.clearAllMocks();
    authz.isGlobalAdmin.mockReturnValue(false);
    authz.getAccessibleOrganizations.mockResolvedValue(['org-1']);
  });

  it('hands every route the caller\'s organizations', async () => {
    await controller.findAll(ctx, 'run-1');
    await controller.findOne('p1', ctx);
    await controller.update('p1', { name: 'x' }, ctx);
    await controller.remove('p1', ctx);

    expect(service.findAll).toHaveBeenCalledWith('u1', ['org-1'], 'run-1', undefined);
    expect(service.findOne).toHaveBeenCalledWith('p1', 'u1', ['org-1']);
    expect(service.update).toHaveBeenCalledWith('p1', { name: 'x' }, 'u1', ['org-1']);
    expect(service.remove).toHaveBeenCalledWith('p1', 'u1', ['org-1']);
  });

  it.each([{ is_global: true }, { preset_type: 'generic' }])('refuses the agent and an API key widening a preset: %j', async (dto) => {
    for (const caller of [{ userId: 'u1', roles: [], viaAgent: true }, { userId: 'api-key:k1', roles: [] }]) {
      await expect(controller.update('p1', dto as never, caller as never)).rejects.toThrow(ForbiddenException);
    }
    expect(service.update).not.toHaveBeenCalled();
  });

  it('does not accept the test run on an update', async () => {
    const dto = plainToInstance(UpdateTrendsPresetDto, { name: 'x', created_for_test_run_id: 'run-2' });
    const errors = await validate(dto, { whitelist: true });
    expect(errors).toEqual([]);
    expect(dto).not.toHaveProperty('created_for_test_run_id');
  });
});
