import { renderHook } from '@testing-library/react';
import { useAnomalyCommentView, type AnomalyFilters } from '../useAnomalyCommentView';

const captures = new Map<string, (itemKey?: string | null) => unknown>();
let viewRequest: unknown = null;
jest.mock('../../../comments/CommentsContext', () => ({
  useComments: () => ({
    registerViewCapture: (card: string, fn: (itemKey?: string | null) => unknown) => {
      captures.set(card, fn);
      return () => captures.delete(card);
    },
    viewRequest,
  }),
}));

const all: AnomalyFilters = { conclusion: 'all', classification: 'all', dashboard: 'all', panel: 'all' };

describe('useAnomalyCommentView', () => {
  beforeEach(() => {
    captures.clear();
    viewRequest = null;
  });

  it('records the filters on a card comment, nothing when unfiltered or on a row', () => {
    const { rerender } = renderHook((f: AnomalyFilters) => useAnomalyCommentView({ filters: f, applyFilters: jest.fn(), showToast: jest.fn() }), { initialProps: all });
    expect(captures.get('anomaly')!()).toBeNull();
    rerender({ ...all, conclusion: 'regression', panel: 'CPU' });
    expect(captures.get('anomaly')!()).toEqual({ kind: 'anomaly', conclusion: 'regression' });
    expect(captures.get('anomaly')!('row-key')).toBeNull();
  });

  it('opening a comment applies its filters once, absent ones as All', () => {
    viewRequest = { card: 'anomaly', key: 'k1', silent: true, comment: { chartContext: { kind: 'anomaly', conclusion: 'regression' } } };
    const applyFilters = jest.fn();
    const { rerender } = renderHook(() => useAnomalyCommentView({ filters: all, applyFilters, showToast: jest.fn() }));
    rerender();
    expect(applyFilters).toHaveBeenCalledTimes(1);
    expect(applyFilters).toHaveBeenCalledWith({ conclusion: 'regression', classification: 'all', dashboard: 'all', panel: 'all' });
  });
});
