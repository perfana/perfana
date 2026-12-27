'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Box, Divider } from '@mui/material';
import { GRAPH_CHART_TYPES } from '@/lib/charts';
import type { ChartTimeRange, GraphsChartProps, MetricDataPoint } from '../types';
import type { OpenGraphState } from '../utils/preset-view';
import { fetchSeriesBatch } from '../utils/series-fetch';
import { generateChartName } from '../utils/graph-formatters';
import { useOpenSeriesTargets } from '../../shared/metric-card-links';
import { useTestRunChange } from '../../../hooks/useTestRunChange';
import { LoadFailedAlert, OpenChartActions, OpenChartMenu, OpenChartMenuItem } from '../../shared/preset-gallery/OpenChartControls';
import GraphsChart from '../GraphsChart';

interface OpenGraphProps
  extends Pick<
    GraphsChartProps,
    'testRun' | 'events' | 'showToast' | 'rangeOnly' | 'showEvents' | 'markers' | 'selectedMarkerId' | 'onMarkerClick' | 'onStartMarker' | 'onZoomRange'
  > {
  graph: OpenGraphState;
  /** The preset's name, which is what its miniature is called. */
  name: string;
  runId: string;
  zoomRange: ChartTimeRange | null;
  onChange: (next: Partial<OpenGraphState>) => void;
  onEdit: () => void;
  onClose: () => void;
  /** Omitted for someone else's preset. */
  onDelete?: () => void;
  /** False when it is the only graph open, which has the whole width already. */
  resizable: boolean;
}

/** One opened preset, to read rather than to build: Edit swaps the editor in. */
export function OpenGraph({
  graph,
  name,
  runId,
  zoomRange,
  onChange,
  onEdit,
  onClose,
  onDelete,
  resizable,
  testRun,
  onZoomRange,
  ...chartProps
}: OpenGraphProps) {
  const [points, setPoints] = useState<Map<string, MetricDataPoint[]>>(new Map());
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const targets = useOpenSeriesTargets('graphs', graph.series);

  // A run mean covers the whole test, so it does not follow the zoom.
  const summary = graph.chartType === 'summary';
  const range = summary ? null : zoomRange;
  const series = useRef(graph.series);
  series.current = graph.series;
  // Hiding a series makes a new list of the same series, which needs no new read.
  const seriesKey = graph.series.map((s) => s.id).join('|');
  const drawnRange = useRef(range);

  useEffect(() => {
    let stale = false;
    let bad = false;
    setLoading(true);
    void fetchSeriesBatch(runId, series.current, range, { onPanelError: () => { bad = true; } }).then((fetched) => {
      if (stale) return;
      // A failed refresh keeps the points already drawn; a failed zoom cannot, they are for another window.
      const keep = bad && drawnRange.current === range;
      drawnRange.current = range;
      setPoints((prev) => (keep ? new Map([...prev, ...fetched.filter(([, p]) => p.length > 0)]) : new Map(fetched)));
      setFailed(bad);
      setLoading(false);
    });
    return () => { stale = true; };
  }, [runId, seriesKey, range, refresh]);
  useTestRunChange(testRun, () => setRefresh((n) => n + 1));

  const title = graph.title ?? generateChartName(graph.series);

  return (
    <Box data-testid="open-graph">
      <GraphsChart
        {...chartProps}
        testRun={testRun}
        seriesData={points}
        seriesConfig={graph.series}
        loading={loading}
        chartName={title}
        titleNode={<span title={title}>{name}</span>}
        axisMode={graph.axisMode}
        chartType={graph.chartType}
        onZoomRange={onZoomRange}
        zoomed={range !== null}
        onToggleSeriesVisibility={(id) =>
          onChange({ series: graph.series.map((s) => (s.id === id ? { ...s, hidden: !s.hidden } : s)) })}
        actions={
          <OpenChartActions
            wide={graph.wide}
            onResize={resizable ? () => onChange({ wide: !graph.wide }) : undefined}
            onEdit={onEdit}
          />
        }
        trailing={({ addMarker }) => (
          <OpenChartMenu name={name} onClose={onClose}>
            {GRAPH_CHART_TYPES.map((t) => (
              <OpenChartMenuItem
                key={t.value}
                radio
                checked={graph.chartType === t.value}
                title={t.title}
                onClick={() => onChange({ chartType: t.value })}
              >
                {t.label}
              </OpenChartMenuItem>
            ))}
            <Divider />
            <OpenChartMenuItem
              checked={graph.axisMode === 'split'}
              onClick={() => onChange({ axisMode: graph.axisMode === 'split' ? 'overlay' : 'split' })}
            >
              split by unit
            </OpenChartMenuItem>
            <Divider />
            {addMarker && <OpenChartMenuItem onClick={addMarker}>Add marker</OpenChartMenuItem>}
            {targets.map((t) => (
              <OpenChartMenuItem key={t.card} onClick={t.open}>{t.label}</OpenChartMenuItem>
            ))}
            {onDelete && <OpenChartMenuItem danger onClick={onDelete}>Delete preset</OpenChartMenuItem>}
          </OpenChartMenu>
        )}
      />
      {failed && !loading && <LoadFailedAlert onRetry={() => setRefresh((n) => n + 1)} />}
    </Box>
  );
}
