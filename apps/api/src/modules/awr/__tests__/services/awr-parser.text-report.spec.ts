/**
 * AwrParserService refuses a text (non-HTML) report body with a message that
 * says what to do, rather than running the HTML parser over it.
 */
import { AwrParserService } from '../../services/awr-parser.service';
import { AWR_TEXT_REPORT_MESSAGE } from '../../utils/report-format';

const REPORT_ID = '22222222-2222-4222-8222-222222222222';

describe('AwrParserService text reports', () => {
  function makeService(rawContent: string) {
    const repo = {
      findOne: jest.fn().mockResolvedValue({ id: REPORT_ID, rawContent, fileType: 'html' }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    return { repo, service: new AwrParserService(repo as never) };
  }

  it('fails a text body with the HTML-report message', async () => {
    const { repo, service } = makeService(
      'WORKLOAD REPOSITORY report for\n\nDB Name   DB Id   Instance\nORCL   12345   orcl1\n',
    );

    const result = await service.parseReport(REPORT_ID);

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([AWR_TEXT_REPORT_MESSAGE]);
    expect(repo.update).toHaveBeenLastCalledWith(REPORT_ID, {
      parseStatus: 'failed',
      parseError: AWR_TEXT_REPORT_MESSAGE,
    });
  });

  it('clears an earlier parse error when a re-parse succeeds', async () => {
    const { repo, service } = makeService('<html><body><table></table></body></html>');
    jest.spyOn(service, 'parseHtmlContent').mockResolvedValue({
      success: true,
      data: {},
      sectionsCompleted: ['header'],
      sectionsFailed: [],
    } as never);

    await service.parseReport(REPORT_ID);

    const last = repo.update.mock.calls[repo.update.mock.calls.length - 1][1];
    expect(last).toEqual(expect.objectContaining({ parseStatus: 'completed', parseError: null }));
  });
});
