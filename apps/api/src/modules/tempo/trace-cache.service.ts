import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import IORedis from 'ioredis';
import { TraceDetailsResponseDto } from './dto/tempo.dto';

/** Default lifetime of a cached trace. Override with TRACE_CACHE_TTL_SECONDS. */
const DEFAULT_TTL_SECONDS = 300;

/** Largest trace body worth caching; anything bigger is fetched every time. */
const DEFAULT_MAX_TRACE_BYTES = 2_000_000;

/**
 * Redis cache for trace bodies fetched from Tempo.
 *
 * A diff reads the current run's traces twice: once for the summary and once for the
 * comparison, and both sample the same ids. Caching the body by trace id means the second
 * read is served from Redis. A trace fetched while its last spans are still arriving is
 * cached in that state, so the TTL bounds how long a truncated copy can be served. It is
 * short on purpose: five minutes still covers a summary and the comparison that follows it.
 *
 * Keys carry the tracing instance id and a hash of its Tempo URL, so repointing an
 * instance at another Tempo cannot serve the old one's traces. Callers must check the
 * caller's access to the instance before reading here: this service only stores bytes.
 *
 * Every Redis failure degrades to a miss. A cache must never fail a comparison.
 */
@Injectable()
export class TraceCacheService {
  private readonly logger = new Logger(TraceCacheService.name);
  private readonly enabled: boolean;
  private readonly ttlSeconds: number;

  constructor(
    @Inject('REDIS_CLIENT') private readonly redis: IORedis,
    configService: ConfigService,
  ) {
    this.enabled = configService.get<string>('TRACE_CACHE_ENABLED', 'true') === 'true';
    // Redis refuses a zero, negative or fractional SETEX, and pipelined errors are not thrown.
    // Anything but a positive whole number falls back to the default rather than caching nothing.
    const ttl = Number(configService.get('TRACE_CACHE_TTL_SECONDS', DEFAULT_TTL_SECONDS));
    this.ttlSeconds = Number.isInteger(ttl) && ttl > 0 ? ttl : DEFAULT_TTL_SECONDS;
  }

  /** Cache key for one trace. Exposed so tests can assert the layout. */
  keyFor(tracingInstanceId: string, tempoApiUrl: string, traceId: string): string {
    const urlHash = createHash('sha256').update(tempoApiUrl).digest('hex').slice(0, 16);
    return `trace:v1:${tracingInstanceId}:${urlHash}:${traceId.toLowerCase()}`;
  }

  /**
   * The cached traces among `traceIds`, keyed by the requested id. Missing ids are simply
   * absent from the map.
   */
  async getMany(
    tracingInstanceId: string,
    tempoApiUrl: string,
    traceIds: string[],
  ): Promise<Map<string, TraceDetailsResponseDto>> {
    const found = new Map<string, TraceDetailsResponseDto>();
    if (!this.enabled || traceIds.length === 0) return found;

    try {
      const keys = traceIds.map((id) => this.keyFor(tracingInstanceId, tempoApiUrl, id));
      const values = await this.redis.mget(...keys);
      values.forEach((raw, i) => {
        const id = traceIds[i];
        if (raw && id !== undefined) found.set(id, JSON.parse(raw) as TraceDetailsResponseDto);
      });
    } catch (error) {
      this.logger.warn(`Trace cache read failed, fetching from Tempo instead: ${this.describe(error)}`);
      found.clear();
    }
    return found;
  }

  /** Store fetched traces. Oversized bodies are skipped, not truncated. */
  async setMany(
    tracingInstanceId: string,
    tempoApiUrl: string,
    traces: TraceDetailsResponseDto[],
  ): Promise<void> {
    if (!this.enabled || traces.length === 0) return;

    try {
      const pipeline = this.redis.pipeline();
      for (const trace of traces) {
        const raw = JSON.stringify(trace);
        if (Buffer.byteLength(raw) > DEFAULT_MAX_TRACE_BYTES) {
          this.logger.debug(`Not caching trace ${trace.traceId}: body exceeds ${DEFAULT_MAX_TRACE_BYTES} bytes`);
          continue;
        }
        pipeline.setex(this.keyFor(tracingInstanceId, tempoApiUrl, trace.traceId), this.ttlSeconds, raw);
      }
      // exec() resolves with one [error, result] pair per command and does not throw for a
      // rejected write, so count them here or a failed SETEX is dropped without a trace.
      const results = (await pipeline.exec()) ?? [];
      const rejected = results.filter(([err]) => err !== null).length;
      if (rejected > 0) {
        this.logger.warn(`Trace cache write rejected for ${rejected} of ${results.length} trace(s)`);
      }
    } catch (error) {
      this.logger.warn(`Trace cache write failed: ${this.describe(error)}`);
    }
  }

  private describe(error: unknown): string {
    return error && typeof error === 'object' && 'message' in error
      ? (error as Error).message
      : 'Unknown error';
  }
}
