'use client';

import React, { useRef, useState } from 'react';
import { Button, InputBase, useTheme } from '@mui/material';
import { BookmarkBorder, SaveOutlined } from '@mui/icons-material';

import { SeriesConfig, ApplicationDashboard, MetricDataPoint, ChartTimeRange, GraphsChartProps } from '../types';
import type { TestRun } from '@/types/test-runs';
import type { PerfanaEvent } from '@/lib/events';
import type { GraphChartType, GraphPreset } from '@/lib/graph-presets';
import type { SeriesPick } from '../../shared/metric-options';
import type { GraphView } from '../utils/preset-view';
import { PresetGallery } from '../../shared/preset-gallery/PresetGallery';
import type { PresetGalleryState } from '../../shared/preset-gallery/usePresetGallery';
import { useTestRunChange } from '../../../hooks/useTestRunChange';
import GraphsChart from '../GraphsChart';
import { GraphsToolbar } from './GraphsToolbar';
import { OpenGraph } from './OpenGraph';
import { PresetMiniature } from './PresetMiniature';
import { OpenSeriesInCardsButton } from '../../shared/metric-card-links';
import { ClearAllSeriesButton } from '../../shared/ClearAllSeriesButton';
import { SeriesCascadePanel, type AxisDisplayMode } from '@/components/charts';
import { SANS, SIZE, chartTheme } from '@/lib/charts';

interface GraphsExpandedContentProps {
  testRun: TestRun | null;
  runId: string;
  // Presets
  presets: GraphPreset[];
  presetsLoading: boolean;
  currentUserId?: string;
  onDeletePreset: (presetId: string) => void;
  onDeleteAllPresets: () => void;
  // Open graphs, and the editor among them
  gallery: PresetGalleryState<GraphPreset, GraphView>;
  saving: boolean;
  onSaveChanges: () => void;
  onOpenSavePresetModal: () => void;
  // Dashboards → panels → series cascade
  allDashboards: ApplicationDashboard[];
  dashboardsLoading: boolean;
  onAddSeries: (picks: SeriesPick[]) => void;
  // Chart
  chartName: string;
  setChartName: (name: string) => void;
  addedSeries: SeriesConfig[];
  seriesData: Map<string, MetricDataPoint[]>;
  chartDataLoading: boolean;
  onRemoveSeries: (seriesId: string) => void;
  onUpdateSeriesUnit: (seriesId: string, unit: string) => void;
  onToggleSeriesVisibility: (seriesId: string) => void;
  onClearAllSeries?: () => void;
  axisMode: AxisDisplayMode;
  onAxisModeChange: (mode: AxisDisplayMode) => void;
  chartType: GraphChartType;
  onChartTypeChange: (type: GraphChartType) => void;
  events?: PerfanaEvent[];
  showToast?: (message: string) => void;
  /** A drag-zoom on any graph; `null` on reset. Every open graph follows. */
  onZoomRange: (range: ChartTimeRange | null) => void;
  zoomRange: ChartTimeRange | null;
  /** Comment markers, pinned on every open graph. Placing one happens in the editor. */
  markers?: GraphsChartProps['markers'];
  selectedMarkerId?: GraphsChartProps['selectedMarkerId'];
  markerDraftTime?: GraphsChartProps['markerDraftTime'];
  onStartMarker?: GraphsChartProps['onStartMarker'];
  /** "Add marker" on an open graph: opens it in the editor with the marker started. */
  onStartMarkerOn?: (id: string, steps: string[], initial: string) => void;
  onPlaceMarker?: GraphsChartProps['onPlaceMarker'];
  onMarkerClick?: GraphsChartProps['onMarkerClick'];
}

/** The expanded Graphs card: what the shared gallery draws for a graph preset. */
export function GraphsExpandedContent(props: GraphsExpandedContentProps) {
  const {
    testRun, runId, presets, presetsLoading, currentUserId, gallery, events, showToast,
    zoomRange, onZoomRange, markers, selectedMarkerId, onMarkerClick, onStartMarkerOn,
  } = props;
  const [rangeOnly, setRangeOnly] = useState(false);
  const [showEvents, setShowEvents] = useState(true);

  // Two presets on one panel read it once, and a reloaded preset list reads nothing again.
  const cache = useRef(new Map<string, Promise<MetricDataPoint[] | null>>()).current;
  const [refresh, setRefresh] = useState(0);
  useTestRunChange(testRun, () => {
    cache.clear();
    setRefresh((n) => n + 1);
  });

  return (
    <PresetGallery
      gallery={gallery}
      presets={presets}
      loading={presetsLoading}
      isOwn={(preset) => preset.userId === currentUserId}
      onDelete={props.onDeletePreset}
      onDeleteAll={props.onDeleteAllPresets}
      onSaveChanges={props.onSaveChanges}
      editorTestId="graph-editor"
      toolbar={({ anyOpen, onCloseAll }) => anyOpen && (
        <GraphsToolbar
          testRun={testRun}
          rangeOnly={rangeOnly}
          onRangeOnlyChange={setRangeOnly}
          hasEvents={(events?.length ?? 0) > 0}
          showEvents={showEvents}
          onShowEventsChange={setShowEvents}
          zoomed={zoomRange !== null}
          onResetZoom={() => onZoomRange(null)}
          onCloseAll={onCloseAll}
        />
      )}
      renderOpen={(graph, preset, actions) => (
        <OpenGraph
          {...actions}
          graph={graph}
          name={preset.name}
          runId={runId}
          testRun={testRun}
          events={events}
          showToast={showToast}
          rangeOnly={rangeOnly}
          showEvents={showEvents}
          zoomRange={zoomRange}
          onZoomRange={onZoomRange}
          markers={markers}
          selectedMarkerId={selectedMarkerId}
          onMarkerClick={onMarkerClick}
          onStartMarker={onStartMarkerOn ? (steps, initial) => onStartMarkerOn(graph.id, steps, initial) : undefined}
          onChange={(next) => gallery.change(graph.id, next)}
        />
      )}
      renderTile={(preset, actions) => (
        <PresetMiniature {...actions} preset={preset} runId={runId} refresh={refresh} cache={cache} />
      )}
      renderEditor={({ editing, onClose, onSaveChanges }) => (
        <GraphEditor
          {...props}
          editing={editing}
          rangeOnly={rangeOnly}
          showEvents={showEvents}
          onClose={onClose}
          onSaveChanges={onSaveChanges}
        />
      )}
    />
  );
}

