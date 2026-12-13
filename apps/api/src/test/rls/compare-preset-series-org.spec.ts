/**
 * `ReportDataFetcherService.getComparePresetSeries` against the real, migrated schema.
 *
 * WHY THIS EXISTS. A background report render has no caller, so the lookup's organization
 * filter is empty. The preset id is caller-named section config, and the baseline run it
 * names was read with no organization check, so a section could draw another organization's
 * series. The fix joins the report's run and keeps a preset and its baseline only when both
 * belong to that run's organization. The unit specs mock the database, so only Postgres can
 * say the join and the CASE do what they claim; this runs the real statement.
 *
 * Every row is written inside one transaction that is always rolled back, with the entity
 * manager published to the request context the way the interceptor does. The system-context
 * call (no userId) is the one that had no check at all.
 */
import { ClsServiceManager } from 'nestjs-cls';
import { DataSource, EntityManager } from 'typeorm';
import { TestRun } from '@perfana/shared';
import { AppDataSource } from '../../data-source';
import { REQ_EM } from '../../common/db/request-em';
import { ReportDataFetcherService } from '../../modules/reports/services/report-data-fetcher.service';
import { AuthorizationService } from '../../common/services/authorization.service';
import { RlsTestHarness, O1, O2 } from './rls-test-harness';

const SUFFIX = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const REPORT_RUN = `cps-org-spec-report-${SUFFIX}`;
const BASELINE_SAME_ORG = `cps-org-spec-baseline-o1-${SUFFIX}`;
const BASELINE_OTHER_ORG = `cps-org-spec-baseline-o2-${SUFFIX}`;
const PRESET_SAME = '00000000-0000-0000-0000-00000000c001';
const PRESET_CONTROL = '00000000-0000-0000-0000-00000000c002';
const PRESET_OTHER_ORG = '00000000-0000-0000-0000-00000000c003';
const PRESET_FOREIGN_BASELINE = '00000000-0000-0000-0000-00000000c004';
const SUT_O1 = '00000000-0000-0000-0000-00000000e001';
const SUT_O2 = '00000000-0000-0000-0000-00000000e002';

const ROLLBACK = Symbol('rollback');

describe('getComparePresetSeries: organization scope against the real schema', () => {
  const harness = new RlsTestHarness();
  let ds: DataSource;
  let fetcher: ReportDataFetcherService;

  beforeAll(async () => {
    await harness.init();
    ds = harness.rawDs;
    fetcher = new ReportDataFetcherService(
      ds.getRepository(TestRun),
      {} as AuthorizationService, // only read for a user call, and every call here is system context
      ds,
    );
  });

  afterAll(async () => {
    await harness.destroy();
  });

  /** Runs `fn` on one transaction, published as the request entity manager, and always rolls back. */
  async function inTransaction(fn: (em: EntityManager) => Promise<void>): Promise<void> {
    const cls = ClsServiceManager.getClsService();
    try {
      await cls.run(async () => {
        await ds.transaction(async (em) => {
          cls.set(REQ_EM, em);
          await fn(em);
          throw ROLLBACK;
        });
      });
    } catch (err) {
      if (err !== ROLLBACK) throw err;
    }
  }

  /**
   * Two systems (one per organization), a report run and a baseline run in organization 1,
   * a baseline run in organization 2, and four presets covering each case the query decides.
   */
  async function seed(em: EntityManager): Promise<void> {
    await em.query(
      `INSERT INTO systems_under_test (id, name, description, organization_id, created_by) VALUES
         ($1, 'CompareScopeSutOrgOne', 'compare scope fixture', $3, 'compare-scope-spec'),
         ($2, 'CompareScopeSutOrgTwo', 'compare scope fixture', $4, 'compare-scope-spec')`,
      [SUT_O1, SUT_O2, O1.id, O2.id],
    );
    for (const [runId, sut, org] of [
      [REPORT_RUN, SUT_O1, O1.id],
      [BASELINE_SAME_ORG, SUT_O1, O1.id],
      [BASELINE_OTHER_ORG, SUT_O2, O2.id],
    ] as const) {
      await em.query(
        `INSERT INTO test_runs (test_run_id, system_under_test_id, test_environment, workload, organization_id, start_time, end_time)
         VALUES ($1, $2, 'acc', 'load', $3, now(), now())`,
        [runId, sut, org],
      );
    }
    const preset = (id: string, org: string, baseline: string) =>
      em.query(
        `INSERT INTO compare_filter_presets (id, organization_id, name, preset_type, created_by, baseline_test_run_id, series_config)
         VALUES ($1, $2, $3, 'generic', 'compare-scope-spec', $4, '[]'::jsonb)`,
        [id, org, `compare-scope-${id}`, baseline],
      );
    await preset(PRESET_SAME, O1.id, BASELINE_SAME_ORG);
    await preset(PRESET_CONTROL, O1.id, 'control-group');
    await preset(PRESET_OTHER_ORG, O2.id, BASELINE_OTHER_ORG);
    await preset(PRESET_FOREIGN_BASELINE, O1.id, BASELINE_OTHER_ORG);
  }

  it('keeps a same-organization baseline', async () => {
    await inTransaction(async (em) => {
      await seed(em);
      const { presets, foundIds } = await fetcher.getComparePresetSeries([PRESET_SAME], REPORT_RUN);
      expect(foundIds).toEqual([PRESET_SAME]);
      expect(presets[0].baselineTestRunId).toBe(BASELINE_SAME_ORG);
    });
  });

  it('drops a baseline run that belongs to another organization, and keeps the preset', async () => {
    await inTransaction(async (em) => {
      await seed(em);
      const { presets, foundIds } = await fetcher.getComparePresetSeries([PRESET_FOREIGN_BASELINE], REPORT_RUN);
      expect(foundIds).toEqual([PRESET_FOREIGN_BASELINE]);
      expect(presets[0].baselineTestRunId).toBeNull();
    });
  });

  it('drops a preset that belongs to another organization than the report run', async () => {
    await inTransaction(async (em) => {
      await seed(em);
      const { presets, foundIds } = await fetcher.getComparePresetSeries([PRESET_OTHER_ORG], REPORT_RUN);
      expect(foundIds).toEqual([]);
      expect(presets).toEqual([]);
    });
  });

  it('answers nothing for a report run in another organization', async () => {
    await inTransaction(async (em) => {
      await seed(em);
      const { foundIds } = await fetcher.getComparePresetSeries([PRESET_SAME], BASELINE_OTHER_ORG);
      expect(foundIds).toEqual([]);
    });
  });

  it('keeps the control-group sentinel out of the baseline, as before the scope change', async () => {
    await inTransaction(async (em) => {
      await seed(em);
      const { presets } = await fetcher.getComparePresetSeries([PRESET_CONTROL], REPORT_RUN);
      expect(presets[0].baselineTestRunId).toBeNull();
    });
  });
});
