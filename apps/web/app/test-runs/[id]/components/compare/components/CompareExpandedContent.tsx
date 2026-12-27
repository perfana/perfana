'use client';

import React, { useMemo, useRef, useState } from 'react';
import { Box, Button, CircularProgress, Typography, useTheme } from '@mui/material';
import { BookmarkBorder, SaveOutlined } from '@mui/icons-material';
import { AnalystChartCard, PillButton } from '@/components/charts';
import { chartTheme } from '@/lib/charts';
import { PresetType, type ComparePreset } from '@/lib/compare-presets';
import type { PerfanaEvent } from '@/lib/events';
import type { TestRun } from '@/types/test-runs';
import { OpenSeriesInCardsButton } from '../../shared/metric-card-links';
import { PresetGallery } from '../../shared/preset-gallery/PresetGallery';
import type { PresetGalleryState } from '../../shared/preset-gallery/usePresetGallery';
import { useTestRunChange } from '../../../hooks/useTestRunChange';
import type { useCompareData, useCompareHandlers, useComparePresets } from '../hooks';
import { baselineDisplayName } from '../utils/compare-utils';
import type { CompareView } from '../utils/preset-view';
import { CompareDiffTable } from './CompareDiffTable';
import { CompareMiniature } from './CompareMiniature';
import { CompareSelectionPanel } from './CompareSelectionPanel';
import { OpenComparison } from './OpenComparison';

interface CompareExpandedContentProps {
  testRun: TestRun | null;
  testRunId: string;
  compare: ReturnType<typeof useCompareData>;
  handlers: ReturnType<typeof useCompareHandlers>;
  presets: ReturnType<typeof useComparePresets>;
  gallery: PresetGalleryState<ComparePreset, CompareView>;
  onSaveChanges: () => void;
  showToast: (message: string) => void;
  events?: PerfanaEvent[];
}

const button = { flexShrink: 0, textTransform: 'none', fontSize: 11 } as const;

