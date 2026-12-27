import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { authenticatedFetch } from '@/lib/api';
import CompareCard from '../CompareCard';
import { changeLabels, changeText, changesOf, presetView, shortRunId } from '../utils/preset-view';
import type { MetricComparison, RelatedTestRun } from '../types';

// The real card, hooks and gallery; only the network, Plotly and the series picker are stand-ins.
jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/lib/dynatrace', () => ({ fetchDynatraceDashboards: jest.fn().mockResolvedValue([]) }));
jest.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
let query = '';
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(query) }));
jest.mock('@/components/ResponsivePlot', () => ({ __esModule: true, default: () => <div data-testid="plot" /> }));
const cascadeMounts = jest.fn();
jest.mock('@/components/charts', () => ({
  ...jest.requireActual('@/components/charts'),
  SeriesCascadePanel: function Cascade() {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    React.useEffect(() => { cascadeMounts(); }, []);
    return null;
  },
}));

const fetchMock = authenticatedFetch as jest.Mock;
const DASH = '3f8b1c7e-2a4d-4e6f-9b1a-7c2d5e8f0a13';
const series = { dashboardId: DASH, dashboardLabel: 'JVM', panelId: 1, panelTitle: 'Heap', metricName: 'used', source: 'grafana' };
const preset = (id: string, created_by: string, over = {}) => ({
  id, name: `Preset ${id}`, created_by, preset_type: 'generic', is_global: true, baseline_test_run_id: 'shop-1',
  dashboard_label: 'JVM', created_at: '2026-01-01T00:00:00Z', updated_at: '', series_config: [series], ...over,
});
const testRun = {
  test_run_id: 'shop-9', system_under_test_id: 's', systems_under_test: { name: 'shop' }, test_environment: 'acc', workload: 'load',
  start_time: '2026-01-10T00:00:00Z', end_time: '2026-01-10T01:00:00Z', created_at: '2026-01-10T00:00:00Z', updated_at: '1',
} as never;
const AVERAGE: Record<string, number> = { 'shop-9': 75, 'shop-1': 50, 'shop-2': 100 };
const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, statusText: '', json: async () => body, text: async () => JSON.stringify(body) });
let statisticsOk = true;
const reads = () => fetchMock.mock.calls.map(([url]) => url as string).filter((u) => u.startsWith('/metrics/ds-metric-statistics'));

const setup = async (presets = [preset('mine', 'u1'), preset('theirs', 'u2', { baseline_test_run_id: 'shop-2', preset_type: 'specific' })]) => {
  fetchMock.mockImplementation(async (url: string, init?: { method?: string; body: string }) => {
    if (init?.method === 'PATCH') return reply({ ...presets[0], ...JSON.parse(init.body) });
    if (url.startsWith('/compare-presets')) return reply(presets);
    if (url.startsWith('/metrics/control-group/')) return reply(null);
    if (url.includes('/related')) return reply(['shop-1', 'shop-2'].map((test_run_id) => ({ test_run_id, created_at: '2026-01-01T00:00:00Z', completed: true })));
    if (url.startsWith('/metrics/ds-metric-statistics')) {
      return reply(Object.entries(AVERAGE).map(([test_run_id, avg]) => ({ test_run_id, metric_name: 'used', statistics: { avg, q90: avg, q95: avg, q99: avg } })), statisticsOk);
    }
    return reply([]);
  });
  const showToast = jest.fn();
  render(<CompareCard testRun={testRun} testRunId="shop-9" compareExpanded onCompareExpand={jest.fn()} showToast={showToast} />);
  await waitFor(() => expect(screen.getAllByTestId('compare-preset-miniature')).toHaveLength(presets.length));
  return { showToast };
};
const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const tile = (id: string) => screen.getByRole('button', { name: new RegExp(`^Preset ${id}, 1 series`) });
const editor = () => screen.getByTestId('compare-editor');

beforeEach(() => {
  query = '';
  statisticsOk = true;
  cascadeMounts.mockReset();
  fetchMock.mockReset();
  localStorage.clear();
});

