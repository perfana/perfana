import { applyRetentionNotice, RETENTION_NOTICE_TEXTS, retentionNotice } from './retention-notice';
import { withReportLanguage } from './i18n';
import { NL } from './i18n/nl';

const samples = new Date('2026-11-20T05:00:00Z');
const metrics = new Date('2026-11-25T05:00:00Z');

describe('retentionNotice', () => {
  it('says nothing for a run that keeps its raw data, whatever the section', () => {
    for (const type of ['error_analysis', 'apdex', 'transaction_response_times', 'graphs', 'slo']) {
      expect(retentionNotice(type, { samplesPurgedAt: null, metricsPurgedAt: null } as never)).toBeNull();
    }
    expect(retentionNotice('graphs', null)).toBeNull();
  });

  it('replaces the error analysis once the samples are gone: there is nothing to fall back to', () => {
    const n = retentionNotice('error_analysis', { samplesPurgedAt: samples } as never)!;
    expect(n.replace).toBe(true);
    expect(n.text).toContain('2026-11-20');
  });

  it('notes, but keeps, the sections that fall back to the transaction rollup', () => {
    for (const type of ['apdex', 'transaction_response_times']) {
      const n = retentionNotice(type, { samplesPurgedAt: samples } as never)!;
      expect(n.replace).toBe(false);
      expect(n.text).toMatch(/approximate/);
    }
  });

  it('does not touch sample-backed sections when only the metric series are gone', () => {
    expect(retentionNotice('error_analysis', { metricsPurgedAt: metrics } as never)).toBeNull();
    expect(retentionNotice('apdex', { metricsPurgedAt: metrics } as never)).toBeNull();
  });

  it('notes graphs for either family, dated by the first removal', () => {
    expect(retentionNotice('graphs', { metricsPurgedAt: metrics } as never)!.text).toContain('raw metric series');
    const both = retentionNotice('graphs', { samplesPurgedAt: samples, metricsPurgedAt: metrics } as never)!;
    expect(both.text).toContain('raw samples and raw metric series');
    expect(both.text).toContain('2026-11-20');
  });

  it('leaves sections that read only stored results alone', () => {
    for (const type of ['header', 'slo', 'regressions', 'top_10_lists', 'trends', 'comparisons', 'comments']) {
      expect(retentionNotice(type, { samplesPurgedAt: samples, metricsPurgedAt: metrics } as never)).toBeNull();
    }
  });
});

describe('retentionNotice in a Dutch report', () => {
  it('has a Dutch sentence for every notice', () => {
    for (const text of RETENTION_NOTICE_TEXTS) expect(NL[text]).toBeDefined();
  });

  it('is written in the report language, with the date filled in', () => {
    const n = withReportLanguage('nl', () => retentionNotice('error_analysis', { samplesPurgedAt: samples } as never))!;
    expect(n.text).toBe('De foutsamples van deze testrun zijn op 2026-11-20 verwijderd door dataretentie, dus er is geen foutoverzicht om te tonen.');
  });
});

describe('applyRetentionNotice', () => {
  const note = { replace: false, text: 'Raw <samples> gone' };

  it('puts the note inside the section element, escaped', () => {
    const html = applyRetentionNotice('<section class="x"><table></table></section>', 'T', note);
    expect(html).toMatch(/<table><\/table><p class="retention-note"[^>]*>Raw &lt;samples&gt; gone<\/p>\n<\/section>$/);
  });

  it('appends when the renderer emitted no section element', () => {
    expect(applyRetentionNotice('<div>x</div>', 'T', note)).toMatch(/^<div>x<\/div>\n<p class="retention-note"/);
  });

  it('renders a stand-in section with the title when the notice replaces the content', () => {
    const html = applyRetentionNotice('', 'Error Analysis', { replace: true, text: 'gone' });
    expect(html).toContain('<section class="retention-section">');
    expect(html).toContain('Error Analysis');
    expect(html).toContain('gone');
  });
});
