import { describe, it, expect } from 'vitest';
import { detectDynatraceQueryFormat, requiresPlatformToken } from '../../../services/dynatrace/query-format.js';

describe('detectDynatraceQueryFormat', () => {
  it.each([
    'builtin:host.cpu.usage:filter(eq("dt.entity.host","HOST-1")):avg',
    'ext:custom.metric:merge("dt.entity.host"):max',
    'calc:service.foo',
    'some.metric:splitBy("dt.entity.service"):avg',
  ])('reads %s as a metric selector on SaaS', (q) => {
    expect(detectDynatraceQueryFormat(q, 'saas')).toBe('metric-selector');
    expect(requiresPlatformToken(q, 'saas')).toBe(false);
  });

  it.each([
    'fetch logs | filter loglevel == "ERROR"',
    'timeseries avg(dt.host.cpu.usage), by:{dt.entity.host}',
    'SELECT * FROM x',
  ])('reads %s as DQL on either type', (q) => {
    expect(detectDynatraceQueryFormat(q, 'saas')).toBe('dql');
    expect(detectDynatraceQueryFormat(q, 'managed')).toBe('dql');
    expect(requiresPlatformToken(q, 'saas')).toBe(true);
  });

  it('lets a DQL pattern win over a metric-selector suffix', () => {
    expect(detectDynatraceQueryFormat('timeseries x = avg(dt.host.cpu.usage) | sort x:avg', 'managed')).toBe('dql');
  });

  it('falls back on the instance type for an unrecognised query', () => {
    expect(detectDynatraceQueryFormat('dt.host.cpu.usage', 'saas')).toBe('dql');
    expect(detectDynatraceQueryFormat('dt.host.cpu.usage', 'managed')).toBe('metric-selector');
  });
});
