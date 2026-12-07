/**
 * AwrReportsService.resetForReparse: what a Retry may and may not re-parse.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AwrReportsService } from '../../services/awr-reports.service';
import { ResourceNotFoundException } from '../../../../common/exceptions/business.exception';

const REPORT_ID = '22222222-2222-4222-8222-222222222222';

function makeRepo(row: Record<string, unknown> | undefined, affected = 1) {
  const qb = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue(row),
  };
  return {
    qb,
    createQueryBuilder: jest.fn().mockReturnValue(qb),
    update: jest.fn().mockResolvedValue({ affected }),
  };
}

describe('AwrReportsService.resetForReparse', () => {
  const failedRow = {
    id: REPORT_ID,
    file_name: 'awr.html',
    file_size: '1024',
    parse_status: 'failed',
    has_content: true,
  };

  it('resets a failed report to pending and clears its error', async () => {
    const repo = makeRepo(failedRow);
    const service = new AwrReportsService(repo as never, {} as never);

    const result = await service.resetForReparse(REPORT_ID);

    expect(result).toEqual(
      expect.objectContaining({ id: REPORT_ID, fileSize: 1024, parseStatus: 'pending' }),
    );
    const [where, data] = repo.update.mock.calls[0];
    expect(where.id).toBe(REPORT_ID);
    // conditional on the row not being mid-parse
    expect(where.parseStatus).toBeDefined();
    expect(data).toEqual({ parseStatus: 'pending', parseError: null });
  });

  it('never loads raw_content to check it exists', async () => {
    const repo = makeRepo(failedRow);
    const service = new AwrReportsService(repo as never, {} as never);

    await service.resetForReparse(REPORT_ID);

    const selected = [...repo.qb.select.mock.calls, ...repo.qb.addSelect.mock.calls].map((c) => c[0]);
    expect(selected).not.toContain('r.raw_content');
  });

  it('answers 404 for an unknown report', async () => {
    const service = new AwrReportsService(makeRepo(undefined) as never, {} as never);
    await expect(service.resetForReparse(REPORT_ID)).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });

  it('tells the user to upload again when no content was kept', async () => {
    const repo = makeRepo({ ...failedRow, has_content: false });
    const service = new AwrReportsService(repo as never, {} as never);

    await expect(service.resetForReparse(REPORT_ID)).rejects.toThrow(/Upload the report again/);
    await expect(service.resetForReparse(REPORT_ID)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('refuses a report that is being parsed', async () => {
    const repo = makeRepo({ ...failedRow, parse_status: 'parsing' });
    const service = new AwrReportsService(repo as never, {} as never);

    await expect(service.resetForReparse(REPORT_ID)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('refuses when a parse started between the read and the update', async () => {
    const repo = makeRepo(failedRow, 0);
    const service = new AwrReportsService(repo as never, {} as never);

    await expect(service.resetForReparse(REPORT_ID)).rejects.toBeInstanceOf(ConflictException);
  });
});
