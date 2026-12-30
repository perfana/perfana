/**
 * TempoService Test Suite
 *
 * Comprehensive tests covering:
 * - searchTraces: filter building, URL construction, HTTP call, response parsing
 * - getTraceDetails: trace fetch, OTLP span conversion, duration calculation
 * - getMultipleTraces: batched parallel fetching, partial failure handling
 * - healthCheck: connectivity check, error handling
 * - buildTraceQLQuery: TraceQL string generation with/without sampler
 * - parseSearchResponse: duration normalisations, field aliases, missing traceId
 * - parseTraceResponse: OTLP & Jaeger formats, empty spans, duration from span times
 * - extractServiceName: attribute formats, missing resource/attributes
 * - convertOTLPSpan: attribute type coercion, events, status, missing fields
 */

import { Test, TestingModule } from '@nestjs/testing';
import { HttpStatus, Logger, BadRequestException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AuthorizationService } from '../../common/services/authorization.service';
import { createAuthorizationServiceMock } from '../../../test/mocks/authorization-service.mock';
import { TracingInstance } from '@perfana/shared';
import { TempoService } from './tempo.service';
import { SearchTracesDto } from './dto/tempo.dto';
import { ProxyResolverService } from '../proxy/proxy-resolver.service';
import { TraceCacheService } from './trace-cache.service';

// ---------------------------------------------------------------------------
// Global fetch mock — replace the real global fetch before any test runs
// ---------------------------------------------------------------------------
const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeInstance(overrides: Partial<TracingInstance> = {}): TracingInstance {
  return {
    id: 'instance-uuid-1',
    label: 'My Tempo',
    tracingUrl: 'http://tempo:16686',
    tracingApiUrl: 'http://tempo:3200',
    tracingUi: 'tempo' as TracingInstance['tracingUi'],
    tracingIframeAllowed: false,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    ...overrides,
  } as TracingInstance;
}

function makeSearchDto(overrides: Partial<SearchTracesDto> = {}): SearchTracesDto {
  return {
    tracingInstanceId: 'instance-uuid-1',
    serviceName: 'checkout-service',
    testRunId: 'run-abc',
    scenario: 'Scenario1',
    transaction: 'PlaceOrder',
    startTime: '2025-01-01T00:00:00Z',
    endTime: '2025-01-01T01:00:00Z',
    ...overrides,
  } as SearchTracesDto;
}

/** Build a minimal OTLP resourceSpans structure for trace response data */
function makeOTLPTraceData(spanOverrides: Record<string, unknown> = {}) {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: 'checkout-service' } },
          ],
        },
        scopeSpans: [
          {
            spans: [
              {
                traceId: 'abc001',
                spanId: 'span-id-001',
                parentSpanId: undefined,
                name: 'POST /checkout',
                startTimeUnixNano: '1000000000',
                endTimeUnixNano: '2000000000',
                attributes: [
                  { key: 'http.method', value: { stringValue: 'POST' } },
                  { key: 'messaging.header.perfana_request_name', value: { arrayValue: { values: [{ stringValue: 'S|T|put' }] } } },
                  { key: 'http.status_code', value: { intValue: 200 } },
                ],
                status: { code: 1, message: 'OK' },
                events: [
                  {
                    timeUnixNano: '1500000000',
                    name: 'retry',
                    attributes: [{ key: 'attempt', value: { intValue: 2 } }],
                  },
                ],
                ...spanOverrides,
              },
            ],
          },
        ],
      },
    ],
  };
}

function makeOkResponse(body: unknown) {
  return {
    ok: true,
    json: jest.fn().mockResolvedValue(body),
    text: jest.fn().mockResolvedValue(''),
    status: 200,
  };
}

