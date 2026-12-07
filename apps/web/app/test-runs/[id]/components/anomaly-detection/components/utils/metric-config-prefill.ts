import { ADAPT_DEFAULT_CONFIG } from '@/lib/compare-config-options';
import type { MetricConfigData } from '../../../configuration-comparison/MetricConfigForm';

type Nested = Record<string, unknown>;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 0.15 * 100 is 15.000000000000002; the field should read 15. */
const toPercent = (fraction: number): number => Math.round(fraction * 100 * 1e9) / 1e9;

/**
 * What the row settings form opens with. `drawerData.compare_config` is the config the ADAPT result
 * was computed with, resolved by the worker (a metric row, a panel row, or its defaults), so the form
 * shows what was actually applied. Anything it lacks falls back to the worker's defaults
 * (`ADAPT_DEFAULT_CONFIG`), never to values of its own: an untouched save must not change the
 * statistic or the direction.
 *
 * Two values are not defaulted on purpose:
 * - `higherIsBetter` null stays null ("no direction"), it is not `false`.
 * - A stored `percentageThreshold` of null stays empty: that config has the percentage check off,
 *   and showing 15 would claim a check that never ran. The form refuses to save it empty.
 */
export function buildFormConfig(
  drawerData: { compare_config?: unknown } | null | undefined,
  rowClassification?: string | null,
): NonNullable<MetricConfigData['currentConfig']> {
  const config = (drawerData?.compare_config as Nested | undefined) ?? {};
  const hasConfig = Object.keys(config).length > 0;
  const mc = config.metricClassification as Nested | undefined;
  const th = config.thresholds as Nested | undefined;

  let percentageThreshold: number | null = ADAPT_DEFAULT_CONFIG.percentageThreshold;
  if (th && 'percentageThreshold' in th) {
    // The nested key is always stored as a fraction (the form divides by 100 on save).
    const stored = num(th.percentageThreshold);
    percentageThreshold = stored === null ? null : toPercent(stored);
  } else {
    // Legacy flat keys of unknown origin: a value under 1 is read as a fraction, as before.
    const legacy = num(config.percentageThreshold ?? config.percentage_threshold ?? config.threshold_percentage);
    if (legacy !== null) percentageThreshold = legacy < 1 ? toPercent(legacy) : legacy;
  }

  const higherIsBetter = mc?.higherIsBetter ?? config.higherIsBetter ?? config.higher_is_better;

  return {
    ignore: config.ignore === true,
    metricClassification: {
      classification: String(
        mc?.classification ?? config.classification ?? rowClassification ?? ADAPT_DEFAULT_CONFIG.classification,
      ),
      higherIsBetter: typeof higherIsBetter === 'boolean' ? higherIsBetter : null,
    },
    thresholds: {
      aggregation: String(th?.aggregation ?? config.aggregation ?? config.statistic ?? ADAPT_DEFAULT_CONFIG.aggregation),
      percentageThreshold,
      iqrThreshold:
        th && 'iqrThreshold' in th
          ? num(th.iqrThreshold)
          : num(config.iqrThreshold ?? config.iqr_threshold ?? config.threshold_iqr) ??
            (hasConfig ? null : ADAPT_DEFAULT_CONFIG.iqrThreshold),
      absoluteThreshold: num(
        th?.absoluteThreshold ?? config.absoluteThreshold ?? config.absolute_threshold ?? config.threshold_absolute,
      ),
      minSampleCount: num(th?.minSampleCount),
    },
    defaultValueIfControlGroupMissing: num(
      config.defaultValueIfControlGroupMissing ?? config.default_value_if_control_group_missing,
    ),
    configSource: typeof config.source === 'string' ? config.source : 'global',
  };
}
