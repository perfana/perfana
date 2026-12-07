import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { EventsService } from './events.service';
import { Event, SystemUnderTest, ApplicationDashboard, GrafanaInstance } from '../../entities';
import { AuthorizationService } from '../../common/services/authorization.service';
import { GrafanaClientService } from '../grafana/grafana-client.service';
import { stubScopedLookup, asOrgMember } from '../../test/org-scoped-lookup';

describe('EventsService', () => {
  let service: EventsService;
  let eventRepo: any;
  let sutRepo: any;
  let appDashboardRepo: any;
  let authzService: any;
  let grafanaClient: any;

  const mockEvent = {
    id: '11111111-1111-1111-1111-111111111111',
    title: 'Deployment v2.3.1',
    description: 'Deployed new version',
    systemUnderTestId: '22222222-2222-2222-2222-222222222222',
    testEnvironment: 'production',
    timestamp: new Date('2024-01-15T10:00:00Z'),
    tags: ['deploy'],
    grafanaAnnotationIds: {},
    organizationId: '33333333-3333-3333-3333-333333333333',
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    systemUnderTest: { id: '22222222-2222-2222-2222-222222222222', name: 'my-service' },
  };

  const mockQueryBuilder = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue([mockEvent]),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EventsService,
        {
          provide: getRepositoryToken(Event),
          useValue: {
            createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
            findOne: jest.fn(),
            create: jest.fn(),
            save: jest.fn(),
            update: jest.fn(),
            remove: jest.fn(),
            manager: {
              getRepository: jest.fn().mockReturnValue({
                findOne: jest.fn(),
              }),
            },
          },
        },
        {
          provide: getRepositoryToken(SystemUnderTest),
          useValue: {
            findOne: jest.fn(),
          },
        },
        {
          provide: getRepositoryToken(ApplicationDashboard),
          useValue: {
            find: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: getRepositoryToken(GrafanaInstance),
          useValue: {
            findOne: jest.fn(),
          },
        },
        {
          provide: AuthorizationService,
          useValue: {
            isGlobalAdmin: jest.fn(),
            getAccessibleOrganizations: jest.fn(),
            isOrganizationMember: jest.fn(),
            canAccessResource: jest.fn().mockResolvedValue({ allowed: true, reason: 'mocked' }),
            canModifyResource: jest.fn().mockResolvedValue({ allowed: true, reason: 'mocked' }),
          },
        },
        {
          provide: GrafanaClientService,
          useValue: {
            createAnnotation: jest.fn(),
            deleteAnnotation: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<EventsService>(EventsService);
    eventRepo = module.get(getRepositoryToken(Event));
    sutRepo = module.get(getRepositoryToken(SystemUnderTest));
    appDashboardRepo = module.get(getRepositoryToken(ApplicationDashboard));
    authzService = module.get(AuthorizationService);
    grafanaClient = module.get(GrafanaClientService);
  });

  describe('findAll', () => {
    it('should return all events for global admin', async () => {
      authzService.isGlobalAdmin.mockReturnValue(true);
      const result = await service.findAll('user-1', ['super-admin']);
      expect(result).toEqual([mockEvent]);
      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        expect.stringContaining('organization_id'),
        expect.anything(),
      );
    });

    it('should filter by accessible organizations for non-admin', async () => {
      authzService.isGlobalAdmin.mockReturnValue(false);
      authzService.getAccessibleOrganizations.mockResolvedValue(['org-1', 'org-2']);
      await service.findAll('user-1', ['user']);
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'e.organization_id IN (:...orgIds)',
        { orgIds: ['org-1', 'org-2'] },
      );
    });

    it('should apply query filters', async () => {
      authzService.isGlobalAdmin.mockReturnValue(true);
      await service.findAll('user-1', ['super-admin'], {
        systemUnderTestId: 'sut-1',
        testEnvironment: 'prod',
      });
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'e.system_under_test_id = :sutId',
        { sutId: 'sut-1' },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'e.test_environment = :env',
        { env: 'prod' },
      );
    });
  });

  describe('findByTestRun', () => {
    const mockTestRun = {
      id: 'tr-1',
      systemUnderTestId: 'sut-1',
      testEnvironment: 'prod',
      startTime: new Date('2024-01-15T09:00:00Z'),
      endTime: new Date('2024-01-15T10:00:00Z'),
    };

    it('should throw NotFoundException if test run not found', async () => {
      eventRepo.manager.getRepository.mockReturnValue({ findOne: jest.fn().mockResolvedValue(null) });
      await expect(service.findByTestRun('tr-1', 'user-1', ['user']))
        .rejects.toThrow(NotFoundException);
    });

    it('should filter by system, env, and time window', async () => {
      eventRepo.manager.getRepository.mockReturnValue({ findOne: jest.fn().mockResolvedValue(mockTestRun) });
      authzService.isGlobalAdmin.mockReturnValue(true);
      await service.findByTestRun('tr-1', 'user-1', ['super-admin']);
      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        'e.system_under_test_id = :sutId',
        { sutId: 'sut-1' },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'e.test_environment = :env',
        { env: 'prod' },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "e.title NOT IN ('Test start', 'Test end')",
      );
    });

    it('shows a workload its own events and the workload-less ones, never another workload\'s', async () => {
      mockQueryBuilder.andWhere.mockClear();
      eventRepo.manager.getRepository.mockReturnValue({
        findOne: jest.fn().mockResolvedValue({ ...mockTestRun, workload: 'checkout' }),
      });
      authzService.isGlobalAdmin.mockReturnValue(true);
      await service.findByTestRun('tr-1', 'user-1', ['super-admin']);
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        '(e.workload IS NULL OR e.workload = :workload)',
        { workload: 'checkout' },
      );
    });

    it('adds no workload predicate for a run without a workload', async () => {
      mockQueryBuilder.andWhere.mockClear();
      eventRepo.manager.getRepository.mockReturnValue({ findOne: jest.fn().mockResolvedValue(mockTestRun) });
      authzService.isGlobalAdmin.mockReturnValue(true);
      await service.findByTestRun('tr-1', 'user-1', ['super-admin']);
      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        expect.stringContaining('e.workload'),
        expect.anything(),
      );
    });

    it('returns nothing for a run that has not started, instead of every event of the scope', async () => {
      mockQueryBuilder.getMany.mockClear();
      eventRepo.manager.getRepository.mockReturnValue({
        findOne: jest.fn().mockResolvedValue({ ...mockTestRun, startTime: null }),
      });
      await expect(service.findByTestRun('tr-1', 'user-1', ['user'])).resolves.toEqual([]);
      expect(mockQueryBuilder.getMany).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    const annotated = () => ({
      ...mockEvent,
      timestamp: new Date(mockEvent.timestamp),
      grafanaAnnotationIds: { 'inst-1:dash-1': 42 },
    });

    beforeEach(() => {
      eventRepo.save.mockImplementation(async (e: unknown) => e);
      eventRepo.findOne.mockImplementation(async () => annotated());
      eventRepo.manager.getRepository.mockReturnValue({ findOne: jest.fn() });
    });

    it.each([
      ['title', { title: 'Deployment v2.3.2' }],
      ['description', { description: 'Rolled back' }],
      ['tags', { tags: ['deploy', 'rollback'] }],
      ['timestamp', { timestamp: '2024-01-15T10:05:00Z' }],
    ])('re-creates the Grafana annotation when the %s changes', async (_field, dto) => {
      const deleteSpy = jest.spyOn(service as any, 'deleteGrafanaAnnotations').mockResolvedValue(undefined);
      const syncSpy = jest.spyOn(service as any, 'syncGrafanaAnnotations').mockResolvedValue(undefined);
      await service.update(mockEvent.id, dto, 'user-1', ['user']);
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(syncSpy).toHaveBeenCalledTimes(1);
      expect(eventRepo.update).toHaveBeenCalledWith(mockEvent.id, { grafanaAnnotationIds: {} });
    });

    it('leaves the annotation alone when nothing it shows changed', async () => {
      const deleteSpy = jest.spyOn(service as any, 'deleteGrafanaAnnotations').mockResolvedValue(undefined);
      const syncSpy = jest.spyOn(service as any, 'syncGrafanaAnnotations').mockResolvedValue(undefined);
      await service.update(mockEvent.id, {
        title: mockEvent.title,
        tags: [...mockEvent.tags],
        timestamp: mockEvent.timestamp.toISOString(),
      }, 'user-1', ['user']);
      expect(deleteSpy).not.toHaveBeenCalled();
      expect(syncSpy).not.toHaveBeenCalled();
    });

    it('refuses an edit by someone who may read but not modify the event', async () => {
      authzService.canModifyResource.mockResolvedValueOnce({ allowed: false, reason: 'no' });
      await expect(service.update(mockEvent.id, { title: 'x' }, 'user-2', ['user']))
        .rejects.toThrow(ForbiddenException);
      expect(eventRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('should return event for global admin', async () => {
      authzService.isGlobalAdmin.mockReturnValue(true);
      eventRepo.findOne.mockResolvedValue(mockEvent);
      const result = await service.findOne(mockEvent.id, 'user-1', ['super-admin']);
      expect(result).toEqual(mockEvent);
    });

    it('should throw NotFoundException if event not found', async () => {
      eventRepo.findOne.mockResolvedValue(null);
      await expect(service.findOne('not-found', 'user-1', ['user']))
        .rejects.toThrow(NotFoundException);
    });

    it('should check org membership for non-admin', async () => {
      eventRepo.findOne.mockResolvedValue(mockEvent);
      authzService.canAccessResource.mockResolvedValue({ allowed: true, reason: 'org member' });
      const result = await service.findOne(mockEvent.id, 'user-1', ['user']);
      expect(result).toEqual(mockEvent);
      expect(authzService.canAccessResource).toHaveBeenCalledWith(
        'user-1',
        ['user'],
        expect.objectContaining({ organization_id: mockEvent.organizationId }),
      );
    });

    it('should throw NotFoundException for non-admin without org access', async () => {
      eventRepo.findOne.mockResolvedValue(mockEvent);
      authzService.canAccessResource.mockResolvedValue({ allowed: false, reason: 'denied' });
      await expect(service.findOne(mockEvent.id, 'user-1', ['user']))
        .rejects.toThrow(NotFoundException);
    });
  });

  describe('create', () => {
    it('should create an event and attempt Grafana annotation sync', async () => {
      asOrgMember(authzService, ['org-1']);
      stubScopedLookup(sutRepo, [{ id: 'sut-1', organization_id: 'org-1' }]);
      eventRepo.create.mockReturnValue({ ...mockEvent, id: undefined });
      eventRepo.save.mockResolvedValue(mockEvent);
      eventRepo.findOne.mockResolvedValue(mockEvent);
      appDashboardRepo.find.mockResolvedValue([]);

      const result = await service.create(
        {
          title: 'Deploy',
          systemUnderTest: 'sut-1',
          testEnvironment: 'prod',
          timestamp: '2024-01-15T10:00:00Z',
        },
        'user-1',
        ['user'],
      );

      expect(eventRepo.create).toHaveBeenCalled();
      expect(eventRepo.save).toHaveBeenCalled();
      expect(result).toEqual(mockEvent);
    });

    it('carries a basic-auth instance credentials through to the annotation call', async () => {
      // Regression: both annotation call sites built the GrafanaInstance literal by hand
      // and omitted username/password. Every GrafanaClientService method resolves its
      // header through grafanaAuthHeader, so for an instance with no api_key that is not
      // a 401 — it THROWS, inside this method's `catch { failed++ }`. Grafana annotations
      // stopped with nothing but a count at WARN.
      asOrgMember(authzService, ['org-1']);
      stubScopedLookup(sutRepo, [{ id: 'sut-1', organization_id: 'org-1' }]);
      eventRepo.create.mockReturnValue({ ...mockEvent, id: undefined });
      eventRepo.save.mockResolvedValue(mockEvent);
      eventRepo.findOne.mockResolvedValue(mockEvent);
      appDashboardRepo.find.mockResolvedValue([
        {
          dashboardUid: 'dash-1',
          grafanaInstance: {
            id: 'gi-1',
            label: 'Basic-auth Grafana',
            client_url: 'https://grafana.example.com',
            server_url: 'https://grafana-server.example.com',
            orgId: '1',
            apiKey: null,
            username: 'admin',
            password: 'pw',
            organizationId: 'org-1',
            useProxy: false,
          },
        },
      ]);
      grafanaClient.createAnnotation.mockResolvedValue({ id: 99 });

      await service.create(
        {
          title: 'Deploy',
          systemUnderTest: 'sut-1',
          testEnvironment: 'prod',
          timestamp: '2024-01-15T10:00:00Z',
        },
        'user-1',
        ['user'],
      );

      expect(grafanaClient.createAnnotation).toHaveBeenCalledWith(
        expect.objectContaining({ username: 'admin', password: 'pw', api_key: '' }),
        expect.objectContaining({ dashboardUID: 'dash-1' }),
      );
    });

    it('should throw NotFoundException for unknown system under test', async () => {
      asOrgMember(authzService, ['org-1']);
      stubScopedLookup(sutRepo, []);
      await expect(
        service.create(
          { title: 'Deploy', systemUnderTest: 'unknown', testEnvironment: 'prod', timestamp: '2024-01-15T10:00:00Z' },
          'user-1',
          ['user'],
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('scopes the lookup to the caller organizations, by UUID as well as by name', async () => {
      // BOTH arms needed the filter: a caller-supplied uuid is a request-body value, and
      // can_access_resource's created_by fallback means RLS does not refuse an INSERT
      // that references another tenant's system.
      asOrgMember(authzService, ['org-1']);
      const { predicates } = stubScopedLookup(sutRepo, [{ id: 'sut-1', organization_id: 'org-1' }]);
      eventRepo.create.mockReturnValue({ ...mockEvent, id: undefined });
      eventRepo.save.mockResolvedValue(mockEvent);
      eventRepo.findOne.mockResolvedValue(mockEvent);
      appDashboardRepo.find.mockResolvedValue([]);

      await service.create(
        {
          title: 'Deploy',
          systemUnderTest: '11111111-2222-3333-4444-555555555555',
          testEnvironment: 'prod',
          timestamp: '2024-01-15T10:00:00Z',
        },
        'user-1',
        ['user'],
      );

      expect(predicates).toEqual([
        ['sut.id = :key', { key: '11111111-2222-3333-4444-555555555555' }],
        ['sut.organization_id IN (:...orgIds)', { orgIds: ['org-1'] }],
      ]);
    });

    it('refuses for a caller with no organization memberships, without querying', async () => {
      authzService.isGlobalAdmin.mockReturnValue(false);
      authzService.getAccessibleOrganizations.mockResolvedValue([]);
      stubScopedLookup(sutRepo, [{ id: 'sut-1', organization_id: 'org-1' }]);

      await expect(
        service.create(
          { title: 'Deploy', systemUnderTest: 'sut-1', testEnvironment: 'prod', timestamp: '2024-01-15T10:00:00Z' },
          'user-1',
          ['user'],
        ),
      ).rejects.toThrow(NotFoundException);
      // IN (:...orgIds) on an empty array renders IN (), a syntax error — so the early
      // return is not a nicety, it is what keeps this from being a 500.
      expect(sutRepo.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('should delete event and attempt Grafana annotation cleanup', async () => {
      authzService.isGlobalAdmin.mockReturnValue(true);
      eventRepo.findOne.mockResolvedValue({
        ...mockEvent,
        grafanaAnnotationIds: { 'inst-1:dash-1': 42 },
      });
      eventRepo.remove.mockResolvedValue(undefined);

      // Should not throw even if Grafana annotation deletion fails
      await service.remove(mockEvent.id, 'user-1', ['super-admin']);
      expect(eventRepo.remove).toHaveBeenCalled();
    });

    it('checks modify permission against the event owner, org and team', async () => {
      eventRepo.findOne.mockResolvedValue({ ...mockEvent, teamId: 'team-1' });
      await service.remove(mockEvent.id, 'user-1', ['user']);
      expect(authzService.canModifyResource).toHaveBeenCalledWith('user-1', ['user'], {
        organization_id: mockEvent.organizationId,
        team_id: 'team-1',
        created_by: 'user-1',
      });
    });

    it('refuses a delete by an org member who neither created the event nor administers it', async () => {
      eventRepo.findOne.mockResolvedValue({ ...mockEvent, grafanaAnnotationIds: { 'inst-1:dash-1': 42 } });
      authzService.canModifyResource.mockResolvedValueOnce({ allowed: false, reason: 'no' });
      await expect(service.remove(mockEvent.id, 'user-2', ['user'])).rejects.toThrow(ForbiddenException);
      expect(eventRepo.remove).not.toHaveBeenCalled();
      expect(grafanaClient.deleteAnnotation).not.toHaveBeenCalled();
    });
  });
});
