import { ReportGenerationService } from './report-generation.service';

/**
 * A run past data retention can still be reported on: each section is built from what is left
 * (report-html-compiler + retention-notice). Until v0.2.97.151 the service answered 409 here, so
 * this pins that the guard stays gone — a rebase that takes the old side of these methods would
 * otherwise bring it back with nothing failing.
 */
describe('ReportGenerationService on a run past data retention', () => {
  const purged = {
    id: 'uuid-1', testRunId: 'run-1', organizationId: 'org-1',
    samplesPurgedAt: new Date('2026-11-20T05:00:00Z'), metricsPurgedAt: null,
  };

  it('previews a section instead of refusing it, handing the purged run to the compiler', async () => {
    const renderSections = jest.fn().mockResolvedValue('<section></section>');
    const service = Object.create(ReportGenerationService.prototype) as ReportGenerationService;
    Object.assign(service, {
      isTestRunAccessible: jest.fn().mockResolvedValue({ accessible: true, testRun: purged }),
      orgReportLanguage: jest.fn().mockResolvedValue('en'),
      utils: { getDefaultStyling: () => ({}) },
      htmlCompiler: { renderSections, compilePreviewHtml: jest.fn().mockReturnValue('<html>preview</html>') },
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });

    await expect(service.previewSection({ type: 'apdex', order: 0 } as never, 'run-1', undefined, 'u1', []))
      .resolves.toBe('<html>preview</html>');
    expect(renderSections.mock.calls[0][1]).toBe(purged);
  });

  it('no longer carries a retry-time purge check', () => {
    expect((ReportGenerationService.prototype as unknown as Record<string, unknown>).assertRunNotPurgedForRetry)
      .toBeUndefined();
  });
});
