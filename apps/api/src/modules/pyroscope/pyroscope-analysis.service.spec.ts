/**
 * PyroscopeAnalysisService — which Pyroscope instance a flamegraph analysis uses.
 *
 * A URL is not unique: two instances can share one within an organization (two logins to the
 * same hosted Pyroscope, one behind the org proxy and one not). The instance decides the proxy
 * dispatcher the request goes out through, so picking "the first row matching the URL" sends
 * one instance's request with another's settings. The client sends the instance id; these cases
 * pin that the id wins, is org-scoped, and that the URL lookup survives only as a fallback.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Logger, NotFoundException } from '@nestjs/common';
import { FindOperator } from 'typeorm';
import { PyroscopeAnalysisService } from './pyroscope-analysis.service';
import { PyroscopeInstance } from '../../entities';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import { AuthorizationService } from '../../common/services/authorization.service';
import { AnalyzeFlamegraphDto } from './dto/pyroscope-analysis.dto';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const SHARED_URL = 'https://profiles-prod-001.grafana.net';

function instance(overrides: Partial<PyroscopeInstance>): PyroscopeInstance {
  return {
    label: 'pyro',
    pyroscopeUrl: SHARED_URL,
    backendUrl: SHARED_URL,
    pyroscopeStandAlone: false,
    useProxy: false,
    organizationId: ORG_A,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  } as PyroscopeInstance;
}

// Two instances on one URL in ONE organization: the older one direct, the newer one via proxy.
const DIRECT = instance({ id: 'aaaaaaaa-0000-4000-8000-000000000001', label: 'direct', useProxy: false });
const PROXIED = instance({
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  label: 'via proxy',
  useProxy: true,
  createdAt: new Date('2026-02-01T00:00:00Z'),
});
const OTHER_TENANT = instance({
  id: 'bbbbbbbb-0000-4000-8000-000000000003',
  organizationId: ORG_B,
  backendUrl: 'https://other.example.com',
  pyroscopeUrl: 'https://other.example.com',
});
const NO_BACKEND = instance({
  id: 'cccccccc-0000-4000-8000-000000000004',
  backendUrl: undefined,
  pyroscopeUrl: 'https://ui-only.example.com',
});
const ROWS = [DIRECT, PROXIED, OTHER_TENANT, NO_BACKEND];

/** In-memory `where` matcher: equality plus TypeORM's `In(...)`. */
function matches(row: PyroscopeInstance, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = (row as unknown as Record<string, unknown>)[key];
    if (expected instanceof FindOperator) {
      return (expected.value as unknown[]).includes(actual);
    }
    return actual === expected;
  });
}

const flamebearer = (numTicks: number) => ({
  flamebearer: { names: ['total', 'fn'], levels: [[0, numTicks, 0, 0], [0, numTicks, numTicks, 1]], numTicks, maxSelf: numTicks },
});

