import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { authenticatedFetch } from '@/lib/api';
import TrendsCard from '../TrendsCard';
import { presetView, runPoints } from '../utils/preset-view';

// The real card, hooks and gallery; only the network, Plotly and the series picker are stand-ins.
jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/lib/dynatrace', () => ({ fetchDynatraceDashboards: jest.fn().mockResolvedValue([]) }));
jest.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
let query = '';
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(query) }));
jest.mock('@/components/ResponsivePlot', () => ({ __esModule: true, default: ({ data }: { data: Array<{ type?: string }> }) => <div data-testid="plot" data-type={data[0]?.type} /> }));
const cascadeMounts = jest.fn();
let addSeries: (picks: unknown[]) => void;
jest.mock('../../shared/MetricSeriesCascade', () => ({
  SeriesCascadePanel: function Cascade({ onAddSeries }: { onAddSeries: (picks: unknown[]) => void }) {
    addSeries = onAddSeries;
    // eslint-disable-next-line react-hooks/rules-of-hooks
    React.useEffect(() => { cascadeMounts(); }, []);
    return null;
  },
}));

const fetchMock = authenticatedFetch as jest.Mock;
const series = { dashboardId: 'd', dashboardLabel: 'JVM', panelId: 1, panelTitle: 'Heap', metricName: 'used', source: 'grafana', yAxisFormat: 'bytes' };
const preset = (id: string, created_by: string, over = {}) => ({
  id, name: `Preset ${id}`, created_by, preset_type: 'generic', evaluate_type: 'avg', is_global: true,
  dashboard_label: 'JVM', created_for_test_run_id: 'run', created_at: '2026-01-01T00:00:00Z', updated_at: '',
  series_config: [series], ...over,
});
const testRun = {
  test_run_id: 'run', system_under_test_id: 's', systems_under_test: { name: 'shop' }, test_environment: 'acc', workload: 'load',
  start_time: '2026-01-10T00:00:00Z', end_time: '2026-01-10T01:00:00Z', created_at: '2026-01-10T00:00:00Z', updated_at: '1',
} as never;
const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, statusText: '', json: async () => body, text: async () => '' });
let statisticsOk = true;
const reads = () => fetchMock.mock.calls.map(([url]) => url as string).filter((u) => u.includes('/ds-metric-statistics'));

const setup = async (presets = [preset('mine', 'u1'), preset('theirs', 'u2')]) => {
  fetchMock.mockImplementation(async (url: string, init?: { method?: string }) => {
    if (init?.method) return reply({ ...presets[0], ...JSON.parse((init as { body?: string }).body ?? '{}') });
    if (url.startsWith('/trends-presets')) return reply(presets);
    if (url.includes('/ds-metric-statistics')) {
      return reply([1, 2].map((v) => ({ test_run_id: `r${v}`, metric_name: 'used', value: v, created_at: `2026-01-0${v}T00:00:00Z` })), statisticsOk);
    }
    return reply([]);
  });
  const showToast = jest.fn();
  const card = (run: object) => <TrendsCard testRun={run as never} testRunId="run" trendsExpanded onTrendsExpand={jest.fn()} showToast={showToast} />;
  const { rerender } = render(card(testRun));
  await waitFor(() => expect(screen.queryAllByTestId('trend-preset-miniature')).toHaveLength(presets.length));
  return { showToast, update: (change: object) => rerender(card({ ...(testRun as object), ...change })) };
};
const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const tile = (id: string) => screen.getByRole('button', { name: new RegExp(`^Preset ${id}, 1 series`) });
const editor = () => screen.getByTestId('trend-editor');
const editPreset = async (id: string) => {
  await click(screen.getByRole('button', { name: `Options for Preset ${id}` }));
  await click(screen.getByRole('menuitem', { name: 'Edit' }));
};
const pick = async (label: string, option: string) => {
  fireEvent.mouseDown(within(editor()).getByRole('combobox', { name: label }));
  await click(screen.getByRole('option', { name: option }));
};

