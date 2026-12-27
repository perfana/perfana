import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { authenticatedFetch } from '@/lib/api';
import GraphsCard from '../GraphsCard';

// The real card, hooks and gallery; only the network, Plotly and the series picker are stand-ins.
jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/lib/dynatrace', () => ({ fetchDynatraceDashboards: jest.fn().mockResolvedValue([]) }));
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
jest.mock('@/components/ResponsivePlot', () => ({ __esModule: true, default: () => <div data-testid="plot" /> }));
const cascadeMounts = jest.fn();
jest.mock('../../shared/MetricSeriesCascade', () => ({
  SeriesCascadePanel: function Cascade() {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    React.useEffect(() => { cascadeMounts(); }, []);
    return null;
  },
}));

const fetchMock = authenticatedFetch as jest.Mock;
const preset = (id: string, userId: string, over = {}) => ({
  id, name: `Preset ${id}`, userId, isGlobal: true, createdAt: '2026-01-01T00:00:00Z', updatedAt: '',
  chartOptions: { axisMode: 'overlay', chartType: 'line', title: `Preset ${id}` },
  seriesConfig: [{ dashboardId: 'd', dashboardLabel: 'JVM', panelId: 1, panelTitle: 'Heap', metricName: 'used', source: 'grafana', yAxisFormat: 'bytes' }],
  ...over,
});
const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });

const setup = async (presets = [preset('mine', 'u1'), preset('theirs', 'u2')]) => {
  cascadeMounts.mockReset();
  sessionStorage.setItem('perfana_access_token', `h.${btoa(JSON.stringify({ sub: 'u1' }))}.s`);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: { method?: string }) => {
    if (init?.method) return reply(presets[0]);
    if (url.startsWith('/graph-presets')) return reply(presets);
    if (url.includes('/ds-metrics/')) {
      return reply([1, 2].map((v) => ({ metric_name: 'used', time: `2026-01-01T00:00:0${v}Z`, value: v })));
    }
    return reply([]);
  });
  const showToast = jest.fn();
  render(<GraphsCard testRun={null} testRunId="run" graphsExpanded onGraphsExpand={jest.fn()} showToast={showToast} events={[]} />);
  await waitFor(() => expect(screen.getAllByTestId('graph-preset-miniature')).toHaveLength(presets.length));
  return { showToast };
};
const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const tile = (id: string) => screen.getByRole('button', { name: new RegExp(`^Preset ${id}, 1 series`) });
const editor = () => screen.getByTestId('graph-editor');
const editPreset = async (id: string) => {
  await click(screen.getByRole('button', { name: `Options for Preset ${id}` }));
  await click(screen.getByRole('menuitem', { name: 'Edit' }));
};

afterEach(() => sessionStorage.clear());

describe('Graphs gallery', () => {
  it('opens presets side by side, closes one from its miniature and the rest with close all', async () => {
    await setup();
    expect(editor()).not.toBeVisible();
    await click(tile('mine'));
    await click(tile('theirs'));
    expect(screen.getAllByTestId('open-graph')).toHaveLength(2);
    expect(tile('mine')).toHaveAttribute('aria-pressed', 'true');
    await click(tile('mine'));
    expect(screen.getAllByTestId('open-graph')).toHaveLength(1);
    await click(screen.getByRole('button', { name: 'close all' }));
    expect(screen.queryByTestId('open-graph')).not.toBeInTheDocument();
  });

  it('swaps the editor into the graph\'s place without remounting the series picker', async () => {
    await setup();
    await click(tile('mine'));
    await click(screen.getByRole('button', { name: 'edit' }));
    expect(screen.queryByTestId('open-graph')).not.toBeInTheDocument();
    expect(editor()).toBeVisible();
    expect(within(editor()).getByLabelText('Graph name')).toHaveValue('Preset mine');
    await click(within(editor()).getByRole('button', { name: 'Done' }));
    expect(screen.getAllByTestId('open-graph')).toHaveLength(1);
    expect(cascadeMounts).toHaveBeenCalledTimes(1);
  });

  it('saves changes over an own preset only after confirming, keeping its name and scope', async () => {
    await setup();
    await editPreset('mine');
    const save = within(editor()).getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    fireEvent.change(within(editor()).getByLabelText('Graph name'), { target: { value: 'New title' } });
    await click(save);
    const patches = () => fetchMock.mock.calls.filter((c) => c[1]?.method === 'PATCH');
    expect(patches()).toHaveLength(0);
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save changes' }));
    expect(patches()[0]![0]).toBe('/graph-presets/mine');
    const body = JSON.parse(patches()[0]![1].body);
    expect(body.chartOptions.title).toBe('New title');
    expect(Object.keys(body).sort()).toEqual(['chartOptions', 'seriesConfig']);
    await waitFor(() => expect(within(editor()).getByRole('button', { name: 'Save changes', hidden: true })).toBeDisabled());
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
    fireEvent.change(within(editor()).getByLabelText('Graph name'), { target: { value: 'Unsaved' } });
    await editPreset('theirs');
    expect(within(editor()).getByLabelText('Graph name')).toHaveValue('Preset theirs');
    const undo = showToast.mock.calls.find((c) => c[1]?.label === 'Undo')![1];
    await act(async () => undo.onClick());
    expect(within(editor()).getByLabelText('Graph name')).toHaveValue('Unsaved');
    expect(within(editor()).getByRole('button', { name: 'Save changes' })).toBeEnabled();
  });

  it('closes an unchanged preset without an Undo toast', async () => {
    const { showToast } = await setup();
    await editPreset('mine');
    await click(within(editor()).getByRole('button', { name: 'Done' }));
    expect(showToast).not.toHaveBeenCalled();
  });

  it('shows the empty editor when nothing is saved yet', async () => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(reply([]));
    render(<GraphsCard testRun={null} testRunId="run" graphsExpanded onGraphsExpand={jest.fn()} showToast={jest.fn()} events={[]} />);
    await waitFor(() => expect(editor()).toBeVisible());
    expect(screen.getByRole('button', { name: '+ add series' })).toBeInTheDocument();
  });
});
