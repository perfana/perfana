import { ForbiddenException } from '@nestjs/common';
import { ComparePresetsController } from '../modules/compare-presets/compare-presets.controller';
import { GraphPresetsController } from '../modules/graph-presets/graph-presets.controller';
import { TrendsPresetsController } from '../modules/trends-presets/trends-presets.controller';

/** Creating a preset as the agent or with an API key saves a run-only draft; no update may widen it. */
describe('widening a preset', () => {
  const authz = { isGlobalAdmin: () => false, getAccessibleOrganizations: async () => ['org-1'] };

  describe.each([
    ['graph', GraphPresetsController, [{ isGlobal: true }]],
    ['compare', ComparePresetsController, [{ is_global: true }, { preset_type: 'generic' }]],
    ['trends', TrendsPresetsController, [{ is_global: true }, { preset_type: 'generic' }]],
  ])('%s presets', (_name, Controller, widenings) => {
    const service = { update: jest.fn() };
    const controller = new (Controller as new (...args: unknown[]) => {
      update(id: string, dto: unknown, ctx: unknown): Promise<unknown>;
    })(service, authz);
    // Async, so a guard that throws before returning a promise counts as a rejection.
    const update = async (dto: unknown, ctx: object) => controller.update('p1', dto, { roles: [], ...ctx });

    beforeEach(() => service.update.mockClear());

    it('is refused to the agent and to an API key', async () => {
      for (const dto of widenings) {
        await expect(update(dto, { userId: 'u1', viaAgent: true })).rejects.toThrow(ForbiddenException);
        await expect(update(dto, { userId: 'api-key:k1' })).rejects.toThrow(ForbiddenException);
      }
      expect(service.update).not.toHaveBeenCalled();
    });

    it('is allowed to a person, and an API key may still rename', async () => {
      await update(widenings[0], { userId: 'u1' });
      await update({ name: 'x' }, { userId: 'api-key:k1' });
      expect(service.update).toHaveBeenCalledTimes(2);
    });
  });
});
