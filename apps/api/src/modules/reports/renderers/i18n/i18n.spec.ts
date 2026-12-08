import { t, withReportLanguage, reportLocale } from '.';
import { NL } from './nl';
import { SECTION_RENDER_TITLES } from '@perfana/shared';

describe('report i18n', () => {
  it('is English outside a render and for an unknown language', () => {
    expect(t('Comparisons')).toBe('Comparisons');
    expect(withReportLanguage('xx', () => t('Comparisons'))).toBe('Comparisons');
  });

  it('translates inside a Dutch render, across awaits, and interpolates', async () => {
    const out = await withReportLanguage('nl', async () => {
      await new Promise((r) => setTimeout(r, 1));
      return [t('Comparisons'), t('Section Preview: {title}', { title: 'X' }), reportLocale()];
    });
    expect(out).toEqual(['Vergelijkingen', 'Voorbeeld sectie: X', 'nl-NL']);
  });

  it('falls back to the English key when an entry is missing', () => {
    expect(withReportLanguage('nl', () => t('No such key {n}', { n: 1 }))).toBe('No such key 1');
  });

  it('has a Dutch title for every section type', () => {
    for (const title of Object.values(SECTION_RENDER_TITLES)) expect(NL[title]).toBeTruthy();
  });

  it('keeps every placeholder of the English key in the Dutch value', () => {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const [en, nl] of Object.entries(NL)) expect([en, vars(nl)]).toEqual([en, vars(en)]);
  });
});

describe('report i18n dictionary parts', () => {
  it('never gives one English key two different Dutch values', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NL_PARTS } = require('./nl') as typeof import('./nl');
    const seen = new Map<string, string>();
    for (const part of Object.values(NL_PARTS)) {
      for (const [en, nl] of Object.entries(part)) {
        expect([en, seen.get(en) ?? nl]).toEqual([en, nl]);
        seen.set(en, nl);
      }
    }
  });
});
