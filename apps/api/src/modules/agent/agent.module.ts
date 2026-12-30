import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from '../../common/common.module';
import { AgentSkill, Organization } from '../../entities';
import { AuditModule } from '../audit/audit.module';
import { TestRunsModule } from '../test-runs/test-runs.module';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { AgentTelemetryService } from './agent-telemetry';
import { AgentSkillsController } from './agent-skills.controller';
import { AgentSkillsService } from './agent-skills.service';

/** The in-app AI agent ("Ask Perfana"): chat, status, and per-organization model settings and skills. */
@Module({
  imports: [TypeOrmModule.forFeature([Organization, AgentSkill]), CommonModule, AuditModule, TestRunsModule],
  controllers: [AgentController, AgentSkillsController],
  providers: [AgentService, AgentTelemetryService, AgentSkillsService],
})
export class AgentModule {}
