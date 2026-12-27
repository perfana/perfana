import { act, renderHook } from '@testing-library/react';
import { usePresetGallery } from '../usePresetGallery';

type View = { series: string[] };
type Preset = { id: string };
const preset = (id: string): Preset => ({ id });

// The editor is the card's own state, so it is held here the way a card holds it.
const setup = (viewOfPreset: (p: Preset) => View | Promise<View> = (p) => ({ series: [p.id] })) => {
  const showToast = jest.fn();
  let editorView: View = { series: [] };
  let presets = [preset('a'), preset('b')];
  const showInEditor = (view: View) => { editorView = view; };
  const hook = renderHook(() => usePresetGallery<Preset, View>({
    presets, editorView, emptyView: { series: [] }, viewKey: (v) => v.series.join(), viewOfPreset, showInEditor, showToast,
  }));
  return {
    showToast,
    gallery: () => hook.result.current,
    editor: () => editorView.series,
    change: (...series: string[]) => { editorView = { series }; hook.rerender(); },
    remove: (id: string) => { presets = presets.filter((p) => p.id !== id); hook.rerender(); },
    run: async (job: () => unknown) => { await act(async () => { await job(); }); hook.rerender(); },
  };
};

describe('usePresetGallery', () => {
  it('leaves a chart opened during a save alone, and marks one that is still there', async () => {
    const t = setup();
    await t.run(() => t.gallery().edit(preset('a')));
    t.change('a', 'more');
    const saved = t.gallery().startSave();
    await t.run(() => t.gallery().edit(preset('b')));
    await t.run(() => saved('a'));
    expect(t.gallery().editing?.id).toBe('b');
    expect(t.gallery().open.find((g) => g.id === 'a')?.series).toEqual(['a', 'more']);

    t.change('b', 'more');
    const savedB = t.gallery().startSave();
    t.change('b', 'more', 'later');
    await t.run(() => savedB('b'));
    expect(t.gallery().editing).toEqual({ id: 'b', savedKey: 'b,more' });
    expect(t.gallery().dirty).toBe(true);
  });

  it('drops a preset that loads after another took the editor', async () => {
    let answer!: (view: View) => void;
    const t = setup((p) => (p.id === 'a' ? new Promise((resolve) => { answer = resolve; }) : { series: [p.id] }));
    const slow = t.gallery().edit(preset('a'));
    await t.run(() => t.gallery().edit(preset('b')));
    await t.run(async () => { answer({ series: ['a'] }); expect(await slow).toBe(false); });
    expect(t.gallery().editing?.id).toBe('b');
    expect(t.editor()).toEqual(['b']);
  });

  it('offers Undo for what was added while a preset loaded', async () => {
    let answer!: (view: View) => void;
    const t = setup(() => new Promise((resolve) => { answer = resolve; }));
    const slow = t.gallery().edit(preset('a'));
    t.change('added');
    await t.run(async () => { answer({ series: ['a'] }); expect(await slow).toBe(true); });
    await t.run(() => t.showToast.mock.calls[0]![1].onClick());
    expect(t.editor()).toEqual(['added']);
  });

  it('counts the chart of a deleted preset as unsaved', async () => {
    const t = setup();
    await t.run(() => t.gallery().edit(preset('a')));
    expect(t.gallery().dirty).toBe(false);
    t.remove('a');
    expect(t.gallery()).toMatchObject({ editing: null, open: [], dirty: true });
    await t.run(() => t.gallery().closeEditor());
    expect(t.showToast).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ label: 'Undo' }));
  });
});
