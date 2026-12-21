import { renderHook } from '@testing-library/react';
import { usePresetDeepLink } from '../usePresetDeepLink';

let search = '';
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(search) }));

describe('usePresetDeepLink', () => {
  it('applies the linked preset once it is in the list, and only once', () => {
    search = 'card=graphs&preset=p2';
    const apply = jest.fn();
    const { rerender } = renderHook(({ presets }) => usePresetDeepLink('graphs', presets, apply), {
      initialProps: { presets: [{ id: 'p1' }] },
    });
    expect(apply).not.toHaveBeenCalled();
    rerender({ presets: [{ id: 'p1' }, { id: 'p2' }] });
    rerender({ presets: [{ id: 'p1' }, { id: 'p2' }] });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith({ id: 'p2' });
  });

  it('ignores a preset linked to another card', () => {
    search = 'card=compare&preset=p1';
    const apply = jest.fn();
    renderHook(() => usePresetDeepLink('graphs', [{ id: 'p1' }], apply));
    expect(apply).not.toHaveBeenCalled();
  });
});
