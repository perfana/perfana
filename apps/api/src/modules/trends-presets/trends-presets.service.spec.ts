import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
/** TrendsPresetsService: audit logging, the organization boundary on every route, and update. */

import { Test, TestingModule } from '@nestjs/testing';
import { Repository } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Logger } from '@nestjs/common';
import { TrendsPresetsService } from './trends-presets.service';
import { TrendsFilterPreset } from '@perfana/shared/entities';
import { TestRun as TestRunEntity } from '../../entities';
import { AuditService } from '../audit/audit.service';

describe('TrendsPresetsService', () => {
  let service: TrendsPresetsService;
  let trendsPresetRepo: jest.Mocked<Repository<TrendsFilterPreset>>;
  let auditService: jest.Mocked<AuditService>;

  const mockUserId = 'user-trends-1';
  const mockOrgId = 'org-trends-1';

  const createMockPreset = (overrides?: Partial<TrendsFilterPreset>): TrendsFilterPreset => ({
    id: 'tp-1',
    name: 'My Trends',
    description: 'desc',
    presetType: 'generic',
    applicationDashboardId: 'ad-1',
    metricsSourceId: 'ms-1',
    panelId: 1,
    panelTitle: 'Latency',
    evaluateType: 'avg',
    source: 'grafana',
    dashboardLabel: 'Service A',
    seriesConfig: [],
    createdForTestRunId: undefined,
    isGlobal: false,
    organizationId: mockOrgId,
    teamId: undefined,
    createdBy: mockUserId,
    updatedBy: mockUserId,
    createdAt: new Date('2026-05-03T10:00:00Z'),
    updatedAt: new Date('2026-05-03T10:00:00Z'),
    ...overrides,
  } as TrendsFilterPreset);

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TrendsPresetsService,
        {
          provide: getRepositoryToken(TrendsFilterPreset),
          useValue: {
            create: jest.fn(),
            save: jest.fn(),
            findOne: jest.fn(),
            delete: jest.fn(),
            createQueryBuilder: jest.fn(),
          },
        },
        {
          provide: getRepositoryToken(TestRunEntity),
          useValue: {
            findOne: jest.fn().mockResolvedValue({
              testRunId: 'tr-mock',
              systemUnderTest: { organization_id: mockOrgId, team_id: undefined },
            }),
          },
        },
        {
          provide: AuditService,
          useValue: {
            logCreate: jest.fn(),
            logUpdate: jest.fn(),
            logDelete: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<TrendsPresetsService>(TrendsPresetsService);
    trendsPresetRepo = module.get(getRepositoryToken(TrendsFilterPreset));
    auditService = module.get(AuditService);

    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('audit logging (Phase 5a, PR12)', () => {
    it('logs CREATE with organizationIdOverride from the persisted preset', async () => {
      const created = createMockPreset({ id: 'tp-create' });
      trendsPresetRepo.create.mockReturnValue(created);
      trendsPresetRepo.save.mockResolvedValue(created);

      await service.create(
        {
          name: 'My Trends',
          preset_type: 'generic',
        } as never,
        mockUserId,
        null,
      );

      expect(auditService.logCreate).toHaveBeenCalledTimes(1);
      expect(auditService.logCreate).toHaveBeenCalledWith(
        created,
        { organizationIdOverride: mockOrgId },
      );
    });

    it('refuses a run outside the caller\'s organizations, with the not-found 400', async () => {
      await expect(
        service.create({ name: 'x', preset_type: 'generic', created_for_test_run_id: 'run-1', is_global: true } as never, mockUserId, ['other-org']),
      ).rejects.toThrow(BadRequestException);
      expect(trendsPresetRepo.save).not.toHaveBeenCalled();
    });

    it('saves an agent preset as a specific, non-global AI draft whatever the request asked', async () => {
      const created = createMockPreset({ id: 'tp-agent' });
      trendsPresetRepo.create.mockReturnValue(created);
      trendsPresetRepo.save.mockResolvedValue(created);

      await service.create(
        { name: 'x', preset_type: 'generic', created_for_test_run_id: 'run-1', is_global: true } as never,
        mockUserId,
        null,
        'agent',
      );

      expect(trendsPresetRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ presetType: 'specific', isGlobal: false, authorKind: 'agent' }),
      );
    });

    it('logs DELETE before repository.delete', async () => {
      const preset = createMockPreset({ id: 'tp-delete' });
      trendsPresetRepo.findOne.mockResolvedValue(preset);
      trendsPresetRepo.delete.mockResolvedValue({ affected: 1 } as never);

      await service.remove('tp-delete', mockUserId, null);

      expect(auditService.logDelete).toHaveBeenCalledTimes(1);
      expect(auditService.logDelete).toHaveBeenCalledWith(
        preset,
        { organizationIdOverride: mockOrgId },
      );
      expect(
        (auditService.logDelete as jest.Mock).mock.invocationCallOrder[0],
      ).toBeLessThan(
        (trendsPresetRepo.delete as jest.Mock).mock.invocationCallOrder[0],
      );
    });
  });

  /** A query builder that answers `getOne`/`getMany` with the preset and records its predicates. */
  const mockQuery = (preset: TrendsFilterPreset) => {
    const qb: Record<string, jest.Mock> = {
      getOne: jest.fn().mockResolvedValue(preset),
      getMany: jest.fn().mockResolvedValue([preset]),
    };
    for (const m of ['leftJoinAndSelect', 'leftJoin', 'where', 'andWhere', 'orderBy']) qb[m] = jest.fn().mockReturnValue(qb);
    trendsPresetRepo.createQueryBuilder.mockReturnValue(qb as never);
    return qb;
  };

  describe('organization boundary', () => {
    // Global, and the caller's own: neither may open a preset outside the caller's organizations.
    const foreign = () => createMockPreset({ isGlobal: true, organizationId: 'org-other' });

    it('answers 404 on read, update and delete of another organization\'s preset', async () => {
      mockQuery(foreign());
      trendsPresetRepo.findOne.mockImplementation(async () => foreign());

      await expect(service.findOne('tp-1', mockUserId, [mockOrgId])).rejects.toThrow(NotFoundException);
      await expect(service.update('tp-1', { name: 'x' }, mockUserId, [mockOrgId])).rejects.toThrow(NotFoundException);
      await expect(service.remove('tp-1', mockUserId, [mockOrgId])).rejects.toThrow(NotFoundException);
      expect(trendsPresetRepo.save).not.toHaveBeenCalled();
      expect(trendsPresetRepo.delete).not.toHaveBeenCalled();
    });

    it('lists only presets of the caller\'s organizations', async () => {
      const qb = mockQuery(createMockPreset());
      await service.findAll(mockUserId, [mockOrgId]);
      expect(qb.andWhere).toHaveBeenCalledWith(
        'preset.organizationId IN (:...accessibleOrgIds)', { accessibleOrgIds: [mockOrgId] },
      );
    });

    it('lists nothing, without a query, for a caller with no organization', async () => {
      await expect(service.findAll(mockUserId, [])).resolves.toEqual([]);
      expect(trendsPresetRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('lets a global admin read across organizations', async () => {
      const qb = mockQuery(foreign());
      await expect(service.findOne('tp-1', 'admin', null)).resolves.toMatchObject({ id: 'tp-1' });
      await expect(service.findAll('admin', null)).resolves.toHaveLength(1);
      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it('does not read a dashboard label through another organization\'s dashboard id', async () => {
      const dashboard = { dashboardLabel: 'Secret', organizationId: 'org-other' } as never;
      mockQuery(createMockPreset({ dashboardLabel: undefined, applicationDashboard: dashboard }));
      const preset = await service.findOne('tp-1', mockUserId, [mockOrgId]);
      expect(preset.dashboard_label).toBeUndefined();
    });
  });

  describe('update', () => {
    beforeEach(() => {
      trendsPresetRepo.save.mockImplementation(async (p) => p as TrendsFilterPreset);
    });

    it('changes only the fields sent, and logs before and after', async () => {
      trendsPresetRepo.findOne.mockResolvedValue(createMockPreset({ timeRangeUnit: 'days', timeRangeValue: 7 }));

      const result = await service.update('tp-1', { name: 'Renamed', evaluate_type: 'q95' }, mockUserId, [mockOrgId]);

      expect(result).toMatchObject({
        name: 'Renamed', evaluate_type: 'q95', description: 'desc', panel_id: 1, time_range_unit: 'days', time_range_value: 7,
      });
      expect(auditService.logUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'My Trends' }),
        expect.objectContaining({ name: 'Renamed', updatedBy: mockUserId }),
        { organizationIdOverride: mockOrgId },
      );
    });

    it('refuses someone else\'s preset with 403, global or not', async () => {
      trendsPresetRepo.findOne.mockResolvedValue(createMockPreset({ createdBy: 'someone-else', isGlobal: true }));
      await expect(service.update('tp-1', { name: 'x' }, mockUserId, [mockOrgId])).rejects.toThrow(ForbiddenException);
      expect(trendsPresetRepo.save).not.toHaveBeenCalled();
    });

    it('replaces the time range as a whole, and clears it on a null unit', async () => {
      trendsPresetRepo.findOne.mockImplementation(async () => createMockPreset({ timeRangeUnit: 'days', timeRangeValue: 7 }));
      const custom = { time_range_unit: 'custom' as const, time_range_from: '2026-09-01T00:00:00Z', time_range_to: '2026-09-08T00:00:00Z' };

      await expect(service.update('tp-1', custom, mockUserId, [mockOrgId]))
        .resolves.toMatchObject({ time_range_unit: 'custom', time_range_value: null, time_range_from: '2026-09-01T00:00:00.000Z' });
      await expect(service.update('tp-1', { time_range_unit: null } as never, mockUserId, [mockOrgId]))
        .resolves.toMatchObject({ time_range_unit: null, time_range_value: null });
    });

    it.each([
      ['a null name', { name: null }],
      ['a null preset_type', { preset_type: null }],
      ['a null is_global', { is_global: null }],
      ['an empty series list', { series_config: [] }],
      ['a null series list', { series_config: null }],
      ['a time range without its unit', { time_range_value: 3 }],
      ['specific scope on a preset without a run', { preset_type: 'specific' }],
    ])('refuses %s with 400', async (_name, dto) => {
      trendsPresetRepo.findOne.mockResolvedValue(createMockPreset());
      await expect(service.update('tp-1', dto as never, mockUserId, [mockOrgId])).rejects.toThrow(BadRequestException);
      expect(trendsPresetRepo.save).not.toHaveBeenCalled();
    });
  });
});
