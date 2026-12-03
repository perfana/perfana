/**
 * "Open in …" of a whole card's series: the picks rebuilt from stored series, the menu
 * offering only the other two cards, and the receiving card adding them once per hand-off.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ALL_AGGREGATED_DASHBOARD_LABEL, ALL_AGGREGATED_OPTION, buildAggregatedMetricName } from '@/lib/aggregated-perf-series';
import {
  CardSeriesTransfer,
  CardSeriesTransferContext,
  OpenSeriesInCardsButton,
  seriesToPicks,
  TransferableSeries,
  useCardSeriesTransfer,
} from '../metric-card-links';

const stored: TransferableSeries = {
  dashboardId: 'd1',
  dashboardLabel: 'Performance test metrics S',
  panelId: 101,
  panelTitle: 'RT Avg',
  metricName: 'T',
  source: 'performance-metrics' as TransferableSeries['source'],
  metricsSourceId: 'm1',
  yAxisFormat: 's',
  panelYAxisFormat: 'ms',
};

it('rebuilds the pick, with the panel unit and the aggregated option name', () => {
  const [plain, aggregated] = seriesToPicks([stored, { ...stored, metricName: buildAggregatedMetricName('RT Avg') }]);
  expect(plain).toMatchObject({ metricName: 'T', dashboard: { id: 'd1', dashboard_label: stored.dashboardLabel }, panel: { id: 101, yAxesFormat: 'ms', applicationDashboardId: 'd1' } });
  expect(aggregated!.metricName).toBe(ALL_AGGREGATED_OPTION);
});

it('offers the other two cards and hands over every series', () => {
  const open = jest.fn();
  render(
    <CardSeriesTransferContext.Provider value={{ transfer: null, consumed: new Set(), open }}>
      <OpenSeriesInCardsButton from="graphs" series={[stored]} />
    </CardSeriesTransferContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /open in/i }));
  expect(screen.queryByText(/Open in Graphs/)).toBeNull();
  fireEvent.click(screen.getByText('Open in Trends (1 series)'));
  expect(open).toHaveBeenCalledWith('trends', [stored]);
});

it('adds a hand-off once, and only on its own card', () => {
  const onAdd = jest.fn();
  const Card = ({ card }: { card: 'compare' | 'trends' }) => { useCardSeriesTransfer(card, onAdd); return null; };
  const transfer: CardSeriesTransfer = { card: 'compare', picks: seriesToPicks([stored]), id: 1 };
  const ctx = { transfer, consumed: new Set<number>(), open: jest.fn() };
  const tree = (
    <CardSeriesTransferContext.Provider value={ctx}>
      <Card card="compare" />
      <Card card="trends" />
    </CardSeriesTransferContext.Provider>
  );
  const { unmount } = render(tree);
  unmount();
  render(tree); // a collapse and re-expand remounts the card
  expect(onAdd).toHaveBeenCalledTimes(1);
  expect(onAdd).toHaveBeenCalledWith(transfer.picks);
});

it('keeps a stored "All aggregated" series as-is on the real all-aggregated dashboard', () => {
  const name = buildAggregatedMetricName('RT Avg');
  const [pick] = seriesToPicks([{ ...stored, dashboardLabel: ALL_AGGREGATED_DASHBOARD_LABEL, metricName: name }]);
  expect(pick!.metricName).toBe(name);
});

it('falls back through the stored unit fields when the panel unit is missing', () => {
  const { panelYAxisFormat: _p, ...noPanelUnit } = stored;
  const { yAxisFormat: _y, ...yAxesOnly } = { ...noPanelUnit, yAxesFormat: 'bytes' };
  const [a, b] = seriesToPicks([noPanelUnit, yAxesOnly]);
  expect(a!.panel).toMatchObject({ yAxesFormat: 's' });
  expect(b!.panel).toMatchObject({ yAxesFormat: 'bytes' });
});

it('does nothing outside the page or with no hand-off pending', () => {
  const onAdd = jest.fn();
  const Card = () => { useCardSeriesTransfer('graphs', onAdd); return null; };
  render(<Card />);
  render(
    <CardSeriesTransferContext.Provider value={{ transfer: null, consumed: new Set(), open: jest.fn() }}>
      <Card />
    </CardSeriesTransferContext.Provider>,
  );
  expect(onAdd).not.toHaveBeenCalled();
});

it('renders no button outside the page or for an empty card', () => {
  const { container } = render(<OpenSeriesInCardsButton from="graphs" series={[stored]} />);
  expect(container).toBeEmptyDOMElement();
  const second = render(
    <CardSeriesTransferContext.Provider value={{ transfer: null, consumed: new Set(), open: jest.fn() }}>
      <OpenSeriesInCardsButton from="graphs" series={[]} />
    </CardSeriesTransferContext.Provider>,
  );
  expect(second.container).toBeEmptyDOMElement();
});
