import { Test, TestingModule } from '@nestjs/testing';
import { DynatraceService } from './dynatrace.service';
import { DynatraceRepository } from './dynatrace.repository';
import { CreateDynatraceConfigDto } from './dto/create-dynatrace-config.dto';
import { UpdateDynatraceConfigDto } from './dto/update-dynatrace-config.dto';
import { CreateDynatraceQueryDto } from './dto/create-dynatrace-query.dto';
import { UpdateDynatraceQueryDto } from './dto/update-dynatrace-query.dto';
import { CreateEntityMappingDto } from './dto/create-entity-mapping.dto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import axios from 'axios';
import { createAuthorizationServiceMock } from '../../../test/mocks/authorization-service.mock';
import { AuthorizationService } from '../../common/services/authorization.service';
import { Capability, GLOBAL_ADMIN_CAPABILITIES } from '../../constants/capabilities.constants';
import { AuditService } from '../audit/audit.service';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('DynatraceService', () => {
  let service: DynatraceService;
  let repository: jest.Mocked<DynatraceRepository>;
  let auditService: jest.Mocked<AuditService>;
  let authzService: ReturnType<typeof createAuthorizationServiceMock>;

  const mockUserId = 'test-user-id';
  const mockRoles = ['user'];

  const mockDynatraceConfig = {
    id: 'config-123',
    host: 'https://example.live.dynatrace.com',
    apiToken: 'dt0c01.test.token',
    dynatraceType: 'saas' as const,
    label: 'Production Dynatrace',
    platformApiToken: 'platform-token',
    perfanaTestRunIdAttribute: 'perfana-test-run-id',
    perfanaRequestNameAttribute: 'perfana-request-name',
    organizationId: 'org-123',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockDynatraceConfigMasked = {
    ...mockDynatraceConfig,
    apiToken: '[MASKED]',
    platformApiToken: '[MASKED]',
  };

  const mockDynatraceQuery = {
    id: 'query-123',
    dynatraceConfigId: 'config-123',
    systemUnderTestId: 'sys-123',
    testEnvironment: 'production',
    workload: 'load-test',
    dashboardLabel: 'Performance Dashboard',
    panelId: 1,
    panelTitle: 'Response Time',
    query: 'timeseries response_time = avg(dt.service.response_time)',
    metricUnit: 'ms',
    matchMetricPattern: undefined,
    omitGroupByVariableFromMetricName: [],
    templateVariables: {},
    applicationDashboardId: 'dash-123',
    organizationId: 'org-123',
    createdAt: new Date(),
    updatedAt: new Date(),
    dynatraceConfig: undefined,
  };

  const mockRepositoryFactory = () => {
    const repo = {
    findAll: jest.fn(),
    findByHost: jest.fn(),
    // The scoped lookups default to the bare mocks, so a test that only stubs
    // findByHost / findAll keeps describing the same data. The organization tests at
    // the bottom of this file stub these directly.
    findByHostInOrgs: jest.fn(),
    findAllInOrgs: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    findAllQuery: jest.fn(),
    findQueryBySystemAndEnvironment: jest.fn(),
    findQueryById: jest.fn(),
    createQuery: jest.fn(),
    createQueryWithSharedUuid: jest.fn(),
    bulkCreateQueryWithSharedUuid: jest.fn(),
    updateQuery: jest.fn(),
    deleteQuery: jest.fn(),
    findDashboardByLabel: jest.fn(),
    getDistinctDashboardLabels: jest.fn(),
    getPanelTitlesForDashboard: jest.fn(),
    getEntityMappings: jest.fn(),
    getEntityMappingById: jest.fn(),
    createEntityMapping: jest.fn(),
    deleteEntityMapping: jest.fn(),
    getMetricNames: jest.fn(),
    ensureArtificialDashboardExists: jest.fn(),
    generateDynatraceDashboardUuid: jest.fn().mockReturnValue('generated-uuid-123'),
    createDsCompareConfigForMetric: jest.fn().mockResolvedValue(undefined),
    deleteHostMetricQueries: jest.fn().mockResolvedValue(0),
    updateEntityMappingLabels: jest.fn(),
    getDistinctEntityLabels: jest.fn(),
    getSystemOrganizationId: jest.fn().mockResolvedValue('org-123'),
    countQueriesForDashboard: jest.fn().mockResolvedValue(0),
    };
    repo.findByHostInOrgs.mockImplementation(async (host: string) => {
      const row = await repo.findByHost(host);
      return row ? [row] : [];
    });
    repo.findAllInOrgs.mockImplementation(() => repo.findAll());
    return repo;
  };

  let proxyResolverMock: { resolve: jest.Mock };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DynatraceService,
        {
          provide: DynatraceRepository,
          useValue: mockRepositoryFactory(),
        },
        {
          provide: AuthorizationService,
          useValue: createAuthorizationServiceMock(),
        },
        {
          provide: AuditService,
          useValue: {
            logCreate: jest.fn(),
            logUpdate: jest.fn(),
            logDelete: jest.fn(),
          },
        },
        {
          provide: ProxyResolverService,
          useValue: {
            resolve: jest.fn().mockResolvedValue(null),
          },
        },
      ],
    }).compile();

    service = module.get<DynatraceService>(DynatraceService);
    repository = module.get(DynatraceRepository);
    auditService = module.get(AuditService);
    authzService = module.get(AuthorizationService);
    proxyResolverMock = module.get(ProxyResolverService) as unknown as { resolve: jest.Mock };

    // create() resolves the target organization from the caller when the body
    // omits one; the shared mock defaults this to [], which every create test
    // would otherwise trip over. Tests that care override it.
    authzService.getAccessibleOrganizations.mockResolvedValue(['org-123']);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('Configuration Management', () => {
    describe('findAll', () => {
      it('should return all Dynatrace configurations', async () => {
        const mockConfigs = [mockDynatraceConfig];
        repository.findAll.mockResolvedValue(mockConfigs);

        const result = await service.findAll(mockUserId, mockRoles);

        expect(result).toHaveLength(1);
        expect(result[0]).toEqual(expect.objectContaining(mockDynatraceConfigMasked));
        expect(result[0]).toHaveProperty('_permissions');
        expect(repository.findAll).toHaveBeenCalledTimes(1);
      });

      it('should return empty array when no configurations exist', async () => {
        repository.findAll.mockResolvedValue([]);

        const result = await service.findAll(mockUserId, mockRoles);

        expect(result).toEqual([]);
      });
    });

    describe('findByHost', () => {
      it('should return configuration by host', async () => {
        repository.findByHost.mockResolvedValue(mockDynatraceConfig);

        const result = await service.findByHost('https://example.live.dynatrace.com', mockUserId, mockRoles);

        expect(result).toEqual(expect.objectContaining(mockDynatraceConfigMasked));
        expect(result).toHaveProperty('_permissions');
        expect(repository.findByHost).toHaveBeenCalledWith('https://example.live.dynatrace.com');
      });

      it('should throw NotFoundException when host not found', async () => {
        repository.findByHost.mockResolvedValue(null);

        await expect(service.findByHost('https://nonexistent.com', mockUserId, mockRoles)).rejects.toThrow(NotFoundException);
        await expect(service.findByHost('https://nonexistent.com', mockUserId, mockRoles)).rejects.toThrow(
          'Dynatrace configuration for host https://nonexistent.com not found'
        );
      });
    });

    describe('create', () => {
      const createDto: CreateDynatraceConfigDto = {
        host: 'https://example.live.dynatrace.com/',
        apiToken: 'dt0c01.test.token',
        dynatraceType: 'saas',
        label: 'Test Dynatrace',
        platformApiToken: 'platform-token',
      };

      it('should create new configuration with normalized URL', async () => {
        repository.findByHost.mockResolvedValue(null);
        repository.create.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockResolvedValue({
          data: { totalCount: 100 },
        });

        const result = await service.create(createDto, mockUserId, mockRoles);

        expect(result).toEqual(mockDynatraceConfigMasked);
        expect(repository.findByHost).toHaveBeenCalledWith('https://example.live.dynatrace.com');
        expect(repository.create).toHaveBeenCalledWith({
          host: 'https://example.live.dynatrace.com',
          client_url: undefined,
          api_token: createDto.apiToken,
          dynatrace_type: createDto.dynatraceType,
          label: createDto.label,
          platform_api_token: createDto.platformApiToken,
          use_proxy: false,
          created_by: mockUserId,
          updated_by: mockUserId,
          // Resolved from the caller, not left undefined: organization_id is
          // NOT NULL, so the old expectation described a row that cannot exist.
          organization_id: 'org-123',
        });
      });

      it('should normalize URL by removing trailing slashes', async () => {
        const dtoWithSlashes = { ...createDto, host: 'https://example.com///' };
        repository.findByHost.mockResolvedValue(null);
        repository.create.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockResolvedValue({ data: { totalCount: 100 } });

        await service.create(dtoWithSlashes, mockUserId, mockRoles);

        expect(repository.findByHost).toHaveBeenCalledWith('https://example.com');
        expect(repository.create).toHaveBeenCalledWith(
          expect.objectContaining({
            host: 'https://example.com',
          })
        );
      });

      it('should throw ConflictException when configuration already exists', async () => {
        repository.findByHost.mockResolvedValue(mockDynatraceConfig);

        await expect(service.create(createDto, mockUserId, mockRoles)).rejects.toThrow(ConflictException);
        await expect(service.create(createDto, mockUserId, mockRoles)).rejects.toThrow(
          'Configuration for host https://example.live.dynatrace.com already exists'
        );
      });

      it('should save configuration even when connection test fails', async () => {
        repository.findByHost.mockResolvedValue(null);
        repository.create.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockRejectedValue(new Error('Connection failed'));

        const result = await service.create(createDto, mockUserId, mockRoles);

        expect(result).toEqual(mockDynatraceConfigMasked);
        expect(repository.create).toHaveBeenCalled();
      });

      it('should use default dynatraceType when not provided', async () => {
        const dtoWithoutType = { ...createDto };
        delete (dtoWithoutType as any).dynatraceType;

        repository.findByHost.mockResolvedValue(null);
        repository.create.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockResolvedValue({ data: { totalCount: 100 } });

        await service.create(dtoWithoutType, mockUserId, mockRoles);

        expect(repository.create).toHaveBeenCalledWith(
          expect.objectContaining({
            dynatrace_type: 'saas',
          })
        );
      });

      // RLS cannot backstop these: rls_dynatrace_configs_insert's
      // can_access_resource creator branch passes for any row the caller created,
      // whatever organization_id it carries. The service is the only gate.
      describe('organization scoping', () => {
        beforeEach(() => {
          repository.findByHost.mockResolvedValue(null);
          repository.create.mockResolvedValue(mockDynatraceConfig);
          mockedAxios.get.mockResolvedValue({ data: { totalCount: 100 } });
        });

        it('refuses an organization the caller has no create capability in', async () => {
          authzService.getCapabilities.mockResolvedValue([]);

          await expect(
            service.create({ ...createDto, organizationId: 'someone-elses-org' }, mockUserId, mockRoles),
          ).rejects.toThrow(ForbiddenException);
          expect(repository.create).not.toHaveBeenCalled();
        });

        it('scopes the capability lookup to the organization named in the body', async () => {
          authzService.getCapabilities.mockResolvedValue([Capability.IntegrationDynatraceCreate]);

          await service.create({ ...createDto, organizationId: 'my-org' }, mockUserId, mockRoles);

          expect(authzService.getCapabilities).toHaveBeenCalledWith(mockUserId, mockRoles, 'my-org');
          expect(repository.create).toHaveBeenCalledWith(
            expect.objectContaining({ organization_id: 'my-org' }),
          );
        });

        it('defaults to the first accessible organization when the body omits one', async () => {
          authzService.getCapabilities.mockResolvedValue([Capability.IntegrationDynatraceCreate]);
          authzService.getAccessibleOrganizations.mockResolvedValue(['first-org', 'second-org']);

          await service.create(createDto, mockUserId, mockRoles);

          expect(repository.create).toHaveBeenCalledWith(
            expect.objectContaining({ organization_id: 'first-org' }),
          );
        });

        it('refuses when the caller has no accessible organization', async () => {
          authzService.getAccessibleOrganizations.mockResolvedValue([]);

          await expect(service.create(createDto, mockUserId, mockRoles)).rejects.toThrow(
            ForbiddenException,
          );
          expect(repository.create).not.toHaveBeenCalled();
        });

        // getCapabilities returns the full set for a global admin, so no separate
        // admin bypass is needed here — this pins that the path is not special-cased.
        it('lets a global admin name any organization', async () => {
          authzService.getCapabilities.mockResolvedValue(GLOBAL_ADMIN_CAPABILITIES);

          await service.create({ ...createDto, organizationId: 'any-org' }, mockUserId, ['super-admin']);

          expect(repository.create).toHaveBeenCalledWith(
            expect.objectContaining({ organization_id: 'any-org' }),
          );
        });
      });
    });

    describe('update', () => {
      const updateDto: UpdateDynatraceConfigDto = {
        perfanaTestRunIdAttribute: 'new-test-run-id',
        perfanaRequestNameAttribute: 'new-request-name',
        label: 'Updated Label',
        platformApiToken: 'new-platform-token',
      };

      it('should update configuration successfully', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        const updatedConfig = { ...mockDynatraceConfig, ...updateDto };
        repository.update.mockResolvedValue(updatedConfig);

        const result = await service.update('config-123', updateDto, mockUserId, mockRoles);

        expect(result).toEqual({ ...updatedConfig, apiToken: '[MASKED]', platformApiToken: '[MASKED]' });
        expect(repository.findById).toHaveBeenCalledWith('config-123');
        expect(repository.update).toHaveBeenCalledWith('config-123', {
          perfana_test_run_id_attribute: updateDto.perfanaTestRunIdAttribute,
          perfana_request_name_attribute: updateDto.perfanaRequestNameAttribute,
          label: updateDto.label,
          platform_api_token: updateDto.platformApiToken,
          updated_by: mockUserId,
        });
      });

      it('should throw NotFoundException when configuration not found', async () => {
        repository.findById.mockResolvedValue(null);

        await expect(service.update('nonexistent', updateDto, mockUserId, mockRoles)).rejects.toThrow(NotFoundException);
        await expect(service.update('nonexistent', updateDto, mockUserId, mockRoles)).rejects.toThrow(
          'Dynatrace configuration with ID nonexistent not found'
        );
      });
    });

    /**
     * `clientUrl` is the browser-facing deep-link URL. It is deliberately NOT run
     * through `normalizeUrl` — that is an SSRF guard for URLs the *server* dials,
     * and this one is only ever opened in the user's browser. What the service does
     * do is strip trailing slashes, and distinguish "absent" from "cleared".
     */
    describe('clientUrl handling', () => {
      const createDtoWithClientUrl: CreateDynatraceConfigDto = {
        host: 'https://example.live.dynatrace.com',
        apiToken: 'dt0c01.test.token',
        dynatraceType: 'saas',
        label: 'Test Dynatrace',
      };

      beforeEach(() => {
        repository.findByHost.mockResolvedValue(null);
        repository.create.mockResolvedValue(mockDynatraceConfig);
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.update.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockResolvedValue({ data: { totalCount: 100 } });
      });

      it('create forwards clientUrl with trailing slashes stripped', async () => {
        await service.create(
          { ...createDtoWithClientUrl, clientUrl: 'https://dynatrace.example.com///' },
          mockUserId,
          mockRoles,
        );

        expect(repository.create).toHaveBeenCalledWith(
          expect.objectContaining({ client_url: 'https://dynatrace.example.com' }),
        );
      });

      it('create sends undefined when clientUrl is absent or collapses to empty', async () => {
        await service.create(createDtoWithClientUrl, mockUserId, mockRoles);
        expect(repository.create).toHaveBeenCalledWith(
          expect.objectContaining({ client_url: undefined }),
        );

        // A lone slash strips to '' and must not be stored as an empty client URL
        await service.create(
          { ...createDtoWithClientUrl, clientUrl: '/' },
          mockUserId,
          mockRoles,
        );
        expect(repository.create).toHaveBeenLastCalledWith(
          expect.objectContaining({ client_url: undefined }),
        );
      });

      it('update forwards an empty string verbatim — that is the clear path', async () => {
        await service.update('config-123', { clientUrl: '' }, mockUserId, mockRoles);

        // '' must reach the repository, where the `!== undefined` guard writes it.
        // Collapsing it to undefined here would silently ignore "clear this field".
        expect(repository.update).toHaveBeenCalledWith(
          'config-123',
          expect.objectContaining({ client_url: '' }),
        );
      });

      it('update leaves clientUrl untouched when the key is absent, and strips slashes when present', async () => {
        await service.update('config-123', { label: 'Renamed' }, mockUserId, mockRoles);
        expect(repository.update).toHaveBeenCalledWith(
          'config-123',
          expect.objectContaining({ client_url: undefined }),
        );

        await service.update(
          'config-123',
          { clientUrl: 'https://dynatrace.example.com/' },
          mockUserId,
          mockRoles,
        );
        expect(repository.update).toHaveBeenLastCalledWith(
          'config-123',
          expect.objectContaining({ client_url: 'https://dynatrace.example.com' }),
        );
      });
    });

    describe('delete', () => {
      it('should delete configuration successfully', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.delete.mockResolvedValue(undefined);

        await service.delete('config-123', mockUserId, mockRoles);

        expect(repository.findById).toHaveBeenCalledWith('config-123');
        expect(repository.delete).toHaveBeenCalledWith('config-123');
      });
    });
  });

  describe('Connection Testing', () => {
    describe('testConnection', () => {
      describe('testConnectionForUser', () => {
        const proxy = { host: 'proxy.internal', port: 3128, protocol: 'http' };

        it('makes the request directly, with no capability check, when useProxy is off', async () => {
          mockedAxios.get.mockResolvedValue({ data: { totalCount: 1 } });

          await service.testConnectionForUser('user-1', [], { host: 'https://example.com', apiToken: 't' });

          expect(authzService.getCapabilities).not.toHaveBeenCalled();
          expect(mockedAxios.get.mock.calls[0][1]).not.toHaveProperty('proxy');
        });

        it("sends the request through the organization's proxy when useProxy is on", async () => {
          proxyResolverMock.resolve.mockResolvedValueOnce({ axiosProxy: proxy });
          authzService.getCapabilities.mockResolvedValue([Capability.IntegrationDynatraceCreate]);
          mockedAxios.get.mockResolvedValue({ data: { totalCount: 1 } });

          await service.testConnectionForUser('user-1', [], {
            host: 'https://example.com', apiToken: 't', useProxy: true, organizationId: 'org-9',
          });

          expect(proxyResolverMock.resolve).toHaveBeenCalledWith('org-9', true);
          expect(mockedAxios.get).toHaveBeenCalledWith(
            'https://example.com/api/v2/entities',
            expect.objectContaining({ proxy }),
          );
        });

        it("refuses to use an organization's proxy without a Dynatrace capability there", async () => {
          authzService.getCapabilities.mockResolvedValue([]);

          await expect(
            service.testConnectionForUser('user-1', [], {
              host: 'https://example.com', apiToken: 't', useProxy: true, organizationId: 'org-9',
            }),
          ).rejects.toThrow(ForbiddenException);
          expect(mockedAxios.get).not.toHaveBeenCalled();
        });
      });

      it('should successfully test connection', async () => {
        mockedAxios.get.mockResolvedValue({
          data: { totalCount: 150 },
        });

        const result = await service.testConnection('https://example.com', 'test-token');

        expect(result).toEqual({
          success: true,
          version: 'Entities API v2 (150 entities available)',
        });
        expect(mockedAxios.get).toHaveBeenCalledWith(
          'https://example.com/api/v2/entities',
          expect.objectContaining({
            headers: {
              Authorization: 'Api-Token test-token',
              'Content-Type': 'application/json',
            },
            params: {
              entitySelector: 'type("SERVICE")',
              pageSize: 1,
            },
            timeout: 10000,
          })
        );
      });

      it('should handle 401 unauthorized error', async () => {
        mockedAxios.get.mockRejectedValue({
          isAxiosError: true,
          response: { status: 401 },
        });
        mockedAxios.isAxiosError.mockReturnValue(true);

        await expect(service.testConnection('https://example.com', 'invalid-token')).rejects.toThrow(
          BadRequestException
        );
        await expect(service.testConnection('https://example.com', 'invalid-token')).rejects.toThrow(
          'Invalid API token'
        );
      });

      it('should handle 403 forbidden error', async () => {
        mockedAxios.get.mockRejectedValue({
          isAxiosError: true,
          response: { status: 403 },
        });
        mockedAxios.isAxiosError.mockReturnValue(true);

        await expect(service.testConnection('https://example.com', 'test-token')).rejects.toThrow(
          'API token lacks required permissions'
        );
      });

      it('should handle 404 not found error', async () => {
        mockedAxios.get.mockRejectedValue({
          isAxiosError: true,
          response: { status: 404 },
        });
        mockedAxios.isAxiosError.mockReturnValue(true);

        await expect(service.testConnection('https://example.com', 'test-token')).rejects.toThrow(
          'Dynatrace API endpoint not found'
        );
      });

      it('should handle connection refused error', async () => {
        mockedAxios.get.mockRejectedValue({
          isAxiosError: true,
          code: 'ECONNREFUSED',
        });
        mockedAxios.isAxiosError.mockReturnValue(true);

        await expect(service.testConnection('https://example.com', 'test-token')).rejects.toThrow(
          'Cannot connect to Dynatrace server'
        );
      });

      it('should handle invalid response', async () => {
        mockedAxios.get.mockResolvedValue({ data: null });

        await expect(service.testConnection('https://example.com', 'test-token')).rejects.toThrow(
          'Invalid response from Dynatrace API'
        );
      });

      it('should normalize URL before testing connection', async () => {
        mockedAxios.get.mockResolvedValue({
          data: { totalCount: 100 },
        });

        await service.testConnection('https://example.com///', 'test-token');

        expect(mockedAxios.get).toHaveBeenCalledWith(
          'https://example.com/api/v2/entities',
          expect.any(Object)
        );
      });
    });
  });

  describe('Entity Management', () => {
    describe('fetchEntities', () => {
      it('should fetch entities with specific config ID', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockResolvedValue({
          data: {
            entities: [{ entityId: 'entity-1', displayName: 'Service 1', type: 'SERVICE' }],
            totalCount: 1,
            pageSize: 500,
          },
        });

        const result = await service.fetchEntities(mockUserId, mockRoles, undefined, undefined, 'config-123');

        expect(result).toEqual({
          entities: [{ entityId: 'entity-1', displayName: 'Service 1', type: 'SERVICE' }],
          totalCount: 1,
          pageSize: 1,
          nextPageKey: null,
        });
        expect(repository.findById).toHaveBeenCalledWith('config-123');
      });

      it('should follow nextPageKey and aggregate entities across all pages', async () => {
        // Regression: tag key/value dropdowns were parsed from page 1 only, so a
        // tag value living on a later page was never offered. The fetch must page
        // through the whole fleet, and Dynatrace requires follow-up requests to
        // send ONLY nextPageKey (no entitySelector/pageSize/fields).
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get
          .mockResolvedValueOnce({
            data: {
              entities: [{ entityId: 'host-1', displayName: 'Host 1', type: 'HOST' }],
              totalCount: 2,
              pageSize: 1,
              nextPageKey: 'PAGE2_CURSOR',
            },
          })
          .mockResolvedValueOnce({
            data: {
              entities: [{ entityId: 'host-2', displayName: 'Host 2', type: 'HOST' }],
              totalCount: 2,
              pageSize: 1,
              nextPageKey: null,
            },
          });

        const result = await service.fetchEntities(mockUserId, mockRoles, 'HOST', undefined, 'config-123');

        expect(result.entities).toEqual([
          { entityId: 'host-1', displayName: 'Host 1', type: 'HOST' },
          { entityId: 'host-2', displayName: 'Host 2', type: 'HOST' },
        ]);
        expect(result.totalCount).toBe(2);
        expect(result.nextPageKey).toBeNull();

        expect(mockedAxios.get).toHaveBeenCalledTimes(2);
        // First page carries the query params.
        expect(mockedAxios.get.mock.calls[0][1].params).toEqual(
          expect.objectContaining({ entitySelector: 'type("HOST")', pageSize: 500 }),
        );
        // Follow-up page sends ONLY the cursor.
        expect(mockedAxios.get.mock.calls[1][1].params).toEqual({ nextPageKey: 'PAGE2_CURSOR' });
      });

      it('should fetch entities with filters', async () => {
        repository.findAll.mockResolvedValue([mockDynatraceConfig]);
        mockedAxios.get.mockResolvedValue({
          data: {
            entities: [],
            totalCount: 0,
            pageSize: 500,
          },
        });

        await service.fetchEntities(mockUserId, mockRoles, 'SERVICE', 'payment-service');

        expect(mockedAxios.get).toHaveBeenCalledWith(
          expect.stringContaining('/api/v2/entities'),
          expect.objectContaining({
            params: expect.objectContaining({
              entitySelector: 'type("SERVICE"),entityName.contains("payment-service")',
            }),
          })
        );
      });

      it('should throw NotFoundException when config not found', async () => {
        repository.findById.mockResolvedValue(null);

        await expect(service.fetchEntities(mockUserId, mockRoles, undefined, undefined, 'nonexistent')).rejects.toThrow(
          NotFoundException
        );
      });

      it('should throw BadRequestException when no config exists for fallback', async () => {
        repository.findAll.mockResolvedValue([]);

        await expect(service.fetchEntities(mockUserId, mockRoles)).rejects.toThrow(BadRequestException);
        await expect(service.fetchEntities(mockUserId, mockRoles)).rejects.toThrow(
          'No Dynatrace instance configured'
        );
      });

      it('should handle 401 error from Dynatrace API', async () => {
        repository.findAll.mockResolvedValue([mockDynatraceConfig]);
        mockedAxios.get.mockRejectedValue({
          isAxiosError: true,
          response: { status: 401 },
        });
        mockedAxios.isAxiosError.mockReturnValue(true);

        await expect(service.fetchEntities(mockUserId, mockRoles)).rejects.toThrow(
          'Invalid API token for Dynatrace entities API'
        );
      });

      it('should handle 404 error with suggested URL', async () => {
        repository.findAll.mockResolvedValue([mockDynatraceConfig]);
        mockedAxios.get.mockRejectedValue({
          isAxiosError: true,
          response: {
            status: 404,
            data: {
              error: {
                message: "go to 'https://correct-url.dynatrace.com'",
              },
            },
          },
          config: { url: 'https://wrong-url.dynatrace.com/api/v2/entities' },
        });
        mockedAxios.isAxiosError.mockReturnValue(true);

        await expect(service.fetchEntities(mockUserId, mockRoles)).rejects.toThrow(
          'Dynatrace suggests using: https://correct-url.dynatrace.com'
        );
      });

      it('should sanitize entity name to prevent injection', async () => {
        repository.findAll.mockResolvedValue([mockDynatraceConfig]);
        mockedAxios.get.mockResolvedValue({
          data: { entities: [], totalCount: 0, pageSize: 500 },
        });

        await service.fetchEntities(mockUserId, mockRoles, 'SERVICE', 'test"injection\\attack');

        expect(mockedAxios.get).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            params: expect.objectContaining({
              entitySelector: expect.stringContaining('test\\"injection\\\\attack'),
            }),
          })
        );
      });
    });

    describe('fetchRequestAttributes', () => {
      it('should fetch request attributes successfully', async () => {
        repository.findByHost.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockResolvedValue({
          data: {
            values: [
              { name: 'perfana-test-run-id', id: 'attr-1' },
              { name: 'perfana-request-name', id: 'attr-2' },
              { name: 'other-attribute', id: 'attr-3' },
            ],
          },
        });

        const result = await service.fetchRequestAttributes('https://example.com', mockUserId, mockRoles);

        expect(result).toEqual({
          all: expect.arrayContaining([
            { name: 'perfana-test-run-id', id: 'attr-1' },
          ]),
          perfanaAttributes: expect.arrayContaining([
            { name: 'perfana-test-run-id', id: 'attr-1' },
            { name: 'perfana-request-name', id: 'attr-2' },
          ]),
        });
        expect(repository.findByHost).toHaveBeenCalledWith('https://example.com');
      });

      it('should return empty array when no attributes found', async () => {
        repository.findByHost.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockResolvedValue({ data: {} });

        const result = await service.fetchRequestAttributes('https://example.com', mockUserId, mockRoles);

        expect(result).toEqual([]);
      });

      it('should throw NotFoundException when host not found', async () => {
        repository.findByHost.mockResolvedValue(null);

        await expect(service.fetchRequestAttributes('https://nonexistent.com', mockUserId, mockRoles)).rejects.toThrow(
          NotFoundException
        );
      });

      it('should handle axios errors', async () => {
        repository.findByHost.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockRejectedValue({
          isAxiosError: true,
          message: 'Network error',
        });
        mockedAxios.isAxiosError.mockReturnValue(true);

        await expect(service.fetchRequestAttributes('https://example.com', mockUserId, mockRoles)).rejects.toThrow(
          BadRequestException
        );
      });
    });

    describe('getRequestAttributesForConfig', () => {
      it('should get request attributes for config ID', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.findByHost.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockResolvedValue({
          data: { values: [] },
        });

        await service.getRequestAttributesForConfig('config-123', mockUserId, mockRoles);

        expect(repository.findById).toHaveBeenCalledWith('config-123');
      });

      it('should throw NotFoundException when config not found', async () => {
        repository.findById.mockResolvedValue(null);

        await expect(service.getRequestAttributesForConfig('nonexistent', mockUserId, mockRoles)).rejects.toThrow(
          NotFoundException
        );
      });
    });
  });

  describe('DQL Query Management', () => {
    describe('findAllQuery', () => {
      it('should return all DQL queries', async () => {
        const mockQueries = [mockDynatraceQuery];
        repository.findAllQuery.mockResolvedValue(mockQueries);

        const result = await service.findAllQuery(mockUserId, mockRoles);

        expect(result).toEqual(mockQueries.map(q => expect.objectContaining({ ...q })));
        expect(result[0]).toHaveProperty('_permissions');
        expect(repository.findAllQuery).toHaveBeenCalledTimes(1);
      });
    });

    describe('findQueryBySystemAndEnvironment', () => {
      it('should find queries by system, environment, and workload', async () => {
        const mockQueries = [mockDynatraceQuery];
        repository.findQueryBySystemAndEnvironment.mockResolvedValue(mockQueries);

        const result = await service.findQueryBySystemAndEnvironment('sys-123', 'production', 'load-test', mockUserId, mockRoles);

        expect(result).toEqual(mockQueries.map(q => expect.objectContaining({ ...q })));
        expect(result[0]).toHaveProperty('_permissions');
        expect(repository.findQueryBySystemAndEnvironment).toHaveBeenCalledWith(
          'sys-123',
          'production',
          'load-test'
        );
      });
    });

    describe('_permissions on sub-resources', () => {
      // PR #187 made the backend 403 on PATCH/DELETE for non-admins. Without these
      // flags the frontend cannot know that, so the user finds out by clicking.
      // The flags must read the SAME capabilities updateQuery/deleteQuery enforce,
      // or the button state and the eventual 403 disagree.
      const orgQuery = { ...mockDynatraceQuery, organizationId: 'org-1' };

      beforeEach(() => {
        authzService.isGlobalAdmin.mockReturnValue(false);
      });

      it('grants update and delete to a caller holding both capabilities', async () => {
        authzService.getCapabilities.mockResolvedValue([
          Capability.IntegrationDynatraceUpdate,
          Capability.IntegrationDynatraceDelete,
        ]);
        repository.findAllQuery.mockResolvedValue([orgQuery]);

        const [row] = await service.findAllQuery(mockUserId, mockRoles);

        expect(row._permissions).toEqual({ update: true, delete: true });
      });

      it('denies both to an org-viewer, who holds neither', async () => {
        authzService.getCapabilities.mockResolvedValue([]);
        repository.findAllQuery.mockResolvedValue([orgQuery]);

        const [row] = await service.findAllQuery(mockUserId, mockRoles);

        expect(row._permissions).toEqual({ update: false, delete: false });
      });

      it('looks capabilities up once per organization, not once per row', async () => {
        authzService.getCapabilities.mockResolvedValue([]);
        repository.findAllQuery.mockResolvedValue([
          { ...mockDynatraceQuery, id: 'q1', organizationId: 'org-1' },
          { ...mockDynatraceQuery, id: 'q2', organizationId: 'org-1' },
          { ...mockDynatraceQuery, id: 'q3', organizationId: 'org-2' },
        ]);

        await service.findAllQuery(mockUserId, mockRoles);

        expect(authzService.getCapabilities).toHaveBeenCalledTimes(2);
      });

      it('grants both to a global admin, via the full capability set', async () => {
        // No isGlobalAdmin branch in the service: CapabilitiesService.compute
        // short-circuits on systemRoles, so an admin gets every capability back
        // from the ordinary lookup.
        authzService.getCapabilities.mockResolvedValue(GLOBAL_ADMIN_CAPABILITIES);
        repository.findAllQuery.mockResolvedValue([orgQuery]);

        const [row] = await service.findAllQuery(mockUserId, mockRoles);

        expect(row._permissions).toEqual({ update: true, delete: true });
      });

      it('attaches delete permission to entity mappings too', async () => {
        authzService.getCapabilities.mockResolvedValue([Capability.IntegrationDynatraceDelete]);
        repository.getEntityMappings.mockResolvedValue([
          { id: 'm1', organizationId: 'org-1' },
        ]);

        const [row] = await service.getEntityMappings(mockUserId, mockRoles);

        expect(row._permissions).toEqual({ update: false, delete: true });
      });
    });

    describe('findQueryById', () => {
      it('should find query by ID', async () => {
        repository.findQueryById.mockResolvedValue(mockDynatraceQuery);

        const result = await service.findQueryById('query-123', mockUserId, mockRoles);

        expect(result).toEqual(expect.objectContaining({ ...mockDynatraceQuery }));
        expect(result).toHaveProperty('_permissions');
      });

      it('should throw NotFoundException when query not found', async () => {
        repository.findQueryById.mockResolvedValue(null);

        await expect(service.findQueryById('nonexistent', mockUserId, mockRoles)).rejects.toThrow(NotFoundException);
      });
    });

    describe('createQuery', () => {
      const createQueryDto: CreateDynatraceQueryDto = {
        dynatraceConfigId: 'config-123',
        systemUnderTestId: 'sys-123',
        testEnvironment: 'production',
        workload: 'load-test',
        dashboardLabel: 'Performance Dashboard',
        panelId: 1,
        panelTitle: 'Response Time',
        metricUnit: 'ms',
        query: 'timeseries avg(dt.service.response_time)',
        applicationDashboardId: 'dash-123',
      };

      it('should create new query', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.createQuery.mockResolvedValue(mockDynatraceQuery);

        const result = await service.createQuery(createQueryDto, mockUserId, mockRoles);

        expect(result).toEqual(mockDynatraceQuery);
        expect(repository.createQuery).toHaveBeenCalledWith(
          createQueryDto,
          expect.objectContaining({
            organizationId: 'org-123',
            createdBy: mockUserId,
            updatedBy: mockUserId,
          }),
        );
      });

      it('should pass organizationId to ensureArtificialDashboardExists', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.createQuery.mockResolvedValue(mockDynatraceQuery);

        await service.createQuery(createQueryDto, mockUserId, mockRoles);

        expect(repository.ensureArtificialDashboardExists).toHaveBeenCalledWith(
          createQueryDto.systemUnderTestId,
          createQueryDto.testEnvironment,
          createQueryDto.workload,
          createQueryDto.dashboardLabel,
          createQueryDto.applicationDashboardId,
          mockDynatraceConfig.organizationId,
        );
      });

      // A client-minted id put queries under one label on different artificial dashboards,
      // so a request without one gets the deterministic id query/smart derives.
      it('derives the deterministic dashboard id when applicationDashboardId is absent', async () => {
        const { applicationDashboardId: _omit, ...dtoWithoutId } = createQueryDto;
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.findDashboardByLabel.mockResolvedValue(null);
        repository.generateDynatraceDashboardUuid.mockReturnValue('derived-uuid');
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        await service.createQuery(dtoWithoutId, mockUserId, mockRoles);

        expect(repository.createQuery).not.toHaveBeenCalled();
        expect(repository.generateDynatraceDashboardUuid).toHaveBeenCalledWith(
          'sys-123',
          'production',
          'Performance Dashboard',
          'load-test',
        );
        expect(repository.ensureArtificialDashboardExists).toHaveBeenCalledWith(
          'sys-123',
          'production',
          'load-test',
          'Performance Dashboard',
          'derived-uuid',
          mockDynatraceConfig.organizationId,
        );
        expect(repository.createQueryWithSharedUuid).toHaveBeenCalledWith(
          dtoWithoutId,
          'derived-uuid',
          expect.anything(),
        );
      });

      // Deliberate: the host default (USE_utilization, lower is better) is wrong for an
      // arbitrary query such as throughput. A manual query resolves to
      // DEFAULT_COMPARE_CONFIG (unclassified) until a person or a template classifies it.
      it('writes no ds_compare_config row for a manually added query', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.createQuery.mockResolvedValue(mockDynatraceQuery);
        repository.findDashboardByLabel.mockResolvedValue(null);
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        await service.createQuery(createQueryDto, mockUserId, mockRoles);
        const { applicationDashboardId: _omit, ...dtoWithoutId } = createQueryDto;
        await service.createQuery(dtoWithoutId, mockUserId, mockRoles);
        await service.createQuerySmart(createQueryDto, mockUserId, mockRoles);

        expect(repository.createDsCompareConfigForMetric).not.toHaveBeenCalled();
      });
    });

    describe('createQuerySmart', () => {
      const createQueryDto: CreateDynatraceQueryDto = {
        dynatraceConfigId: 'config-123',
        systemUnderTestId: 'sys-123',
        testEnvironment: 'production',
        workload: 'load-test',
        dashboardLabel: 'Performance Dashboard',
        panelId: 1,
        panelTitle: 'Response Time',
        metricUnit: 'ms',
        query: 'timeseries avg(dt.service.response_time)',
        applicationDashboardId: 'dash-123',
      };

      // A dashboard label repeats across scopes by design — copyQueries writes the same
      // label into another workload — so an unscoped match handed the new query another
      // scope's application_dashboard_id AND bypassed the deterministic id beside it,
      // which is the artificial dashboard's only dedupe since it lost grafana_instance_id.
      it('scopes the label reuse lookup to this system, environment and workload', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.findDashboardByLabel.mockResolvedValue(null);
        repository.generateDynatraceDashboardUuid.mockReturnValue('derived-uuid');
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        await service.createQuerySmart(createQueryDto, mockUserId, mockRoles);

        expect(repository.findDashboardByLabel).toHaveBeenCalledWith(
          createQueryDto.dashboardLabel,
          createQueryDto.systemUnderTestId,
          createQueryDto.testEnvironment,
          createQueryDto.workload,
        );
      });

      it('should reuse existing UUID when dashboard label exists', async () => {
        const existingUuid = 'existing-uuid-123';
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.findDashboardByLabel.mockResolvedValue(existingUuid);
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        const result = await service.createQuerySmart(createQueryDto, mockUserId, mockRoles);

        expect(result).toEqual(mockDynatraceQuery);
        expect(repository.findDashboardByLabel).toHaveBeenCalledWith(
          'Performance Dashboard',
          expect.any(String),
          expect.any(String),
          expect.any(String),
        );
        expect(repository.createQueryWithSharedUuid).toHaveBeenCalledWith(
          createQueryDto,
          existingUuid,
          expect.objectContaining({
            organizationId: 'org-123',
            createdBy: mockUserId,
            updatedBy: mockUserId,
          }),
        );
      });

      it('should generate new UUID when dashboard label does not exist', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.findDashboardByLabel.mockResolvedValue(null);
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        const result = await service.createQuerySmart(createQueryDto, mockUserId, mockRoles);

        expect(result).toEqual(mockDynatraceQuery);
        expect(repository.createQueryWithSharedUuid).toHaveBeenCalledWith(
          createQueryDto,
          expect.any(String),
          expect.objectContaining({
            organizationId: 'org-123',
            createdBy: mockUserId,
            updatedBy: mockUserId,
          }),
        );
      });

      it('should pass organizationId to ensureArtificialDashboardExists', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.findDashboardByLabel.mockResolvedValue(null);
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        await service.createQuerySmart(createQueryDto, mockUserId, mockRoles);

        expect(repository.ensureArtificialDashboardExists).toHaveBeenCalledWith(
          createQueryDto.systemUnderTestId,
          createQueryDto.testEnvironment,
          createQueryDto.workload,
          createQueryDto.dashboardLabel,
          expect.any(String),
          mockDynatraceConfig.organizationId,
        );
      });

      // The scope is only as good as the columns it is given. With no system or
      // environment there is nothing to scope BY, so the lookup must be skipped outright
      // rather than run on the label alone — which is the unscoped behaviour this change
      // removed. The deterministic derive beside it is skipped for the same reason, so the
      // id falls through to a randomUUID.
      it('does not look the label up at all when the dto has no system or environment', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        await service.createQuerySmart(
          { ...createQueryDto, systemUnderTestId: undefined, testEnvironment: undefined } as never,
          mockUserId,
          mockRoles,
        );

        expect(repository.findDashboardByLabel).not.toHaveBeenCalled();
        expect(repository.generateDynatraceDashboardUuid).not.toHaveBeenCalled();
        expect(repository.ensureArtificialDashboardExists).not.toHaveBeenCalled();
      });

      // `workload` is optional on the DTO but a column on `dynatrace_queries`, where the
      // rows written without one hold ''. Passing undefined through would make the lookup
      // match nothing, so the reuse arm would never fire for a workload-less query.
      // An absent workload SKIPS the reuse lookup rather than passing ''. Two reasons:
      // TypeORM drops an undefined key from a `where`, so a partial scope would silently
      // become the unscoped lookup this fix removed; and `workload` is NOT NULL, so no row
      // holds '' and the query could only ever miss. The DTO marks all three @IsNotEmpty,
      // so this is unreachable from the one live caller.
      it('skips the reuse lookup entirely when the workload is absent', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.generateDynatraceDashboardUuid.mockReturnValue('derived-uuid');
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        await service.createQuerySmart(
          { ...createQueryDto, workload: undefined } as never,
          mockUserId,
          mockRoles,
        );

        expect(repository.findDashboardByLabel).not.toHaveBeenCalled();
        expect(repository.generateDynatraceDashboardUuid).toHaveBeenCalled();
      });
    });

    describe('bulkImportQuery', () => {
      const dtoList: CreateDynatraceQueryDto[] = [
        {
          dynatraceConfigId: 'config-123',
          systemUnderTestId: 'sys-123',
          testEnvironment: 'production',
          workload: 'load-test',
          dashboardLabel: 'Performance Dashboard',
          panelId: 1,
          panelTitle: 'Response Time',
          metricUnit: 'ms',
          query: 'timeseries avg(dt.service.response_time)',
          applicationDashboardId: 'dash-123',
        },
      ];

      it('should return empty array for empty input', async () => {
        const result = await service.bulkImportQuery([], mockUserId, mockRoles);

        expect(result).toEqual([]);
      });

      it('should generate shared UUID for all metrics by default', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.bulkCreateQueryWithSharedUuid.mockResolvedValue([mockDynatraceQuery]);

        const result = await service.bulkImportQuery(dtoList, mockUserId, mockRoles, true);

        expect(result).toEqual([mockDynatraceQuery]);
        expect(repository.bulkCreateQueryWithSharedUuid).toHaveBeenCalledWith(
          dtoList,
          expect.any(String),
          expect.objectContaining({
            organizationId: 'org-123',
            createdBy: mockUserId,
            updatedBy: mockUserId,
          }),
        );
      });

      it('should use smart logic for individual entries when generateSharedUuid is false', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.findDashboardByLabel.mockResolvedValue(null);
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        const result = await service.bulkImportQuery(dtoList, mockUserId, mockRoles, false);

        expect(result).toEqual([mockDynatraceQuery]);
        expect(repository.findDashboardByLabel).toHaveBeenCalled();
      });

      it('should pass organizationId to ensureArtificialDashboardExists in shared-UUID mode', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.bulkCreateQueryWithSharedUuid.mockResolvedValue([mockDynatraceQuery]);

        await service.bulkImportQuery(dtoList, mockUserId, mockRoles, true);

        expect(repository.ensureArtificialDashboardExists).toHaveBeenCalledWith(
          dtoList[0].systemUnderTestId,
          dtoList[0].testEnvironment,
          dtoList[0].workload,
          dtoList[0].dashboardLabel,
          expect.any(String),
          mockDynatraceConfig.organizationId,
        );
      });

      // Since the artificial dashboard row stopped carrying grafana_instance_id,
      // `ON CONFLICT (id) DO NOTHING` is its only dedupe — uq_application_dashboards_unique
      // has no workload column and NULLs never collide there. A randomUUID here would
      // insert a fresh application_dashboards row on every repeat import of the same scope.
      it('derives the shared UUID deterministically, so a repeat import reuses the row', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.bulkCreateQueryWithSharedUuid.mockResolvedValue([mockDynatraceQuery]);
        repository.generateDynatraceDashboardUuid.mockReturnValue('deterministic-uuid');

        await service.bulkImportQuery(dtoList, mockUserId, mockRoles, true);

        expect(repository.generateDynatraceDashboardUuid).toHaveBeenCalledWith(
          dtoList[0].systemUnderTestId,
          dtoList[0].testEnvironment,
          dtoList[0].dashboardLabel,
          dtoList[0].workload,
        );
        const [, , , , passedId] = repository.ensureArtificialDashboardExists.mock.calls.at(-1);
        expect(passedId).toBe('deterministic-uuid');
        expect(repository.bulkCreateQueryWithSharedUuid).toHaveBeenCalledWith(
          dtoList,
          'deterministic-uuid',
          expect.anything(),
        );
      });
    });

    describe('createHostMetricQueries', () => {
      beforeEach(() => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.ensureArtificialDashboardExists.mockResolvedValue(undefined);
        repository.createQuery.mockResolvedValue(mockDynatraceQuery);
      });

      it('should call requireDynatraceMutationCapability to enforce authorization', async () => {
        await service.createHostMetricQueries(
          'config-123', 'sys-123', 'production', 'load-test',
          'HOST-abc123', 'web-server-01', mockUserId, mockRoles,
        );

        expect(repository.findById).toHaveBeenCalledWith('config-123');
      });

      it('should pass parentOrgId to ensureArtificialDashboardExists', async () => {
        await service.createHostMetricQueries(
          'config-123', 'sys-123', 'production', 'load-test',
          'HOST-abc123', 'web-server-01', mockUserId, mockRoles,
        );

        expect(repository.ensureArtificialDashboardExists).toHaveBeenCalledWith(
          'sys-123',
          'production',
          'load-test',
          'Dynatrace host metrics web-server-01',
          expect.any(String),
          mockDynatraceConfig.organizationId,
        );
      });

      it('should rethrow when ensureArtificialDashboardExists fails', async () => {
        const dbError = new Error('null value in column "organization_id" violates not-null constraint');
        repository.ensureArtificialDashboardExists.mockRejectedValue(dbError);

        await expect(
          service.createHostMetricQueries(
            'config-123', 'sys-123', 'production', 'load-test',
            'HOST-abc123', 'web-server-01', mockUserId, mockRoles,
          ),
        ).rejects.toThrow('null value in column "organization_id"');
      });
    });

    describe('updateQuery', () => {
      const updateQueryDto: UpdateDynatraceQueryDto = {
        query: 'timeseries updated_query = avg(dt.service.response_time)',
        metricUnit: 'seconds',
      };

      it('should update query successfully', async () => {
        repository.findQueryById.mockResolvedValue(mockDynatraceQuery);
        const updatedQuery = { ...mockDynatraceQuery, ...updateQueryDto };
        repository.updateQuery.mockResolvedValue(updatedQuery);

        const result = await service.updateQuery('query-123', updateQueryDto, mockUserId, mockRoles);

        expect(result).toEqual(updatedQuery);
        expect(repository.updateQuery).toHaveBeenCalledWith(
          'query-123',
          updateQueryDto,
          expect.objectContaining({ updatedBy: mockUserId }),
        );
      });

      it('should throw NotFoundException when query not found', async () => {
        repository.findQueryById.mockResolvedValue(null);

        await expect(service.updateQuery('nonexistent', updateQueryDto, mockUserId, mockRoles)).rejects.toThrow(
          NotFoundException
        );
      });

      it('should throw ForbiddenException when caller lacks IntegrationDynatraceUpdate cap in the query org', async () => {
        // Regression: org-non-admins were able to PATCH /api/dynatrace/queries/:id
        // because updateQuery had a Phase-4 TODO instead of a real auth check.
        repository.findQueryById.mockResolvedValue(mockDynatraceQuery);
        const authz = service['authzService'] as unknown as {
          isGlobalAdmin: jest.Mock;
          getCapabilities: jest.Mock;
        };
        authz.isGlobalAdmin.mockReturnValueOnce(false);
        authz.getCapabilities.mockResolvedValueOnce([]); // member with no integration caps

        await expect(
          service.updateQuery('query-123', updateQueryDto, mockUserId, mockRoles),
        ).rejects.toThrow(ForbiddenException);
        expect(repository.updateQuery).not.toHaveBeenCalled();
      });

      it('should throw ForbiddenException when row has null organizationId for non-admins', async () => {
        // Pre-backfill rows are explicitly denied — only the backfill migration
        // (1777600000000) should re-open them by setting organizationId.
        // Post-C35: enforcement is via `getCapabilities(userId, roles, null)` which
        // returns [] for non-admins in production (CapabilitiesService.compute on
        // null org + non-admin systemRoles yields no caps from any source).
        repository.findQueryById.mockResolvedValue({ ...mockDynatraceQuery, organizationId: undefined });
        const authz = service['authzService'] as unknown as {
          isGlobalAdmin: jest.Mock;
          getCapabilities: jest.Mock;
        };
        authz.isGlobalAdmin.mockReturnValueOnce(false);
        authz.getCapabilities.mockResolvedValueOnce([]);

        await expect(
          service.updateQuery('query-123', updateQueryDto, mockUserId, mockRoles),
        ).rejects.toThrow(ForbiddenException);
      });
    });

    describe('deleteQuery', () => {
      it('should delete query successfully', async () => {
        repository.findQueryById.mockResolvedValue(mockDynatraceQuery);
        repository.deleteQuery.mockResolvedValue(undefined);

        await service.deleteQuery('query-123', mockUserId, mockRoles);

        expect(repository.deleteQuery).toHaveBeenCalledWith('query-123');
      });

      it('should throw NotFoundException when query not found', async () => {
        repository.findQueryById.mockResolvedValue(null);

        await expect(service.deleteQuery('nonexistent', mockUserId, mockRoles)).rejects.toThrow(NotFoundException);
      });

      it('should throw ForbiddenException when caller lacks IntegrationDynatraceDelete cap in the query org', async () => {
        // Regression: the original investigation log showed user 41f76071
        // (org-member) successfully deleting a DQL query because deleteQuery
        // skipped the auth check entirely.
        repository.findQueryById.mockResolvedValue(mockDynatraceQuery);
        const authz = service['authzService'] as unknown as {
          isGlobalAdmin: jest.Mock;
          getCapabilities: jest.Mock;
        };
        authz.isGlobalAdmin.mockReturnValueOnce(false);
        authz.getCapabilities.mockResolvedValueOnce([]);

        await expect(
          service.deleteQuery('query-123', mockUserId, mockRoles),
        ).rejects.toThrow(ForbiddenException);
        expect(repository.deleteQuery).not.toHaveBeenCalled();
      });
    });
  });

  describe('SLO Support Methods', () => {
    describe('getDistinctDashboardLabels', () => {
      it('should return distinct dashboard labels', async () => {
        const mockDashboards = [
          { dashboardLabel: 'Performance Dashboard' },
          { dashboardLabel: 'System Dashboard' },
        ];
        repository.getDistinctDashboardLabels.mockResolvedValue(mockDashboards);

        const result = await service.getDistinctDashboardLabels('sys-123', 'production', 'load-test', mockUserId, mockRoles);

        expect(result).toEqual(mockDashboards);
        expect(repository.getDistinctDashboardLabels).toHaveBeenCalledWith(
          'sys-123',
          'production',
          'load-test'
        );
      });
    });

    describe('getPanelTitlesForDashboard', () => {
      it('should return panel titles for dashboard', async () => {
        const mockMetrics = [
          {
            panelTitle: 'Response Time',
            panelId: 1,
            applicationDashboardId: 'dash-123',
            metricUnit: 'ms',
          },
        ];
        repository.getPanelTitlesForDashboard.mockResolvedValue(mockMetrics as any);

        const result = await service.getPanelTitlesForDashboard(
          'sys-123',
          'production',
          'load-test',
          'Performance Dashboard',
          mockUserId,
          mockRoles
        );

        expect(result).toEqual(mockMetrics);
      });
    });
  });

  describe('Entity Mapping Methods', () => {
    describe('getEntityMappings', () => {
      it('should return entity mappings', async () => {
        const mockMappings = [
          {
            id: 'mapping-1',
            dynatraceConfigId: 'config-123',
            systemUnderTestId: 'sys-123',
            testEnvironment: 'production',
            workload: 'load-test',
            entityId: 'entity-123',
            entityDisplayName: 'Service 1',
            entityType: 'SERVICE',
            level: 'sut_testenv_workload' as const,
            dynatraceLabel: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ];
        repository.getEntityMappings.mockResolvedValue(mockMappings as any);

        const result = await service.getEntityMappings(mockUserId, mockRoles, 'sys-123', 'production', 'load-test');

        expect(result).toEqual(mockMappings.map(m => expect.objectContaining({ ...m })));
      });

      it('should return all mappings when no filters provided', async () => {
        const mockMappings: any[] = [];
        repository.getEntityMappings.mockResolvedValue(mockMappings);

        const result = await service.getEntityMappings(mockUserId, mockRoles);

        expect(result).toEqual(mockMappings.map(m => expect.objectContaining({ ...m })));
        // The shared mock is a global admin: no organization filter.
        expect(repository.getEntityMappings).toHaveBeenCalledWith(null, undefined, undefined, undefined);
      });

      // No RLS backstop on a default deploy: the org filter is the only thing keeping
      // another tenant's host mappings (and the config ids behind them) out.
      it('scopes the read to the caller organizations for a non-admin', async () => {
        authzService.isGlobalAdmin.mockReturnValue(false);
        authzService.getAccessibleOrganizations.mockResolvedValue(['org-a']);
        repository.getEntityMappings.mockResolvedValue([]);

        await service.getEntityMappings(mockUserId, mockRoles, 'sys-123', 'production', 'load-test');

        expect(repository.getEntityMappings).toHaveBeenCalledWith(['org-a'], 'sys-123', 'production', 'load-test');
      });
    });

    describe('createEntityMapping', () => {
      const createMappingDto: CreateEntityMappingDto = {
        dynatraceConfigId: 'config-123',
        systemUnderTestId: 'sys-123',
        testEnvironment: 'production',
        workload: 'load-test',
        entityId: 'entity-123',
        entityDisplayName: 'Service 1',
        entityType: 'SERVICE',
        level: 'sut_testenv_workload' as const,
      };

      it('should create entity mapping successfully', async () => {
        const mockMapping = {
          id: 'mapping-1',
          ...createMappingDto,
          dynatraceLabel: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.createEntityMapping.mockResolvedValue(mockMapping as any);

        const result = await service.createEntityMapping(createMappingDto, mockUserId, mockRoles);

        expect(result).toEqual(mockMapping);
        expect(repository.createEntityMapping).toHaveBeenCalledWith(
          createMappingDto,
          expect.objectContaining({
            organizationId: 'org-123',
            createdBy: mockUserId,
            updatedBy: mockUserId,
          }),
        );
      });

      it('should throw ConflictException for duplicate mapping', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.createEntityMapping.mockRejectedValue(
          new Error('Entity already mapped to this system/environment/workload')
        );

        await expect(service.createEntityMapping(createMappingDto, mockUserId, mockRoles)).rejects.toThrow(
          ConflictException
        );
      });
    });

    describe('deleteEntityMapping', () => {
      it('should delete entity mapping successfully', async () => {
        const mockMapping = {
          id: 'mapping-1',
          dynatraceConfigId: 'config-123',
          systemUnderTestId: 'sys-123',
          testEnvironment: 'production',
          workload: 'load-test',
          entityId: 'entity-123',
          entityDisplayName: 'Service 1',
          entityType: 'SERVICE',
          level: 'sut' as const,
          dynatraceLabel: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        repository.getEntityMappingById.mockResolvedValue(mockMapping as any);
        repository.deleteEntityMapping.mockResolvedValue(undefined);

        await service.deleteEntityMapping('mapping-1', mockUserId, mockRoles);

        expect(repository.deleteEntityMapping).toHaveBeenCalledWith('mapping-1');
      });

      it('should throw NotFoundException when mapping not found', async () => {
        repository.getEntityMappingById.mockResolvedValue(null);

        await expect(service.deleteEntityMapping('nonexistent', mockUserId, mockRoles)).rejects.toThrow(
          NotFoundException
        );
      });

      it('deletes the host metric queries a HOST mapping owns', async () => {
        repository.getEntityMappingById.mockResolvedValue({
          id: 'mapping-2',
          dynatraceConfigId: 'config-123',
          systemUnderTestId: 'sys-123',
          testEnvironment: 'production',
          workload: 'load-test',
          entityId: 'HOST-1',
          entityDisplayName: 'web-1',
          entityType: 'HOST',
          level: 'sut_testenv_workload' as const,
        } as any);
        repository.deleteEntityMapping.mockResolvedValue(undefined);

        await service.deleteEntityMapping('mapping-2', mockUserId, mockRoles);

        expect(repository.generateDynatraceDashboardUuid).toHaveBeenCalledWith(
          'sys-123',
          'production',
          'Dynatrace host metrics web-1',
          'load-test',
        );
        expect(repository.deleteHostMetricQueries).toHaveBeenCalledWith('generated-uuid-123');
      });

      it('leaves queries alone for a non-HOST mapping', async () => {
        repository.getEntityMappingById.mockResolvedValue({
          id: 'mapping-3',
          dynatraceConfigId: 'config-123',
          systemUnderTestId: 'sys-123',
          testEnvironment: 'production',
          workload: 'load-test',
          entityId: 'SERVICE-1',
          entityDisplayName: 'checkout',
          entityType: 'SERVICE',
          level: 'sut' as const,
        } as any);
        repository.deleteEntityMapping.mockResolvedValue(undefined);

        await service.deleteEntityMapping('mapping-3', mockUserId, mockRoles);

        expect(repository.deleteHostMetricQueries).not.toHaveBeenCalled();
      });
    });

    describe('updateEntityMappingLabels', () => {
      const mapping = {
        id: 'mapping-1',
        dynatraceConfigId: 'config-123',
        systemUnderTestId: 'sys-123',
        entityId: 'HOST-1',
        entityDisplayName: 'web-1',
        entityType: 'HOST',
        level: 'sut' as const,
        organizationId: 'org-1',
      };

      it('trims, drops blanks and de-duplicates before saving', async () => {
        repository.getEntityMappingById.mockResolvedValue(mapping as any);
        repository.updateEntityMappingLabels.mockResolvedValue({ ...mapping, labels: ['appserver'] } as any);

        await service.updateEntityMappingLabels(
          'mapping-1',
          [' appserver ', 'appserver', '', '   '],
          mockUserId,
          mockRoles,
        );

        expect(repository.updateEntityMappingLabels).toHaveBeenCalledWith(
          'mapping-1',
          ['appserver'],
          mockUserId,
        );
      });

      it('throws NotFoundException for an unknown mapping', async () => {
        repository.getEntityMappingById.mockResolvedValue(null);

        await expect(
          service.updateEntityMappingLabels('nope', ['appserver'], mockUserId, mockRoles),
        ).rejects.toThrow(NotFoundException);
      });
    });
  });

  describe('Metric Names', () => {
    describe('getMetricNames', () => {
      it('should return metric names for test run', async () => {
        const mockMetricNames = ['response_time', 'error_rate', 'throughput'];
        repository.getMetricNames.mockResolvedValue(mockMetricNames);

        const result = await service.getMetricNames(mockUserId, mockRoles, 'test-run-123');

        expect(result).toEqual(mockMetricNames);
        expect(repository.getMetricNames).toHaveBeenCalledWith('test-run-123');
      });

      it('should return all metric names when no test run specified', async () => {
        const mockMetricNames = ['metric1', 'metric2'];
        repository.getMetricNames.mockResolvedValue(mockMetricNames);

        const result = await service.getMetricNames(mockUserId, mockRoles);

        expect(result).toEqual(mockMetricNames);
        expect(repository.getMetricNames).toHaveBeenCalledWith(undefined);
      });
    });
  });

  describe('returns _permissions per config', () => {
    const orgId = 'org-abc';

    const configWithOrg = {
      ...mockDynatraceConfig,
      organizationId: orgId,
    };

    const configNullOrg = {
      ...mockDynatraceConfig,
      id: 'config-legacy',
      organizationId: null,
    };

    let authzService: ReturnType<typeof createAuthorizationServiceMock>;

    beforeEach(async () => {
      // Re-create module so we can grab the authzService reference with getCapabilities mock
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          DynatraceService,
          {
            provide: DynatraceRepository,
            useValue: mockRepositoryFactory(),
          },
          {
            provide: AuthorizationService,
            useValue: createAuthorizationServiceMock(),
          },
          {
            provide: AuditService,
            useValue: {
              logCreate: jest.fn(),
              logUpdate: jest.fn(),
              logDelete: jest.fn(),
            },
          },
          {
            provide: ProxyResolverService,
            useValue: {
              resolve: jest.fn().mockResolvedValue(null),
            },
          },
        ],
      }).compile();

      service = module.get<DynatraceService>(DynatraceService);
      repository = module.get(DynatraceRepository);
      authzService = module.get(AuthorizationService) as any;
    });

    describe('findAll', () => {
      it('org-admin: every config gets update=true and delete=true', async () => {
        authzService.isGlobalAdmin.mockReturnValue(false);
        authzService.getAccessibleOrganizations.mockResolvedValue([orgId]);
        authzService.getCapabilities.mockResolvedValue([
          Capability.IntegrationDynatraceUpdate,
          Capability.IntegrationDynatraceDelete,
        ]);
        repository.findAll.mockResolvedValue([configWithOrg]);

        const result = await service.findAll(mockUserId, mockRoles);

        expect(result).toHaveLength(1);
        expect(result[0]._permissions).toEqual({ update: true, delete: true });
      });

      it('org-member: configs in their org get update=false and delete=false', async () => {
        authzService.isGlobalAdmin.mockReturnValue(false);
        authzService.getAccessibleOrganizations.mockResolvedValue([orgId]);
        // org-member has no integration mutation capabilities
        authzService.getCapabilities.mockResolvedValue([]);
        repository.findAll.mockResolvedValue([configWithOrg]);

        const result = await service.findAll(mockUserId, mockRoles);

        expect(result).toHaveLength(1);
        expect(result[0]._permissions).toEqual({ update: false, delete: false });
      });

      it('global admin: every config gets update=true and delete=true', async () => {
        authzService.isGlobalAdmin.mockReturnValue(true);
        // getCapabilities should not be called for global admin — test the result shape
        repository.findAll.mockResolvedValue([configWithOrg]);

        const result = await service.findAll(mockUserId, ['perfana-admin']);

        expect(result).toHaveLength(1);
        expect(result[0]._permissions).toEqual({ update: true, delete: true });
      });

    });

    describe('findByHost', () => {
      it('returns a config with _permissions shape', async () => {
        authzService.isGlobalAdmin.mockReturnValue(false);
        authzService.isOrganizationMember.mockResolvedValue(true);
        authzService.getCapabilities.mockResolvedValue([
          Capability.IntegrationDynatraceUpdate,
          Capability.IntegrationDynatraceDelete,
        ]);
        repository.findByHost.mockResolvedValue(configWithOrg);

        const result = await service.findByHost(configWithOrg.host, mockUserId, mockRoles);

        expect(result._permissions).toEqual({ update: true, delete: true });
      });

    });
  });

  // ---------------------------------------------------------------------------
  // Audit-logging assertions (Phase 5a, PR9). Every Dynatrace audit call must
  // pass `organizationIdOverride: <row>.organizationId` because all three
  // entities (DynatraceConfig / DynatraceQuery / DynatraceEntityMapping) map
  // their `organization_id` column to the camelCase property `organizationId`,
  // which AuditService.dispatch does not pick up off `ref.organization_id`.
  describe('audit logging (Phase 5a, PR9)', () => {
    describe('DynatraceConfig', () => {
      const createDto: CreateDynatraceConfigDto = {
        host: 'https://example.live.dynatrace.com',
        apiToken: 'dt0c01.test.token',
        dynatraceType: 'saas',
        label: 'Test',
      };

      it('logs CREATE with organizationIdOverride from the persisted config', async () => {
        repository.findByHost.mockResolvedValue(null);
        repository.create.mockResolvedValue(mockDynatraceConfig);
        mockedAxios.get.mockResolvedValue({ data: { totalCount: 1 } });

        await service.create(createDto, mockUserId, mockRoles);

        expect(auditService.logCreate).toHaveBeenCalledTimes(1);
        expect(auditService.logCreate).toHaveBeenCalledWith(
          mockDynatraceConfig,
          { organizationIdOverride: mockDynatraceConfig.organizationId },
        );
      });

      it('logs UPDATE with before/after snapshots and organizationIdOverride', async () => {
        const updateDto: UpdateDynatraceConfigDto = { label: 'Renamed' };
        const before = { ...mockDynatraceConfig };
        const after = { ...mockDynatraceConfig, label: 'Renamed' };
        repository.findById.mockResolvedValue(before);
        repository.update.mockResolvedValue(after);

        await service.update('config-123', updateDto, mockUserId, mockRoles);

        expect(auditService.logUpdate).toHaveBeenCalledTimes(1);
        expect(auditService.logUpdate).toHaveBeenCalledWith(
          before,
          after,
          { organizationIdOverride: before.organizationId },
        );
      });

      it('logs DELETE before repository.delete and uses organizationIdOverride', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.delete.mockResolvedValue(undefined);

        await service.delete('config-123', mockUserId, mockRoles);

        expect(auditService.logDelete).toHaveBeenCalledTimes(1);
        expect(auditService.logDelete).toHaveBeenCalledWith(
          mockDynatraceConfig,
          { organizationIdOverride: mockDynatraceConfig.organizationId },
        );
        // logDelete must run before repository.delete — invocation-order check.
        expect(
          (auditService.logDelete as jest.Mock).mock.invocationCallOrder[0],
        ).toBeLessThan(
          (repository.delete as jest.Mock).mock.invocationCallOrder[0],
        );
      });
    });

    describe('DynatraceQuery', () => {
      const createQueryDto: CreateDynatraceQueryDto = {
        dynatraceConfigId: 'config-123',
        systemUnderTestId: 'sys-123',
        testEnvironment: 'production',
        workload: 'load-test',
        dashboardLabel: 'Performance Dashboard',
        panelId: 1,
        panelTitle: 'Response Time',
        metricUnit: 'ms',
        query: 'timeseries avg(dt.service.response_time)',
        applicationDashboardId: 'dash-123',
      };

      it('createQuery logs CREATE with organizationIdOverride from the persisted query', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.createQuery.mockResolvedValue(mockDynatraceQuery);

        await service.createQuery(createQueryDto, mockUserId, mockRoles);

        expect(auditService.logCreate).toHaveBeenCalledTimes(1);
        const [ref, opts] = (auditService.logCreate as jest.Mock).mock.calls[0];
        // Wrapper preserves the persisted shape so the diff helper can read fields.
        expect(ref).toEqual(expect.objectContaining({ id: mockDynatraceQuery.id }));
        expect(opts).toEqual({ organizationIdOverride: mockDynatraceQuery.organizationId });
      });

      it('createQuerySmart logs CREATE with organizationIdOverride from the persisted query', async () => {
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.findDashboardByLabel.mockResolvedValue(null);
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        await service.createQuerySmart(createQueryDto, mockUserId, mockRoles);

        expect(auditService.logCreate).toHaveBeenCalledTimes(1);
        const [ref, opts] = (auditService.logCreate as jest.Mock).mock.calls[0];
        expect(ref).toEqual(expect.objectContaining({ id: mockDynatraceQuery.id }));
        expect(opts).toEqual({ organizationIdOverride: mockDynatraceQuery.organizationId });
      });

      it('bulkImportQuery logs one CREATE per persisted row in shared-UUID mode', async () => {
        const second = { ...mockDynatraceQuery, id: 'query-456' };
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.bulkCreateQueryWithSharedUuid.mockResolvedValue([
          mockDynatraceQuery,
          second,
        ]);

        await service.bulkImportQuery(
          [createQueryDto, { ...createQueryDto, panelTitle: 'Throughput' }],
          mockUserId,
          mockRoles,
          true,
        );

        expect(auditService.logCreate).toHaveBeenCalledTimes(2);
        const ids = (auditService.logCreate as jest.Mock).mock.calls.map(
          (c) => (c[0] as { id: string }).id,
        );
        expect(ids).toEqual([mockDynatraceQuery.id, second.id]);
      });

      it('bulkImportQuery non-shared-UUID mode delegates to createQuerySmart per row', async () => {
        // Per-row audit happens inside createQuerySmart; this asserts the loop
        // path doesn't double-log or skip rows.
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.findDashboardByLabel.mockResolvedValue(null);
        repository.createQueryWithSharedUuid.mockResolvedValue(mockDynatraceQuery);

        await service.bulkImportQuery([createQueryDto], mockUserId, mockRoles, false);

        expect(auditService.logCreate).toHaveBeenCalledTimes(1);
      });

      it('updateQuery logs UPDATE with before/after snapshots and organizationIdOverride', async () => {
        const updateDto: UpdateDynatraceQueryDto = { metricUnit: 'seconds' };
        const after = { ...mockDynatraceQuery, metricUnit: 'seconds' };
        repository.findQueryById.mockResolvedValue(mockDynatraceQuery);
        repository.updateQuery.mockResolvedValue(after);

        await service.updateQuery('query-123', updateDto, mockUserId, mockRoles);

        expect(auditService.logUpdate).toHaveBeenCalledTimes(1);
        const [before, afterArg, opts] = (auditService.logUpdate as jest.Mock).mock.calls[0];
        expect(before).toEqual(expect.objectContaining({ id: mockDynatraceQuery.id, metricUnit: 'ms' }));
        expect(afterArg).toEqual(expect.objectContaining({ id: mockDynatraceQuery.id, metricUnit: 'seconds' }));
        expect(opts).toEqual({ organizationIdOverride: mockDynatraceQuery.organizationId });
      });

      it('deleteQuery logs DELETE before repository.deleteQuery', async () => {
        repository.findQueryById.mockResolvedValue(mockDynatraceQuery);
        repository.deleteQuery.mockResolvedValue(undefined);

        await service.deleteQuery('query-123', mockUserId, mockRoles);

        expect(auditService.logDelete).toHaveBeenCalledTimes(1);
        const [ref, opts] = (auditService.logDelete as jest.Mock).mock.calls[0];
        expect(ref).toEqual(expect.objectContaining({ id: mockDynatraceQuery.id }));
        expect(opts).toEqual({ organizationIdOverride: mockDynatraceQuery.organizationId });
        expect(
          (auditService.logDelete as jest.Mock).mock.invocationCallOrder[0],
        ).toBeLessThan(
          (repository.deleteQuery as jest.Mock).mock.invocationCallOrder[0],
        );
      });
    });

    describe('DynatraceEntityMapping', () => {
      const createMappingDto: CreateEntityMappingDto = {
        dynatraceConfigId: 'config-123',
        systemUnderTestId: 'sys-123',
        testEnvironment: 'production',
        workload: 'load-test',
        entityId: 'entity-123',
        entityDisplayName: 'Service 1',
        entityType: 'SERVICE',
        level: 'sut_testenv_workload' as const,
      };

      it('createEntityMapping logs CREATE with organizationIdOverride from the parent config', async () => {
        const mockMapping = {
          id: 'mapping-1',
          ...createMappingDto,
          dynatraceLabel: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        repository.findById.mockResolvedValue(mockDynatraceConfig);
        repository.createEntityMapping.mockResolvedValue(mockMapping as any);

        await service.createEntityMapping(createMappingDto, mockUserId, mockRoles);

        expect(auditService.logCreate).toHaveBeenCalledTimes(1);
        const [ref, opts] = (auditService.logCreate as jest.Mock).mock.calls[0];
        // The DTO returned by the repo doesn't carry organizationId on the
        // shape, but the service threaded the parent config's org id through
        // for both ownership and audit scope.
        expect(ref).toEqual(expect.objectContaining({ id: mockMapping.id }));
        expect(opts).toEqual({
          organizationIdOverride: mockDynatraceConfig.organizationId,
        });
      });

      it('deleteEntityMapping logs DELETE before repository.deleteEntityMapping', async () => {
        const mockMapping = {
          id: 'mapping-1',
          dynatraceConfigId: 'config-123',
          systemUnderTestId: 'sys-123',
          testEnvironment: 'production',
          workload: 'load-test',
          entityId: 'entity-123',
          entityDisplayName: 'Service 1',
          entityType: 'SERVICE',
          level: 'sut' as const,
          organizationId: 'org-123',
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        repository.getEntityMappingById.mockResolvedValue(mockMapping as any);
        repository.deleteEntityMapping.mockResolvedValue(undefined);

        await service.deleteEntityMapping('mapping-1', mockUserId, mockRoles);

        expect(auditService.logDelete).toHaveBeenCalledTimes(1);
        const [ref, opts] = (auditService.logDelete as jest.Mock).mock.calls[0];
        expect(ref).toEqual(expect.objectContaining({ id: mockMapping.id }));
        expect(opts).toEqual({ organizationIdOverride: mockMapping.organizationId });
        expect(
          (auditService.logDelete as jest.Mock).mock.invocationCallOrder[0],
        ).toBeLessThan(
          (repository.deleteEntityMapping as jest.Mock).mock.invocationCallOrder[0],
        );
      });
    });
  });

  describe('fetchHostsOverview', () => {
    const start = new Date('2026-07-22T10:00:00.000Z');
    const end = new Date('2026-07-22T10:30:00.000Z');

    const hostMappings = [
      { id: 'm1', entityId: 'HOST-A', entityType: 'HOST', entityDisplayName: 'web-1', dynatraceConfigId: 'config-123', organizationId: 'org-123' },
      { id: 'm2', entityId: 'HOST-B', entityType: 'HOST', entityDisplayName: 'web-2', dynatraceConfigId: 'config-123', organizationId: 'org-123' },
      { id: 'm3', entityId: 'SERVICE-X', entityType: 'SERVICE', entityDisplayName: 'svc', dynatraceConfigId: 'config-123', organizationId: 'org-123' },
    ];

    const metricSeries = (hostId: string, value: number) => ({
      dimensionMap: { 'dt.entity.host': hostId },
      dimensions: [hostId],
      values: [value],
    });

    it('returns avg CPU/mem and problem flag per host, ignoring non-HOST mappings', async () => {
      repository.getEntityMappings.mockResolvedValue(hostMappings as never);
      repository.findById.mockResolvedValue(mockDynatraceConfig as never);
      mockedAxios.get.mockImplementation((url: string) => {
        if (url.endsWith('/api/v2/metrics/query')) {
          // First call = CPU, second = memory; return both hosts each time with distinct values
          return Promise.resolve({ data: { result: [{ data: [metricSeries('HOST-A', 42), metricSeries('HOST-B', 17)] }] } });
        }
        if (url.endsWith('/api/v2/problems')) {
          return Promise.resolve({ data: { problems: [
            { severityLevel: 'PERFORMANCE', affectedEntities: [{ entityId: { id: 'HOST-A' } }] },
            { severityLevel: 'AVAILABILITY', affectedEntities: [{ entityId: { id: 'HOST-A' } }] },
          ] } });
        }
        return Promise.resolve({ data: {} });
      });

      const rows = await service.fetchHostsOverview('sys-1', 'prod', 'load', start, end, mockUserId, mockRoles);

      expect(rows).toHaveLength(2);
      const a = rows.find(r => r.hostId === 'HOST-A')!;
      expect(a).toMatchObject({ displayName: 'web-1', cpuAvg: 42, memAvg: 42, problemCount: 2, worstSeverity: 'AVAILABILITY' });
      const b = rows.find(r => r.hostId === 'HOST-B')!;
      expect(b).toMatchObject({ displayName: 'web-2', cpuAvg: 17, memAvg: 17, problemCount: 0, worstSeverity: null });

      expect(mockedAxios.get).toHaveBeenCalledWith(
        expect.stringContaining('/api/v2/problems'),
        expect.objectContaining({ params: expect.objectContaining({ fields: '+affectedEntities' }) }),
      );
    });

    it('returns [] when there are no HOST mappings', async () => {
      repository.getEntityMappings.mockResolvedValue([
        { id: 'm3', entityId: 'SERVICE-X', entityType: 'SERVICE', entityDisplayName: 'svc', dynatraceConfigId: 'config-123', organizationId: 'org-123' },
      ] as never);
      const rows = await service.fetchHostsOverview('sys-1', 'prod', 'load', start, end, mockUserId, mockRoles);
      expect(rows).toEqual([]);
      expect(repository.findById).not.toHaveBeenCalled();
    });

    it('null-fills metrics for hosts with no metric data', async () => {
      repository.getEntityMappings.mockResolvedValue([hostMappings[0]] as never);
      repository.findById.mockResolvedValue(mockDynatraceConfig as never);
      mockedAxios.get.mockResolvedValue({ data: { result: [{ data: [] }], problems: [] } });
      const rows = await service.fetchHostsOverview('sys-1', 'prod', 'load', start, end, mockUserId, mockRoles);
      expect(rows[0]).toMatchObject({ hostId: 'HOST-A', cpuAvg: null, memAvg: null, problemCount: 0 });
    });

    it('fails soft: a config whose Dynatrace call rejects still lists its hosts with null metrics', async () => {
      repository.getEntityMappings.mockResolvedValue([hostMappings[0]] as never);
      repository.findById.mockResolvedValue(mockDynatraceConfig as never);
      mockedAxios.get.mockRejectedValue(new Error('boom'));
      const rows = await service.fetchHostsOverview('sys-1', 'prod', 'load', start, end, mockUserId, mockRoles);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ hostId: 'HOST-A', cpuAvg: null, memAvg: null, problemCount: 0, worstSeverity: null });
    });
  });

  describe('fetchHostsReport', () => {
    const start = new Date('2026-07-22T10:00:00.000Z');
    const end = new Date('2026-07-22T10:30:00.000Z');
    const hostMappings = [
      { id: 'm1', entityId: 'HOST-A', entityType: 'HOST', entityDisplayName: 'web-1', dynatraceConfigId: 'config-123', organizationId: 'org-123', labels: ['web'] },
      { id: 'm2', entityId: 'HOST-B', entityType: 'HOST', entityDisplayName: 'web-2', dynatraceConfigId: 'config-123', organizationId: 'org-123', labels: [] },
    ];
    const series = (hostId: string, value: number) => ({ dimensionMap: { 'dt.entity.host': hostId }, values: [value] });

    it('queries only the requested columns, in one batch per config, and fills cores/memory from /entities', async () => {
      repository.getEntityMappings.mockResolvedValue(hostMappings as never);
      repository.findById.mockResolvedValue(mockDynatraceConfig as never);
      mockedAxios.get.mockImplementation((url: string, cfg?: { params?: { metricSelector?: string } }) => {
        if (url.endsWith('/api/v2/metrics/query')) {
          const sel = cfg?.params?.metricSelector ?? '';
          if (sel.startsWith('builtin:host.cpu.usage')) return Promise.resolve({ data: { result: [{ data: [series('HOST-A', 42)] }] } });
          if (sel.startsWith('builtin:host.net.nic.traffic')) {
            expect(sel).toBe('builtin:host.net.nic.traffic:splitBy("dt.entity.host")');
            return Promise.resolve({ data: { result: [{ data: [series('HOST-A', 1e6), series('HOST-B', 2e6)] }] } });
          }
          return Promise.reject(new Error(`unexpected selector ${sel}`));
        }
        if (url.endsWith('/api/v2/entities')) {
          return Promise.resolve({ data: { entities: [{ entityId: 'HOST-A', properties: { cpuCores: 8, memoryTotal: 1024 } }] } });
        }
        return Promise.reject(new Error(`unexpected url ${url}`));
      });

      const rows = await service.fetchHostsReport('sys-1', 'prod', 'load', start, end, { hostIds: [], columns: ['cpu', 'network'] });

      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual({ hostId: 'HOST-A', displayName: 'web-1', labels: ['web'], cpuAvg: 42, cpuCores: 8, networkAvg: 1e6 });
      expect(rows[1]).toEqual({ hostId: 'HOST-B', displayName: 'web-2', labels: [], cpuAvg: null, cpuCores: null, networkAvg: 2e6 });
      // cpu + network + entities; no memory, disk or problems call
      expect(mockedAxios.get).toHaveBeenCalledTimes(3);
    });

    it('narrows to hostIds and fails soft per call', async () => {
      repository.getEntityMappings.mockResolvedValue(hostMappings as never);
      repository.findById.mockResolvedValue(mockDynatraceConfig as never);
      mockedAxios.get.mockImplementation((url: string) =>
        url.endsWith('/api/v2/entities')
          ? Promise.resolve({ data: { entities: [{ entityId: 'HOST-B', properties: { cpuCores: 2 } }] } })
          : Promise.reject(new Error('503')),
      );

      const rows = await service.fetchHostsReport('sys-1', 'prod', 'load', start, end, { hostIds: ['HOST-B'], columns: ['cpu', 'problems'] });

      expect(rows).toEqual([
        { hostId: 'HOST-B', displayName: 'web-2', labels: [], cpuAvg: null, cpuCores: 2, problemCount: 0, worstSeverity: null },
      ]);
    });
  });

  describe('Host metric parity and copy-to-scope', () => {
    const hostSpec = {
      dynatraceConfigId: 'config-123',
      systemUnderTestId: 'sys-123',
      testEnvironment: 'production',
      workload: 'load-test',
    };

    beforeEach(() => {
      repository.findById.mockResolvedValue(mockDynatraceConfig as never);
      authzService.getCapabilities.mockResolvedValue(GLOBAL_ADMIN_CAPABILITIES);
      repository.ensureArtificialDashboardExists.mockResolvedValue(undefined as never);
      repository.createQuery.mockImplementation((dto: { panelTitle: string }) =>
        Promise.resolve({ id: `q-${dto.panelTitle}`, panelId: 1, ...dto }) as never,
      );
    });

    // The bug this exists for: the card and the stored queries each had their own
    // copy of the selector list and quietly disagreed. They now share HOST_METRICS,
    // and nothing but this test notices if one side grows a private copy again.
    it('collects exactly the selectors the host detail graphs query', async () => {
      await service.createHostMetricQueries(
        hostSpec.dynatraceConfigId,
        hostSpec.systemUnderTestId,
        hostSpec.testEnvironment,
        hostSpec.workload,
        'HOST-ABC',
        'web-1',
        mockUserId,
        mockRoles,
      );
      const stored = repository.createQuery.mock.calls
        .map(([dto]) => (dto as { query: string }).query)
        .sort();

      mockedAxios.get.mockResolvedValue({ data: { result: [] } });
      await service.fetchHostMetrics(
        'HOST-ABC',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-01T01:00:00Z'),
        hostSpec.dynatraceConfigId,
        mockUserId,
        mockRoles,
      );
      const drawn = mockedAxios.get.mock.calls
        .map(([, cfg]) => (cfg as { params: { metricSelector: string } }).params.metricSelector)
        .sort();

      expect(stored).toEqual(drawn);
      // Every disk metric carries a dt.entity.disk dimension, so it returns one
      // series per disk without an explicit fold. Dropping the splitBy() is how the
      // card came to plot one arbitrary disk labelled as the whole host.
      const disk = stored.filter((q) => q.includes('builtin:host.disk.'));
      expect(disk).toHaveLength(5);
      expect(disk.every((q) => q.includes(':splitBy()'))).toBe(true);
      expect(stored.some((q) => q.includes('utilTime'))).toBe(false);
    });

    describe('copyQueries', () => {
      const copyDto = {
        sourceSystemUnderTestId: 'sys-123',
        sourceTestEnvironment: 'production',
        sourceWorkload: 'load-test',
        targetSystemUnderTestId: 'sys-456',
        targetTestEnvironment: 'acceptance',
        targetWorkload: 'soak',
        conflictStrategy: 'skip' as const,
      };

      it('re-derives the target dashboard id instead of carrying the source one', async () => {
        repository.findQueryBySystemAndEnvironment
          .mockResolvedValueOnce([mockDynatraceQuery] as never)
          .mockResolvedValueOnce([] as never);
        repository.generateDynatraceDashboardUuid.mockReturnValue('target-dash-uuid');

        const result = await service.copyQueries(copyDto, mockUserId, mockRoles);

        expect(result).toEqual({ copied: 1, skipped: 0, total: 1 });
        expect(repository.generateDynatraceDashboardUuid).toHaveBeenCalledWith(
          'sys-456',
          'acceptance',
          mockDynatraceQuery.dashboardLabel,
          'soak',
        );
        const [dto] = repository.createQuery.mock.calls[0] as [Record<string, unknown>];
        expect(dto.applicationDashboardId).toBe('target-dash-uuid');
        expect(dto.applicationDashboardId).not.toBe(mockDynatraceQuery.applicationDashboardId);
        expect(dto.systemUnderTestId).toBe('sys-456');
        expect(dto.workload).toBe('soak');
      });

      it('skips a dashboard-label + panel-title match, and overwrites on request', async () => {
        const conflicting = { ...mockDynatraceQuery, id: 'query-target' };
        repository.findQueryBySystemAndEnvironment
          .mockResolvedValueOnce([mockDynatraceQuery] as never)
          .mockResolvedValueOnce([conflicting] as never);

        expect(await service.copyQueries(copyDto, mockUserId, mockRoles)).toEqual({
          copied: 0, skipped: 1, total: 1,
        });
        expect(repository.createQuery).not.toHaveBeenCalled();

        repository.findQueryBySystemAndEnvironment
          .mockResolvedValueOnce([mockDynatraceQuery] as never)
          .mockResolvedValueOnce([conflicting] as never);
        repository.findQueryById.mockResolvedValue(conflicting as never);
        repository.updateQuery.mockResolvedValue(conflicting as never);

        expect(
          await service.copyQueries({ ...copyDto, conflictStrategy: 'overwrite' }, mockUserId, mockRoles),
        ).toEqual({ copied: 1, skipped: 0, total: 1 });
        expect(repository.updateQuery).toHaveBeenCalledWith(
          'query-target', expect.objectContaining({ query: mockDynatraceQuery.query }), expect.anything(),
        );
      });

      it('refuses a target system in another organization', async () => {
        repository.findQueryBySystemAndEnvironment.mockResolvedValueOnce([mockDynatraceQuery] as never);
        repository.getSystemOrganizationId.mockResolvedValue('org-other');

        await expect(service.copyQueries(copyDto, mockUserId, mockRoles)).rejects.toThrow(BadRequestException);
        expect(repository.createQuery).not.toHaveBeenCalled();
      });
    });

    describe('copyEntityMappings', () => {
      const hostMapping = {
        id: 'map-1',
        dynatraceConfigId: 'config-123',
        systemUnderTestId: 'sys-123',
        testEnvironment: 'production',
        workload: 'load-test',
        entityId: 'HOST-ABC',
        entityDisplayName: 'web-1',
        entityType: 'HOST',
        level: 'sut_testenv_workload',
        labels: ['appserver'],
        organizationId: 'org-123',
      };
      const copyDto = {
        sourceSystemUnderTestId: 'sys-123',
        sourceTestEnvironment: 'production',
        sourceWorkload: 'load-test',
        targetSystemUnderTestId: 'sys-456',
        targetTestEnvironment: 'acceptance',
        targetWorkload: 'soak',
        conflictStrategy: 'skip' as const,
      };

      it('copies a HOST into the target scope together with its metric queries', async () => {
        repository.getEntityMappings
          .mockResolvedValueOnce([hostMapping] as never)
          .mockResolvedValueOnce([] as never);
        repository.createEntityMapping.mockResolvedValue(hostMapping as never);

        const result = await service.copyEntityMappings(copyDto, mockUserId, mockRoles);

        expect(result).toEqual({ copied: 1, skipped: 0, total: 1 });
        expect(repository.createEntityMapping).toHaveBeenCalledWith(
          expect.objectContaining({
            systemUnderTestId: 'sys-456',
            testEnvironment: 'acceptance',
            workload: 'soak',
            entityId: 'HOST-ABC',
            labels: ['appserver'],
          }),
          expect.anything(),
        );
        // The eight metric queries are what make a copied host collect anything.
        expect(repository.createQuery).toHaveBeenCalled();
      });

      it('does not re-create host queries the target dashboard already holds', async () => {
        repository.getEntityMappings
          .mockResolvedValueOnce([hostMapping] as never)
          .mockResolvedValueOnce([] as never);
        repository.createEntityMapping.mockResolvedValue(hostMapping as never);
        repository.countQueriesForDashboard.mockResolvedValue(8);

        await service.copyEntityMappings(copyDto, mockUserId, mockRoles);

        expect(repository.createQuery).not.toHaveBeenCalled();
      });

      it('keeps a system-level mapping system-level, with no environment or workload', async () => {
        const sutMapping = {
          ...hostMapping, id: 'map-2', level: 'sut', entityType: 'SERVICE',
          testEnvironment: undefined, workload: undefined,
        };
        repository.getEntityMappings
          .mockResolvedValueOnce([sutMapping] as never)
          .mockResolvedValueOnce([] as never);
        repository.createEntityMapping.mockResolvedValue(sutMapping as never);

        await service.copyEntityMappings(copyDto, mockUserId, mockRoles);

        expect(repository.createEntityMapping).toHaveBeenCalledWith(
          expect.objectContaining({ testEnvironment: undefined, workload: undefined }),
          expect.anything(),
        );
      });

      it('skips an entity already mapped in the target scope', async () => {
        repository.getEntityMappings
          .mockResolvedValueOnce([hostMapping] as never)
          .mockResolvedValueOnce([
            { ...hostMapping, id: 'map-target', systemUnderTestId: 'sys-456', testEnvironment: 'acceptance', workload: 'soak' },
          ] as never);

        expect(await service.copyEntityMappings(copyDto, mockUserId, mockRoles)).toEqual({
          copied: 0, skipped: 1, total: 1,
        });
        expect(repository.createEntityMapping).not.toHaveBeenCalled();
      });
    });
  });

  // A Dynatrace config row carries the tenant's host and API token, and these three
  // reads make the server call that tenant's Dynatrace on the caller's behalf. Until
  // the config was scoped any authenticated user could name another org's config id.
  describe('host reads refuse a Dynatrace config from another organization', () => {
    const foreignConfig = { id: 'cfg-other', organizationId: 'org-other', host: 'https://other.live.dynatrace.com', apiToken: 'secret', useProxy: false };
    const start = new Date('2026-01-01T00:00:00Z');
    const end = new Date('2026-01-01T01:00:00Z');

    beforeEach(() => {
      authzService.isGlobalAdmin.mockReturnValue(false);
      authzService.getAccessibleOrganizations.mockResolvedValue(['org-mine']);
      repository.findById.mockResolvedValue(foreignConfig as never);
      mockedAxios.get.mockReset();
    });

    it.each([
      ['fetchHostMetrics', () => service.fetchHostMetrics('HOST-1', start, end, 'cfg-other', mockUserId, mockRoles)],
      ['fetchHostProblems', () => service.fetchHostProblems('HOST-1', start, end, 'cfg-other', mockUserId, mockRoles)],
      ['fetchHostProperties', () => service.fetchHostProperties('HOST-1', 'cfg-other', mockUserId, mockRoles)],
    ])('%s answers 404 and never calls Dynatrace', async (_name, call) => {
      await expect(call()).rejects.toBeInstanceOf(NotFoundException);
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('answers the same 404 as a config that does not exist', async () => {
      const foreign = await service.fetchHostProblems('HOST-1', start, end, 'cfg-other', mockUserId, mockRoles).catch((e: Error) => e.message);
      repository.findById.mockResolvedValue(null as never);
      const missing = await service.fetchHostProblems('HOST-1', start, end, 'cfg-other', mockUserId, mockRoles).catch((e: Error) => e.message);
      expect(foreign).toBe(missing);
    });

    it('still serves a config in the caller organization', async () => {
      repository.findById.mockResolvedValue({ ...foreignConfig, organizationId: 'org-mine' } as never);
      mockedAxios.get.mockResolvedValue({ data: { problems: [] } });
      await expect(service.fetchHostProblems('HOST-1', start, end, 'cfg-other', mockUserId, mockRoles)).resolves.toEqual([]);
    });

    it('lets a global admin read any config', async () => {
      authzService.isGlobalAdmin.mockReturnValue(true);
      mockedAxios.get.mockResolvedValue({ data: { problems: [] } });
      await expect(service.fetchHostProblems('HOST-1', start, end, 'cfg-other', mockUserId, ['perfana-admin'])).resolves.toEqual([]);
    });
  });

  // The remaining config reads from TODOS.md (RBAC): each resolved a config — host and
  // API token — with no organization check and then queried that tenant's Dynatrace.
  describe('remaining config reads refuse another organization', () => {
    const foreign = { ...mockDynatraceConfig, id: 'cfg-other', organizationId: 'org-other' };
    const mine = { ...mockDynatraceConfig, id: 'cfg-mine', organizationId: 'org-mine' };

    beforeEach(() => {
      authzService.isGlobalAdmin.mockReturnValue(false);
      authzService.getAccessibleOrganizations.mockResolvedValue(['org-mine']);
      mockedAxios.get.mockReset();
    });

    it('fetchEntities answers 404 for another organization config id', async () => {
      repository.findById.mockResolvedValue(foreign as never);
      await expect(service.fetchEntities(mockUserId, mockRoles, 'HOST', undefined, 'cfg-other')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('fetchEntities without an id falls back to a config in the caller organizations only', async () => {
      repository.findAllInOrgs.mockResolvedValue([]);
      await expect(service.fetchEntities(mockUserId, mockRoles)).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.findAllInOrgs).toHaveBeenCalledWith(['org-mine']);
      expect(repository.findAll).not.toHaveBeenCalled();
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('fetchRequestAttributes resolves the host within the caller organizations, 404 outside them', async () => {
      repository.findByHostInOrgs.mockResolvedValue([]);
      await expect(
        service.fetchRequestAttributes('https://shared.live.dynatrace.com/', mockUserId, mockRoles),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repository.findByHostInOrgs).toHaveBeenCalledWith('https://shared.live.dynatrace.com', ['org-mine']);
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('fetchRequestAttributes refuses (409) rather than picking when two configs share the host', async () => {
      repository.findByHostInOrgs.mockResolvedValue([mine, { ...mine, id: 'cfg-mine-2' }] as never);
      await expect(
        service.fetchRequestAttributes('https://shared.live.dynatrace.com', mockUserId, mockRoles),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('findByHost no longer lets another organization row hide the caller own config', async () => {
      repository.findByHost.mockResolvedValue(foreign as never);
      repository.findByHostInOrgs.mockResolvedValue([mine] as never);
      const result = await service.findByHost(mine.host, mockUserId, mockRoles);
      expect(result.id).toBe('cfg-mine');
    });

    it('getRequestAttributesForConfig answers 404 for another organization config', async () => {
      repository.findById.mockResolvedValue(foreign as never);
      await expect(service.getRequestAttributesForConfig('cfg-other', mockUserId, mockRoles)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('getRequestAttributesForConfig queries with its own config, never re-resolving by host', async () => {
      repository.findById.mockResolvedValue({ ...mine, apiToken: 'mine-token' } as never);
      repository.findByHostInOrgs.mockResolvedValue([{ ...foreign, apiToken: 'other-token' }] as never);
      mockedAxios.get.mockResolvedValue({ data: { values: [] } });

      await service.getRequestAttributesForConfig('cfg-mine', mockUserId, mockRoles);

      expect(repository.findByHostInOrgs).not.toHaveBeenCalled();
      const [, cfg] = mockedAxios.get.mock.calls[0] as [string, { headers: { Authorization: string } }];
      expect(cfg.headers.Authorization).toBe('Api-Token mine-token');
    });

    it('the hosts overview never queries a config whose organization differs from its mapping', async () => {
      repository.getEntityMappings.mockResolvedValue([
        { id: 'm1', entityId: 'HOST-A', entityType: 'HOST', entityDisplayName: 'web-1', dynatraceConfigId: 'cfg-other', organizationId: 'org-mine' },
      ] as never);
      repository.findById.mockResolvedValue(foreign as never);

      const rows = await service.fetchHostsOverview('sut', 'env', 'wl', new Date(0), new Date(1), mockUserId, mockRoles);

      expect(mockedAxios.get).not.toHaveBeenCalled();
      expect(rows).toEqual([expect.objectContaining({ hostId: 'HOST-A', cpuAvg: null, memAvg: null })]);
    });

    it('the hosts report applies the same check', async () => {
      repository.getEntityMappings.mockResolvedValue([
        { id: 'm1', entityId: 'HOST-A', entityType: 'HOST', entityDisplayName: 'web-1', dynatraceConfigId: 'cfg-other', organizationId: 'org-mine', labels: [] },
      ] as never);
      repository.findById.mockResolvedValue(foreign as never);

      await service.fetchHostsReport('sut', 'env', 'wl', new Date(0), new Date(1), { columns: ['cpu'] as never });

      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('copyEntityMappings reads its source within the caller organizations', async () => {
      repository.getEntityMappings.mockResolvedValue([]);
      const result = await service.copyEntityMappings(
        { sourceSystemUnderTestId: 'sut-other', targetSystemUnderTestId: 'sut-mine' } as never,
        mockUserId,
        mockRoles,
      );
      expect(repository.getEntityMappings.mock.calls[0][0]).toEqual(['org-mine']);
      expect(result).toEqual({ copied: 0, skipped: 0, total: 0 });
    });
  });
});
