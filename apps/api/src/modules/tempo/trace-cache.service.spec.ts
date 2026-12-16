import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TraceCacheService } from './trace-cache.service';
import { TraceDetailsResponseDto } from './dto/tempo.dto';

function makeTrace(traceId: string, body = ''): TraceDetailsResponseDto {
  return { traceId, spans: [], durationMs: 1, spanCount: 0, ...(body ? { note: body } : {}) } as TraceDetailsResponseDto;
}

function makeRedis() {
  const pipe = { setex: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([]) };
  return {
    mget: jest.fn(),
    pipeline: jest.fn(() => pipe),
    pipe,
  };
}

function makeService(redis: ReturnType<typeof makeRedis>, overrides: Record<string, unknown> = {}) {
  const config = {
    get: (key: string, fallback?: unknown) => (key in overrides ? overrides[key] : fallback),
  } as unknown as ConfigService;
  return new TraceCacheService(redis as never, config);
}

describe('TraceCacheService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns only the ids Redis holds, keyed by the id the caller asked for', async () => {
    const redis = makeRedis();
    redis.mget.mockResolvedValue([JSON.stringify(makeTrace('a0c')), null]);
    const cache = makeService(redis);

    const found = await cache.getMany('inst-1', 'http://tempo:3200', ['a0c', 'a0d']);

    expect([...found.keys()]).toEqual(['a0c']);
    expect(found.get('a0c')?.traceId).toBe('a0c');
  });

  it('treats a Redis read failure as a full miss rather than an error', async () => {
    const redis = makeRedis();
    redis.mget.mockRejectedValue(new Error('ECONNREFUSED'));
    const cache = makeService(redis);

    const found = await cache.getMany('inst-1', 'http://tempo:3200', ['a0c']);

    expect(found.size).toBe(0);
  });

  it('skips Redis entirely when the cache is switched off', async () => {
    const redis = makeRedis();
    const cache = makeService(redis, { TRACE_CACHE_ENABLED: 'false' });

    expect((await cache.getMany('inst-1', 'http://tempo:3200', ['a0c'])).size).toBe(0);
    await cache.setMany('inst-1', 'http://tempo:3200', [makeTrace('a0c')]);

    expect(redis.mget).not.toHaveBeenCalled();
    expect(redis.pipeline).not.toHaveBeenCalled();
  });

  it('writes with the configured TTL', async () => {
    const redis = makeRedis();
    const cache = makeService(redis, { TRACE_CACHE_TTL_SECONDS: 120 });

    await cache.setMany('inst-1', 'http://tempo:3200', [makeTrace('a0c')]);

    expect(redis.pipe.setex).toHaveBeenCalledWith(
      cache.keyFor('inst-1', 'http://tempo:3200', 'a0c'),
      120,
      expect.any(String),
    );
  });

  it('defaults to a five-minute TTL, so a truncated trace is not served for long', async () => {
    const redis = makeRedis();
    const cache = makeService(redis);

    await cache.setMany('inst-1', 'http://tempo:3200', [makeTrace('a0c')]);

    expect(redis.pipe.setex).toHaveBeenCalledWith(expect.any(String), 300, expect.any(String));
  });

  it('counts a write Redis rejects, since pipelined errors do not throw', async () => {
    const redis = makeRedis();
    redis.pipe.exec.mockResolvedValue([[null, 'OK'], [new Error('READONLY'), null]]);
    const cache = makeService(redis);

    await cache.setMany('inst-1', 'http://tempo:3200', [makeTrace('a0c'), makeTrace('a0d')]);

    expect(Logger.prototype.warn).toHaveBeenCalledWith('Trace cache write rejected for 1 of 2 trace(s)');
  });

  it('falls back to the default TTL for a value Redis would refuse', async () => {
    for (const bad of [-5, 0, 2.5, 'soon']) {
      const redis = makeRedis();
      const cache = makeService(redis, { TRACE_CACHE_TTL_SECONDS: bad });

      await cache.setMany('inst-1', 'http://tempo:3200', [makeTrace('a0c')]);

      expect(redis.pipe.setex).toHaveBeenLastCalledWith(expect.any(String), 300, expect.any(String));
    }
  });

  it('skips a trace body over the size limit instead of truncating it', async () => {
    const redis = makeRedis();
    const cache = makeService(redis);
    const huge = makeTrace('a0c', 'x'.repeat(2_100_000));

    await cache.setMany('inst-1', 'http://tempo:3200', [huge, makeTrace('a0d')]);

    expect(redis.pipe.setex).toHaveBeenCalledTimes(1);
    expect(redis.pipe.setex.mock.calls[0][0]).toContain('a0d');
  });

  it('does not throw when a write fails', async () => {
    const redis = makeRedis();
    redis.pipe.exec.mockRejectedValue(new Error('READONLY'));
    const cache = makeService(redis);

    await expect(cache.setMany('inst-1', 'http://tempo:3200', [makeTrace('a0c')])).resolves.toBeUndefined();
  });

  it('keys by instance, by Tempo URL and by lower-cased trace id', () => {
    const cache = makeService(makeRedis());

    const a = cache.keyFor('inst-1', 'http://tempo:3200', 'A0C');
    expect(a).toBe(cache.keyFor('inst-1', 'http://tempo:3200', 'a0c'));
    expect(a).not.toBe(cache.keyFor('inst-2', 'http://tempo:3200', 'a0c'));
    // Repointing an instance at another Tempo must not serve the old one's traces
    expect(a).not.toBe(cache.keyFor('inst-1', 'http://other-tempo:3200', 'a0c'));
  });
});
