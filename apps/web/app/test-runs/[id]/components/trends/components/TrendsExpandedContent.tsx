'use client';

import React, { useMemo, useRef, useState } from 'react';
import { Button, MenuItem, TextField } from '@mui/material';
import { BookmarkBorder, SaveOutlined } from '@mui/icons-material';
import { SeriesCascadePanel } from '@/components/charts';
import type { TrendsPreset } from '@/lib/trends-presets';
import type { TestRun } from '@/types/test-runs';
import { EVALUATE_TYPE_OPTIONS } from '../types';
import type { useTrendsData, useTrendsPresets } from '../hooks';
import { resolveTimeRange } from '../utils';
import { withChartType, type TrendView } from '../utils/preset-view';
import type { SeriesPick } from '../../shared/metric-options';
import { PresetGallery } from '../../shared/preset-gallery/PresetGallery';
import type { PresetGalleryState } from '../../shared/preset-gallery/usePresetGallery';
import { useTestRunChange } from '../../../hooks/useTestRunChange';
import { TrendsToolbar } from './TrendsToolbar';
import { TrendGraph } from './TrendGraph';
import { TrendMiniature } from './TrendMiniature';
import { OpenTrend } from './OpenTrend';

interface TrendsExpandedContentProps {
  testRun: TestRun | null;
  testRunId: string;
  expanded: boolean;
  trends: ReturnType<typeof useTrendsData>;
  presets: ReturnType<typeof useTrendsPresets>;
  gallery: PresetGalleryState<TrendsPreset, TrendView>;
  onAddSeries: (picks: SeriesPick[]) => void;
  onSaveChanges: () => void;
  showToast: (message: string) => void;
}

const button = { flexShrink: 0, textTransform: 'none', fontSize: 11 } as const;

/** The expanded Trends card: what the shared gallery draws for a trends preset. */
export function TrendsExpandedContent({
  testRun, testRunId, expanded, trends, presets, gallery, onAddSeries, onSaveChanges, showToast,
}: TrendsExpandedContentProps) {
  // Presets that share a panel read it once, and opening a miniature draws what it already read.
  const cache = useRef(new Map<string, Promise<unknown>>()).current;
  const [refresh, setRefresh] = useState(0);
  useTestRunChange(testRun, () => {
    cache.clear();
    setRefresh((n) => n + 1);
  });

  const { timeRange, customTimeRange, rangeAnchor } = trends;
  // One window for every chart. A live run's ends at now, so it moves only when there is new data.
  const range = useMemo(
    () => resolveTimeRange(timeRange, customTimeRange, rangeAnchor()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timeRange, customTimeRange, rangeAnchor, refresh],
  );

  return (
    <PresetGallery
      gallery={gallery}
      presets={presets.presets}
      loading={presets.presetsLoading}
      isOwn={(preset) => !!presets.currentUserId && preset.created_by === presets.currentUserId}
      onDelete={presets.deletePreset}
      onSaveChanges={onSaveChanges}
      editorTestId="trend-editor"
      // Always there: the miniatures follow the time range too.
      toolbar={({ onCloseAll }) => (
        <TrendsToolbar
          timeRange={timeRange}
          onTimeRangeChange={trends.handleTimeRangeChange}
          customTimeRange={customTimeRange}
          onCustomTimeRangeChange={trends.handleCustomTimeRangeChange}
          rangeEnd={testRun?.end_time ? rangeAnchor() : null}
          onCloseAll={onCloseAll}
        />
      )}
      renderOpen={(trend, preset, actions) => (
        <OpenTrend
          {...actions}
          trend={trend}
          name={preset.name}
          testRun={testRun}
          testRunId={testRunId}
          expanded={expanded}
          range={range}
          cache={cache}
          refresh={refresh}
          showToast={showToast}
          onChange={(next) => gallery.change(trend.id, next)}
        />
      )}
      renderTile={(preset, actions) => (
        <TrendMiniature
          {...actions}
          preset={preset}
          testRun={testRun}
          testRunId={testRunId}
          range={range}
          cache={cache}
          refresh={refresh}
        />
      )}
      renderEditor={({ editing, onClose, onSaveChanges: onSave }) => (
        <TrendGraph
          // A trends preset has no title of its own: its name is the title.
          title={`${editing?.name ?? 'Trends'} (${trends.evaluateType})`}
          showToast={showToast}
          addedSeries={trends.addedSeries}
          metricsData={trends.metricsData}
          metricsLoading={trends.metricsLoading}
          expanded={expanded}
          currentRunId={testRun?.test_run_id ?? testRunId}
          onRemoveSeries={trends.handleRemoveSeries}
          onClearAllSeries={trends.handleClearAllSeries}
          onUpdateSeriesUnit={trends.handleUpdateSeriesUnit}
          onToggleSeriesVisibility={trends.handleToggleSeriesVisibility}
          onChartTypeChange={(type) => trends.setAddedSeries((prev) => withChartType(prev, type))}
          actions={trends.addedSeries.length > 0 && (
            <>
              <TextField
                select
                size="small"
                value={trends.evaluateType}
                onChange={(e) => trends.handleEvaluateTypeChange(e.target.value)}
                SelectProps={{ SelectDisplayProps: { 'aria-label': 'Aggregation' } }}
                sx={{ '& .MuiSelect-select': { py: 0.375, fontSize: 11 } }}
              >
                {EVALUATE_TYPE_OPTIONS.map((o) => (
                  <MenuItem key={o.value} value={o.value} title={o.description} dense>{o.label}</MenuItem>
                ))}
              </TextField>
              {onSave && (
                <Button
                  size="small"
                  startIcon={<SaveOutlined sx={{ fontSize: 14 }} />}
                  onClick={onSave}
                  disabled={!gallery.dirty || presets.presetsSaving}
                  title={editing ? `Save over the preset "${editing.name}"` : undefined}
                  sx={button}
                >
                  Save changes
                </Button>
              )}
              <Button
                size="small"
                startIcon={<BookmarkBorder sx={{ fontSize: 14 }} />}
                onClick={() => presets.setSavePresetModalOpen(true)}
                sx={button}
              >
                Save as preset
              </Button>
            </>
          )}
          trailing={onClose && <Button size="small" onClick={onClose} sx={button}>Done</Button>}
          cascade={(close) => (
            <SeriesCascadePanel
              card="trends"
              showToast={showToast}
              allDashboards={trends.getAllDashboardsMerged()}
              dashboardsLoading={trends.dashboardsLoading || trends.dynatraceDashboardsLoading}
              testRun={testRun}
              addedSeries={trends.addedSeries}
              onAddSeries={onAddSeries}
              onPrimaryChange={trends.handlePrimaryChange}
              // Every percentile panel is its own trend here, and the URL panels have
              // no per-run statistics to trend.
              panelListOptions={{ collapseRtPanels: false, includeUrlPanels: false }}
              onCancel={close}
            />
          )}
        />
      )}
    />
  );
}
