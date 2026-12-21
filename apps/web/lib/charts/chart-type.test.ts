import { chartTypeOf, formatBarValue, runMean, traceStyle } from './chart-type';

describe('chartTypeOf', () => {
  it('keeps a known type and reads anything else as a line', () => {
    expect(chartTypeOf('bars')).toBe('bars');
    expect(chartTypeOf(undefined)).toBe('line');
    expect(chartTypeOf('pie')).toBe('line');
    expect(chartTypeOf({ type: 'area' })).toBe('line');
  });
});

describe('traceStyle', () => {
  it('draws a line through every point, and a step with a horizontal-then-vertical shape', () => {
    expect(traceStyle('line', '#2563eb', 5)).toMatchObject({ type: 'scatter', mode: 'lines', line: { shape: 'linear' } });
    expect(traceStyle('step', '#2563eb', 5)).toMatchObject({ type: 'scatter', mode: 'lines', line: { shape: 'hv' } });
  });

  it('fills an area down to zero with the series colour at low alpha', () => {
    expect(traceStyle('area', '#2563eb', 5)).toMatchObject({
      fill: 'tozeroy',
      fillcolor: 'rgba(37,99,235,0.18)',
    });
  });

  it('draws bars for every point, including a single one', () => {
    expect(traceStyle('bars', '#2563eb', 1)).toEqual({ type: 'bar', marker: { color: '#2563eb' } });
  });

  it('turns a one-point line or area into a marker, since a line has no segment to draw', () => {
    expect(traceStyle('line', '#2563eb', 1)).toMatchObject({ mode: 'lines+markers', marker: { color: '#2563eb' } });
    expect(traceStyle('area', '#2563eb', 1)).toMatchObject({ mode: 'lines+markers' });
    expect(traceStyle('area', '#2563eb', 1)).not.toHaveProperty('fill');
  });

  it('draws one bar for a summary, whatever the number of points', () => {
    expect(traceStyle('summary', '#2563eb', 400)).toEqual({ type: 'bar', marker: { color: '#2563eb' } });
  });

  it('draws markers only for points', () => {
    expect(traceStyle('points', '#2563eb', 40)).toMatchObject({ type: 'scatter', mode: 'markers' });
  });
});

describe('runMean', () => {
  it('averages every finite point, and is null without one', () => {
    expect(runMean([{ value: 1 }, { value: 3 }, { value: NaN }])).toBe(2);
    expect(runMean([])).toBeNull();
    expect(runMean([{ value: NaN }])).toBeNull();
  });
});

describe('formatBarValue', () => {
  it('keeps three significant figures', () => {
    expect(formatBarValue(214.3)).toBe('214');
    expect(formatBarValue(0.3412)).toBe('0.341');
    expect(formatBarValue(NaN)).toBe('');
  });
});