/** The expanded Compare card: what the shared gallery draws for a compare preset. */
export function CompareExpandedContent({
  testRun, testRunId, compare, handlers, presets, gallery, onSaveChanges, showToast, events,
}: CompareExpandedContentProps) {
  const mode = useTheme().palette.mode === 'dark' ? 'dark' : 'light';
  // Presets that share a panel read it once, and opening a miniature shows what it already read.
  const cache = useRef(new Map<string, Promise<unknown>>()).current;
  const [refresh, setRefresh] = useState(0);
  useTestRunChange(testRun, () => {
    cache.clear();
    setRefresh((n) => n + 1);
  });

  const { relatedTestRuns, controlGroup, baselineOptions, selectedTestRun, addedSeries } = compare;
  const dashboards = compare.getAllDashboardsMerged();
  // Presets never store a Dynatrace host's labels.
  const hostLabels = useMemo(
    () => new Map(compare.dynatraceDashboards.map((d) => [d.dashboardLabel, d.hostLabels])),
    [compare.dynatraceDashboards],
  );

  // A preset's baseline is looked up among the options, so nothing is drawn before they are in.
  if (compare.loading || (testRun && !compare.baselineOptionsLoaded)) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
        <CircularProgress />
      </Box>
    );
  }
  if (baselineOptions.length === 0) {
    return (
      <Box sx={{ textAlign: 'center', py: 3 }}>
        <Typography variant="body2" color="text.secondary">
          No related test runs found for comparison
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Test runs must share the same system, environment, and workload to be comparable
        </Typography>
      </Box>
    );
  }

  return (
    <PresetGallery
      gallery={gallery}
      presets={presets.presets}
      loading={presets.presetsLoading}
      isOwn={(preset) => !!presets.currentUserId && preset.created_by === presets.currentUserId}
      onDelete={presets.deletePreset}
      onSaveChanges={onSaveChanges}
      editorTestId="compare-editor"
      toolbar={({ onCloseAll }) => onCloseAll && (
        <Box role="toolbar" aria-label="All open comparisons" sx={{ display: 'flex', justifyContent: 'flex-end' }}>
          <PillButton theme={chartTheme(mode)} onClick={onCloseAll} standalone>close all</PillButton>
        </Box>
      )}
      renderOpen={(open, preset, actions) => (
        <OpenComparison
          {...actions}
          comparison={open}
          name={preset.name}
          locked={preset.preset_type === PresetType.SPECIFIC}
          testRun={testRun}
          testRunId={testRunId}
          baselines={baselineOptions}
          relatedTestRuns={relatedTestRuns}
          controlGroup={controlGroup}
          hostLabels={hostLabels}
          cache={cache}
          refresh={refresh}
          events={events}
          showToast={showToast}
          onChange={(next) => gallery.change(open.id, next)}
        />
      )}
      renderTile={(preset, actions) => (
        <CompareMiniature
          {...actions}
          preset={preset}
          testRun={testRun}
          testRunId={testRunId}
          baselines={baselineOptions}
          cache={cache}
          refresh={refresh}
        />
      )}
      renderEditor={({ editing, onClose, onSaveChanges: onSave }) => (
        <AnalystChartCard
          title={editing?.name ?? 'New comparison'}
          subtitle={selectedTestRun ? `vs ${baselineDisplayName(selectedTestRun)}` : undefined}
          mode={mode}
          actions={
            <>
              {addedSeries.length > 0 && (
                <>
                  <OpenSeriesInCardsButton from="compare" series={addedSeries} />
                  {/* The picker lists only the selected panels' series, so it cannot empty a
                      comparison that spans several dashboards. */}
                  <Button size="small" color="inherit" onClick={handlers.handleClearAllSeries} sx={button}>Clear all</Button>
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
              {onClose && <Button size="small" onClick={onClose} sx={button}>Done</Button>}
            </>
          }
        >
          <Box sx={{ px: 1, pt: 1, pb: 1.5, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <CompareSelectionPanel
              relatedTestRuns={relatedTestRuns}
              controlGroup={controlGroup}
              selectedTestRun={selectedTestRun}
              onTestRunSelect={compare.setSelectedTestRun}
              allDashboards={dashboards}
              dashboardsLoading={compare.dashboardsLoading || compare.dynatraceDashboardsLoading}
              testRun={testRun}
              addedSeries={addedSeries}
              onAddSeries={handlers.handleAddSeries}
              onRemoveSeries={handlers.handleRemoveSeries}
              onPrimaryChange={(dashboard, panel) => {
                // A preset stores one dashboard/panel; the cascade's first pick is it.
                compare.setSelectedDashboard(dashboard);
                compare.setSelectedMetric(panel);
                if (panel) compare.setSelectedSource(panel.source);
              }}
              showToast={showToast}
            />
            {selectedTestRun && addedSeries.length > 0 ? (
              <CompareDiffTable
                metricComparisons={compare.metricComparisons}
                addedSeries={addedSeries}
                metricsLoading={compare.metricsLoading}
                seriesSearchText={compare.seriesSearchText}
                onSeriesSearchChange={compare.setSeriesSearchText}
                displayConfig={compare.displayConfig}
                onDisplayConfigChange={compare.setDisplayConfig}
                selectedDashboard={compare.selectedDashboard}
                selectedMetric={compare.selectedMetric}
                showGraphs={compare.showGraphs}
                graphData={compare.graphData}
                graphLoading={compare.graphLoading}
                onToggleGraph={handlers.toggleGraph}
                testRun={testRun}
                testRunId={testRunId}
                selectedTestRun={selectedTestRun}
                relatedTestRuns={relatedTestRuns}
                showToast={showToast}
                events={events}
              />
            ) : (
              <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 2 }}>
                {selectedTestRun
                  ? 'Pick a dashboard and a panel above, then tick the series you want to compare.'
                  : 'Select the test run to compare with above.'}
              </Typography>
            )}
          </Box>
        </AnalystChartCard>
      )}
    />
  );
}