beforeEach(() => {
  query = '';
  statisticsOk = true;
  cascadeMounts.mockReset();
  fetchMock.mockReset();
  localStorage.clear();
});

describe('Trends gallery', () => {
  it('opens presets side by side and reads a panel they share once', async () => {
    await setup();
    await click(tile('mine'));
    await click(tile('theirs'));
    expect(screen.getAllByTestId('open-trend')).toHaveLength(2);
    expect(reads()).toHaveLength(1);
    await click(screen.getByRole('button', { name: 'close all' }));
    expect(screen.queryByTestId('open-trend')).not.toBeInTheDocument();
  });

  it('reads again when an open trend gets another aggregation', async () => {
    await setup();
    await click(tile('mine'));
    await click(screen.getByRole('button', { name: 'More options for Preset mine' }));
    await click(screen.getByRole('menuitemradio', { name: 'Maximum' }));
    expect(reads().at(-1)).toContain('evaluateType=max');
    expect(screen.getByText('Preset mine (max)')).toBeInTheDocument();
  });

  it('swaps the editor in without remounting the series picker, and saves over an own preset once confirmed', async () => {
    await setup();
    await click(tile('mine'));
    await click(screen.getByRole('button', { name: 'edit' }));
    expect(editor()).toBeVisible();
    expect(cascadeMounts).toHaveBeenCalledTimes(1);
    const save = () => within(editor()).getByRole('button', { name: 'Save changes', hidden: true });
    expect(save()).toBeDisabled();
    await pick('Aggregation', '95th Percentile');
    await click(save());
    const patches = () => fetchMock.mock.calls.filter((c) => c[1]?.method === 'PATCH');
    expect(patches()).toHaveLength(0);
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save changes' }));
    expect(patches()[0]![0]).toBe('/trends-presets/mine');
    const body = JSON.parse(patches()[0]![1].body);
    expect(body).toEqual({ series_config: [series], evaluate_type: 'q95' });
    await waitFor(() => expect(save()).toBeDisabled());
  });

  it('draws a trend as bars without reading again, and saves that with the preset', async () => {
    await setup();
    await click(tile('mine'));
    const before = reads().length;
    await click(screen.getByRole('button', { name: 'More options for Preset mine' }));
    await click(screen.getByRole('menuitemradio', { name: 'bars' }));
    expect(screen.getByTestId('plot')).toHaveAttribute('data-type', 'bar');
    await click(screen.getByRole('button', { name: 'edit' }));
    expect(within(editor()).getByRole('button', { name: 'bars' })).toHaveAttribute('aria-pressed', 'true');
    await click(within(editor()).getByRole('button', { name: 'line' }));
    expect(screen.getByTestId('plot')).toHaveAttribute('data-type', 'scatter');
    await click(within(editor()).getByRole('button', { name: 'bars' }));
    expect(reads().length).toBeLessThanOrEqual(before + 1); // the editor's own first read
    await click(within(editor()).getByRole('button', { name: 'Save changes' }));
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save changes' }));
    const patch = fetchMock.mock.calls.find((c) => c[1]?.method === 'PATCH')!;
    expect(JSON.parse(patch[1].body).series_config).toEqual([{ ...series, chartType: 'bars' }]);
  });

  it('keeps a trend drawn as bars when the series that carried the type is removed', async () => {
    await setup([preset('mine', 'u1', { series_config: [{ ...series, chartType: 'bars' }] })]);
    await editPreset('mine');
    await act(async () => addSeries([{
      dashboard: { id: 'd', dashboard_label: 'JVM' }, metricName: 'free',
      panel: { id: 1, title: 'Heap', source: 'grafana', yAxesFormat: 'bytes' },
    }]));
    await click(within(editor()).getByRole('button', { name: /remove.*used/i }));
    expect(within(editor()).getByRole('button', { name: 'bars' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows every preset once there are too few for a filter', async () => {
    const mine = Array.from({ length: 7 }, (_, i) => preset(`p${i}`, 'u1'));
    await setup(mine);
    fireEvent.change(screen.getByLabelText('Filter presets'), { target: { value: 'p0' } });
    expect(screen.getAllByTestId('trend-preset-miniature')).toHaveLength(1);
    await click(screen.getByRole('button', { name: 'Options for Preset p0' }));
    await click(screen.getByRole('menuitem', { name: 'Delete preset' }));
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.getAllByTestId('trend-preset-miniature')).toHaveLength(6));
  });

  it('keeps the empty editor on screen while a live run updates', async () => {
    const { update } = await setup([]);
    await waitFor(() => expect(editor()).toBeVisible());
    const lists = () => fetchMock.mock.calls.filter(([url]) => (url as string).startsWith('/trends-presets')).length;
    const before = lists();
    await act(async () => update({ updated_at: '2' }));
    expect(lists()).toBe(before);
    expect(editor()).toBeVisible();
  });

  it('offers neither save changes nor delete on someone else\'s preset', async () => {
    await setup();
    await click(screen.getByRole('button', { name: 'Options for Preset theirs' }));
    expect(screen.queryByRole('menuitem', { name: 'Delete preset' })).not.toBeInTheDocument();
    await click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(within(editor()).queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(within(editor()).getByRole('button', { name: 'Save as preset' })).toBeInTheDocument();
  });

  it('brings unsaved work back with Undo after another preset took the editor', async () => {
    const { showToast } = await setup();
    await editPreset('mine');
    await pick('Aggregation', 'Maximum');
    await editPreset('theirs');
    expect(within(editor()).getByText('Preset theirs (avg)')).toBeInTheDocument();
    const undo = showToast.mock.calls.find((c) => c[1]?.label === 'Undo')![1];
    await act(async () => undo.onClick());
    expect(within(editor()).getByText('Preset mine (max)')).toBeInTheDocument();
  });

  it('offers to try again when the data could not be read', async () => {
    statisticsOk = false;
    await setup();
    await click(tile('mine'));
    const alert = await screen.findByRole('alert');
    statisticsOk = true;
    await click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByTestId('plot')).toBeInTheDocument();
  });

  it('opens a linked preset over the time range it was saved with', async () => {
    const stored = { time_range_unit: 'months', time_range_value: 3 };
    query = 'card=trends&preset=mine';
    await setup([preset('mine', 'u1', stored)]);
    await waitFor(() => expect(editor()).toBeVisible());
    expect(screen.getByRole('combobox', { name: /Time range/ })).toHaveTextContent('Last 3 months');
  });

  it('keeps the card\'s time range when a miniature is opened', async () => {
    await setup([preset('mine', 'u1', { time_range_unit: 'months', time_range_value: 3 })]);
    await click(tile('mine'));
    expect(screen.getByRole('combobox', { name: /Time range/ })).toHaveTextContent('Last week');
  });
});

it('skips a preset\'s corrupt series and spaces its runs evenly in time order', () => {
  const view = presetView(preset('x', 'u1', { evaluate_type: null, series_config: [[], { ...series, dashboardId: '' }, null, series] }) as never);
  expect(view).toMatchObject({ evaluateType: 'avg', series: [{ metricName: 'used', id: 'x-0' }] });
  const row = (test_run_id: string, created_at: string, value: number) => ({ test_run_id, created_at, value, series_id: 'a' });
  const points = runPoints([row('late', '2026-03-01', 3), row('first', '2026-01-01', 1), row('second', '2026-01-02', 2)] as never).get('a')!;
  expect(points.sort((a, b) => a.time.localeCompare(b.time)).map((p) => [Date.parse(p.time), p.value])).toEqual([[0, 1], [1000, 2], [2000, 3]]);
});
