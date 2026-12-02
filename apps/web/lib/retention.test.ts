import { purgeNotice } from './retention';

describe('purgeNotice', () => {
  it('is null for a run with its raw data, or no run', () => {
    expect(purgeNotice(null)).toBeNull();
    expect(purgeNotice({ samples_purged_at: null, metrics_purged_at: undefined })).toBeNull();
  });

  it('names each family and the day it was purged', () => {
    expect(purgeNotice({ samples_purged_at: '2026-11-20T05:00:00Z' })).toBe(
      'Raw samples were removed by data retention (2026-11-20).',
    );
    expect(purgeNotice({ metrics_purged_at: '2026-11-21T05:00:00Z' })).toBe(
      'Raw metric series were removed by data retention (2026-11-21).',
    );
    expect(purgeNotice({ samples_purged_at: '2026-11-20T05:00:00Z', metrics_purged_at: '2026-11-21T05:00:00Z' })).toMatch(
      /^Raw samples and metric series/,
    );
  });
});
