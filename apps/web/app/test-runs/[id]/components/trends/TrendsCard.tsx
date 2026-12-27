'use client';

import React, { useRef } from 'react';
import { Box, Card, CardContent, Collapse } from '@mui/material';

// Types
import { TrendsCardProps } from './types';

// Hooks
import { useTrendsData, useTrendsPresets, useTrendsCommentView } from './hooks';
import { usePresetDeepLink } from '../shared/usePresetDeepLink';
import { usePresetGallery } from '../shared/preset-gallery/usePresetGallery';
import { storedTimeRangeOf } from './utils/trends-utils';
import { presetView, viewKey, type TrendView } from './utils/preset-view';
import type { TrendsPreset } from '@/lib/trends-presets';

// Components
import { TrendsCollapsedView, TrendsExpandedContent } from './components';
import SaveTrendsPresetModal, { type PresetFormData } from './SaveTrendsPresetModal';
import ExpandableCardHeader, { kickPlotlyResize } from '../shared/ExpandableCardHeader';
import type { SeriesPick } from '../shared/metric-options';
import { useCardSeriesTransfer } from '../shared/metric-card-links';

const EMPTY_VIEW: TrendView = { series: [], evaluateType: 'avg' };

export default function TrendsCard({
  testRun,
  testRunId,
  trendsExpanded,
  onTrendsExpand,
  showToast
}: TrendsCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  // Data hook
  const trendsData = useTrendsData({
    testRun,
    testRunId,
    trendsExpanded,
  });

  const editorView: TrendView = { series: trendsData.addedSeries, evaluateType: trendsData.evaluateType };

  // Presets hook
  const trendsPresets = useTrendsPresets({ testRun, testRunId, showToast, view: editorView });

  // Everything outside the gallery drives the one editor (`trendsData`): "Open in Trends",
  // "Restore view" and `?card=trends&preset=`.
  const gallery = usePresetGallery<TrendsPreset, TrendView>({
    presets: trendsPresets.presets,
    editorView,
    emptyView: EMPTY_VIEW,
    viewKey,
    viewOfPreset: presetView,
    showInEditor: trendsData.loadView,
    showToast,
  });
  useTrendsCommentView(trendsData, showToast, gallery);
  // A link to a preset shows it over the window it was saved with. A miniature is already
  // drawn over the card's range, so opening one keeps that.
  usePresetDeepLink('trends', trendsPresets.presets, (preset: TrendsPreset) => {
    if (preset.time_range_unit) {
      trendsData.restoreTimeRange({
        time_range_unit: preset.time_range_unit,
        time_range_value: preset.time_range_value ?? null,
        time_range_from: preset.time_range_from ?? null,
        time_range_to: preset.time_range_to ?? null,
      });
    }
    return gallery.edit(preset);
  });

  const handleSavePreset = async (form: PresetFormData) => {
    const markSaved = gallery.startSave();
    const saved = await trendsPresets.savePreset(form);
    markSaved(saved.id);
  };
  const handleSaveChanges = async () => {
    const id = gallery.editing?.id;
    const markSaved = gallery.startSave();
    if (id && (await trendsPresets.updatePreset(id))) markSaved(id);
  };

  const first = trendsData.addedSeries[0];

  // Handle expand/collapse
  const handleTrendsExpand = () => {
    const wasCollapsed = !trendsExpanded;
    onTrendsExpand();

    if (wasCollapsed) {
      setTimeout(() => {
        const expandedCard = document.querySelector('[data-testid="trends-card-expanded"]');
        if (expandedCard) {
          (expandedCard as HTMLElement).focus({ preventScroll: true });
        }
      }, 300);
    }
  };

  // Handle adding series with toast notification
  const handleAddSeries = (picks: SeriesPick[]) => {
    const count = trendsData.handleAddSeries(picks);
    if (count > 0) {
      showToast(`Added ${count} series to chart`);
    } else {
      showToast('Series already added to chart');
    }
  };
  useCardSeriesTransfer('trends', handleAddSeries);

  return (
    <Box sx={{
      ...(trendsExpanded ? {
        flex: '1 1 100% !important',
        minWidth: 'unset'
      } : {})
    }}>
      <Card
        ref={cardRef}
        tabIndex={-1}
        data-testid={trendsExpanded ? 'trends-card-expanded' : 'trends-card-collapsed'}
        elevation={0}
        sx={{
          cursor: trendsExpanded ? 'default' : 'pointer',
          height: trendsExpanded ? 'auto' : '293px',
          borderRadius: 3,
          bgcolor: 'background.paper',
          border: 'none',
          borderTop: trendsExpanded ? 'none' : '3px solid',
          borderTopColor: trendsExpanded ? undefined : 'primary.main',
          boxShadow: (theme) => theme.palette.mode === 'dark'
            ? '0 1px 3px rgba(0, 0, 0, 0.3), 0 4px 12px rgba(0, 0, 0, 0.2)'
            : '0 1px 3px rgba(0, 0, 0, 0.08), 0 4px 12px rgba(0, 0, 0, 0.04)',
          transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
          position: 'relative',
          overflow: trendsExpanded ? 'visible' : 'hidden',
          '&:hover': trendsExpanded ? {} : {
            transform: 'translateY(-4px)',
            boxShadow: (theme) => theme.palette.mode === 'dark'
              ? '0 4px 12px rgba(0, 0, 0, 0.4), 0 8px 24px rgba(0, 0, 0, 0.3)'
              : '0 4px 12px rgba(0, 0, 0, 0.1), 0 8px 24px rgba(0, 0, 0, 0.08)',
          }
        }}
        onClick={trendsExpanded ? undefined : handleTrendsExpand}
      >
        <CardContent sx={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          p: trendsExpanded ? 2 : 3.5,
          pt: trendsExpanded ? 2 : 4,
          gap: trendsExpanded ? 2 : 0,
          '&:last-child': { pb: trendsExpanded ? 2 : 3.5 }
        }}>
          {/* Header Section */}
          <ExpandableCardHeader title="Trends" expanded={trendsExpanded} onToggle={handleTrendsExpand} />

          {/* Collapsed View */}
          {!trendsExpanded && (
            <TrendsCollapsedView
              presets={trendsPresets.presets}
              presetsLoading={trendsPresets.presetsLoading}
            />
          )}

          {/* Expanded Content */}
          <Collapse in={trendsExpanded} onEntered={kickPlotlyResize}>
            <TrendsExpandedContent
              testRun={testRun}
              testRunId={testRunId}
              expanded={trendsExpanded}
              trends={trendsData}
              presets={trendsPresets}
              gallery={gallery}
              onAddSeries={handleAddSeries}
              onSaveChanges={handleSaveChanges}
              showToast={showToast}
            />
          </Collapse>
        </CardContent>
      </Card>

      {/* Save Preset Modal */}
      <SaveTrendsPresetModal
        open={trendsPresets.savePresetModalOpen}
        onClose={() => trendsPresets.setSavePresetModalOpen(false)}
        onSave={handleSavePreset}
        loading={trendsPresets.presetsSaving}
        currentTestRunId={testRun?.test_run_id || testRunId}
        currentFilters={{
          // The cascade's first pick, or — once the pickers have been cleared — the first
          // series on the chart, so a chart with series can always be saved.
          selectedDashboard: trendsData.selectedDashboard ?? (first ? {
            id: first.dashboardId, dashboard_label: first.dashboardLabel, dashboard_name: first.dashboardLabel, dashboard_uid: '',
          } : null),
          selectedMetric: trendsData.selectedMetric ?? (first ? {
            id: first.panelId, title: first.panelTitle, type: 'graph', applicationDashboardId: first.dashboardId,
          } : null),
          evaluateType: trendsData.evaluateType,
          source: trendsData.selectedDashboard ? trendsData.selectedSource : (first?.source ?? trendsData.selectedSource),
          timeRange: storedTimeRangeOf(trendsData.timeRange, trendsData.customTimeRange),
        }}
      />
    </Box>
  );
}
