'use client';

import type { Config, Data, Layout } from 'plotly.js';
import React, { useCallback, useMemo, useState } from 'react';
import { Box, Typography, CircularProgress, useTheme } from '@mui/material';
import { OpenSeriesInCardsButton } from '../../shared/metric-card-links';
import { ClearAllSeriesButton } from '../../shared/ClearAllSeriesButton';
import Plot from '@/components/ResponsivePlot';
import { RunMeta, TrendsSeries } from '../types';
import { TREND_CHART_TYPES, chartTypeOfTrend } from '../utils/preset-view';
import { AnalystChartCard, ChartActions, SeriesTable, useSeriesFocus, type SeriesRow } from '@/components/charts';
import { SIZE } from '@/lib/charts';
import { focusTraces, type PlotlyGraphDiv } from '@/lib/plotly';

export interface TrendsChartProps {
  addedSeries: TrendsSeries[];
  metricsLoading: boolean;
  plotData: unknown[];
  plotLayout: unknown;
  plotConfig: unknown;
  /** Rows built by `useTrendsPlot`, which knows the per-run stats. */
  rows: SeriesRow[];
  /** Run ids in x order, so hovering position n can name the run. */
  runIds: string[];
  traceIndexOf: Map<string, number>;
  /** Release and annotations per run, for the cursor readout. Absent for a run with neither. */
  runMeta?: Map<string, RunMeta>;
  onCursorChange: (index: number | null) => void;
  cursorIndex: number | null;
  /** Shows the line / bars buttons. */
  onChartTypeChange?: (type: string) => void;
  /** The three that change the chart are omitted for a trend opened to read. */
  onRemoveSeries?: (seriesId: string) => void;
  onClearAllSeries?: () => void;
  onUpdateSeriesUnit?: (seriesId: string, newUnit: string) => void;
  onToggleSeriesVisibility: (seriesId: string) => void;
  /** The cascade, opened from `+ add series`. */
  cascade?: (close: () => void) => React.ReactNode;
  /** Also names an exported image. */
  title?: string;
  /** More header buttons, before the chart's own, and after them. */
  actions?: React.ReactNode;
  trailing?: React.ReactNode;
  /** Set when three or more unit families forced the chart into lanes. */
  lanesNote?: string;
  /** Says when a copy fell back to a download, or could not render. */
  showToast?: (message: string) => void;
}

/** Placeholder that keeps the chart's footprint while there is nothing to draw. */
function ChartPlaceholder({ children }: { children: React.ReactNode }) {
  return (
    <Box sx={{
      height: SIZE.trendsHeight,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 1,
      textAlign: 'center',
      px: 2,
    }}>
      {children}
    </Box>
  );
}