describe('Compare gallery', () => {
  it('draws each preset\'s change against its own baseline, reading a panel they share once', async () => {
    await setup();
    const [mine, theirs] = screen.getAllByTestId('compare-preset-miniature');
    await waitFor(() => expect(mine).toHaveTextContent('+50.0%'));
    expect(mine).toHaveTextContent('1 series · vs 1');
    expect(theirs).toHaveTextContent('-25.0%');
    expect(theirs).toHaveTextContent('vs 2 · locked');
    // Left of the centre line is lower, right is higher.
    expect(within(mine!).getByTestId('change-bar')).toHaveStyle({ left: '50%', width: '25%' });
    expect(within(theirs!).getByTestId('change-bar')).toHaveStyle({ left: '37.5%', width: '12.5%' });
    expect(reads()).toHaveLength(1);
  });

  it('opens presets side by side, each with its own baseline, without reading again', async () => {
    await setup();
    await click(tile('mine'));
    await click(tile('theirs'));
    const [mine, theirs] = screen.getAllByTestId('open-comparison');
    expect(within(mine!).getByText('vs shop-1')).toBeInTheDocument();
    expect(within(theirs!).getByText('vs shop-2')).toBeInTheDocument();
    // Only the generic one lets the baseline be changed.
    expect(within(mine!).getByRole('combobox', { name: /Compare with/ })).toBeInTheDocument();
    expect(within(theirs!).queryByRole('combobox', { name: /Compare with/ })).not.toBeInTheDocument();
    expect(reads()).toHaveLength(1);
    await click(screen.getByRole('button', { name: 'close all' }));
    expect(screen.queryByTestId('open-comparison')).not.toBeInTheDocument();
  });

  it('swaps the editor in without remounting the series picker, and saves another baseline once confirmed', async () => {
    await setup();
    expect(editor()).not.toBeVisible();
    await click(tile('mine'));
    await click(screen.getByRole('button', { name: 'edit' }));
    expect(editor()).toBeVisible();
    expect(cascadeMounts).toHaveBeenCalledTimes(1);
    const save = () => within(editor()).getByRole('button', { name: 'Save changes', hidden: true });
    expect(save()).toBeDisabled();
    fireEvent.mouseDown(within(editor()).getByRole('combobox'));
    await click(screen.getByRole('option', { name: /shop-2/ }));
    await click(save());
    const patches = () => fetchMock.mock.calls.filter((c) => c[1]?.method === 'PATCH');
    expect(patches()).toHaveLength(0);
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save changes' }));
    expect(patches()[0]![0]).toBe('/compare-presets/mine');
    expect(JSON.parse(patches()[0]![1].body)).toMatchObject({ series_config: [series], baseline_test_run_id: 'shop-2' });
    await waitFor(() => expect(save()).toBeDisabled());
  });

  it('asks for a baseline when the stored one is gone, and compares once it is chosen', async () => {
    await setup([preset('mine', 'u1', { baseline_test_run_id: 'deleted', preset_type: 'specific' })]);
    await waitFor(() => expect(screen.getByTestId('compare-preset-miniature')).toHaveTextContent('Its baseline is not available'));
    await click(tile('mine'));
    const open = screen.getByTestId('open-comparison');
    expect(open).toHaveTextContent('Choose one above');
    fireEvent.mouseDown(within(open).getByRole('combobox'));
    await click(screen.getByRole('option', { name: /shop-1/ }));
    await waitFor(() => expect(within(open).getByText('used')).toBeInTheDocument());
  });

  it('offers to try again when the data could not be read', async () => {
    statisticsOk = false;
    await setup([preset('mine', 'u1')]);
    await click(tile('mine'));
    const alert = await screen.findByRole('alert');
    statisticsOk = true;
    await click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(within(screen.getByTestId('open-comparison')).getByText('used')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens a linked preset in the editor with the baseline it was saved against', async () => {
    query = 'card=compare&preset=theirs';
    await setup();
    await waitFor(() => expect(editor()).toBeVisible());
    expect(within(editor()).getByText('vs shop-2')).toBeInTheDocument();
  });
});

describe('preset-view', () => {
  const baselines = [{ test_run_id: 'control-group' }, { test_run_id: 'shop-1' }] as RelatedTestRun[];
  const view = (over: object) => presetView(preset('x', 'u1', over) as never, baselines);

  it.each([
    ['generic', 'shop-1', 'shop-1'],
    ['specific', 'shop-1', 'shop-1'],
    ['generic', 'control-group', 'control-group'],
    ['specific', 'deleted', null],
    ['generic', undefined, null],
  ])('restores a %s preset\'s baseline %s as %s', (preset_type, baseline_test_run_id, expected) => {
    expect(view({ preset_type, baseline_test_run_id }).baselineId).toBe(expected);
  });

  it('skips corrupt series and fills in missing display settings', () => {
    const v = view({ series_config: [[], null, { ...series, dashboardId: '' }, series], display_config: { warningThreshold: 5 } });
    expect(v.series).toEqual([expect.objectContaining({ id: 'x-0', metricName: 'used' })]);
    expect(v.displayConfig).toMatchObject({ warningThreshold: 5, percentiles: { p95: true } });
  });

  it('sorts changes by size, leaves out series without data, and reads the average only', () => {
    const cell = (metric_name: string, current_value: number | null, selected_value: number | null, evaluate_type = 'avg') => ({
      metric_name, current_value, selected_value, evaluate_type, dashboardId: 'd', panelId: 1,
      percentage_difference: current_value != null && selected_value ? ((current_value - selected_value) / selected_value) * 100 : null,
    }) as MetricComparison;
    const changes = changesOf([
      cell('small', 11, 10), cell('small', 99, 10, 'q99'), cell('new', 3, 0), cell('gone', null, 4), cell('drop', 1, 10), cell('zero', 0, 0), cell('huge', 500, 10),
    ], 0);
    expect(changes.map((c) => [c.name, changeText(c.diff)])).toEqual([
      ['new', 'from 0'], ['huge', 'over 10×'], ['drop', '-90.0%'], ['small', '+10.0%'], ['zero', '0.0%'],
    ]);
  });

  it('names each change by what differs, keeping the end in view when they share a long start', () => {
    const labels = (...rows: Array<[string, string, string]>) =>
      changeLabels(rows.map(([name, panel, dashboard]) => ({ key: '', name, panel, dashboard, diff: 0 }))).map((l) => (l.keepEnd ? `<${l.text}` : l.text));
    expect(labels(['used', 'Heap', 'JVM'])).toEqual(['used']);
    expect(labels(['heap', 'Mem', 'JVM'], ['nonheap', 'Mem', 'JVM'])).toEqual(['heap', 'nonheap']);
    expect(labels(['c', 'HTTP connection pool max', 'D'], ['c', 'HTTP connection pool in use', 'D'])).toEqual(['<HTTP connection pool max', '<HTTP connection pool in use']);
    expect(labels(['Usage', 'CPU', 'shop-demo-server-be-1'], ['Usage', 'CPU', 'shop-demo-server-fe-1'])).toEqual(['<shop-demo-server-be-1', '<shop-demo-server-fe-1']);
    expect(labels(['shared-long-start one-with-a-long-end', '', ''], ['shared-long-start two-with-a-long-end', '', ''])).toEqual(['…one-with-a-long-end', '…two-with-a-long-end']);
    expect(labels(['a', 'p', 'D'], ['a', 'q', 'D'], ['b', 'p', 'D'])).toEqual(['a · p', 'a · q', 'b · p']);
  });

  it('shortens the id of a run of the same workload only', () => {
    expect(shortRunId('shop-acc-00034', 'shop-acc-00044')).toBe('00034');
    expect(shortRunId('other-00034', 'shop-acc-00044')).toBe('other-00034');
    expect(shortRunId('control group', 'shop-acc-00044')).toBe('control group');
  });
});
