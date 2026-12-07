// Value: protects=the Trends (and dashboard) Custom range keeps the time the user typed;
// fails_when=the field is filled with UTC while it is read back as local, so each edit outside UTC
// moves the window by the zone offset; why_new=the helpers are new; seam=none;
// no_claim=the browser's own datetime-local widget.
import { fromDatetimeLocalValue, toDatetimeLocalValue } from '../datetime-local';

describe('datetime-local helpers', () => {
  it('fills the field with the local wall-clock time, not UTC', () => {
    // Built from local components, so this holds in every zone the suite runs in.
    expect(toDatetimeLocalValue(new Date(2026, 0, 2, 3, 4, 59))).toBe('2026-01-02T03:04');
  });

  it('reads the value back as the same local time', () => {
    expect(fromDatetimeLocalValue('2026-01-02T03:04')!.getTime()).toBe(new Date(2026, 0, 2, 3, 4).getTime());
  });

  it('round-trips without drifting by the zone offset', () => {
    const d = new Date(2026, 6, 15, 23, 30);
    let value = toDatetimeLocalValue(d);
    for (let i = 0; i < 3; i++) value = toDatetimeLocalValue(fromDatetimeLocalValue(value)!);
    expect(value).toBe('2026-07-15T23:30');
  });

  it('answers null for a cleared or unreadable value, and empty for an invalid date', () => {
    expect(fromDatetimeLocalValue('')).toBeNull();
    expect(fromDatetimeLocalValue('not a date')).toBeNull();
    expect(toDatetimeLocalValue(new Date(NaN))).toBe('');
  });
});
