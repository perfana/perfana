import { renderHook } from '@testing-library/react';
import { testRunChangeKey, useTestRunChange } from '../useTestRunChange';

const run = (lastUpdate: string, extra: Partial<{ completed: boolean; evaluatingAdapt: 'IN_PROGRESS' | 'COMPLETED' }> = {}) => ({
  completed: extra.completed ?? false,
  updated_at: '2026-01-01T00:00:00Z',
  status: { phase: 'running' as const, lastUpdate, evaluatingAdapt: extra.evaluatingAdapt },
});

describe('useTestRunChange', () => {
  it('does not fire on the first load', () => {
    const onChange = jest.fn();
    renderHook(({ testRun }) => useTestRunChange(testRun, onChange), {
      initialProps: { testRun: run('a') },
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('fires when the status moves, and not on an identical re-render', () => {
    const onChange = jest.fn();
    const { rerender } = renderHook(({ testRun }) => useTestRunChange(testRun, onChange), {
      initialProps: { testRun: run('a') },
    });
    rerender({ testRun: run('a') });
    expect(onChange).not.toHaveBeenCalled();
    rerender({ testRun: run('b') });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('fires when the run completes or ADAPT moves', () => {
    const onChange = jest.fn();
    const { rerender } = renderHook(({ testRun }) => useTestRunChange(testRun, onChange), {
      initialProps: { testRun: run('a') },
    });
    rerender({ testRun: run('a', { evaluatingAdapt: 'IN_PROGRESS' }) });
    rerender({ testRun: run('a', { evaluatingAdapt: 'IN_PROGRESS', completed: true }) });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('ignores an updated_at-only change, which the page never delivers', () => {
    const onChange = jest.fn();
    const first = run('a');
    const { rerender } = renderHook(({ testRun }) => useTestRunChange(testRun, onChange), {
      initialProps: { testRun: first },
    });
    rerender({ testRun: { ...first, updated_at: '2026-02-01T00:00:00Z' } });
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('testRunChangeKey', () => {
  it('is empty without a run', () => {
    expect(testRunChangeKey(null)).toBe('');
    expect(testRunChangeKey(undefined)).toBe('');
  });
});
