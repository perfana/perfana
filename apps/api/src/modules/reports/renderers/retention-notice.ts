import type { TestRun } from '@perfana/shared';
import { escapeHtml, REPORT_COLORS, sectionHeader } from './report-style';
import { t } from './i18n';

/**
 * What a report section loses on a run past data retention (migration 1844).
 *
 * Most sections read stored results and are unaffected. The ones that read raw data either fall
 * back to the transaction rollup (and say their numbers are approximate) or have nothing left to
 * show and are replaced by the notice. Keyed by section type because that is the granularity at
 * which a reader can tell what is missing; a section type not listed here loses nothing.
 */
export interface RetentionNotice {
  /** True when the section has nothing left to render and the notice stands in for it. */
  replace: boolean;
  text: string;
}

type PurgeMarks = Pick<TestRun, 'samplesPurgedAt' | 'metricsPurgedAt'>;

const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

// Whole sentences, translated as such (renderers/i18n): never glue fragments.
const TEXT = {
  errors: 'The error samples of this test run were removed by data retention on {date}, so there is no error breakdown to show.',
  responseTimes: 'Raw samples were removed by data retention on {date}. These figures come from the stored transaction statistics, so percentiles are approximate. The chart is left out once the aggregated data behind it is gone too, or when another test run of the same system and environment ran at the same time.',
  apdex: 'Raw samples were removed by data retention on {date}. These figures come from the stored transaction statistics, so percentiles and Apdex scores are approximate, and peak throughput is missing once the aggregated data is gone too.',
  graphsSamples: 'The raw samples of this test run were removed by data retention on {date}. A graph drawn from them is empty; graphs drawn from stored statistics, such as trends, are unaffected.',
  graphsMetrics: 'The raw metric series of this test run were removed by data retention on {date}. A graph drawn from them is empty; graphs drawn from stored statistics, such as trends, are unaffected.',
  graphsBoth: 'The raw samples and raw metric series of this test run were removed by data retention on {date}. A graph drawn from them is empty; graphs drawn from stored statistics, such as trends, are unaffected.',
} as const;

/** The English source texts, for the dictionary spec. */
export const RETENTION_NOTICE_TEXTS: readonly string[] = Object.values(TEXT);

export function retentionNotice(type: string, run: PurgeMarks | null | undefined): RetentionNotice | null {
  const samples = run?.samplesPurgedAt;
  const metrics = run?.metricsPurgedAt;
  const say = (key: keyof typeof TEXT, d: Date | string) => t(TEXT[key], { date: day(d) });
  switch (type) {
    case 'error_analysis':
      return samples ? { replace: true, text: say('errors', samples) } : null;
    case 'transaction_response_times':
      return samples ? { replace: false, text: say('responseTimes', samples) } : null;
    case 'apdex':
      return samples ? { replace: false, text: say('apdex', samples) } : null;
    case 'graphs': {
      const first = [samples, metrics].filter((d): d is Date => !!d).sort((a, b) => +new Date(a) - +new Date(b))[0];
      if (!first) return null;
      const key = samples && metrics ? 'graphsBoth' : samples ? 'graphsSamples' : 'graphsMetrics';
      return { replace: false, text: say(key, first) };
    }
    default:
      return null;
  }
}

/**
 * Applies a notice to a rendered section: a stand-in section when it replaces the content, else a
 * note appended inside the section's own element. Inline styles, not a class: the full report and
 * the section preview are compiled with different stylesheets.
 */
export function applyRetentionNotice(sectionHtml: string, title: string, notice: RetentionNotice): string {
  const note = `<p class="retention-note" style="margin:12px 0 0; font-size:9pt; color:${REPORT_COLORS.mutedInk}; font-style:italic;">${escapeHtml(notice.text)}</p>`;
  if (notice.replace) {
    return `<section class="retention-section">\n${sectionHeader(title)}\n${note}\n</section>`;
  }
  const end = sectionHtml.lastIndexOf('</section>');
  return end === -1 ? `${sectionHtml}\n${note}` : `${sectionHtml.slice(0, end)}${note}\n${sectionHtml.slice(end)}`;
}
