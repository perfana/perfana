import { trendAnchorOf, trendWindowBounds } from './trend-window';

describe('trendAnchorOf', () => {
  const now = new Date('2026-12-16T12:00:00Z');

  it('anchors to the run end when it has ended', () => {
    const anchor = trendAnchorOf({ endTime: new Date('2026-12-10T08:00:00Z'), startTime: new Date('2026-12-10T07:00:00Z') }, now);
    expect(anchor.toISOString()).toBe('2026-12-10T08:00:00.000Z');
  });

  it('clamps a future end to now', () => {
    const anchor = trendAnchorOf({ endTime: new Date('2026-12-20T00:00:00Z') }, now);
    expect(anchor.getTime()).toBe(now.getTime());
  });

  it('falls back to now while the run has no end time', () => {
    expect(trendAnchorOf({ startTime: new Date('2026-12-10T07:00:00Z') }, now).getTime()).toBe(now.getTime());
  });
});

describe('trendWindowBounds', () => {
  const anchor = new Date('2026-12-16T12:00:00Z');

  it('counts relative days back from the anchor', () => {
    const { from, to } = trendWindowBounds({ unit: 'days', value: 7 }, anchor);
    expect(from.toISOString()).toBe('2026-12-09T12:00:00.000Z');
    expect(to.toISOString()).toBe('2026-12-16T12:00:00.000Z');
  });

  it('counts relative months back from the anchor', () => {
    const { from } = trendWindowBounds({ unit: 'months', value: 3 }, anchor);
    expect(from.toISOString()).toBe('2026-09-16T12:00:00.000Z');
  });

  it('uses the stored dates for a custom range, whatever the anchor', () => {
    const from = new Date('2026-09-01T00:00:00Z');
    const to = new Date('2026-09-08T00:00:00Z');
    expect(trendWindowBounds({ unit: 'custom', from, to }, anchor)).toEqual({ from, to });
  });
});
