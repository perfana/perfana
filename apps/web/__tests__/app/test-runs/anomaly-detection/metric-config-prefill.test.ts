import { buildFormConfig } from '@/app/test-runs/[id]/components/anomaly-detection/components/utils/metric-config-prefill';

describe('buildFormConfig (row settings form prefill)', () => {
  it('opens on the worker default, median, when the result carries no config', () => {
    const cfg = buildFormConfig(null);
    expect(cfg.thresholds?.aggregation).toBe('median');
    expect(cfg.thresholds?.percentageThreshold).toBe(15);
    expect(cfg.thresholds?.iqrThreshold).toBe(2);
    expect(cfg.thresholds?.absoluteThreshold).toBeNull();
    expect(cfg.metricClassification?.higherIsBetter).toBeNull();
    expect(cfg.metricClassification?.classification).toBe('unclassified');
  });

  it('shows the config the result was computed with, including the worker default row', () => {
    const cfg = buildFormConfig({
      compare_config: {
        source: 'default',
        thresholds: { aggregation: 'median', iqrThreshold: 2, percentageThreshold: 0.15 },
        metricClassification: { classification: 'unclassified', higherIsBetter: null },
        defaultValueIfControlGroupMissing: null,
        ignore: false,
      },
    });
    expect(cfg.thresholds?.aggregation).toBe('median');
    // 0.15 * 100 is 15.000000000000002 unrounded.
    expect(cfg.thresholds?.percentageThreshold).toBe(15);
    expect(cfg.metricClassification?.higherIsBetter).toBeNull();
    expect(cfg.configSource).toBe('default');
  });

  it('keeps higherIsBetter null as no direction instead of turning it into false', () => {
    const cfg = buildFormConfig({
      compare_config: { metricClassification: { classification: 'RED_rate', higherIsBetter: null }, thresholds: {} },
    });
    expect(cfg.metricClassification?.higherIsBetter).toBeNull();
  });

  it('keeps an explicit false and true', () => {
    const lower = buildFormConfig({ compare_config: { metricClassification: { higherIsBetter: false } } });
    const higher = buildFormConfig({ compare_config: { metricClassification: { higherIsBetter: true } } });
    expect(lower.metricClassification?.higherIsBetter).toBe(false);
    expect(higher.metricClassification?.higherIsBetter).toBe(true);
  });

  it('reads a stored percentage of 1 (100%) as 100, not 1', () => {
    const cfg = buildFormConfig({ compare_config: { thresholds: { percentageThreshold: 1 } } });
    expect(cfg.thresholds?.percentageThreshold).toBe(100);
  });

  it('shows a stored null percentage as empty, not as 15', () => {
    const cfg = buildFormConfig({ compare_config: { thresholds: { percentageThreshold: null, aggregation: 'mean' } } });
    expect(cfg.thresholds?.percentageThreshold).toBeNull();
  });

  it('carries minSampleCount, so a save does not drop it', () => {
    const cfg = buildFormConfig({ compare_config: { thresholds: { minSampleCount: 1, percentageThreshold: 0.1 } } });
    expect(cfg.thresholds?.minSampleCount).toBe(1);
  });
});
