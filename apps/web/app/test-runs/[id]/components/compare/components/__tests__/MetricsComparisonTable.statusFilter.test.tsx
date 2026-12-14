import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import MetricsComparisonTable from '../MetricsComparisonTable';
import { DEFAULT_DISPLAY_CONFIG } from '../../utils/compare-utils';
import { ALL_AGGREGATED_OPTION } from '@/lib/aggregated-perf-series';

// The plot is drawn only when a row's graph is opened, and loading Plotly is not what is under test.
jest.mock('../ComparisonPlot', () => () => null);

const cell = (metric: string, evaluate: string, pct: number, extra: Record<string, unknown> = {}) => ({
  metric_name: metric,
  evaluate_type: evaluate,
  current_value: 100 + pct,
  selected_value: 100,
  percentage_difference: pct,
  dashboard_label: 'Perf',
  panel_title: '',
  dashboardId: 'dash-1',
  panelId: 1,
  yAxesFormat: 'ms',
  higherIsBetter: false,
  ...extra,
});

// Two panels. CPU holds a regression (+80%), a warning (+20%) and a within-range row (+2%), plus an
// aggregated roll-up that is within range. Memory holds one within-range row only.
const comparisons = [
  cell('cpu-up', 'avg', 80, { panel_title: 'CPU', panelId: 1 }),
  cell('cpu-warn', 'avg', 20, { panel_title: 'CPU', panelId: 1 }),
  cell('cpu-ok', 'avg', 2, { panel_title: 'CPU', panelId: 1 }),
  cell(`${ALL_AGGREGATED_OPTION} — CPU`, 'avg', 1, { panel_title: 'CPU', panelId: 1 }),
  cell('mem-ok', 'avg', 3, { panel_title: 'Memory', panelId: 2 }),
];

const renderTable = () =>
  render(
    <MetricsComparisonTable
      metricComparisons={comparisons as never}
      selectedTestRun={{ test_run_id: 'base-1', control_group: null } as never}
      testRunId="run-1"
      displayConfig={DEFAULT_DISPLAY_CONFIG}
      onDisplayConfigChange={jest.fn()}
      seriesSearchText=""
      seriesSearchRegex={false}
      selectedMetric={null}
      selectedDashboard={null}
      showGraphs={{}}
      graphData={{}}
      graphLoading={{}}
      onToggleGraph={jest.fn()}
      testRun={null}
      relatedTestRuns={[]}
      showToast={jest.fn()}
      addedSeries={[]}
    />,
  );

const bar = () => screen.getByRole('group', { name: 'Filter by status' });
// The overall chips sit in the status bar; a panel header repeats the same label, so scope to the bar.
const chip = (name: RegExp) => within(bar()).getByRole('button', { name });

describe('MetricsComparisonTable status filter', () => {
  it('counts the whole card on the overall chips, leaving out the roll-up', () => {
    renderTable();
    expect(chip(/^1 regressions$/)).toBeInTheDocument();
    expect(chip(/^1 warnings$/)).toBeInTheDocument();
    expect(chip(/^2 within range$/)).toBeInTheDocument();
  });

  it('shows only the panels with a regression, and only the regression inside them', () => {
    renderTable();
    fireEvent.click(chip(/^1 regressions$/));

    expect(chip(/^1 regressions$/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('cpu-up')).toBeInTheDocument();
    expect(screen.queryByText('cpu-warn')).not.toBeInTheDocument();
    expect(screen.queryByText('cpu-ok')).not.toBeInTheDocument();
    // The aggregated roll-up is within range, so it goes with the other within-range rows.
    expect(screen.queryByText(new RegExp(`^${ALL_AGGREGATED_OPTION}`))).not.toBeInTheDocument();
    // Memory has no regression, so its panel is gone entirely.
    expect(screen.queryByText('Memory')).not.toBeInTheDocument();
    expect(screen.getByText('CPU')).toBeInTheDocument();
  });

  it('shows the within-range rows of every panel that has one', () => {
    renderTable();
    fireEvent.click(chip(/^2 within range$/));

    expect(screen.getByText('cpu-ok')).toBeInTheDocument();
    expect(screen.getByText('mem-ok')).toBeInTheDocument();
    expect(screen.queryByText('cpu-up')).not.toBeInTheDocument();
    expect(screen.queryByText('cpu-warn')).not.toBeInTheDocument();
  });

  it('combines chips as a set, and Clear restores everything', () => {
    renderTable();
    fireEvent.click(chip(/^1 regressions$/));
    fireEvent.click(chip(/^1 warnings$/));
    expect(screen.getByText('cpu-up')).toBeInTheDocument();
    expect(screen.getByText('cpu-warn')).toBeInTheDocument();
    expect(screen.queryByText('cpu-ok')).not.toBeInTheDocument();

    fireEvent.click(within(bar()).getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('cpu-ok')).toBeInTheDocument();
    expect(screen.getByText('mem-ok')).toBeInTheDocument();
    expect(within(bar()).queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
  });

  it('keeps the panel chips and the overall chips on one filter', () => {
    renderTable();
    fireEvent.click(chip(/^1 regressions$/));
    // The CPU header's own regression chip now reads as pressed too: they are the same toggle.
    const cpuHeaderChips = screen.getAllByRole('button', { name: '1 regressions' });
    expect(cpuHeaderChips.length).toBeGreaterThan(1);
    cpuHeaderChips.forEach((c) => expect(c).toHaveAttribute('aria-pressed', 'true'));
  });
});
