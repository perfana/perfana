import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ADAPT_DEFAULT_CONFIG,
  DIRECTION_OPTIONS,
  directionOf,
  higherIsBetterOf,
} from '@/lib/compare-config-options';

/**
 * The settings form opens on ADAPT_DEFAULT_CONFIG for a metric without a config, so it must be what
 * the worker applies. apps/web cannot import from apps/worker, so read the worker's source and
 * compare (the same guard shape as the report chart-tokens drift spec).
 */
describe('ADAPT_DEFAULT_CONFIG matches the worker default', () => {
  const workerFile = join(
    __dirname,
    '../../../worker/src/pipelines/helpers/adapt/compare-config-cache.ts',
  );
  const source = readFileSync(workerFile, 'utf8');
  const block = source.slice(source.indexOf('export const DEFAULT_COMPARE_CONFIG'));

  it('found the worker file and its DEFAULT_COMPARE_CONFIG', () => {
    expect(block.length).toBeGreaterThan(0);
    expect(block).toContain('DEFAULT_COMPARE_CONFIG');
  });

  it('uses the worker aggregation (median, not mean)', () => {
    expect(block).toMatch(new RegExp(`aggregation:\\s*'${ADAPT_DEFAULT_CONFIG.aggregation}'`));
    expect(ADAPT_DEFAULT_CONFIG.aggregation).toBe('median');
  });

  it('uses the worker thresholds (percent here, fraction there)', () => {
    expect(block).toMatch(new RegExp(`percentageThreshold:\\s*${ADAPT_DEFAULT_CONFIG.percentageThreshold / 100}\\b`));
    expect(block).toMatch(new RegExp(`iqrThreshold:\\s*${ADAPT_DEFAULT_CONFIG.iqrThreshold}\\b`));
  });

  it('has no direction and the worker classification', () => {
    expect(block).toMatch(/higherIsBetter:\s*null/);
    expect(ADAPT_DEFAULT_CONFIG.higherIsBetter).toBeNull();
    expect(block).toMatch(new RegExp(`classification:\\s*'${ADAPT_DEFAULT_CONFIG.classification}'`));
  });
});

describe('direction mapping', () => {
  it('offers lower, higher and no direction', () => {
    expect(DIRECTION_OPTIONS.map((o) => o.value)).toEqual(['lower', 'higher', 'none']);
  });

  it('reads null and absent as no direction, never as lower', () => {
    expect(directionOf(null)).toBe('none');
    expect(directionOf(undefined)).toBe('none');
    expect(directionOf(false)).toBe('lower');
    expect(directionOf(true)).toBe('higher');
  });

  it('round-trips each direction', () => {
    expect(higherIsBetterOf('none')).toBeNull();
    expect(higherIsBetterOf('lower')).toBe(false);
    expect(higherIsBetterOf('higher')).toBe(true);
  });
});
