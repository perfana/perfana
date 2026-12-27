'use client';

import React, { useContext, useRef } from 'react';
import { Box, Card, CardContent, Collapse } from '@mui/material';

// Types
import { CompareCardProps } from './types';

// Hooks
import { useCompareData, useCompareHandlers, useComparePresets, useCompareCommentView } from './hooks';
import { usePresetDeepLink } from '../shared/usePresetDeepLink';
import { usePresetGallery } from '../shared/preset-gallery/usePresetGallery';
import type { ComparePreset } from '@/lib/compare-presets';
import { EMPTY_VIEW, presetView, viewKey, type CompareView } from './utils/preset-view';
import { OpenCardLinkContext, useCardSeriesTransfer } from '../shared/metric-card-links';

// Components
import { CompareCollapsedView, CompareExpandedContent } from './components';
import SavePresetModal, { type PresetFormData } from './SavePresetModal';
import ExpandableCardHeader, { kickPlotlyResize } from '../shared/ExpandableCardHeader';

const NO_PRESETS: ComparePreset[] = [];

export default function CompareCard({
  testRun,
  testRunId,
  compareExpanded,
  onCompareExpand,
  showToast,
  events,
}: CompareCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  // Data hook
  const compareData = useCompareData({
    testRun,
    testRunId,
    compareExpanded,
  });

  // Handlers hook
  const compareHandlers = useCompareHandlers({
    testRun,
    testRunId,
    showToast,
    addedSeries: compareData.addedSeries,
    selectedTestRun: compareData.selectedTestRun,
    showGraphs: compareData.showGraphs,
    setAddedSeries: compareData.setAddedSeries,
    setMetricComparisons: compareData.setMetricComparisons,
    setShowGraphs: compareData.setShowGraphs,
    setGraphData: compareData.setGraphData,
    setGraphLoading: compareData.setGraphLoading,
    setSelectedDashboard: compareData.setSelectedDashboard,
    setSelectedMetric: compareData.setSelectedMetric,
  });
  useCardSeriesTransfer('compare', compareHandlers.handleAddSeries);

  const editorView: CompareView = {
    series: compareData.addedSeries,
    baselineId: compareData.selectedTestRun?.test_run_id ?? null,
    displayConfig: compareData.displayConfig,
    searchText: compareData.seriesSearchText,
  };

  // Presets hook
  const comparePresets = useComparePresets({ testRun, testRunId, showToast, view: editorView });

  // Everything outside the gallery drives the one editor (`compareData`): "Open in Compare",
  // "Restore view" and `?card=compare&preset=`.
  const openCardLink = useContext(OpenCardLinkContext);
  const gallery = usePresetGallery<ComparePreset, CompareView>({
    presets: comparePresets.presets,
    editorView,
    emptyView: EMPTY_VIEW,
    viewKey,
    viewOfPreset: (preset) => presetView(preset, compareData.baselineOptions),
    showInEditor: (view) => {
      compareData.loadView(view);
      // The picker walks to the first series, so it shows what is ticked. This adds nothing.
      const first = view.series.find((s) => !s.isAggregated);
      if (first && openCardLink) {
        openCardLink('compare', { dashboardLabel: first.dashboardLabel, panelId: first.panelId, metricName: first.metricName }, { focusOnly: true });
      }
    },
    showToast,
    noun: 'comparison',
  });
  useCompareCommentView(compareData, showToast, gallery);
  // A preset's baseline is one of the options, so a link to a preset waits for them.
  usePresetDeepLink('compare', compareData.baselineOptionsLoaded ? comparePresets.presets : NO_PRESETS, gallery.edit);

  const handleSavePreset = async (form: PresetFormData) => {
    const markSaved = gallery.startSave();
    const saved = await comparePresets.savePreset(form);
    markSaved(saved.id);
  };
  const handleSaveChanges = async () => {
    const id = gallery.editing?.id;
    const markSaved = gallery.startSave();
    if (id && (await comparePresets.updatePreset(id))) markSaved(id);
  };

  const first = compareData.addedSeries[0];

  // Handle expand/collapse
  const handleCompareExpand = () => {
    const wasCollapsed = !compareExpanded;
    onCompareExpand();

    if (wasCollapsed) {
      setTimeout(() => {
        const expandedCard = document.querySelector('[data-testid="compare-card-expanded"]');
        if (expandedCard) {
          (expandedCard as HTMLElement).focus({ preventScroll: true });
        }
      }, 300);
    }
  };

  return (
    <Box sx={{
      ...(compareExpanded ? { flex: '1 1 100% !important', minWidth: 'unset' } : {})
    }}>
      <Card
        ref={cardRef}
        tabIndex={-1}
        elevation={0}
        data-testid={compareExpanded ? 'compare-card-expanded' : 'compare-card-collapsed'}
        sx={{
          cursor: compareExpanded ? 'default' : 'pointer',
          height: compareExpanded ? 'auto' : '293px',
          borderRadius: 3,
          bgcolor: 'background.paper',
          border: 'none',
          borderTop: compareExpanded ? 'none' : '3px solid',
          borderTopColor: compareExpanded ? 'transparent' : 'primary.main',
          boxShadow: (theme) => theme.palette.mode === 'dark'
            ? '0 1px 3px rgba(0, 0, 0, 0.3), 0 4px 12px rgba(0, 0, 0, 0.2)'
            : '0 1px 3px rgba(0, 0, 0, 0.08), 0 4px 12px rgba(0, 0, 0, 0.04)',
          transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
          position: 'relative',
          overflow: compareExpanded ? 'visible' : 'hidden',
          '&:hover': compareExpanded ? {} : {
            transform: 'translateY(-4px)',
            boxShadow: (theme) => theme.palette.mode === 'dark'
              ? '0 4px 12px rgba(0, 0, 0, 0.4), 0 8px 24px rgba(0, 0, 0, 0.3)'
              : '0 4px 12px rgba(0, 0, 0, 0.1), 0 8px 24px rgba(0, 0, 0, 0.08)'
          }
        }}
        onClick={compareExpanded ? undefined : handleCompareExpand}
      >
        <CardContent sx={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          p: compareExpanded ? 2 : 3.5,
          pt: compareExpanded ? 2 : 4,
          gap: compareExpanded ? 2 : 0,
          '&:last-child': { pb: compareExpanded ? 2 : 3.5 }
        }}>
          {/* Header Section */}
          <ExpandableCardHeader title="Compare" expanded={compareExpanded} onToggle={handleCompareExpand} />

          {/* Collapsed View */}
          {!compareExpanded && (
            <CompareCollapsedView
              presets={comparePresets.presets}
              presetsLoading={comparePresets.presetsLoading}
              loading={compareData.loading}
              availableSources={compareData.availableSources}
              relatedTestRuns={compareData.relatedTestRuns}
            />
          )}

          {/* Expanded Content */}
          <Collapse in={compareExpanded} onEntered={kickPlotlyResize}>
            <CompareExpandedContent
              testRun={testRun}
              testRunId={testRunId}
              compare={compareData}
              handlers={compareHandlers}
              presets={comparePresets}
              gallery={gallery}
              onSaveChanges={handleSaveChanges}
              showToast={showToast}
              events={events}
            />
          </Collapse>
        </CardContent>
      </Card>

      {/* Save Preset Modal */}
      <SavePresetModal
        open={comparePresets.savePresetModalOpen}
        onClose={() => comparePresets.setSavePresetModalOpen(false)}
        onSave={handleSavePreset}
        loading={comparePresets.presetsSaving}
        currentTestRunId={testRun?.test_run_id || testRunId}
        currentFilters={{
          selectedTestRun: compareData.selectedTestRun,
          // The picker's first pick, or the first series: a comparison with series can always be saved.
          selectedDashboard: compareData.selectedDashboard ?? (first ? { id: first.dashboardId, dashboard_label: first.dashboardLabel } : null),
          selectedMetric: compareData.selectedMetric ?? (first ? { id: first.panelId, title: first.panelTitle, applicationDashboardId: first.dashboardId } : null),
          seriesSearchText: compareData.seriesSearchText,
          showPercentiles: compareData.showPercentiles,
          source: compareData.selectedSource,
          addedSeries: compareData.addedSeries,
          displayConfig: compareData.displayConfig
        }}
      />
    </Box>
  );
}
