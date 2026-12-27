/**
 * The axis layout a preset remembers.
 *
 * `axisMode` is the only chart-level option the Graphs card persists, and it travels
 * through `chartOptions` — a loosely typed bag on both sides of the API. So neither end
 * of this round trip is protected by a type: drop it from the POST body and a reopened
 * preset silently reverts to overlay; read the wrong key back and a split-lane chart
 * comes back overlaid, with four unit families crushed onto two axes.
 *
 * The backward-compatible branch matters just as much. Every preset saved before the
 * chart standard has no `chartOptions` at all, and those were all drawn overlaid, so the
 * absent case has to resolve to `'overlay'` rather than to `undefined` — the setter is
 * typed `'overlay' | 'split'` and an undefined would leave the card's state untouched at
 * whatever the previous preset set it to.
 *
 * `title` travels the same bag, with the same two failure modes, so it is pinned here too.
 */
import { renderHook, act, waitFor } from '@testing-library/react';
import { useGraphsPresets } from '@/app/test-runs/[id]/components/graphs/hooks/useGraphsPresets';
import { presetView } from '@/app/test-runs/[id]/components/graphs/utils/preset-view';
import { GraphPresetsAPI, type GraphPreset } from '@/lib/graph-presets';

const authenticatedFetch = jest.fn();
jest.mock('@/lib/api', () => ({
  authenticatedFetch: (...args: unknown[]) => authenticatedFetch(...args),
}));

// The list is stubbed; saves go through the real client down to `authenticatedFetch`.
const getAll = jest.spyOn(GraphPresetsAPI, 'getAll');

const ok = (body: unknown = []) => ({
  ok: true,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const setup = (axisMode: 'overlay' | 'split' = 'overlay', chartName = '') => {
  const showToast = jest.fn();
  const { result } = renderHook(() =>
    useGraphsPresets({
      testRunId: 'run-001',
      showToast,
      addedSeries: [],
      axisMode,
      chartType: 'line',
      chartName,
    }),
  );
  return { result, showToast };
};

const preset = (over: Partial<GraphPreset> = {}): GraphPreset => ({
  id: 'p1',
  name: 'Heap',
  seriesConfig: [],
  testRunId: 'run-001',
  isGlobal: false,
  userId: 'u1',
  createdAt: '',
  updatedAt: '',
  ...over,
} as GraphPreset);

/**
 * The hook reads the caller's id out of the stored JWT, and the upsert match requires it:
 * `presets` legitimately contains OTHER people's global presets, so a preset only counts
 * as "the same one" when the caller owns it. Without a token every save is a create.
 */
const token = (sub: string) =>
  `h.${Buffer.from(JSON.stringify({ sub })).toString('base64')}.s`;

beforeEach(() => {
  authenticatedFetch.mockReset();
  authenticatedFetch.mockResolvedValue(ok());
  getAll.mockReset();
  getAll.mockResolvedValue([]);
  sessionStorage.setItem('perfana_access_token', token('u1'));
});

afterEach(() => {
  sessionStorage.clear();
});

describe('saving the axis mode', () => {
  it('sends the card\'s current mode on a create', async () => {
    const { result } = setup('split');

    await act(async () => {
      await result.current.handleSavePreset({
        name: 'Heap', description: '', is_global: false, test_run_id: 'run-001',
      } as never);
    });

    const create = authenticatedFetch.mock.calls.find((c) => c[1]?.method === 'POST');
    expect(create).toBeDefined();
    expect(JSON.parse((create![1] as { body: string }).body).chartOptions)
      .toEqual({ axisMode: 'split', chartType: 'line', title: '' });
  });

  it('sends it on an upsert too, so editing a preset cannot silently reset its layout', async () => {
    // A preset the caller owns, same name and scope: handleSavePreset PATCHes it.
    // Not `mockResolvedValueOnce`: the hook fetches on mount, which would consume it.
    getAll.mockResolvedValue([preset()]);
    const { result } = setup('split');
    await act(async () => { await result.current.fetchPresets(); });
    await waitFor(() => expect(result.current.presets).toHaveLength(1));

    await act(async () => {
      await result.current.handleSavePreset({
        name: 'Heap', description: '', is_global: false, test_run_id: 'run-001',
      } as never);
    });

    const patch = authenticatedFetch.mock.calls.find((c) => c[1]?.method === 'PATCH');
    expect(patch).toBeDefined();
    expect(JSON.parse((patch![1] as { body: string }).body).chartOptions)
      .toEqual({ axisMode: 'split', chartType: 'line', title: '' });
  });
});

describe('the chart title', () => {
  const save = { name: 'Preset name', description: '', is_global: false, test_run_id: 'run-001' };
  const sent = (method: string) => {
    const call = authenticatedFetch.mock.calls.find((c) => c[1]?.method === method);
    return JSON.parse((call![1] as { body: string }).body).chartOptions;
  };
  const series = {
    dashboardId: 'd', dashboardLabel: 'JVM', panelId: 1, panelTitle: 'Heap', metricName: 'used',
    source: 'grafana', yAxisFormat: 'bytes',
  } as GraphPreset['seriesConfig'][number];

  it('saves the title on a create, separately from the preset name', async () => {
    const { result } = setup('overlay', 'My title');
    await act(async () => { await result.current.handleSavePreset(save as never); });
    expect(sent('POST').title).toBe('My title');
  });

  it('saves it on an upsert too', async () => {
    getAll.mockResolvedValue([preset({ name: 'Preset name' })]);
    const { result } = setup('overlay', 'My title');
    await act(async () => { await result.current.fetchPresets(); });
    await waitFor(() => expect(result.current.presets).toHaveLength(1));

    await act(async () => { await result.current.handleSavePreset(save as never); });

    expect(sent('PATCH').title).toBe('My title');
  });

  it('restores the stored title, not the preset name', () => {
    expect(presetView(preset({ name: 'Preset name', chartOptions: { title: 'My title' } })).title).toBe('My title');
  });

  it('falls back to the preset name for a preset saved before the title was stored', () => {
    expect(presetView(preset({ name: 'Preset name', chartOptions: { axisMode: 'overlay' } })).title).toBe('Preset name');
  });

  it('restores an emptied title rather than treating it as missing', () => {
    expect(presetView(preset({ name: 'Preset name', seriesConfig: [series], chartOptions: { title: '' } })).title).toBe('');
  });

  it('ignores a non-string title, because chartOptions is an unvalidated bag', () => {
    expect(presetView(preset({ name: 'Preset name', chartOptions: { title: { evil: true } } as never })).title).toBe('Preset name');
  });

  it('hands a title equal to the composed default back to the series', () => {
    expect(presetView(preset({ seriesConfig: [series], chartOptions: { title: 'JVM · Heap · used' } })).title).toBeNull();
  });
});

describe('restoring the axis mode', () => {
  it('applies a stored split', () => {
    expect(presetView(preset({ chartOptions: { axisMode: 'split' } })).axisMode).toBe('split');
  });

  // Explicitly 'overlay', not undefined: the card would otherwise keep whatever the
  // previously loaded preset left it at.
  it('falls back to overlay for a preset saved before the standard', () => {
    expect(presetView(preset()).axisMode).toBe('overlay');
  });

  it('falls back to overlay for a chartOptions carrying some other key', () => {
    expect(presetView(preset({ chartOptions: { showLegend: true } as never })).axisMode).toBe('overlay');
  });
});
