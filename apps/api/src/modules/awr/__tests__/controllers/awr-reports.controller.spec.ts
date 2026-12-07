/**
 * AwrReportsController: text reports are refused, and a failed report can be re-parsed.
 *
 * The controller is built by hand with mocked collaborators; the access check is
 * stubbed per case so these cases are about the upload/reparse rules only.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AwrReportsController } from '../../controllers/awr-reports.controller';
import { AWR_TEXT_REPORT_MESSAGE } from '../../utils/report-format';
import type { UserContext } from '../../../../common/decorators/user-context.decorator';
import type { AuthenticatedRequest } from '../../../../guards/keycloak-enhanced-auth.guard';
import { KeycloakEnhancedAuthGuard } from '../../../../guards/keycloak-enhanced-auth.guard';

const TEST_RUN_ID = '11111111-1111-4111-8111-111111111111';
const REPORT_ID = '22222222-2222-4222-8222-222222222222';

const HTML = '<html><head><title>AWR Report</title></head><body><table></table></body></html>';
const TEXT =
  'WORKLOAD REPOSITORY report for\n\nDB Name         DB Id    Instance\n------------ ----------- ------------\nORCL';

function makeFile(name: string, content: string): Express.Multer.File {
  const buffer = Buffer.from(content, 'utf-8');
  return {
    originalname: name,
    size: buffer.length,
    buffer,
    mimetype: name.endsWith('.txt') ? 'text/plain' : 'text/html',
  } as Express.Multer.File;
}

describe('AwrReportsController', () => {
  const ctx = { userId: 'user-1', roles: [] } as unknown as UserContext;
  const req = {} as AuthenticatedRequest;

  let awrReportsService: { create: jest.Mock; resetForReparse: jest.Mock };
  let awrParserService: { parseReport: jest.Mock };
  let controller: AwrReportsController;
  let setImmediateSpy: jest.SpyInstance;

  beforeEach(() => {
    awrReportsService = {
      create: jest.fn().mockResolvedValue({
        id: REPORT_ID,
        fileName: 'awr.html',
        fileSize: 1,
        parseStatus: 'pending',
        message: 'AWR report uploaded successfully',
      }),
      resetForReparse: jest.fn().mockResolvedValue({
        id: REPORT_ID,
        fileName: 'awr.html',
        fileSize: 1,
        parseStatus: 'pending',
        message: 'AWR report queued for parsing',
      }),
    };
    awrParserService = { parseReport: jest.fn().mockResolvedValue({ success: true }) };

    controller = new AwrReportsController(
      awrReportsService as never,
      awrParserService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    jest
      .spyOn(controller as unknown as { validateTestRunAccess: () => Promise<boolean> }, 'validateTestRunAccess')
      .mockResolvedValue(true);
    jest
      .spyOn(controller as unknown as { validateReportAccess: () => Promise<boolean> }, 'validateReportAccess')
      .mockResolvedValue(true);
    jest.spyOn(KeycloakEnhancedAuthGuard, 'getUserId').mockReturnValue('user-1');
    // Run the fire-and-forget parse synchronously enough to observe it.
    setImmediateSpy = jest
      .spyOn(global, 'setImmediate')
      .mockImplementation(((fn: () => void) => {
        fn();
        return 0 as unknown as NodeJS.Immediate;
      }) as unknown as typeof setImmediate);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    setImmediateSpy.mockRestore();
  });

  describe('uploadReport', () => {
    it('stores an HTML report as html and starts parsing', async () => {
      await controller.uploadReport(TEST_RUN_ID, makeFile('awr.html', HTML), {}, req, ctx);

      expect(awrReportsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ fileType: 'html', rawContent: HTML, fileName: 'awr.html' }),
      );
      expect(awrParserService.parseReport).toHaveBeenCalledWith(REPORT_ID);
    });

    it.each([
      ['a .txt file', makeFile('awrrpt.txt', HTML), {}],
      ['a .text file', makeFile('awrrpt.TEXT', HTML), {}],
      ['fileType text', makeFile('awr.html', HTML), { fileType: 'text' as const }],
      ['a text body under an .html name', makeFile('awr.html', TEXT), {}],
    ])('refuses %s with a 400 naming the HTML report type', async (_label, file, dto) => {
      const call = controller.uploadReport(TEST_RUN_ID, file, dto, req, ctx);

      await expect(call).rejects.toBeInstanceOf(BadRequestException);
      await expect(call).rejects.toThrow(AWR_TEXT_REPORT_MESSAGE);
      expect(awrReportsService.create).not.toHaveBeenCalled();
      expect(awrParserService.parseReport).not.toHaveBeenCalled();
    });
  });

  describe('uploadReportByUrl', () => {
    it('accepts an HTML URL', async () => {
      await controller.uploadReportByUrl(
        TEST_RUN_ID,
        { url: 'https://example.com/awr.html' },
        req,
        ctx,
      );
      expect(awrReportsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ fileType: 'html', rawContentUrl: 'https://example.com/awr.html' }),
      );
    });

    it.each([
      ['a .txt URL', { url: 'https://example.com/awrrpt.txt' }],
      ['a .txt URL with a query string', { url: 'https://example.com/awrrpt.txt?sig=abc' }],
      ['fileType text', { url: 'https://example.com/report', fileType: 'text' as const }],
    ])('refuses %s with a 400', async (_label, dto) => {
      const call = controller.uploadReportByUrl(TEST_RUN_ID, dto, req, ctx);

      await expect(call).rejects.toThrow(AWR_TEXT_REPORT_MESSAGE);
      expect(awrReportsService.create).not.toHaveBeenCalled();
    });
  });

  describe('reparseReport', () => {
    it('resets the report and parses it again', async () => {
      const result = await controller.reparseReport(REPORT_ID, ctx);

      expect(awrReportsService.resetForReparse).toHaveBeenCalledWith(REPORT_ID);
      expect(awrParserService.parseReport).toHaveBeenCalledWith(REPORT_ID);
      expect(result.parseStatus).toBe('pending');
    });

    it('answers 404 for a report outside the caller access, before touching it', async () => {
      jest
        .spyOn(controller as unknown as { validateReportAccess: () => Promise<boolean> }, 'validateReportAccess')
        .mockResolvedValue(false);

      await expect(controller.reparseReport(REPORT_ID, ctx)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(awrReportsService.resetForReparse).not.toHaveBeenCalled();
      expect(awrParserService.parseReport).not.toHaveBeenCalled();
    });

    it('does not start a parse when the reset is refused', async () => {
      awrReportsService.resetForReparse.mockRejectedValue(new BadRequestException('upload again'));

      await expect(controller.reparseReport(REPORT_ID, ctx)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(awrParserService.parseReport).not.toHaveBeenCalled();
    });
  });
});
