import { Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GrafanaInstance, ElasticsearchConfig, ElasticsearchMapping, ElasticsearchQuery, MetricsSource, SystemUnderTest, TestRun } from '../../entities';
import { CommonModule } from '../../common/common.module';
import { AuditModule } from '../audit/audit.module';
import { AuditResourceRegistry } from '../audit/audit-resource-registry';
import { ProxyModule } from '../proxy/proxy.module';
import { ElasticsearchController } from './elasticsearch.controller';
import { ElasticsearchService } from './elasticsearch.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([ElasticsearchConfig, ElasticsearchMapping, ElasticsearchQuery, GrafanaInstance, SystemUnderTest, MetricsSource, TestRun]),
    CommonModule,
    AuditModule,
    ProxyModule,
  ],
  controllers: [ElasticsearchController],
  providers: [ElasticsearchService],
  exports: [ElasticsearchService],
})
export class ElasticsearchModule implements OnModuleInit {
  constructor(private readonly auditRegistry: AuditResourceRegistry) {}

  onModuleInit(): void {
    this.auditRegistry.register('elasticsearch-configs', ElasticsearchConfig);
    this.auditRegistry.register('elasticsearch-mappings', ElasticsearchMapping);
    this.auditRegistry.register('elasticsearch-queries', ElasticsearchQuery);
  }
}
