import { AsyncLocalStorage } from 'node:async_hooks';
import { REPORT_LANGUAGES, type ReportLanguage } from '@perfana/shared';
import { NL } from './nl';

/**
 * Report translations.
 *
 * The language is set once per render with `withReportLanguage` and read by `t()` anywhere below
 * it, so the twenty-odd renderers need no extra parameter. AsyncLocalStorage follows the awaits,
 * so concurrent renders in different languages do not see each other's.
 *
 * Keys ARE the English text: `t('Response times')`. An untranslated key falls back to the English,
 * so a missing entry degrades to English instead of breaking the report. Placeholders are `{name}`:
 * `t('{count} transactions', { count: 3 })` — translate the whole sentence, never glue fragments.
 *
 * Adding a language: add it to REPORT_LANGUAGES (and migration CHECKs), add a dictionary next to
 * nl/, and a locale to LOCALES.
 */

const storage = new AsyncLocalStorage<ReportLanguage>();

const DICTIONARIES: Record<ReportLanguage, Record<string, string>> = { en: {}, nl: NL };
const LOCALES: Record<ReportLanguage, string> = { en: 'en-US', nl: 'nl-NL' };

export function isReportLanguage(value: unknown): value is ReportLanguage {
  return typeof value === 'string' && (REPORT_LANGUAGES as readonly string[]).includes(value);
}

export function withReportLanguage<T>(language: string | null | undefined, fn: () => T): T {
  return storage.run(isReportLanguage(language) ? language : 'en', fn);
}

export function reportLanguage(): ReportLanguage {
  return storage.getStore() ?? 'en';
}

/** BCP 47 locale for dates (`toLocaleString(reportLocale(), …)`). Numbers stay en-US on purpose. */
export function reportLocale(): string {
  return LOCALES[reportLanguage()];
}

export function t(text: string, vars?: Record<string, string | number>): string {
  const out = DICTIONARIES[reportLanguage()][text] ?? text;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : out;
}