interface GraphEditorProps extends Omit<GraphsExpandedContentProps, 'onSaveChanges'> {
  editing?: GraphPreset;
  rangeOnly: boolean;
  showEvents: boolean;
  onClose?: () => void;
  /** Omitted unless the preset being edited is the user's own. */
  onSaveChanges?: () => void;
}

/** The graph builder: the cascade opens from `+ add series`, the series table is the legend. */
function GraphEditor({
  testRun, editing, rangeOnly, showEvents, gallery, saving, onSaveChanges, onOpenSavePresetModal, onClose,
  allDashboards, dashboardsLoading, onAddSeries, chartName, setChartName, addedSeries, seriesData, chartDataLoading,
  onRemoveSeries, onUpdateSeriesUnit, onToggleSeriesVisibility, onClearAllSeries, axisMode, onAxisModeChange,
  chartType, onChartTypeChange, events, showToast, onZoomRange, zoomRange,
  markers, selectedMarkerId, markerDraftTime, onStartMarker, onPlaceMarker, onMarkerClick,
}: GraphEditorProps) {
  const mode = useTheme().palette.mode === 'dark' ? 'dark' : 'light';
  const theme = chartTheme(mode);
  const button = { flexShrink: 0, textTransform: 'none', fontSize: 11 } as const;

  return (
    <GraphsChart
      testRun={testRun}
      seriesData={seriesData}
      seriesConfig={addedSeries}
      loading={chartDataLoading}
      chartName={chartName}
      events={events}
      showToast={showToast}
      rangeOnly={rangeOnly}
      showEvents={showEvents}
      axisMode={axisMode}
      onAxisModeChange={onAxisModeChange}
      chartType={chartType}
      onChartTypeChange={onChartTypeChange}
      onRemoveSeries={onRemoveSeries}
      onUpdateSeriesUnit={onUpdateSeriesUnit}
      onToggleSeriesVisibility={onToggleSeriesVisibility}
      onZoomRange={onZoomRange}
      zoomed={zoomRange !== null}
      markers={markers}
      selectedMarkerId={selectedMarkerId}
      markerDraftTime={markerDraftTime}
      onStartMarker={onStartMarker}
      onPlaceMarker={onPlaceMarker}
      onMarkerClick={onMarkerClick}
      titleNode={
        <InputBase
          value={chartName}
          onChange={(e) => setChartName(e.target.value)}
          placeholder="Untitled graph"
          // `title` so the full name is readable when it does not fit: a composed name
          // (`dashboard · panel · metric`) runs well past 260px on a Grafana dashboard
          // whose label carries a host name.
          inputProps={{ 'aria-label': 'Graph name', title: chartName }}
          sx={{
            width: 520,
            // Clip rather than push the header's actions off a narrow viewport. The
            // parent Typography is `minWidth: 0` + `noWrap`, so this shrinks safely.
            maxWidth: '100%',
            '& input': {
              p: 0,
              fontFamily: SANS,
              fontSize: `${SIZE.titleFont}px`,
              fontWeight: 600,
              color: theme.text,
            },
          }}
        />
      }
      actions={
        <>
          {addedSeries.length > 0 && (
            <>
              <OpenSeriesInCardsButton from="graphs" series={addedSeries} />
              {onSaveChanges && (
                <Button
                  size="small"
                  startIcon={<SaveOutlined sx={{ fontSize: 14 }} />}
                  onClick={onSaveChanges}
                  disabled={!gallery.dirty || saving}
                  title={editing ? `Save over the preset "${editing.name}"` : undefined}
                  sx={button}
                >
                  Save changes
                </Button>
              )}
              <Button size="small" startIcon={<BookmarkBorder sx={{ fontSize: 14 }} />} onClick={onOpenSavePresetModal} sx={button}>
                Save as preset
              </Button>
              <ClearAllSeriesButton count={addedSeries.length} onClear={() => onClearAllSeries?.()} mode={mode} />
            </>
          )}
          {onClose && <Button size="small" onClick={onClose} sx={button}>Done</Button>}
        </>
      }
      cascade={(close) => (
        <SeriesCascadePanel
          card="graphs"
          // One run's chart: plot the raw series (pods). Groups are for comparing runs.
          podsByDefault
          showToast={showToast}
          allDashboards={allDashboards}
          dashboardsLoading={dashboardsLoading}
          testRun={testRun}
          addedSeries={addedSeries}
          onAddSeries={onAddSeries}
          // Every percentile panel is its own graph here, and the URL panels have no
          // time series to draw.
          panelListOptions={{ collapseRtPanels: false, includeUrlPanels: false }}
          onCancel={close}
        />
      )}
    />
  );
}
