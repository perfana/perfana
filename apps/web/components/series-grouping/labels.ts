import {
  SERIES_GROUPING_PRESETS,
  type SeriesGroupingAggregation,
  type SeriesGroupingPreset,
} from '@perfana/shared/utils';

/** How a rule combines its members per timestamp, in the dialog's and the settings list's words. */
export const AGGREGATION_LABELS: Record<SeriesGroupingAggregation, string> = {
  avg: 'Average per pod',
  sum: 'Total',
  max: 'Highest pod',
  // The series is named `<group> (count)`; "pods" is the word a reader of a Kubernetes dashboard
  // expects, and the label is free to be friendlier than the name.
  count: 'Number of pods',
};

export function presetLabel(preset: SeriesGroupingPreset): string {
  return preset === 'custom' ? 'Custom regex' : (SERIES_GROUPING_PRESETS[preset]?.label ?? preset);
}

/** The prefix of the artificial perf-test dashboards, which never take a rule (the API refuses them). */
export const PERF_TEST_DASHBOARD_UID_PREFIX = 'performance-test-metrics-';

/**
 * A misaligned group, in words that say what goes wrong rather than how it was detected. Shared by
 * the anomaly card's notice and the grouping dialog so the two cannot drift.
 */
export function misalignedGroupText(group: string, panel: string, pods: number, avgPods: number): string {
  return `"${group}" on ${panel}: its ${pods} pods are rarely measured at the same moment (on average ${avgPods.toFixed(1)} at a time)`;
}

export const MISALIGNED_EXPLANATION =
  "A group's values are combined from the pods measured at the same timestamp. When the pods are measured at different moments, each point holds just one pod: the total shows one pod instead of all of them, the pod count reads 1, and the average and highest pod are whichever pod happened to report. Comparisons with the baseline for these groups can be wrong. Make the panel's query return every pod at the same timestamps, or remove the grouping from this panel.";

/** The same warning on the one anomaly row it applies to, where the group and panel are already on screen. */
export function misalignedRowText(pods: number, avgPods: number): string {
  return `Its ${pods} pods are rarely measured at the same moment (on average ${avgPods.toFixed(1)} at a time), so this value is unreliable.`;
}
