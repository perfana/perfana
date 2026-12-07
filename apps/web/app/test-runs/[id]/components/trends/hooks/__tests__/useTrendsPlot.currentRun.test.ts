// Value: protects=the viewed run is findable on its own Trends chart; fails_when=its points lose the
// ring or the hairline lands on another run's position; why_new=the highlight is new; seam=none (MUI's
// default theme); no_claim=Plotly's rendering of the marker line.
import { renderHook } from '@testing-library/react';
import { useTrendsPlot } from '../useTrendsPlot';
import type { MetricStatistic, TrendsSeries } from '../../types';

const series: TrendsSeries = {
  id: 's1', dashboardId: 'd', dashboardLabel: 'JVM', panelId: 3, panelTitle: 'Heap',
  metricName: 'used', source: 'grafana', colorSlot: 0,
};
const row = (run: string, created: string, value: number): MetricStatistic => ({
  test_run_id: run, series_id: 's1', panel_title: 'Heap', metric_name: 'used', value, created_at: created, version: null,
} as MetricStatistic);

it('rings the current run\'s point and draws a hairline at its position', () => {
  const { result } = renderHook(() => useTrendsPlot({
    metricsData: [row('r1', '2026-01-01T00:00:00Z', 1), row('r2', '2026-01-02T00:00:00Z', 2), row('r3', '2026-01-03T00:00:00Z', 3)],
    trendsExpanded: true,
    addedSeries: [series],
    cursorIndex: null,
    currentRunId: 'r2',
  }));
  const trace = result.current.plotData[0] as { marker: { line: { width: number[] }; size: number[] } };
  expect(trace.marker.line.width).toEqual([0, 2, 0]);
  expect(trace.marker.size[1]).toBeGreaterThan(trace.marker.size[0]!);
  const shapes = (result.current.plotLayout as { shapes?: Array<{ x0: number; line: { dash?: string } }> }).shapes ?? [];
  expect(shapes.filter((s) => s.x0 === 1 && !s.line.dash)).toHaveLength(1);
});

it('marks nothing when the current run is outside the range', () => {
  const { result } = renderHook(() => useTrendsPlot({
    metricsData: [row('r1', '2026-01-01T00:00:00Z', 1)],
    trendsExpanded: true,
    addedSeries: [series],
    cursorIndex: null,
    currentRunId: 'elsewhere',
  }));
  const trace = result.current.plotData[0] as { marker: { line: { width: number[] } } };
  expect(trace.marker.line.width).toEqual([0]);
  expect((result.current.plotLayout as { shapes?: unknown[] }).shapes ?? []).toHaveLength(0);
});
