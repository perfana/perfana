import { BadRequestException } from '@nestjs/common';
import { parseMaxPoints, parseMetricNames } from './metrics.controller';

describe('ds-metrics read parameters', () => {
  it('leaves the read as it was when absent', () => {
    expect(parseMetricNames(undefined)).toBeUndefined();
    expect(parseMaxPoints(undefined)).toBe(4000);
  });
  it('accepts one name or several', () => {
    expect(parseMetricNames('a')).toEqual(['a']);
    expect(parseMetricNames(['a', 'b'])).toEqual(['a', 'b']);
  });
  it.each([[''], [['a', '']], [Array(51).fill('a')], [{ x: 'a' }]])('refuses names %j', (v) => {
    expect(() => parseMetricNames(v as string)).toThrow(BadRequestException);
  });
  it.each(['', '99', '4001', '200.5', 'abc'])('refuses maxPoints %j', (v) => {
    expect(() => parseMaxPoints(v)).toThrow(BadRequestException);
  });
  it('accepts the bounds', () => expect([parseMaxPoints('100'), parseMaxPoints('4000')]).toEqual([100, 4000]));
});
