/**
 * Handler for UpdateAdaptConfigCommand
 *
 * Executes the business logic for updating test run ADAPT configuration.
 * Extracted from TestRunsMutationService for better separation of concerns.
 */

import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { withRequestEm } from '../../../common/db/request-em';
import { TestRun as TestRunEntity, OwnedResource } from '../../../entities';
import { ResourceNotFoundException } from '../../../common/exceptions/business.exception';
import { TestRun } from '../types/test-run.types';
import { AdaptConfig } from '../../../types';
import { TestRunsGateway } from '../gateways/test-runs.gateway';
import { TestRunEventType } from '../types/realtime-events.types';
import { mapEntityToTestRun } from './entity-mapper';
import { AuditService } from '../../audit/audit.service';

export interface UpdateAdaptConfigData {
  testRunId: string;
  differencesAccepted: 'ACCEPTED' | 'DENIED' | 'TBD';
  mode?: 'DEFAULT' | 'BASELINE';
  systemUnderTestId?: string;
  environment?: string;
  workload?: string;
}

@Injectable()
export class UpdateAdaptConfigHandler {
  private readonly logger = new Logger(UpdateAdaptConfigHandler.name);

  constructor(
    @InjectRepository(TestRunEntity)
    private readonly testRunRepo: Repository<TestRunEntity>,
    private readonly testRunsGateway: TestRunsGateway,
    private readonly auditService: AuditService,
  ) {}

  async execute(data: UpdateAdaptConfigData): Promise<TestRun> {
    const { testRunId, differencesAccepted, systemUnderTestId, environment, workload } = data;

    try {
      let testRun: TestRunEntity | null = null;

      if (systemUnderTestId && environment && workload) {
        testRun = await withRequestEm(this.testRunRepo).findOne({
          where: {
            testRunId,
            systemUnderTestId,
            testEnvironment: environment,
            workload,
          },
          relations: ['systemUnderTest'],
        });
      } else {
        testRun = await withRequestEm(this.testRunRepo).findOne({
          where: { testRunId },
          relations: ['systemUnderTest'],
        });
      }

      if (!testRun) {
        throw new ResourceNotFoundException('TestRun', testRunId);
      }

      const updatedAdaptConfig: AdaptConfig = {
        ...(testRun.adaptConfig || {}),
        differencesAccepted,
        ...(data.mode !== undefined ? { mode: data.mode } : {}),
      };

      const updateData: Partial<TestRunEntity> = {
        adaptConfig: updatedAdaptConfig,
      };

      if (differencesAccepted === 'ACCEPTED') {
        // Without SLOs, a run that anomaly detection cannot fail has no verdict.
        const cannotFail = updatedAdaptConfig.mode === 'BASELINE' || updatedAdaptConfig.failTestRun === false;
        const meetsRequirement =
          testRun.consolidatedResult?.meetsRequirement ??
          (cannotFail ? null : true);
        updateData.consolidatedResult = {
          ...(testRun.consolidatedResult || {}),
          adaptTestRunOK: true,
          overall: meetsRequirement,
        };
      } else if (differencesAccepted === 'DENIED') {
        // adaptTestRunOK=false makes overall false regardless of meetsRequirement
        updateData.consolidatedResult = {
          ...(testRun.consolidatedResult || {}),
          adaptTestRunOK: false,
          overall: false,
        };
      }

      // Capture the pre-mutation snapshot for the audit diff. Cloning
      // `adaptConfig` and `consolidatedResult` is not strictly needed
      // because `updateData` builds new object literals, but kept explicit
      // for symmetry with the orgs / teams update flow.
      const before = { ...testRun } as TestRunEntity;

      await withRequestEm(this.testRunRepo).update({ id: testRun.id }, updateData);

      const updatedEntity = await withRequestEm(this.testRunRepo).findOne({
        where: { id: testRun.id },
        relations: ['systemUnderTest'],
      });

      if (!updatedEntity) {
        throw new ResourceNotFoundException('TestRun', testRunId);
      }

      this.auditService.logUpdate(
        before as unknown as OwnedResource,
        updatedEntity as unknown as OwnedResource,
        { organizationIdOverride: updatedEntity.organizationId },
      );

      this.logger.log(
        `Updated adapt config for test run ${testRunId}: ${differencesAccepted}` +
          (differencesAccepted === 'ACCEPTED' ? ' (consolidated result set to OK)' :
           differencesAccepted === 'DENIED' ? ' (consolidated result set to FAILED)' : ''),
      );

      const testRunResult = mapEntityToTestRun(updatedEntity);

      this.emitUpdateEvent(testRunResult, updatedEntity.systemUnderTest?.team_id);

      return testRunResult;
    } catch (error) {
      this.logger.error(`Failed to update adapt config for test run ${testRunId}:`, error);
      throw error;
    }
  }

  private emitUpdateEvent(testRun: TestRun, teamId?: string): void {
    try {
      this.testRunsGateway.emitTestRunUpdated(
        {
          eventType: TestRunEventType.UPDATED,
          timestamp: new Date().toISOString(),
          testRun,
          teamId,
        },
        undefined,
        undefined,
        teamId,
      );
    } catch (error) {
      this.logger.warn(
        `Failed to emit UPDATED event for test run ${testRun.test_run_id}: ${
          error && typeof error === 'object' && 'message' in error
            ? (error as Error).message
            : 'Unknown error'
        }`,
      );
    }
  }
}
