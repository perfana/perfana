import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from '../../common/common.module';
import { Organization } from '../../entities';
import { AuditModule } from '../audit/audit.module';
import { TestRunsModule } from '../test-runs/test-runs.module';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';

/** The in-app AI agent ("Ask Perfana"): chat, status and per-organization model settings. */
@Module({
  imports: [TypeOrmModule.forFeature([Organization]), CommonModule, AuditModule, TestRunsModule],
  controllers: [AgentController],
  providers: [AgentService],
})
export class AgentModule {}