describe('PyroscopeAnalysisService instance resolution', () => {
  let service: PyroscopeAnalysisService;
  let proxyResolver: { resolve: jest.Mock };
  let authz: { isGlobalAdmin: jest.Mock; getAccessibleOrganizations: jest.Mock };
  let fetchMock: jest.Mock;
  let warn: jest.SpyInstance;
  const realFetch = global.fetch;

  const base = {
    application: 'checkout',
    profilerLabel: 'process_cpu/cpu',
    baselineStartTime: 1_000_000,
    baselineEndTime: 2_000_000,
    currentStartTime: 3_000_000,
    currentEndTime: 4_000_000,
  };

  beforeEach(async () => {
    const repo = {
      findOne: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        ROWS.find(r => matches(r, where)) ?? null),
      find: jest.fn(async ({ where, take }: { where: Record<string, unknown>; take?: number }) =>
        ROWS.filter(r => matches(r, where))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .slice(0, take ?? ROWS.length)),
    };
    proxyResolver = {
      resolve: jest.fn(async (orgId: string, useProxy: boolean) =>
        useProxy ? { dispatcher: { proxyFor: orgId } } : undefined),
    };
    authz = {
      isGlobalAdmin: jest.fn().mockReturnValue(false),
      getAccessibleOrganizations: jest.fn().mockResolvedValue([ORG_A]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PyroscopeAnalysisService,
        { provide: getRepositoryToken(PyroscopeInstance), useValue: repo },
        { provide: ProxyResolverService, useValue: proxyResolver },
        { provide: AuthorizationService, useValue: authz },
      ],
    }).compile();
    service = module.get(PyroscopeAnalysisService);

    fetchMock = jest.fn(async () => ({ ok: true, json: async () => flamebearer(100) }));
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  const fetchedOptions = () => fetchMock.mock.calls.map(c => c[1] as { dispatcher?: unknown });
  const fetchedUrls = () => fetchMock.mock.calls.map(c => String(c[0]));

  it('uses the instance named by id, not the first row sharing its URL', async () => {
    const result = await service.analyzeFlamegraphs(
      { ...base, pyroscopeInstanceId: PROXIED.id } as AnalyzeFlamegraphDto, 'user-1', ['user'],
    );

    expect(result.error).toBeUndefined();
    expect(proxyResolver.resolve).toHaveBeenCalledTimes(1);
    expect(proxyResolver.resolve).toHaveBeenCalledWith(ORG_A, true);
    expect(fetchedOptions()).toHaveLength(2);
    for (const opts of fetchedOptions()) expect(opts.dispatcher).toEqual({ proxyFor: ORG_A });
  });

  it('picks the other instance on the same URL when that is the id sent', async () => {
    await service.analyzeFlamegraphs(
      { ...base, pyroscopeInstanceId: DIRECT.id } as AnalyzeFlamegraphDto, 'user-1', ['user'],
    );

    expect(proxyResolver.resolve).toHaveBeenCalledWith(ORG_A, false);
    for (const opts of fetchedOptions()) expect(opts.dispatcher).toBeUndefined();
  });

  it("queries the instance's own URL and ignores a backendUrl in the body", async () => {
    await service.analyzeFlamegraphs(
      { ...base, pyroscopeInstanceId: DIRECT.id, backendUrl: 'https://attacker.example.com' } as AnalyzeFlamegraphDto,
      'user-1', ['user'],
    );

    for (const url of fetchedUrls()) expect(url.startsWith(`${SHARED_URL}/pyroscope/render?`)).toBe(true);
  });

  it('falls back to the Pyroscope URL when the instance has no backend URL', async () => {
    await service.analyzeFlamegraphs(
      { ...base, pyroscopeInstanceId: NO_BACKEND.id } as AnalyzeFlamegraphDto, 'user-1', ['user'],
    );

    for (const url of fetchedUrls()) expect(url.startsWith('https://ui-only.example.com/pyroscope/render?')).toBe(true);
  });

  it("answers 404 for an instance outside the caller's organizations, without calling Pyroscope", async () => {
    await expect(service.analyzeFlamegraphs(
      { ...base, pyroscopeInstanceId: OTHER_TENANT.id } as AnalyzeFlamegraphDto, 'user-1', ['user'],
    )).rejects.toBeInstanceOf(NotFoundException);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(proxyResolver.resolve).not.toHaveBeenCalled();
  });

  it('answers 404 for a caller with no organizations', async () => {
    authz.getAccessibleOrganizations.mockResolvedValue([]);
    await expect(service.analyzeFlamegraphs(
      { ...base, pyroscopeInstanceId: DIRECT.id } as AnalyzeFlamegraphDto, 'user-1', ['user'],
    )).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets a global admin name an instance in any organization', async () => {
    authz.isGlobalAdmin.mockReturnValue(true);
    await service.analyzeFlamegraphs(
      { ...base, pyroscopeInstanceId: OTHER_TENANT.id } as AnalyzeFlamegraphDto, 'admin', ['perfana-admin'],
    );

    expect(proxyResolver.resolve).toHaveBeenCalledWith(ORG_B, false);
    for (const url of fetchedUrls()) expect(url.startsWith('https://other.example.com/')).toBe(true);
  });

  it("sends the named instance's basic-auth credentials on both profile fetches", async () => {
    const WITH_AUTH = instance({ id: 'dddddddd-0000-4000-8000-000000000005', username: 'svc', password: 'pw' });
    ROWS.push(WITH_AUTH);
    try {
      await service.analyzeFlamegraphs(
        { ...base, pyroscopeInstanceId: WITH_AUTH.id } as AnalyzeFlamegraphDto, 'user-1', ['user'],
      );
    } finally {
      ROWS.pop();
    }

    const expected = `Basic ${Buffer.from('svc:pw').toString('base64')}`;
    const headers = fetchMock.mock.calls.map(c => (c[1] as RequestInit).headers as Record<string, string>);
    expect(headers).toHaveLength(2);
    for (const h of headers) expect(h.Authorization).toBe(expected);
  });

  describe('legacy clients that send only a URL', () => {
    it('logs the ambiguity and keeps the oldest match', async () => {
      await service.analyzeFlamegraphs(
        { ...base, backendUrl: `${SHARED_URL}/` } as AnalyzeFlamegraphDto, 'user-1', ['user'],
      );

      expect(proxyResolver.resolve).toHaveBeenCalledWith(ORG_A, false);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('more than one Pyroscope instance matches'));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(DIRECT.id));
    });

    it('matches the Pyroscope URL when no instance has that backend URL, without warning', async () => {
      await service.analyzeFlamegraphs(
        { ...base, backendUrl: 'https://ui-only.example.com' } as AnalyzeFlamegraphDto, 'user-1', ['user'],
      );

      expect(proxyResolver.resolve).toHaveBeenCalledWith(ORG_A, false);
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('more than one'));
    });

    it("never matches another organization's instance by URL", async () => {
      await service.analyzeFlamegraphs(
        { ...base, backendUrl: 'https://other.example.com' } as AnalyzeFlamegraphDto, 'user-1', ['user'],
      );

      expect(proxyResolver.resolve).not.toHaveBeenCalled();
      for (const opts of fetchedOptions()) expect(opts.dispatcher).toBeUndefined();
    });
  });
});
