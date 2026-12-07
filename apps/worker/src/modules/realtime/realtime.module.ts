import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RealtimePublisherService } from '@perfana/shared/realtime';
import { resolveRedisConnection } from '@perfana/shared/config/redis';

/**
 * Realtime Module for Worker
 *
 * Provides RealtimePublisherService as a singleton for publishing updates to Redis.
 * Worker pipelines can inject this service to trigger realtime updates.
 */
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: RealtimePublisherService,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        // Same Redis as the worker's queues and the API: REDIS_URL, else REDIS_HOST/PORT/PASSWORD/DB.
        const { url, password } = resolveRedisConnection({
          REDIS_URL: configService.get<string>('REDIS_URL'),
          REDIS_HOST: configService.get<string>('REDIS_HOST'),
          REDIS_PORT: configService.get<string>('REDIS_PORT'),
          REDIS_PASSWORD: configService.get<string>('REDIS_PASSWORD'),
          REDIS_DB: configService.get<string>('REDIS_DB'),
        });
        return new RealtimePublisherService(url, password);
      },
    },
  ],
  exports: [RealtimePublisherService],
})
export class RealtimeModule {}
