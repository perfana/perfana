import { NotFoundException } from '@nestjs/common';
import { AwrReportsController } from '../../controllers/awr-reports.controller';
import { ComparisonDataFetcherService } from '../../services/comparison/comparison-data-fetcher.service';

/**
 * AWR cross-tenant reads. No RLS backstop on a default deploy (root CLAUDE.md #48):
 *
 * - the baseline list read the 20 newest reports from ANY run, with their test-run
 *   ids and database names;
 * - comparison-summary checked the current report and not `baselineReportId`;
 * - every denial was a 401, which is "not authenticated", where the convention is a
 *   404 that does not reveal whether the id exists.
 */
describe('AWR access checks', () => {
  describe('ComparisonDataFetcherService.findBaselineReports', () => {
    const build = () => {
      const qb = {
        innerJoin: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        setParameter: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      const repo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
      return { fetcher: new ComparisonDataFetcherService(repo as never), qb, repo };
    };

    it('restricts the list to the same system and to the caller organizations', async () => {
      const { fetcher, qb } = build();
      await fetcher.findBaselineReports('run-1', ['org-a'], 'ORCL');

      expect(qb.innerJoin).toHaveBeenCalledWith('awr.testRun', 'testRun');
      expect(qb.leftJoin).not.toHaveBeenCalled();
      const predicates = qb.andWhere.mock.calls.map((c) => c[0] as string);
      expect(predicates).toContain(
        'testRun.systemUnderTestId = (SELECT cur.system_under_test_id FROM test_runs cur WHERE cur.id = :excludeId)',
      );
      expect(qb.andWhere).toHaveBeenCalledWith('testRun.organizationId IN (:...accessibleOrgIds)', {
        accessibleOrgIds: ['org-a'],
      });
    });

    it('returns nothing for a caller with no organizations, without querying', async () => {
      const { fetcher, repo } = build();
      await expect(fetcher.findBaselineReports('run-1', [])).resolves.toEqual({ baselines: [], total: 0 });
      expect(repo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('keeps the same-system restriction but drops the org filter for a global admin', async () => {
      const { fetcher, qb } = build();
      await fetcher.findBaselineReports('run-1', null);
      const predicates = qb.andWhere.mock.calls.map((c) => c[0] as string);
      expect(predicates.some((p) => p.includes('systemUnderTestId'))).toBe(true);
      expect(predicates.some((p) => p.includes('organizationId'))).toBe(false);
    });
  });

  describe('AwrReportsController', () => {
    const ctx = { userId: 'user-1', roles: ['user'] } as never;
    const MINE = 'rep-mine';
    const OTHER = 'rep-other';

    const build = () => {
      const comparison = {
        getComparisonSummary: jest.fn().mockResolvedValue({}),
        getAvailableBaselines: jest.fn().mockResolvedValue({ baselines: [], total: 0 }),
        compareTestRunReports: jest.fn().mockResolvedValue({}),
      };
      const reports = { findById: jest.fn().mockResolvedValue({}) };
      const authz = {
        isGlobalAdmin: jest.fn().mockReturnValue(false),
        getAccessibleOrganizations: jest.fn().mockResolvedValue(['org-mine']),
        canAccessResource: jest.fn(async (_u: string, _r: string[], res: { organization_id: string }) => ({
          allowed: res.organization_id === 'org-mine',
        })),
      };
      // validateReportAccess / validateTestRunAccess read the owning org through
      // the test-run repository.
      const testRunRepo = {
        query: jest.fn(async (_sql: string, [id]: [string]) => [
          { organization_id: id === MINE ? 'org-mine' : 'org-other' },
        ]),
        findOne: jest.fn(async ({ where: { id } }: { where: { id: string } }) => ({
          id,
          systemUnderTest: { organization_id: id === 'run-mine' ? 'org-mine' : 'org-other' },
        })),
      };
      const controller = new AwrReportsController(
        reports as never,
        {} as never,
        {} as never,
        comparison as never,
        authz as never,
        testRunRepo as never,
      );
      return { controller, comparison, reports };
    };

    it('answers 404, not 401, for another organization report', async () => {
      const { controller } = build();
      await expect(controller.getReport(OTHER, ctx)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('comparison-summary answers 404 for another organization BASELINE', async () => {
      const { controller, comparison } = build();
      await expect(controller.getComparisonSummary(MINE, OTHER, ctx)).rejects.toBeInstanceOf(NotFoundException);
      expect(comparison.getComparisonSummary).not.toHaveBeenCalled();
    });

    it('comparison-summary answers 404 for another organization current report', async () => {
      const { controller, comparison } = build();
      await expect(controller.getComparisonSummary(OTHER, MINE, ctx)).rejects.toBeInstanceOf(NotFoundException);
      expect(comparison.getComparisonSummary).not.toHaveBeenCalled();
    });

    it('comparison-summary serves two accessible reports', async () => {
      const { controller, comparison } = build();
      await controller.getComparisonSummary(MINE, MINE, ctx);
      expect(comparison.getComparisonSummary).toHaveBeenCalledWith(MINE, MINE);
    });

    it('compare-test-runs refuses an explicit report id from another organization', async () => {
      const { controller, comparison } = build();
      await expect(
        controller.compareTestRunReports(
          { currentTestRunId: 'run-mine', baselineTestRunId: 'run-mine', baselineReportId: OTHER } as never,
          ctx,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(comparison.compareTestRunReports).not.toHaveBeenCalled();
    });

    it('passes the caller organizations to the baseline list', async () => {
      const { controller, comparison } = build();
      await controller.getAvailableBaselines(MINE, ctx);
      expect(comparison.getAvailableBaselines).toHaveBeenCalledWith(MINE, ['org-mine'], undefined);
    });
  });
});