export function TrendsChart({
  addedSeries,
  metricsLoading,
  plotData,
  plotLayout,
  plotConfig,
  rows,
  runIds,
  traceIndexOf,
  runMeta,
  onCursorChange,
  cursorIndex,
  onRemoveSeries,
  onClearAllSeries,
  onUpdateSeriesUnit,
  onToggleSeriesVisibility,
  onChartTypeChange,
  cascade,
  title = 'Trends',
  actions,
  trailing,
  lanesNote,
  showToast,
}: TrendsChartProps) {
  const mode = useTheme().palette.mode === 'dark' ? 'dark' : 'light';
  const [cascadeOpen, setCascadeOpen] = useState(false);
  // The actions live in the header, outside the plot, so they need a re-render when the
  // graph div appears: a ref alone would leave them permanently disabled.
  const [graphEl, setGraphEl] = useState<PlotlyGraphDiv | null>(null);
  // Built once, not per render — the card keeps this panel MOUNTED while the picker is
  // closed (the card-link walk needs it), and the cursor state in TrendGraph re-renders this
  // component on every Plotly hover. An element rebuilt inline would re-render the whole
  // dashboard list on each pointer move.
  const closeCascade = useCallback(() => setCascadeOpen(false), []);
  const cascadePanel = useMemo(() => cascade?.(closeCascade), [cascade, closeCascade]);

  // The run id, plus its release and annotations when it has them: the Analyst standard
  // has no floating tooltip, so the header readout is where a hover answers "which run".
  const cursorRun = cursorIndex !== null ? runIds[cursorIndex] ?? '' : '';
  const cursorMeta = cursorRun ? runMeta?.get(cursorRun) : undefined;
  const cursorText = [cursorRun, cursorMeta?.version, cursorMeta?.annotations]
    .filter(Boolean)
    .join(' · ');

  const traceIds = useMemo(() => {
    const ids: string[] = [];
    traceIndexOf.forEach((index, id) => { ids[index] = id; });
    return ids;
  }, [traceIndexOf]);
  const { focusId, focusIndex, chartFocusId, onHoverRow } = useSeriesFocus(graphEl, traceIds);
  const traces = useMemo(() => focusTraces(plotData as object[], focusIndex), [plotData, focusIndex]);

  const body = addedSeries.length === 0 ? (
    <ChartPlaceholder>
      <Typography variant="body2" color="text.secondary">
        {cascade
          ? 'Pick dashboards, panels and series from “add series”, then add them to plot a trend.'
          : 'This preset has no series saved. Edit it to add some.'}
      </Typography>
    </ChartPlaceholder>
  ) : metricsLoading ? (
    <ChartPlaceholder>
      <CircularProgress size={18} />
      <Typography variant="body2" color="text.secondary">
        Loading trends data…
      </Typography>
    </ChartPlaceholder>
  ) : plotData.length === 0 ? (
    <ChartPlaceholder>
      <Typography variant="body2" color="text.secondary">
        No data for these series in the selected time range. Widen the range{onRemoveSeries ? ', or remove a series below' : ''}.
      </Typography>
    </ChartPlaceholder>
  ) : (
    <Plot
      data={traces as Data[]}
      layout={plotLayout as Partial<Layout>}
      config={plotConfig as Partial<Config>}
      useResizeHandler
      style={{
        width: '100%',
        height: `${((plotLayout as { height?: number }).height ?? SIZE.trendsHeight)}px`,
      }}
      onInitialized={(_fig, gd) => {
        setGraphEl(gd as unknown as PlotlyGraphDiv);
      }}
      // The plot unmounts when the chart empties or reloads, and a purged div exports blank.
      onPurge={() => setGraphEl(null)}
      onHover={(e) => onCursorChange(Number(e.points?.[0]?.x ?? NaN))}
      onUnhover={() => onCursorChange(null)}
      onClick={(e) => {
        const runId = runIds[Number(e.points?.[0]?.x ?? NaN)];
        if (runId) window.open(`/test-runs/${encodeURIComponent(runId)}`, '_blank', 'noopener,noreferrer');
      }}
    />
  );

  return (
    <AnalystChartCard
      mode={mode}
      title={title}
      subtitle={`${runIds.length} ${runIds.length === 1 ? 'run' : 'runs'}`}
      cursor={cursorText}
      cursorSeries={chartFocusId ? rows.find((r) => r.id === chartFocusId) : undefined}
      lanesNote={lanesNote}
      chartTypes={onChartTypeChange && addedSeries.length > 0
        ? { value: chartTypeOfTrend(addedSeries), options: TREND_CHART_TYPES, onChange: onChartTypeChange }
        : undefined}
      actions={
        <>
          {onClearAllSeries && <OpenSeriesInCardsButton from="trends" series={addedSeries} />}
          {actions}
          {onClearAllSeries && <ClearAllSeriesButton count={addedSeries.length} onClear={onClearAllSeries} mode={mode} />}
          <ChartActions graph={graphEl} mode={mode} chartName={title} notify={showToast} />
          {trailing}
        </>
      }
      addSeries={
        cascadePanel
          ? {
              open: cascadeOpen,
              onToggle: () => setCascadeOpen((open) => !open),
              summary: `${addedSeries.length} series`,
              panel: cascadePanel,
            }
          : undefined
      }
      table={
        <SeriesTable
          rows={rows}
          mode={mode}
          onUpdateUnit={onUpdateSeriesUnit}
          onToggleVisibility={onToggleSeriesVisibility}
          onRemove={onRemoveSeries}
          onHoverRow={onHoverRow}
          focusId={focusId}
        />
      }
    >
      <Box sx={{ width: '100%' }}>{body}</Box>
    </AnalystChartCard>
  );
}
