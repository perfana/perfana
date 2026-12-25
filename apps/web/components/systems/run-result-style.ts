import type { SystemRunResult } from '@/lib/api';

/** The mark repeats what the colour says, for whoever cannot tell the colours apart. */
export const RESULT_STYLE: Record<SystemRunResult, { label: string; color: string; mark: string }> = {
  passed: { label: 'Passed', color: 'success.main', mark: '' },
  failed: { label: 'Failed', color: 'error.main', mark: '✕' },
  invalid: { label: 'Invalid', color: 'warning.main', mark: '!' },
  none: { label: 'No result', color: 'grey.600', mark: '–' },
  running: { label: 'Running', color: 'info.main', mark: '…' },
};
