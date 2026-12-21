import { TestRunFinderService } from './test-run-finder.service';

// A manual run with a backdated window is created now and ends in the past, so the finder has to
// select it by createdAt. This pins the predicate; the SQL itself runs only against a live database.
describe('TestRunFinderService.findRecentTestRuns', () => {
  it('selects runs that ended in the window or were created in it', async () => {
    const qb = {
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const testRunRepo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const service = new TestRunFinderService(
      testRunRepo as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const since = new Date('2026-12-09T09:55:00.000Z');

    await service.findRecentTestRuns(since);

    const [clause, params] = qb.where.mock.calls[0];
    expect(clause).toContain('tr.endTime >= :startTime');
    expect(clause).toContain('tr.createdAt >= :startTime');
    expect(params).toEqual({ startTime: since.toISOString() });
  });
});
