import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Logger } from '@nestjs/common';
import { IsNull } from 'typeorm';
import { PyroscopeAnalysisService } from './pyroscope-analysis.service';
import { PyroscopeInstance } from '../../entities';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import { AuthorizationService } from '../../common/services/authorization.service';
import { createAuthorizationServiceMock } from '../../../test/mocks/authorization-service.mock';

const profile = { flamebearer: { names: ['total', 'f'], levels: [[0, 10, 0, 0], [0, 10, 10, 1]], numTicks: 10, maxSelf: 10 } };

describe('PyroscopeAnalysisService basic auth', () => {
  let service: PyroscopeAnalysisService;
  let repo: { findOne: jest.Mock };
  let fetchMock: jest.SpyInstance;

  const params = {
    backendUrl: 'https://pyro.example.com',
    application: 'app',
    profilerLabel: 'process_cpu/cpu',
    baselineStartTime: 1_000_000,
    baselineEndTime: 2_000_000,
    currentStartTime: 3_000_000,
    currentEndTime: 4_000_000,
  };

  beforeEach(async () => {
    repo = { findOne: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        PyroscopeAnalysisService,
        { provide: getRepositoryToken(PyroscopeInstance), useValue: repo },
        { provide: ProxyResolverService, useValue: { resolve: jest.fn().mockResolvedValue(null) } },
        {
          provide: AuthorizationService,
          useValue: { ...createAuthorizationServiceMock(), isGlobalAdmin: jest.fn().mockReturnValue(false), getAccessibleOrganizations: jest.fn().mockResolvedValue(['org-1']) },
        },
      ],
    }).compile();
    service = module.get(PyroscopeAnalysisService);
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify(profile), { status: 200 }));
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  const headersOf = (i: number) => (fetchMock.mock.calls[i][1] as RequestInit).headers as Record<string, string>;

  it('sends the matched instance credentials on both profile fetches', async () => {
    repo.findOne.mockResolvedValue({ organizationId: 'org-1', useProxy: false, username: 'svc', password: 'pw' });

    const result = await service.analyzeFlamegraphs(params as never, 'user', ['user']);

    expect(result.error).toBeUndefined();
    const expected = `Basic ${Buffer.from('svc:pw').toString('base64')}`;
    expect(headersOf(0).Authorization).toBe(expected);
    expect(headersOf(1).Authorization).toBe(expected);
  });

  it('matches an instance with no backend URL by its Pyroscope URL, within the caller organizations', async () => {
    repo.findOne.mockResolvedValue(null);

    await service.analyzeFlamegraphs(params as never, 'user', ['user']);

    const where = repo.findOne.mock.calls[0][0].where as Array<Record<string, unknown>>;
    expect(where).toEqual(expect.arrayContaining([
      expect.objectContaining({ backendUrl: params.backendUrl }),
      expect.objectContaining({ backendUrl: IsNull(), pyroscopeUrl: params.backendUrl }),
    ]));
    for (const w of where) expect(w).toHaveProperty('organizationId');
    expect(headersOf(0).Authorization).toBeUndefined();
  });
});
