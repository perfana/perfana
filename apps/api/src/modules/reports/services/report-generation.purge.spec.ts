import { ConflictException } from '@nestjs/common';
import { ReportGenerationService } from './report-generation.service';

/**
 * A report reads raw samples and metric series. Once retention removed them, generating one
 * would render half its sections empty, so the service answers 409 — and the catch blocks
 * must not re-wrap that into a 500.
 */
describe('ReportGenerationService on a run past data retention', () => {
  const purged = { id: 'uuid-1', testRunId: 'run-1', samplesPurgedAt: new Date('2026-11-20T05:00:00Z') };

  function setup() {
    const save = jest.fn();
    const service = Object.create(ReportGenerationService.prototype) as ReportGenerationService;
    Object.assign(service, {
      isTestRunAccessible: jest.fn().mockResolvedValue({ accessible: true, testRun: purged }),
      reportRepo: { save, manager: undefined },
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
    return { service, save };
  }

  it('refuses a report from a template with a 409, before anything is saved', async () => {
    const { service, save } = setup();

    await expect(
      service.createFromTemplate({ testRunId: 'run-1', userId: 'u1', roles: [] } as never),
    ).rejects.toThrow(ConflictException);
    expect(save).not.toHaveBeenCalled();
  });

  it('refuses an ad-hoc report with a 409', async () => {
    const { service } = setup();

    await expect(
      service.createAdHocReport({ testRunId: 'run-1', userId: 'u1', roles: [], sections: [{}] } as never),
    ).rejects.toThrow(/run-1 cannot be reported on: its raw samples were removed by data retention on 2026-11-20/);
  });
});
