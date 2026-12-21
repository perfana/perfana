import { TestRun } from '@/types/test-runs';
import type { CommentItemCounts } from '@/lib/test-run-comments';
import type { ToastAction } from '../../../types';

/**
 * Props for the ConfigurationComparisonSection component
 */
export interface ConfigurationComparisonSectionProps {
  testRun: TestRun | null;
  testRunId: string;
  configExpanded: boolean;
  onConfigExpand: () => void;
  showToast: (message: string, action?: ToastAction) => void;
}

/**
 * Represents a configuration key-value pair with tags
 */
export interface ConfigItem {
  key: string;
  value: string;
  tags: string[];
}

/**
 * Represents a test run related to the current test run
 */
export interface RelatedTestRun {
  test_run_id: string;
  created_at: string;
  application_release?: string;
  start_time?: string;
  annotations?: string[];
  completed: boolean;
}

/**
 * Represents an expected configuration change that should be ignored
 */
export interface ExpectedConfigChange {
  id: string;
  config_key: string;
  reason?: string;
}

/**
 * Configuration comparison status types
 */
export type ConfigComparisonStatus = 'changed' | 'expected' | 'new' | 'removed' | 'same';

/**
 * Represents a comparison between current and previous configuration values
 */
export interface ConfigComparison {
  key: string;
  currentValue: string | null;
  currentTags: string[] | null;
  previousValue: string | null;
  previousTags: string[] | null;
  status: ConfigComparisonStatus;
  isExpected: boolean;
}

/**
 * The status view: one choice at a time. Ignored changes are not a view. They are a separate toggle,
 * because a flagged row is still a change and only its visibility differs.
 */
export type StatusView = 'attention' | 'all' | 'changed' | 'new' | 'removed' | 'same';

export const DEFAULT_STATUS_VIEW: StatusView = 'attention';

export const STATUS_VIEW_OPTIONS: { value: StatusView; label: string; tooltip: string }[] = [
  { value: 'attention', label: 'Needs attention', tooltip: 'Changed, new and removed items that are not ignored' },
  { value: 'all', label: 'All', tooltip: 'Every item. Ignored changes appear only when the toggle is on' },
  { value: 'changed', label: 'Changed', tooltip: 'Values that differ from the baseline' },
  { value: 'new', label: 'New', tooltip: 'In this run but not in the baseline' },
  { value: 'removed', label: 'Removed', tooltip: 'In the baseline but not in this run' },
  { value: 'same', label: 'Unchanged', tooltip: 'Same value as the baseline' },
];

/**
 * Props for the ConfigDiffTable component
 */
export interface ConfigDiffTableProps {
  comparisons: ConfigComparison[];
  selectedRelatedTestRun: string;
  testRunConfigs: ConfigItem[];
  expectedChangesLoading: boolean;
  onToggleExpectedChange: (configKey: string, isExpected: boolean) => void;
  /** Per config item thread counts; absent outside the run page's comments provider. */
  commentCounts?: CommentItemCounts;
}

/**
 * Props for the useConfigComparison hook
 */
export interface UseConfigComparisonProps {
  testRun: TestRun | null;
  testRunId: string;
  configExpanded: boolean;
  showToast: (message: string) => void;
}
