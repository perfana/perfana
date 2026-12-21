import { useEffect, useRef } from 'react';
import type { TestRunChangeSource } from '@/types/test-runs';

/**
 * Calls `onChange` when a realtime update moves the test run's analysis progress or completion,
 * i.e. when the worker has written something a card may show. Not called on the first load:
 * the card's own mount effect already fetches then.
 *
 * `onChange` must refresh silently (keep the current data on screen, never set a loading flag
 * that unmounts content). Keep it cheap: it runs on every status move during analysis.
 *
 * Keyed on primitives on purpose. The testRun object changes identity on every update, so an
 * effect depending on it re-runs (and flashes its loading state) even when nothing relevant moved.
 * updated_at is not part of the key: areTestRunsEqual does not compare it, so an updated_at-only
 * change never reaches the page.
 */
export function useTestRunChange(testRun: TestRunChangeSource | null | undefined, onChange: () => void): void {
  const key = testRunChangeKey(testRun);
  const previousKey = useRef(key);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const was = previousKey.current;
    previousKey.current = key;
    if (was && was !== key) onChangeRef.current();
  }, [key]);
}

/** The primitive the hook keys on. Exported so a card can also use it as an effect dependency. */
export function testRunChangeKey(testRun: TestRunChangeSource | null | undefined): string {
  if (!testRun) return '';
  const status = testRun.status;
  return [
    status?.lastUpdate,
    status?.evaluatingChecks,
    status?.evaluatingComparisons,
    status?.evaluatingAdapt,
    testRun.completed,
  ].join('|');
}
