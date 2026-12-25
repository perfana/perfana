import { Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JiraConfig, TestRun, TestRunIssue } from '../../entities';
import { CommonModule } from '../../common/common.module';
import { AuditModule } from '../audit/audit.module';
import { AuditResourceRegistry } from '../audit/audit-resource-registry';
import { CommentsModule } from '../comments/comments.module';
import { ConfluenceModule } from '../confluence/confluence.module';
import { ProxyModule } from '../proxy/proxy.module';
import { ReportsModule } from '../reports/reports.module';
import { JiraController } from './jira.controller';
import { JiraService } from './jira.service';

@Module({
  imports: [TypeOrmModule.forFeature([JiraConfig, TestRunIssue, TestRun]), CommonModule, AuditModule, ProxyModule, CommentsModule, ReportsModule, ConfluenceModule],
  controllers: [JiraController],
  providers: [JiraService],
})
export class JiraModule implements OnModuleInit {
  constructor(private readonly auditRegistry: AuditResourceRegistry) {}

  onModuleInit(): void {
    this.auditRegistry.register('jira-configs', JiraConfig);
    this.auditRegistry.register('test-run-issues', TestRunIssue);
  }
}
