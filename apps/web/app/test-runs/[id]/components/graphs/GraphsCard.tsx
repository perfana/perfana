'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import { Box, Card, CardContent, Collapse } from '@mui/material';

// Types
import { GraphsCardProps } from './types';

// Hooks
import { useGraphsData, useGraphsPresets } from './hooks';

// Components
import { GraphsCollapsedView, GraphsExpandedContent } from './components';
import SaveGraphPresetModal from './SaveGraphPresetModal';
import ExpandableCardHeader, { kickPlotlyResize } from '../shared/ExpandableCardHeader';
import type { SeriesPick } from '../shared/metric-options';
import { useCardSeriesTransfer } from '../shared/metric-card-links';
import { useComments, useGraphMarkers } from '../comments/CommentsContext';
import { convertFromAPISeriesConfig, convertToSeriesConfigDto } from './utils/graph-formatters';
import { loadPresetView, viewKey, type GraphView, type OpenGraphState } from './utils/preset-view';
import type { GraphPresetFormData } from './SaveGraphPresetModal';
import type { GraphPreset } from '@/lib/graph-presets';
import { viewOf, type MarkerChartContext } from '@/lib/test-run-comments';
import { usePresetDeepLink } from '../shared/usePresetDeepLink';
import { usePresetGallery } from '../shared/preset-gallery/usePresetGallery';
import { useAgentCardState } from '@/components/agent/agent-card-state';

/** Most series a marker records (the API's MARKER_MAX_SERIES, the card links' wildcard cap). */
const MARKER_MAX_SERIES = 50;

const EMPTY_VIEW: GraphView = { series: [], axisMode: 'overlay', chartType: 'line', title: null };

