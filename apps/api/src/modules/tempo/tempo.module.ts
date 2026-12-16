import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TracingInstance } from '@perfana/shared';
import { TempoController } from './tempo.controller';
import { TempoService } from './tempo.service';
import { TraceCacheService } from './trace-cache.service';
import { ProxyModule } from '../proxy/proxy.module';
import { CommonModule } from '../../common/common.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([TracingInstance]),
    ProxyModule, // Provides ProxyResolverService for outbound proxy routing
    CommonModule, // Provides AuthorizationService for the instance access check
  ],
  controllers: [TempoController],
  providers: [TempoService, TraceCacheService],
  exports: [TempoService],
})
export class TempoModule {}
