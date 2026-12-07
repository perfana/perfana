/**
 * PyroscopeInstancesService — Phase 5a audit-logging assertions.
 *
 * Scope: this spec is intentionally scoped to the audit invariants added in
 * PR11. Broader CRUD / connection-test coverage is tracked separately.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { Repository } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Logger } from '@nestjs/common';
import { PyroscopeInstancesService } from './pyroscope-instances.service';
import { PyroscopeInstance as PyroscopeInstanceEntity } from '../../entities';
import { createAuthorizationServiceMock } from '../../../test/mocks/authorization-service.mock';
import { AuthorizationService } from '../../common/services/authorization.service';
import { AuditService } from '../audit/audit.service';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';

describe('PyroscopeInstancesService', () => {
  let service: PyroscopeInstancesService;
  let repository: jest.Mocked<Repository<PyroscopeInstanceEntity>>;
  let auditService: jest.Mocked<AuditService>;
  let proxyResolver: { resolve: jest.Mock };

  const mockUserId = 'test-user-id';
  const mockRoles = ['user'];
  const mockOrgId = 'org-pyro-1';

  const createMockEntity = (overrides?: Partial<PyroscopeInstanceEntity>): PyroscopeInstanceEntity => ({
    id: 'pi-1',
    label: 'Test Pyroscope',
    pyroscopeUrl: 'https://pyro.example.com',
    backendUrl: undefined,
    pyroscopeStandAlone: false,
    organizationId: mockOrgId,
    teamId: undefined,
    createdBy: mockUserId,
    updatedBy: mockUserId,
    createdAt: new Date('2026-05-03T10:00:00Z'),
    updatedAt: new Date('2026-05-03T10:00:00Z'),
    ...overrides,
  } as PyroscopeInstanceEntity);

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PyroscopeInstancesService,
        {
          provide: getRepositoryToken(PyroscopeInstanceEntity),
          useValue: {
            findOne: jest.fn(),
            create: jest.fn(),
            save: jest.fn(),
            remove: jest.fn(),
          },
        },
        {
          provide: AuthorizationService,
          useValue: {
            ...createAuthorizationServiceMock(),
            getAccessibleOrganizations: jest.fn().mockResolvedValue([mockOrgId]),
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
        {
          provide: ProxyResolverService,
          useValue: { resolve: jest.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();

    service = module.get<PyroscopeInstancesService>(PyroscopeInstancesService);
    repository = module.get(getRepositoryToken(PyroscopeInstanceEntity));
    auditService = module.get(AuditService);
    proxyResolver = module.get(ProxyResolverService);

    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('audit logging (Phase 5a, PR11)', () => {
    it('logs CREATE with organizationIdOverride from the persisted instance', async () => {
      const created = createMockEntity({ id: 'pi-create', label: 'Created' });
      repository.create.mockReturnValue(created);
      repository.save.mockResolvedValue(created);

      await service.create(
        {
          label: 'Created',
          pyroscopeUrl: 'https://pyro.new.com',
          pyroscopeStandAlone: false,
        } as never,
        mockUserId,
        mockRoles,
      );

      expect(auditService.logCreate).toHaveBeenCalledTimes(1);
      expect(auditService.logCreate).toHaveBeenCalledWith(
        created,
        { organizationIdOverride: mockOrgId },
      );
    });

    it('logs UPDATE with cloned before-snapshot and organizationIdOverride', async () => {
      const before = createMockEntity({ id: 'pi-update', label: 'Original' });
      repository.findOne.mockResolvedValue(before);
      repository.save.mockImplementation(async (e) => e as PyroscopeInstanceEntity);

      await service.update(
        'pi-update',
        { label: 'Renamed' } as never,
        mockUserId,
        mockRoles,
      );

      expect(auditService.logUpdate).toHaveBeenCalledTimes(1);
      const [beforeArg, afterArg, opts] = (auditService.logUpdate as jest.Mock).mock.calls[0];
      expect(beforeArg).toEqual(expect.objectContaining({ id: 'pi-update', label: 'Original' }));
      expect(afterArg).toEqual(expect.objectContaining({ id: 'pi-update', label: 'Renamed' }));
      expect(opts).toEqual({ organizationIdOverride: mockOrgId });
    });

    it('logs DELETE before repository.remove', async () => {
      const entity = createMockEntity({ id: 'pi-delete' });
      repository.findOne.mockResolvedValue(entity);
      repository.remove.mockResolvedValue(entity);

      await service.remove('pi-delete', mockUserId, mockRoles);

      expect(auditService.logDelete).toHaveBeenCalledTimes(1);
      expect(auditService.logDelete).toHaveBeenCalledWith(
        entity,
        { organizationIdOverride: mockOrgId },
      );
      expect(
        (auditService.logDelete as jest.Mock).mock.invocationCallOrder[0],
      ).toBeLessThan(
        (repository.remove as jest.Mock).mock.invocationCallOrder[0],
      );
    });
  });

  describe('basic auth credentials (migration 1847)', () => {
    const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;

    it('never returns the password, only whether one is stored', async () => {
      repository.findOne.mockResolvedValue(createMockEntity({ username: 'svc', password: 's3cret', useProxy: true }));

      const dto = await service.findOne('pi-1', mockUserId, mockRoles);

      expect(dto).toEqual(expect.objectContaining({ username: 'svc', has_password: true, use_proxy: true }));
      expect(JSON.stringify(dto)).not.toContain('s3cret');
      expect(dto).not.toHaveProperty('password');
    });

    it('stores trimmed credentials on create and blank ones as null', async () => {
      repository.create.mockImplementation((e) => e as PyroscopeInstanceEntity);
      repository.save.mockImplementation(async (e) => ({ ...createMockEntity(), ...(e as object) }) as PyroscopeInstanceEntity);

      await service.create({ label: 'a', pyroscopeUrl: 'https://p', username: ' svc ', password: 'pw' } as never, mockUserId, mockRoles);
      expect(repository.create).toHaveBeenLastCalledWith(expect.objectContaining({ username: 'svc', password: 'pw' }));

      await service.create({ label: 'b', pyroscopeUrl: 'https://p', username: '', password: '' } as never, mockUserId, mockRoles);
      expect(repository.create).toHaveBeenLastCalledWith(expect.objectContaining({ username: null, password: null }));
    });

    it('keeps the stored password when the key is absent, and clears it on null or empty', async () => {
      repository.save.mockImplementation(async (e) => e as PyroscopeInstanceEntity);

      repository.findOne.mockResolvedValue(createMockEntity({ username: 'svc', password: 'old' }));
      await service.update('pi-1', { label: 'x' } as never, mockUserId, mockRoles);
      expect(repository.save).toHaveBeenLastCalledWith(expect.objectContaining({ username: 'svc', password: 'old' }));

      repository.findOne.mockResolvedValue(createMockEntity({ username: 'svc', password: 'old' }));
      await service.update('pi-1', { password: null } as never, mockUserId, mockRoles);
      expect(repository.save).toHaveBeenLastCalledWith(expect.objectContaining({ password: null }));

      repository.findOne.mockResolvedValue(createMockEntity({ username: 'svc', password: 'old' }));
      await service.update('pi-1', { username: '', password: '' } as never, mockUserId, mockRoles);
      expect(repository.save).toHaveBeenLastCalledWith(expect.objectContaining({ username: null, password: null }));
    });

    it('refuses to point a stored password at a new URL unless it is entered again', async () => {
      repository.save.mockImplementation(async (e) => e as PyroscopeInstanceEntity);
      repository.findOne.mockResolvedValue(createMockEntity({ username: 'svc', password: 'old' }));

      await expect(
        service.update('pi-1', { backendUrl: 'https://elsewhere.example.com' } as never, mockUserId, mockRoles),
      ).rejects.toThrow('Changing the Pyroscope URL needs the password entered again');
      expect(repository.save).not.toHaveBeenCalled();

      repository.findOne.mockResolvedValue(createMockEntity({ username: 'svc', password: 'old' }));
      await service.update('pi-1', { backendUrl: 'https://elsewhere.example.com', password: 'new' } as never, mockUserId, mockRoles);
      expect(repository.save).toHaveBeenLastCalledWith(expect.objectContaining({ password: 'new', backendUrl: 'https://elsewhere.example.com' }));
    });

    describe('test connection', () => {
      let fetchMock: jest.SpyInstance;

      beforeEach(() => {
        fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
      });
      afterEach(() => fetchMock.mockRestore());

      const sentAuth = () => (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;

      it('really calls Pyroscope, with the entered credentials, at the backend URL', async () => {
        const result = await service.testConnectionWithParams(
          { pyroscopeUrl: 'https://ui.example.com', backendUrl: 'https://api.example.com/', username: 'svc', password: 'pw' },
          mockUserId, mockRoles,
        );

        expect(result.success).toBe(true);
        expect(String(fetchMock.mock.calls[0][0])).toMatch(/^https:\/\/api\.example\.com\/pyroscope\/render\?/);
        expect(sentAuth().Authorization).toBe(basic('svc', 'pw'));
      });

      it('sends no Authorization header without both a username and a password', async () => {
        await service.testConnectionWithParams({ pyroscopeUrl: 'https://p.example.com', username: 'svc' }, mockUserId, mockRoles);
        expect(sentAuth().Authorization).toBeUndefined();
      });

      it('on edit, uses the stored credentials while the URL is unchanged', async () => {
        repository.findOne.mockResolvedValue(createMockEntity({ username: 'svc', password: 'stored' }));

        await service.testConnectionWithParams(
          { pyroscopeUrl: 'https://pyro.example.com', instanceId: '11111111-1111-1111-1111-111111111111' },
          mockUserId, mockRoles,
        );

        expect(sentAuth().Authorization).toBe(basic('svc', 'stored'));
      });

      it('on edit, withholds the stored password from a changed URL and says so', async () => {
        repository.findOne.mockResolvedValue(createMockEntity({ username: 'svc', password: 'stored' }));
        fetchMock.mockResolvedValue(new Response('', { status: 401 }));

        const result = await service.testConnectionWithParams(
          { pyroscopeUrl: 'https://other.example.com', instanceId: '11111111-1111-1111-1111-111111111111' },
          mockUserId, mockRoles,
        );

        expect(sentAuth().Authorization).toBeUndefined();
        expect(result.success).toBe(false);
        expect(result.message).toContain('requires a login');
        expect(result.message).toContain('enter it again');
      });

      it('reports refused credentials and a missing API distinctly', async () => {
        fetchMock.mockResolvedValue(new Response('', { status: 403 }));
        const refused = await service.testConnectionWithParams(
          { pyroscopeUrl: 'https://p.example.com', username: 'svc', password: 'bad' }, mockUserId, mockRoles,
        );
        expect(refused).toEqual({ success: false, message: expect.stringContaining('refused the username and password') });

        fetchMock.mockResolvedValue(new Response('', { status: 404 }));
        const missing = await service.testConnectionWithParams({ pyroscopeUrl: 'https://p.example.com' }, mockUserId, mockRoles);
        expect(missing.message).toContain('No Pyroscope API');
      });

      it('routes a saved instance through its organization proxy', async () => {
        repository.findOne.mockResolvedValue(createMockEntity({ useProxy: true, username: 'svc', password: 'pw' }));
        const dispatcher = {};
        proxyResolver.resolve.mockResolvedValue({ dispatcher });

        const result = await service.testConnection('pi-1', mockUserId, mockRoles);

        expect(result.success).toBe(true);
        expect(proxyResolver.resolve).toHaveBeenCalledWith(mockOrgId, true);
        expect((fetchMock.mock.calls[0][1] as { dispatcher?: unknown }).dispatcher).toBe(dispatcher);
        expect(sentAuth().Authorization).toBe(basic('svc', 'pw'));
      });
    });
  });
});