export default function GraphsCard({
  testRun,
  testRunId,
  graphsExpanded,
  onGraphsExpand,
  showToast,
  events,
}: GraphsCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  // Data hook
  const graphsData = useGraphsData({
    testRun,
    testRunId,
    graphsExpanded,
  });

  // Presets hook
  const graphsPresets = useGraphsPresets({
    testRunId,
    showToast,
    addedSeries: graphsData.addedSeries,
    axisMode: graphsData.axisMode,
    chartType: graphsData.chartType,
    chartName: graphsData.chartName,
  });

  // Everything outside the gallery drives the one editor (`graphsData`): markers, "Open in
  // Graphs", "Restore view", `?card=graphs&preset=` and Ask Perfana.
  const comments = useComments();
  const latest = useRef(graphsData);
  latest.current = graphsData;
  const gallery = usePresetGallery<GraphPreset, GraphView>({
    presets: graphsPresets.presets,
    editorView: {
      series: graphsData.addedSeries,
      axisMode: graphsData.axisMode,
      chartType: graphsData.chartType,
      title: graphsData.customChartName,
    },
    emptyView: EMPTY_VIEW,
    viewKey,
    viewOfPreset: loadPresetView,
    // The zoom belongs to the card, so it stays.
    showInEditor: ({ series, axisMode, chartType, title }) =>
      void latest.current.loadView({ series, axisMode, chartType, title, range: latest.current.zoomRange }),
    // A marker being placed belongs to the graph that is leaving.
    onLeaveEditor: () => { if (comments?.markerDraft) comments.cancelMarker(); },
    showToast,
  });
  const { open: openGraphs, editing, setEditing, startSave } = gallery;
  usePresetDeepLink('graphs', graphsPresets.presets, gallery.edit);

  const handleSavePreset = async (form: GraphPresetFormData) => {
    const markSaved = startSave();
    const saved = await graphsPresets.handleSavePreset(form);
    if (saved) markSaved(saved.id);
  };
  const handleSaveChanges = async () => {
    const markSaved = startSave();
    if (editing && (await graphsPresets.handleUpdatePreset(editing.id))) markSaved(editing.id);
  };

  // What Ask Perfana sees of this card: the chart the user built, not the points behind it.
  useAgentCardState('graphs', 'Graphs', {
    chartName: graphsData.chartName,
    axisMode: graphsData.axisMode,
    chartType: graphsData.chartType,
    zoomed: graphsData.zoomRange !== null,
    series: graphsData.addedSeries.map((s) => ({
      dashboard: s.dashboardLabel,
      panel: s.panelTitle,
      metric: s.metricName,
      source: s.source,
      hidden: s.hidden ?? false,
    })),
    otherOpenGraphs: openGraphs
      .filter((g) => g.id !== editing?.id)
      .map((g) => ({
        name: graphsPresets.presets.find((p) => p.id === g.id)?.name,
        chartType: g.chartType,
        series: g.series.map((s) => ({ dashboard: s.dashboardLabel, panel: s.panelTitle, metric: s.metricName })),
      })),
  });

  // Handle expand/collapse with auto-focus
  const handleGraphsExpand = () => {
    const wasCollapsed = !graphsExpanded;
    onGraphsExpand();

    if (wasCollapsed) {
      setTimeout(() => {
        const expandedCard = document.querySelector('[data-testid="graphs-card-expanded"]');
        if (expandedCard) {
          expandedCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
          (expandedCard as HTMLElement).focus({ preventScroll: true });
        }
      }, 300);
    }
  };

  // Handle adding series with toast notification
  const handleAddSeries = (picks: SeriesPick[]) => {
    graphsData.handleAddSeries(picks, showToast);
  };
  useCardSeriesTransfer('graphs', handleAddSeries);

  // Handle removing series with toast notification
  const handleRemoveSeries = (seriesId: string) => {
    graphsData.handleRemoveSeries(seriesId, showToast);
  };

  const handleClearAllSeries = () => {
    graphsData.handleClearAllSeries(showToast);
  };

  // ── Comment markers (design: docs/designs/test-run-comments.md, PR2) ──
  const markers = useGraphMarkers(graphsExpanded);
  const lastOpened = useRef<OpenGraphState | undefined>(undefined);
  lastOpened.current = openGraphs[openGraphs.length - 1];

  /**
   * The view a comment records: the editor's graph as it is when the comment is posted, or the
   * most recently opened graph while the editor is empty.
   */
  const captureView = useCallback((): MarkerChartContext => {
    const g = latest.current;
    const view = g.addedSeries.length === 0 && lastOpened.current
      ? lastOpened.current
      : { series: g.addedSeries, axisMode: g.axisMode, chartType: g.chartType, title: g.customChartName };
    if (view.series.length > MARKER_MAX_SERIES) {
      showToast(`Only the first ${MARKER_MAX_SERIES} of ${view.series.length} series are recorded with this comment`);
    }
    return {
      // The API's series shape requires both strings; a missing one would refuse the whole view.
      series: view.series.slice(0, MARKER_MAX_SERIES).map((s) => {
        const dto = convertToSeriesConfigDto(s);
        return { ...dto, panelTitle: dto.panelTitle ?? '', dashboardLabel: dto.dashboardLabel ?? '' };
      }),
      ...(g.zoomRange ? { xRange: [g.zoomRange.from, g.zoomRange.to] as [string, string] } : {}),
      axisMode: view.axisMode,
      chartType: view.chartType,
      ...(view.title ? { title: view.title.slice(0, 255) } : {}),
    };
  }, [showToast]);

  // A plain Graphs comment records the same view a marker does (design PR2).
  const registerViewCapture = comments?.registerViewCapture;
  // An empty chart records nothing: the API refuses a view with no series.
  useEffect(
    () => registerViewCapture?.('graphs', () =>
      latest.current.addedSeries.length > 0 || lastOpened.current?.series.length ? captureView() : null),
    [registerViewCapture, captureView],
  );

  const startMarker = comments?.startMarker;
  const onStartMarker = useCallback(
    (steps: string[], initial: string) => startMarker?.({ time: initial, steps, capture: captureView }),
    [startMarker, captureView],
  );
  const handleStartMarkerOn = async (id: string, steps: string[], initial: string) => {
    const preset = graphsPresets.presets.find((p) => p.id === id);
    if (!preset) return;
    if (await gallery.edit(preset)) onStartMarker(steps, initial);
  };

  // "Restore view" and the ?comment= deep link: REPLACE the chart with the comment's view, once
  // per request key, with an Undo. Card links ("Open in Graphs") add series and never reach here.
  const latestEditing = useRef(editing);
  latestEditing.current = editing;
  const consumedViews = useRef(new Set<string>());
  const viewRequest = comments?.viewRequest?.card === 'graphs' ? comments.viewRequest : null;
  useEffect(() => {
    const ctx = viewRequest ? viewOf(viewRequest.comment, 'graphs') : null;
    if (!viewRequest || !ctx || consumedViews.current.has(viewRequest.key)) return;
    consumedViews.current.add(viewRequest.key);
    const g = latest.current;
    const previous = {
      series: g.addedSeries,
      range: g.zoomRange,
      axisMode: g.axisMode,
      chartType: g.chartType,
      title: g.customChartName,
    };
    // The comment's view is its own graph, not an edit of the preset that was in the editor.
    const previousEditing = latestEditing.current;
    setEditing(null);
    const seq = viewRequest.comment.markerSeq;
    const undo = { label: 'Undo', onClick: () => { setEditing(previousEditing); void latest.current.loadView(previous); } };
    g.loadView({
      series: ctx.series.map(convertFromAPISeriesConfig),
      range: ctx.xRange ? { from: ctx.xRange[0], to: ctx.xRange[1] } : null,
      axisMode: ctx.axisMode === 'split' ? 'split' : 'overlay',
      title: ctx.title ?? null,
      chartType: ctx.chartType,
    })
      .then((missing) => {
        // A story walk (silent) shows no per-step Undo; its Exit restores the whole walk.
        if (viewRequest.silent) return;
        const lost = missing > 0 ? ` · ${missing} of ${ctx.series.length} series have no data in this window` : '';
        showToast(`Showing ${seq != null ? `marker ${seq}'s` : "the comment's"} view${lost}`, undo);
      })
      // loadView already replaced the chart before the fetch failed, so the way back matters most here.
      .catch(() => (viewRequest.silent ? showToast('That view could not be loaded') : showToast('That view could not be loaded', undo)));
  }, [viewRequest, showToast, setEditing]);

  return (
    <Box sx={{
      ...(graphsExpanded ? {
        flex: '1 1 100% !important',
        minWidth: 'unset'
      } : {})
    }}>
      <Card
        ref={cardRef}
        tabIndex={-1}
        elevation={0}
        data-testid={graphsExpanded ? 'graphs-card-expanded' : 'graphs-card-collapsed'}
        sx={{
          cursor: graphsExpanded ? 'default' : 'pointer',
          height: graphsExpanded ? 'auto' : '293px',
          borderRadius: 3,
          bgcolor: 'background.paper',
          border: 'none',
          borderTop: graphsExpanded ? 'none' : '3px solid',
          borderTopColor: graphsExpanded ? 'transparent' : 'primary.main',
          boxShadow: (theme) => theme.palette.mode === 'dark'
            ? '0 1px 3px rgba(0, 0, 0, 0.3), 0 4px 12px rgba(0, 0, 0, 0.2)'
            : '0 1px 3px rgba(0, 0, 0, 0.08), 0 4px 12px rgba(0, 0, 0, 0.04)',
          transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
          position: 'relative',
          overflow: graphsExpanded ? 'visible' : 'hidden',
          outline: 'none',
          '&:focus': {
            boxShadow: (theme) => `0 0 0 2px ${theme.palette.primary.main}33`
          },
          '&:hover': graphsExpanded ? {} : {
            transform: 'translateY(-4px)',
            boxShadow: (theme) => theme.palette.mode === 'dark'
              ? '0 4px 12px rgba(0, 0, 0, 0.4), 0 8px 24px rgba(0, 0, 0, 0.3)'
              : '0 4px 12px rgba(0, 0, 0, 0.1), 0 8px 24px rgba(0, 0, 0, 0.08)'
          }
        }}
        onClick={graphsExpanded ? undefined : handleGraphsExpand}
      >
        <CardContent sx={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          p: graphsExpanded ? 2 : 3.5,
          pt: graphsExpanded ? 2 : 4,
          gap: graphsExpanded ? 2 : 0,
          '&:last-child': { pb: graphsExpanded ? 2 : 3.5 }
        }}>
          {/* Header Section */}
          <ExpandableCardHeader title="Graphs" expanded={graphsExpanded} onToggle={handleGraphsExpand} />

          {/* Collapsed View Content */}
          {!graphsExpanded && (
            <GraphsCollapsedView
              presets={graphsPresets.presets}
              presetsLoading={graphsPresets.presetsLoading}
              dashboards={graphsData.dashboards}
              dashboardsLoading={graphsData.dashboardsLoading}
              addedSeries={graphsData.addedSeries}
            />
          )}

          {/* Expandable detailed content */}
          <Collapse in={graphsExpanded} onEntered={kickPlotlyResize}>
            {/* Expanded Content */}
            <GraphsExpandedContent
              testRun={testRun}
              runId={testRun?.test_run_id || testRunId}
              presets={graphsPresets.presets}
              presetsLoading={graphsPresets.presetsLoading}
              currentUserId={graphsPresets.currentUserId}
              onDeletePreset={graphsPresets.handleDeletePreset}
              onDeleteAllPresets={graphsPresets.handleDeleteAllPresets}
              gallery={gallery}
              saving={graphsPresets.presetSaving}
              onSaveChanges={handleSaveChanges}
              onOpenSavePresetModal={() => graphsPresets.setSavePresetModalOpen(true)}
              allDashboards={graphsData.getAllDashboardsMerged()}
              dashboardsLoading={graphsData.dashboardsLoading || graphsData.dynatraceDashboardsLoading}
              onAddSeries={handleAddSeries}
              chartName={graphsData.chartName}
              setChartName={graphsData.setChartName}
              addedSeries={graphsData.addedSeries}
              seriesData={graphsData.seriesData}
              chartDataLoading={graphsData.chartDataLoading}
              onRemoveSeries={handleRemoveSeries}
              onUpdateSeriesUnit={graphsData.handleUpdateSeriesUnit}
              onToggleSeriesVisibility={graphsData.handleToggleSeriesVisibility}
              onClearAllSeries={handleClearAllSeries}
              axisMode={graphsData.axisMode}
              onAxisModeChange={graphsData.setAxisMode}
              chartType={graphsData.chartType}
              onChartTypeChange={graphsData.setChartType}
              events={events}
              showToast={showToast}
              onZoomRange={graphsData.applyZoomRange}
              zoomRange={graphsData.zoomRange}
              markers={markers}
              selectedMarkerId={comments?.openCard === 'graphs' ? comments.activeThreadId : null}
              markerDraftTime={comments?.markerDraft?.time ?? null}
              onStartMarker={comments ? onStartMarker : undefined}
              onStartMarkerOn={comments ? handleStartMarkerOn : undefined}
              onPlaceMarker={comments?.moveMarker}
              onMarkerClick={comments ? (id) => comments.openDrawer('graphs', id) : undefined}
            />
          </Collapse>

          {/* Save Preset Modal */}
          <SaveGraphPresetModal
            open={graphsPresets.savePresetModalOpen}
            onClose={() => graphsPresets.setSavePresetModalOpen(false)}
            onSave={handleSavePreset}
            currentTestRunId={testRunId}
            currentSeriesConfig={graphsData.addedSeries}
            loading={graphsPresets.presetSaving}
            defaultName={graphsData.chartName}
          />
        </CardContent>
      </Card>
    </Box>
  );
}