function makeErrorResponse(status: number, text = 'error') {
  return {
    ok: false,
    json: jest.fn(),
    text: jest.fn().mockResolvedValue(text),
    status,
  };
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('TempoService', () => {
  let service: TempoService;
  let repo: jest.Mocked<Repository<TracingInstance>>;
  let traceCache: { getMany: jest.Mock; setMany: jest.Mock };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TempoService,
        {
          provide: getRepositoryToken(TracingInstance),
          // getTracingInstance reads through a query builder (apiKey/password are select: false);
          // its getOne delegates to findOne so each test stubs one thing.
          useFactory: () => {
            const findOne = jest.fn();
            const qb = { addSelect: jest.fn(), where: jest.fn(), getOne: jest.fn(() => findOne()) };
            qb.addSelect.mockReturnValue(qb);
            qb.where.mockReturnValue(qb);
            return { findOne, count: jest.fn(), createQueryBuilder: jest.fn(() => qb) };
          },
        },
        {
          provide: ProxyResolverService,
          useValue: { resolve: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: AuthorizationService,
          useValue: createAuthorizationServiceMock(),
        },
        {
          // Cache off by default in these tests: each test that needs hits stubs them.
          provide: TraceCacheService,
          useValue: {
            getMany: jest.fn().mockResolvedValue(new Map()),
            setMany: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    traceCache = module.get(TraceCacheService);
    service = module.get<TempoService>(TempoService);
    repo = module.get(getRepositoryToken(TracingInstance));

    // Suppress logger noise in test output
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // =========================================================================
  // searchTraces
  // =========================================================================

  describe('searchTraces', () => {
    it('should return traces on a successful search', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      const responseBody = {
        traces: [
          {
            traceID: 'a001',
            durationMs: 42,
            startTimeUnixNano: '1700000000000000000',
            spanCount: 3,
            rootServiceName: 'checkout-service',
            rootTraceName: 'POST /checkout',
          },
        ],
      };
      mockFetch.mockResolvedValue(makeOkResponse(responseBody));

      // Act
      const result = await service.searchTraces(makeSearchDto());

      // Assert
      expect(result.totalCount).toBe(1);
      expect(result.traces[0]?.traceId).toBe('a001');
      expect(result.traces[0]?.durationMs).toBe(42);
    });

    it('should call the Tempo search API with correct URL parameters', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse({ traces: [] }));
      const dto = makeSearchDto({ limit: 50 });

      // Act
      await service.searchTraces(dto);

      // Assert
      const [url] = mockFetch.mock.calls[0] as [string];
      expect(url).toContain('/api/search');
      expect(url).toContain('limit=50');
      expect(url).toContain('start=');
      expect(url).toContain('end=');
      expect(url).toContain('q=');
    });

    it('should strip trailing slash from tracingApiUrl', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance({ tracingApiUrl: 'http://tempo:3200/' }));
      mockFetch.mockResolvedValue(makeOkResponse({ traces: [] }));

      // Act
      await service.searchTraces(makeSearchDto());

      // Assert
      const [url] = mockFetch.mock.calls[0] as [string];
      expect(url).not.toContain('//api');
    });

    it('should use default limit of 100 when none provided', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse({ traces: [] }));

      // Act
      await service.searchTraces(makeSearchDto({ limit: undefined }));

      // Assert
      const [url] = mockFetch.mock.calls[0] as [string];
      expect(url).toContain('limit=100');
    });

    it('should throw BadRequestException when tracingApiUrl is not configured', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance({ tracingApiUrl: undefined }));

      // Act & Assert
      await expect(service.searchTraces(makeSearchDto())).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when Tempo returns a non-ok status', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeErrorResponse(500, 'internal server error'));

      // Act & Assert
      await expect(service.searchTraces(makeSearchDto())).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when URL fails SSRF validation', async () => {
      // Arrange — loopback is blocked by the validator
      repo.findOne.mockResolvedValue(makeInstance({ tracingApiUrl: 'http://127.0.0.1:3200' }));

      // Act & Assert
      await expect(service.searchTraces(makeSearchDto())).rejects.toThrow(BadRequestException);
    });

    it('should rethrow errors from fetch', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockRejectedValue(new Error('network timeout'));

      // Act & Assert
      await expect(service.searchTraces(makeSearchDto())).rejects.toThrow('network timeout');
    });

    it('should throw when tracing instance is not found', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(null);

      // Act & Assert
      await expect(service.searchTraces(makeSearchDto())).rejects.toThrow('Tracing instance not found');
    });

    it('should include sampler in TraceQL when provided', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse({ traces: [] }));

      // Act
      await service.searchTraces(makeSearchDto({ sampler: 'GET /items' }));

      // Assert
      const [url] = mockFetch.mock.calls[0] as [string];
      const decoded = decodeURIComponent(url);
      expect(decoded).toContain('Scenario1|PlaceOrder|GET /items');
      // Exact match operator for sampler case
      expect(decoded).toContain('= "Scenario1|PlaceOrder|GET /items"');
    });

    it('should use regex match in TraceQL when no sampler provided', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse({ traces: [] }));

      // Act
      await service.searchTraces(makeSearchDto({ sampler: undefined }));

      // Assert
      const [url] = mockFetch.mock.calls[0] as [string];
      const decoded = decodeURIComponent(url);
      expect(decoded).toContain('=~');
    });

    it('should return empty traces array when response has no traces key', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse({}));

      // Act
      const result = await service.searchTraces(makeSearchDto());

      // Assert
      expect(result.traces).toEqual([]);
      expect(result.totalCount).toBe(0);
    });
  });

  // =========================================================================
  // getTraceDetails
  // =========================================================================

  describe('getTraceDetails', () => {
    it('should return parsed trace details for a valid OTLP response', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'abc001');

      // Assert
      expect(result.traceId).toBe('abc001');
      expect(result.spanCount).toBe(1);
      expect(result.spans[0]?.operationName).toBe('POST /checkout');
      expect(result.spans[0]?.serviceName).toBe('checkout-service');
    });

    it('should calculate durationMs from span start/end times', async () => {
      // Arrange — 1 000 000 000 ns to 2 000 000 000 ns => 1000 ms
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'abc001');

      // Assert
      expect(result.durationMs).toBe(1000);
    });

    it('should set durationMs to 0 when there are no spans', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse({ resourceSpans: [] }));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'abc001');

      // Assert
      expect(result.durationMs).toBe(0);
      expect(result.spanCount).toBe(0);
    });

    it('should handle instrumentationLibrarySpans alias (older Tempo versions)', async () => {
      // Arrange
      const data = {
        resourceSpans: [
          {
            resource: { attributes: [] },
            instrumentationLibrarySpans: [
              {
                spans: [
                  {
                    traceId: 'a001',
                    spanId: 'span-001',
                    name: 'GET /health',
                    startTimeUnixNano: '1000000000',
                    endTimeUnixNano: '1500000000',
                  },
                ],
              },
            ],
          },
        ],
      };
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse(data));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'abc001');

      // Assert
      expect(result.spanCount).toBe(1);
      expect(result.spans[0]?.operationName).toBe('GET /health');
    });

    it('should handle batches alias (Jaeger-format response)', async () => {
      // Arrange
      const data = {
        batches: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'api-service' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 'a001',
                    spanId: 'span-002',
                    name: 'SELECT query',
                    startTimeUnixNano: '2000000000',
                    endTimeUnixNano: '2100000000',
                  },
                ],
              },
            ],
          },
        ],
      };
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse(data));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'abc001');

      // Assert
      expect(result.spanCount).toBe(1);
      expect(result.spans[0]?.serviceName).toBe('api-service');
    });

    it('should throw BadRequestException when tracingApiUrl is not configured', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance({ tracingApiUrl: undefined }));

      // Act & Assert
      await expect(service.getTraceDetails('instance-uuid-1', 'a001')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw BadRequestException on non-ok HTTP response', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeErrorResponse(404, 'trace not found'));

      // Act & Assert
      await expect(service.getTraceDetails('instance-uuid-1', 'a001')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should rethrow network errors', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockRejectedValue(new Error('ECONNREFUSED'));

      // Act & Assert
      await expect(service.getTraceDetails('instance-uuid-1', 'a001')).rejects.toThrow(
        'ECONNREFUSED',
      );
    });
  });

  // =========================================================================
  // getMultipleTraces
  // =========================================================================

  describe('fetchTraces concurrency', () => {
    /** Replace loadTraceDetails with one that records the most requests in flight at once. */
    function trackInFlight(): () => number {
      let inFlight = 0;
      let peak = 0;
      jest
        .spyOn(service as unknown as { loadTraceDetails: (...args: unknown[]) => Promise<unknown> }, 'loadTraceDetails')
        .mockImplementation(async (_instance: unknown, _base: unknown, traceId: unknown) => {
          inFlight++;
          peak = Math.max(peak, inFlight);
          await new Promise((resolve) => setImmediate(resolve));
          inFlight--;
          return { traceId: traceId as string, spans: [], durationMs: 1, spanCount: 0 };
        });
      return () => peak;
    }

    const ids = (n: number) => Array.from({ length: n }, (_, i) => `a${i.toString().padStart(2, '0')}`);

    beforeEach(() => {
      repo.findOne.mockResolvedValue(makeInstance());
    });

    it('fetches the number of traces at once that the tracing service asks for', async () => {
      const peak = trackInFlight();

      await service.fetchTraces('instance-uuid-1', ids(12), 2);

      expect(peak()).toBe(2);
    });

    it('fetches five at once when no value is given', async () => {
      const peak = trackInFlight();

      await service.fetchTraces('instance-uuid-1', ids(12));

      expect(peak()).toBe(5);
    });

    it('never reads the cache or requests Tempo for a malformed id, and counts it as failed', async () => {
      const seen: string[] = [];
      traceCache.getMany.mockResolvedValue(new Map());
      jest
        .spyOn(service as unknown as { loadTraceDetails: (...args: unknown[]) => Promise<unknown> }, 'loadTraceDetails')
        .mockImplementation(async (_i: unknown, _b: unknown, traceId: unknown) => {
          seen.push(traceId as string);
          return { traceId: traceId as string, spans: [], durationMs: 1, spanCount: 0 };
        });

      const result = await service.fetchTraces('instance-uuid-1', [
        'abc123',
        '../../admin',
        'zz%2F..%2Fx',
        'a0c/../b',
      ]);

      expect(traceCache.getMany).toHaveBeenCalledWith('instance-uuid-1', expect.any(String), ['abc123']);
      expect(seen).toEqual(['abc123']);
      expect(result.failed).toBe(3);
      expect(result.traces.map((t) => t.traceId)).toEqual(['abc123']);
    });

    it('rejects a malformed id at loadTraceDetails itself, before any request', async () => {
      const priv = service as unknown as {
        loadTraceDetails: (i: unknown, b: unknown, id: string) => Promise<unknown>;
      };
      await expect(priv.loadTraceDetails(makeInstance(), 'https://tempo.example', '../../admin')).rejects.toThrow(
        /Invalid trace ID format/,
      );
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('clamps a value below the minimum to one, and one above the maximum to twenty', async () => {
      const low = trackInFlight();
      await service.fetchTraces('instance-uuid-1', ids(6), 0);
      expect(low()).toBe(1);

      const high = trackInFlight();
      await service.fetchTraces('instance-uuid-1', ids(25), 500);
      expect(high()).toBe(20);
    });
  });

  describe('getMultipleTraces', () => {
    it('should return traces for all provided IDs', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));

      // Act
      const result = await service.getMultipleTraces('instance-uuid-1', ['a001', 'a002']);

      // Assert
      expect(result).toHaveLength(2);
      // traceId comes from the DTO returned by getTraceDetails, which uses the param
      expect(result[0]?.traceId).toBe('a001');
      expect(result[1]?.traceId).toBe('a002');
    });

    it('should return an empty array when no trace IDs provided', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());

      // Act
      const result = await service.getMultipleTraces('instance-uuid-1', []);

      // Assert
      expect(result).toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should skip failed traces and return successfully fetched ones', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch
        .mockResolvedValueOnce(makeOkResponse(makeOTLPTraceData()))
        .mockResolvedValueOnce(makeErrorResponse(500, 'oops'));

      // Act
      const result = await service.getMultipleTraces('instance-uuid-1', ['a0c', 'fa11']);

      // Assert — only the successful trace is included
      expect(result).toHaveLength(1);
      expect(result[0]?.traceId).toBe('a0c');
    });

    it('should process more than 10 trace IDs in batches', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));
      const ids = Array.from({ length: 15 }, (_, i) => `abc${i}`);

      // Act
      const result = await service.getMultipleTraces('instance-uuid-1', ids);

      // Assert
      expect(result).toHaveLength(15);
      expect(mockFetch).toHaveBeenCalledTimes(15);
    });

    it('counts a 429 apart from other failures in fetchTraces', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch
        .mockResolvedValueOnce(makeOkResponse(makeOTLPTraceData()))
        .mockResolvedValueOnce(makeErrorResponse(429, 'slow down'))
        .mockResolvedValueOnce(makeErrorResponse(500, 'oops'));

      // Act
      const result = await service.fetchTraces('instance-uuid-1', ['a0c', 'a0d', 'a0e']);

      // Assert
      expect(result.requested).toBe(3);
      expect(result.traces).toHaveLength(1);
      expect(result.rateLimited).toBe(1);
      expect(result.failed).toBe(1);
    });

    it('answers a 429 as HTTP 429, and logs it once per comparison rather than per trace', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeErrorResponse(429, 'slow down'));
      const errorSpy = jest.spyOn(
        (service as unknown as { logger: { error: () => void } }).logger,
        'error',
      );

      // Act & Assert
      await expect(service.getTraceDetails('instance-uuid-1', 'a0c')).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    describe('trace cache', () => {
      it('serves a cached trace without asking Tempo for it again', async () => {
        // Arrange
        repo.findOne.mockResolvedValue(makeInstance());
        const cachedTrace = { traceId: 'a0c', spans: [], durationMs: 5, spanCount: 0 };
        traceCache.getMany.mockResolvedValue(new Map([['a0c', cachedTrace]]));
        mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));

        // Act
        const result = await service.fetchTraces('instance-uuid-1', ['a0c', 'a0d']);

        // Assert — only the miss goes to Tempo, and the order is the caller's
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(mockFetch.mock.calls[0][0]).toContain('a0d');
        expect(result.traces.map((t) => t.traceId)).toEqual(['a0c', 'a0d']);
        expect(result.cached).toBe(1);
      });

      it('writes the traces it fetched back to the cache, keyed by the instance and its Tempo URL', async () => {
        // Arrange
        repo.findOne.mockResolvedValue(makeInstance());
        mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));

        // Act
        await service.fetchTraces('instance-uuid-1', ['a0c']);

        // Assert
        expect(traceCache.setMany).toHaveBeenCalledWith(
          'instance-uuid-1',
          'http://tempo:3200',
          [expect.objectContaining({ traceId: 'a0c' })],
        );
      });

      it('answers a single-trace read from the cache too', async () => {
        // Arrange
        repo.findOne.mockResolvedValue(makeInstance());
        const cachedTrace = { traceId: 'a0c', spans: [], durationMs: 5, spanCount: 0 };
        traceCache.getMany.mockResolvedValue(new Map([['a0c', cachedTrace]]));

        // Act
        const result = await service.getTraceDetails('instance-uuid-1', 'a0c');

        // Assert
        expect(result).toEqual(cachedTrace);
        expect(mockFetch).not.toHaveBeenCalled();
      });

      it('does not consult the cache for an id that is not hex', async () => {
        // Arrange
        repo.findOne.mockResolvedValue(makeInstance());

        // Act & Assert — the id check runs before any cache read or request
        await expect(service.getTraceDetails('instance-uuid-1', '../x')).rejects.toThrow(/Invalid trace ID/);
        expect(traceCache.getMany).not.toHaveBeenCalled();
        expect(mockFetch).not.toHaveBeenCalled();
      });
    });
  });

  // =========================================================================
  // healthCheck
  // =========================================================================

  describe('credentials', () => {
    const headersOfLastCall = () => (mockFetch.mock.calls[0][1] as RequestInit).headers as Record<string, string>;

    it('sends no Authorization header for an instance without credentials', async () => {
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse({ traces: [] }));
      await service.searchTraces(makeSearchDto());
      expect(headersOfLastCall().Authorization).toBeUndefined();
    });

    it('sends the API key as a Bearer token, ahead of username/password', async () => {
      repo.findOne.mockResolvedValue(makeInstance({ apiKey: ' glsa_x\n', username: 'u', password: 'p' }));
      mockFetch.mockResolvedValue(makeOkResponse({ traces: [] }));
      await service.searchTraces(makeSearchDto());
      expect(headersOfLastCall().Authorization).toBe('Bearer glsa_x');
    });

    it('sends basic auth for username/password, on trace fetch and health check too', async () => {
      repo.findOne.mockResolvedValue(makeInstance({ username: 'u', password: 'p' }));
      mockFetch.mockResolvedValue(makeOkResponse({ resourceSpans: [] }));
      await service.getTraceDetails('instance-uuid-1', 'abc');
      expect(headersOfLastCall().Authorization).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
      mockFetch.mockClear();
      await service.healthCheck('instance-uuid-1');
      expect(headersOfLastCall().Authorization).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
    });

    it('names the instance and the missing credentials on a 401', async () => {
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeErrorResponse(401, '{"messageId":"auth.unauthorized"}'));
      await expect(service.searchTraces(makeSearchDto())).rejects.toThrow(
        /HTTP 401 from tracing instance "My Tempo" — it has no credentials configured/,
      );
    });

    it('refuses a trace id that is not hex, so a stored credential cannot be walked to another path', async () => {
      repo.findOne.mockResolvedValue(makeInstance({ apiKey: 'k' }));
      await expect(service.getTraceDetails('instance-uuid-1', '../../../api/search?query=')).rejects.toThrow(/Invalid trace ID/);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('authHeaders returns the header for callers that query Tempo themselves', async () => {
      repo.findOne.mockResolvedValue(makeInstance({ apiKey: 'k' }));
      await expect(service.authHeaders('instance-uuid-1')).resolves.toEqual({ Authorization: 'Bearer k' });
      repo.findOne.mockResolvedValue(makeInstance());
      await expect(service.authHeaders('instance-uuid-1')).resolves.toEqual({});
    });
  });

  describe('an Elastic APM instance', () => {
    const elastic = { tracingUi: 'elastic' as TracingInstance['tracingUi'], tracingApiUrl: 'http://es:9200/', apiKey: 'key' };
    const url = 'http://es:9200/traces-apm*,apm-*/_search?ignore_unavailable=true&allow_no_indices=true';
    const empty = { ok: true, status: 200, json: async () => ({ hits: { hits: [] } }) };

    it('searches, fetches and health-checks Elasticsearch, never a Tempo path', async () => {
      repo.findOne.mockResolvedValue(makeInstance(elastic));
      mockFetch.mockResolvedValue(empty);

      expect(await service.searchTraces(makeSearchDto())).toEqual({ traces: [], totalCount: 0 });
      // No hits is an unknown trace: a failure as from Tempo, never an empty trace that gets cached.
      await expect(service.getTraceDetails('instance-uuid-1', 'abc001')).rejects.toThrow(/^Elasticsearch trace fetch failed: HTTP 404/);
      expect((await service.healthCheck('instance-uuid-1')).success).toBe(true);

      expect(mockFetch).toHaveBeenCalledTimes(3);
      for (const [calledUrl, init] of mockFetch.mock.calls) {
        expect(calledUrl).toBe(url);
        expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'ApiKey key' } });
      }
    });

    it('names Elasticsearch in a refusal', async () => {
      repo.findOne.mockResolvedValue(makeInstance(elastic));
      mockFetch.mockResolvedValue({ ok: false, status: 401, text: async () => '' });
      await expect(service.searchTraces(makeSearchDto())).rejects.toThrow(/^Elasticsearch search failed: HTTP 401/);
    });

    it('answers 502 naming the instance when Elasticsearch cannot be reached', async () => {
      repo.findOne.mockResolvedValue(makeInstance(elastic));
      mockFetch.mockRejectedValue(new TypeError('fetch failed'));
      const error = await service.searchTraces(makeSearchDto()).catch((e: unknown) => e);
      expect(error).toMatchObject({ status: 502, message: expect.stringContaining('tracing instance "My Tempo"') });
    });
  });

  describe('healthCheck', () => {
    it('should return success when Tempo /ready responds with 200', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      // Act
      const result = await service.healthCheck('instance-uuid-1');

      // Assert
      expect(result.success).toBe(true);
      expect(result.message).toBe('Tempo is healthy');
    });

    it('should call the /ready endpoint', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      // Act
      await service.healthCheck('instance-uuid-1');

      // Assert
      const [url] = mockFetch.mock.calls[0] as [string];
      expect(url).toBe('http://tempo:3200/ready');
    });

    it('should return failure when Tempo /ready responds with non-200', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue({ ok: false, status: 503 });

      // Act
      const result = await service.healthCheck('instance-uuid-1');

      // Assert
      expect(result.success).toBe(false);
      expect(result.message).toContain('503');
    });

    it('should return failure when tracingApiUrl is not configured', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance({ tracingApiUrl: undefined }));

      // Act
      const result = await service.healthCheck('instance-uuid-1');

      // Assert
      expect(result.success).toBe(false);
      expect(result.message).toContain('does not have an API URL');
    });

    it('should return failure with error message on network error', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockRejectedValue(new Error('ECONNREFUSED connect ECONNREFUSED'));

      // Act
      const result = await service.healthCheck('instance-uuid-1');

      // Assert
      expect(result.success).toBe(false);
      expect(result.message).toContain('ECONNREFUSED');
    });

    it('should return failure with fallback message for non-Error throws', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockRejectedValue('plain string error');

      // Act
      const result = await service.healthCheck('instance-uuid-1');

      // Assert
      expect(result.success).toBe(false);
      expect(result.message).toBe('Connection failed');
    });

    it('should return failure when URL fails SSRF validation', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(makeInstance({ tracingApiUrl: 'http://169.254.169.254:3200' }));

      // Act
      const result = await service.healthCheck('instance-uuid-1');

      // Assert
      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid Tempo URL');
    });

    it('should return failure when instance is not found', async () => {
      // Arrange
      repo.findOne.mockResolvedValue(null);

      // Act
      const result = await service.healthCheck('non-existent-id');

      // Assert
      expect(result.success).toBe(false);
      expect(result.message).toContain('Tracing instance not found');
    });
  });

  // =========================================================================
  // parseSearchResponse (exercised via searchTraces)
  // =========================================================================

  describe('parseSearchResponse (via searchTraces)', () => {
    beforeEach(() => {
      repo.findOne.mockResolvedValue(makeInstance());
    });

    it('should handle durationNanos field', async () => {
      // Arrange
      const responseBody = {
        traces: [{ traceID: 'abc', durationNanos: 5_000_000 }],
      };
      mockFetch.mockResolvedValue(makeOkResponse(responseBody));

      // Act
      const result = await service.searchTraces(makeSearchDto());

      // Assert — 5_000_000 ns / 1_000_000 = 5 ms
      expect(result.traces[0]?.durationMs).toBe(5);
    });

    it('should handle duration field as nanoseconds when value > 1e9', async () => {
      // Arrange
      const responseBody = {
        traces: [{ traceID: 'abc', duration: 2_000_000_000 }],
      };
      mockFetch.mockResolvedValue(makeOkResponse(responseBody));

      // Act
      const result = await service.searchTraces(makeSearchDto());

      // Assert — 2_000_000_000 ns / 1_000_000 = 2000 ms
      expect(result.traces[0]?.durationMs).toBe(2000);
    });

    it('should handle duration field as milliseconds when value <= 1e9', async () => {
      // Arrange
      const responseBody = {
        traces: [{ traceID: 'abc', duration: 500 }],
      };
      mockFetch.mockResolvedValue(makeOkResponse(responseBody));

      // Act
      const result = await service.searchTraces(makeSearchDto());

      // Assert — value <= 1e9, treated as ms directly
      expect(result.traces[0]?.durationMs).toBe(500);
    });

    it('should skip traces without a traceId/traceID', async () => {
      // Arrange
      const responseBody = {
        traces: [
          { durationMs: 10 },                        // no id — skip
          { traceID: 'valid-trace', durationMs: 20 }, // valid
        ],
      };
      mockFetch.mockResolvedValue(makeOkResponse(responseBody));

      // Act
      const result = await service.searchTraces(makeSearchDto());

      // Assert
      expect(result.traces).toHaveLength(1);
      expect(result.traces[0]?.traceId).toBe('valid-trace');
    });

    it('should accept both traces and batches top-level keys', async () => {
      // Arrange
      const responseBody = {
        batches: [{ traceID: 'batch-trace', durationMs: 7 }],
      };
      mockFetch.mockResolvedValue(makeOkResponse(responseBody));

      // Act
      const result = await service.searchTraces(makeSearchDto());

      // Assert
      expect(result.traces[0]?.traceId).toBe('batch-trace');
    });

    it('should derive spanCount from spans array length when spanCount field is absent', async () => {
      // Arrange
      const responseBody = {
        traces: [{ traceID: 'abc', spans: [{}, {}, {}] }],
      };
      mockFetch.mockResolvedValue(makeOkResponse(responseBody));

      // Act
      const result = await service.searchTraces(makeSearchDto());

      // Assert
      expect(result.traces[0]?.spanCount).toBe(3);
    });

    it('should use startTimeUnixNano or fall back to startTime', async () => {
      // Arrange
      const responseBody = {
        traces: [
          { traceID: 'abc', startTimeUnixNano: '1700000000000000000' },
          { traceID: 'def', startTime: 1700000000 },
        ],
      };
      mockFetch.mockResolvedValue(makeOkResponse(responseBody));

      // Act
      const result = await service.searchTraces(makeSearchDto());

      // Assert
      expect(result.traces[0]?.startTimeUnixNano).toBe('1700000000000000000');
      expect(result.traces[1]?.startTimeUnixNano).toBe('1700000000');
    });
  });

  // =========================================================================
  // parseTraceResponse / convertOTLPSpan / extractServiceName
  // (exercised via getTraceDetails)
  // =========================================================================

  describe('OTLP span conversion (via getTraceDetails)', () => {
    beforeEach(() => {
      repo.findOne.mockResolvedValue(makeInstance());
    });

    it('should map span attributes to a flat object', async () => {
      // Arrange
      mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'abc001');

      // Assert
      expect(result.spans[0]?.attributes?.['http.method']).toBe('POST');
      // A captured header is a list; its first value is the attribute
      expect(result.spans[0]?.attributes?.['messaging.header.perfana_request_name']).toBe('S|T|put');
      expect(result.spans[0]?.attributes?.['http.status_code']).toBe(200);
    });

    it('should map span events', async () => {
      // Arrange
      mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'abc001');

      // Assert
      expect(result.spans[0]?.events).toHaveLength(1);
      expect(result.spans[0]?.events?.[0]?.name).toBe('retry');
      expect(result.spans[0]?.events?.[0]?.attributes?.['attempt']).toBe(2);
    });

    it('should map span status code and message', async () => {
      // Arrange
      mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'abc001');

      // Assert
      expect(result.spans[0]?.status?.code).toBe(1);
      expect(result.spans[0]?.status?.message).toBe('OK');
    });

    it('should calculate durationNanos from startTime and endTime', async () => {
      // Arrange — 2000000000 - 1000000000 = 1000000000 ns
      mockFetch.mockResolvedValue(makeOkResponse(makeOTLPTraceData()));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'abc001');

      // Assert
      expect(result.spans[0]?.durationNanos).toBe(1_000_000_000);
    });

    it('should set serviceName to "unknown" when resource is missing', async () => {
      // Arrange
      const data = {
        resourceSpans: [
          {
            resource: undefined,
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 't1',
                    spanId: 's1',
                    name: 'op',
                    startTimeUnixNano: '1000000000',
                    endTimeUnixNano: '1100000000',
                  },
                ],
              },
            ],
          },
        ],
      };
      mockFetch.mockResolvedValue(makeOkResponse(data));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert
      expect(result.spans[0]?.serviceName).toBe('unknown');
    });

    it('should set serviceName to "unknown" when resource has no attributes', async () => {
      // Arrange
      const data = {
        resourceSpans: [
          {
            resource: {},
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 't1',
                    spanId: 's1',
                    name: 'op',
                    startTimeUnixNano: '1000000000',
                    endTimeUnixNano: '1100000000',
                  },
                ],
              },
            ],
          },
        ],
      };
      mockFetch.mockResolvedValue(makeOkResponse(data));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert
      expect(result.spans[0]?.serviceName).toBe('unknown');
    });

    it('should use nested StringValue for service name (alternative Tempo encoding)', async () => {
      // Arrange
      const data = {
        resourceSpans: [
          {
            resource: {
              attributes: [
                {
                  key: 'service.name',
                  value: { Value: { StringValue: 'nested-service' } },
                },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 't1',
                    spanId: 's1',
                    name: 'op',
                    startTimeUnixNano: '1000000000',
                    endTimeUnixNano: '1100000000',
                  },
                ],
              },
            ],
          },
        ],
      };
      mockFetch.mockResolvedValue(makeOkResponse(data));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert
      expect(result.spans[0]?.serviceName).toBe('nested-service');
    });

    it('should handle span with no attributes', async () => {
      // Arrange
      mockFetch.mockResolvedValue(
        makeOkResponse(
          makeOTLPTraceData({ attributes: undefined }),
        ),
      );

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert
      expect(result.spans[0]?.attributes).toEqual({});
    });

    it('should handle span with no events', async () => {
      // Arrange
      mockFetch.mockResolvedValue(
        makeOkResponse(makeOTLPTraceData({ events: undefined })),
      );

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert
      expect(result.spans[0]?.events).toBeUndefined();
    });

    it('should handle span with no status', async () => {
      // Arrange
      mockFetch.mockResolvedValue(
        makeOkResponse(makeOTLPTraceData({ status: undefined })),
      );

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert
      expect(result.spans[0]?.status).toBeUndefined();
    });

    it('should handle span with no parentSpanId', async () => {
      // Arrange
      mockFetch.mockResolvedValue(
        makeOkResponse(makeOTLPTraceData({ parentSpanId: undefined })),
      );

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert
      expect(result.spans[0]?.parentSpanId).toBeUndefined();
    });

    it('should fall back to startTime/endTime when UnixNano fields are missing', async () => {
      // Arrange — older format uses startTime / endTime
      const data = {
        resourceSpans: [
          {
            resource: { attributes: [] },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 't1',
                    spanId: 's1',
                    name: 'legacy',
                    startTime: '3000000000',
                    endTime: '4000000000',
                  },
                ],
              },
            ],
          },
        ],
      };
      mockFetch.mockResolvedValue(makeOkResponse(data));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert
      expect(result.spans[0]?.startTimeUnixNano).toBe('3000000000');
      expect(result.spans[0]?.endTimeUnixNano).toBe('4000000000');
      expect(result.spans[0]?.durationNanos).toBe(1_000_000_000);
    });

    it('should handle attribute with nested IntValue encoding', async () => {
      // Arrange
      const data = makeOTLPTraceData({
        attributes: [
          {
            key: 'retry.count',
            value: { Value: { IntValue: 5 } },
          },
        ],
      });
      mockFetch.mockResolvedValue(makeOkResponse(data));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert
      expect(result.spans[0]?.attributes?.['retry.count']).toBe(5);
    });

    it('should compute trace duration across multiple spans', async () => {
      // Arrange — span1: 1000–2000 ns, span2: 1500–3000 ns => total 2000 ns = 2e-6 ms
      const data = {
        resourceSpans: [
          {
            resource: { attributes: [] },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 't1',
                    spanId: 's1',
                    name: 'first',
                    startTimeUnixNano: '1000',
                    endTimeUnixNano: '2000',
                  },
                  {
                    traceId: 't1',
                    spanId: 's2',
                    name: 'second',
                    startTimeUnixNano: '1500',
                    endTimeUnixNano: '3000',
                  },
                ],
              },
            ],
          },
        ],
      };
      mockFetch.mockResolvedValue(makeOkResponse(data));

      // Act
      const result = await service.getTraceDetails('instance-uuid-1', 'a001');

      // Assert — (3000 - 1000) ns / 1_000_000 = 0.000002 ms
      expect(result.durationMs).toBeCloseTo((3000 - 1000) / 1_000_000, 10);
      expect(result.spanCount).toBe(2);
    });
  });

  // =========================================================================
  // buildTraceQLQuery (exercised indirectly via searchTraces)
  // =========================================================================

  describe('buildTraceQLQuery (via searchTraces)', () => {
    beforeEach(() => {
      repo.findOne.mockResolvedValue(makeInstance());
      mockFetch.mockResolvedValue(makeOkResponse({ traces: [] }));
    });

    it('should always include service.name and perfana-test-run-id conditions', async () => {
      // Act
      await service.searchTraces(makeSearchDto());

      // Assert
      const [url] = mockFetch.mock.calls[0] as [string];
      const decoded = decodeURIComponent(url);
      expect(decoded).toContain('resource.service.name="checkout-service"');
      expect(decoded).toContain('"perfana-test-run-id" = "run-abc"');
    });

    it('should quote service name and test run id in the query', async () => {
      // Act
      await service.searchTraces(makeSearchDto({ serviceName: 'my-svc', testRunId: 'run-1' }));

      // Assert
      const [url] = mockFetch.mock.calls[0] as [string];
      const decoded = decodeURIComponent(url);
      expect(decoded).toContain('resource.service.name="my-svc"');
      expect(decoded).toContain('"perfana-test-run-id" = "run-1"');
    });

    it('filters on the whole trace duration, and only when a limit is set', async () => {
      await service.searchTraces(makeSearchDto({ minDurationMs: 0, maxDurationMs: 20.5 }));
      await service.searchTraces(makeSearchDto());

      const [first, second] = mockFetch.mock.calls.map(([url]) => decodeURIComponent(url as string));
      expect(first).toContain('&& traceDuration >= 0ms && traceDuration <= 20.5ms}');
      expect(second).not.toContain('traceDuration');
    });

    it('searches on the attribute names the tracing service configures', async () => {
      const names = {
        testRunIdAttribute: 'messaging.header.perfana_test_run_id',
        requestNameAttribute: 'messaging.header.perfana_request_name',
      };
      await service.searchTraces(makeSearchDto({ ...names, sampler: undefined }));
      await service.searchTraces(makeSearchDto({ ...names, sampler: 'put' }));

      const [prefix, exact] = mockFetch.mock.calls.map(([url]) => decodeURIComponent(url as string));
      expect(prefix).toContain('."messaging.header.perfana_test_run_id" = "run-abc"');
      expect(prefix).toContain('."messaging.header.perfana_request_name" =~ "');
      expect(exact).toContain('."messaging.header.perfana_request_name" = "');
      expect(prefix).not.toContain('perfana-');
    });

    it('should wrap all conditions in curly braces', async () => {
      // Act
      await service.searchTraces(makeSearchDto());

      // Assert — extract the raw (encoded) q= value then decode it
      const [url] = mockFetch.mock.calls[0] as [string];
      const match = url.match(/[?&]q=([^&]+)/);
      expect(match).not.toBeNull();
      const qParam = decodeURIComponent(match![1]!);
      expect(qParam.trimStart()).toMatch(/^\{/);
      expect(qParam.trimEnd()).toMatch(/\}$/);
    });
  });

  // Every TempoService method resolves a bare tracingInstanceId and queries that
  // instance's Tempo with its stored credentials. POST /trace-analysis/compare and the
  // /tempo routes took no user context, so any user could make the server query any
  // organization's Tempo. No RLS backstop on a default deploy.
  describe('assertTracingInstanceAccess', () => {
    let authz: ReturnType<typeof createAuthorizationServiceMock>;
    beforeEach(() => {
      authz = (service as unknown as { authzService: ReturnType<typeof createAuthorizationServiceMock> }).authzService;
      authz.isGlobalAdmin.mockReturnValue(false);
      authz.getAccessibleOrganizations.mockResolvedValue(['org-mine']);
    });

    it('answers 404 for an instance in another organization, with the org predicate in the query', async () => {
      (repo.count as jest.Mock).mockResolvedValue(0);

      await expect(service.assertTracingInstanceAccess('ti-other', 'user-1', ['user'])).rejects.toBeInstanceOf(
        NotFoundException,
      );
      const [args] = (repo.count as jest.Mock).mock.calls[0] as [{ where: { id: string; organizationId: unknown } }];
      expect(args.where.id).toBe('ti-other');
      expect(args.where.organizationId).toEqual(In(['org-mine']));
    });

    it('allows an instance in the caller organization', async () => {
      (repo.count as jest.Mock).mockResolvedValue(1);
      await expect(service.assertTracingInstanceAccess('ti-mine', 'user-1', ['user'])).resolves.toBeUndefined();
    });

    it('refuses without querying when the caller has no organizations', async () => {
      authz.getAccessibleOrganizations.mockResolvedValue([]);
      await expect(service.assertTracingInstanceAccess('ti-x', 'user-1', ['user'])).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(repo.count).not.toHaveBeenCalled();
    });

    it('applies no organization predicate for a global admin', async () => {
      authz.isGlobalAdmin.mockReturnValue(true);
      (repo.count as jest.Mock).mockResolvedValue(1);
      await service.assertTracingInstanceAccess('ti-any', 'admin', ['perfana-admin']);
      expect((repo.count as jest.Mock).mock.calls[0][0]).toEqual({ where: { id: 'ti-any' } });
    });
  });
});
