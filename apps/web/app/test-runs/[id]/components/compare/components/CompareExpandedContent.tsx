'use client';

import type { PerfanaEvent } from '@/lib/events';
import React from 'react';
import {
  Box,
  Typography,
  CircularProgress,
  Button,
} from '@mui/material';
import {
  ApplicationDashboard,
  Panel,
  CompareSeries,
  RelatedTestRun,
  MetricComparison,
  GraphData,
} from '../types';
import { DisplayConfig } from '../utils/compare-utils';
import type { SeriesPick } from './CompareSelectionPanel';
import type { PanelOption } from '../utils/metric-options';
import {
  CompareSelectionPanel,
  CompareDiffTable,
} from './index';
import ComparePresetsTable from '../ComparePresetsTable';
import { ComparePreset } from '../ComparePresetsTable';
import { TestRun } from '@/types/test-runs';
import PresetsAccordion from '../../shared/PresetsAccordion';
import { OpenSeriesInCardsButton } from '../../shared/metric-card-links';
import type { ControlGroup } from '@/lib/control-group-baseline';

interface CompareExpandedContentProps {
  // Loading state
  loading: boolean;

  // Presets
  presets: ComparePreset[];
  presetsLoading: boolean;
  currentUserId?: string;
  onApplyPreset: (preset: ComparePreset) => void;
  onDeletePreset: (id: string) => void;
  onSavePresetClick: () => void;

  // Test runs
  relatedTestRuns: RelatedTestRun[];
  /** The run's control group, offered as a baseline. Null when it has none. */
  controlGroup?: ControlGroup | null;
  selectedTestRun: RelatedTestRun | null;
  onTestRunSelect: (testRun: RelatedTestRun | null) => void;

  // Dashboards — the cascade below picks dashboards, panels and series from these
  allDashboards: ApplicationDashboard[];
  dashboardsLoading: boolean;

  /** First picked dashboard/panel, kept for preset saving. */
  selectedDashboard: ApplicationDashboard | null;
  selectedMetric: Panel | null;
  onPrimarySelectionChange: (dashboard: ApplicationDashboard | null, panel: PanelOption | null) => void;

  addedSeries: CompareSeries[];
  onAddSeries: (picks: SeriesPick[]) => void;
  onRemoveSeries: (id: string) => void;
  onClearAllSeries: () => void;

  // Metrics comparison
  metricComparisons: MetricComparison[];
  metricsLoading: boolean;
  seriesSearchText: string;
  onSeriesSearchChange: (text: string) => void;
  displayConfig: DisplayConfig;
  onDisplayConfigChange: (cfg: DisplayConfig) => void;

  // Graph state
  showGraphs: Record<string, boolean>;
  graphData: Record<string, GraphData>;
  graphLoading: Record<string, boolean>;
  onToggleGraph: (row: { dashboardId: string; panelId: number; metricName: string }) => void;

  // Test run context
  testRun: TestRun | null;
  testRunId: string;
  showToast: (message: string) => void;
  events?: PerfanaEvent[];
}

export function CompareExpandedContent({
  loading,
  presets,
  presetsLoading,
  currentUserId,
  onApplyPreset,
  onDeletePreset,
  onSavePresetClick,
  relatedTestRuns,
  controlGroup = null,
  selectedTestRun,
  onTestRunSelect,
  allDashboards,
  dashboardsLoading,
  selectedDashboard,
  selectedMetric,
  onPrimarySelectionChange,
  addedSeries,
  onAddSeries,
  onRemoveSeries,
  onClearAllSeries,
  metricComparisons,
  metricsLoading,
  seriesSearchText,
  onSeriesSearchChange,
  displayConfig,
  onDisplayConfigChange,
  showGraphs,
  graphData,
  graphLoading,
  onToggleGraph,
  testRun,
  testRunId,
  showToast,
  events,
}: CompareExpandedContentProps) {
  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box sx={{ py: 2, display: 'flex', flexDirection: 'column', gap: 3 }}>
      {relatedTestRuns.length > 0 || controlGroup ? (
        <>
          {/* Selection Panel */}
          <CompareSelectionPanel
            relatedTestRuns={relatedTestRuns}
            controlGroup={controlGroup}
            selectedTestRun={selectedTestRun}
            onTestRunSelect={onTestRunSelect}
            allDashboards={allDashboards}
            dashboardsLoading={dashboardsLoading}
            testRun={testRun}
            addedSeries={addedSeries}
            onAddSeries={onAddSeries}
            onRemoveSeries={onRemoveSeries}
            onPrimaryChange={onPrimarySelectionChange}
            showToast={showToast}
          />

          {/* Prompt to add series */}
          {selectedTestRun && addedSeries.length === 0 && (
            <Box sx={{
              p: 3,
              border: '1px dashed',
              borderColor: 'divider',
              borderRadius: 2,
              textAlign: 'center',
            }}>
              <Typography variant="body2" color="text.secondary">
                Pick a dashboard and a panel above, then tick the series you want to compare.
              </Typography>
            </Box>
          )}

          {/* Metrics Comparison Table */}
          {selectedTestRun && addedSeries.length > 0 && (
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <Typography variant="subtitle2" sx={{ flex: 1, fontWeight: 600 }}>
                  Metrics Comparison ({addedSeries.length} series)
                </Typography>
                {/* The only way to drop series the picker is not currently showing: its
                    series column lists the selected panels' series, so a comparison built
                    across five dashboards cannot be emptied from there. */}
                <OpenSeriesInCardsButton from="compare" series={addedSeries} />
                <Button size="small" color="inherit" onClick={onClearAllSeries} sx={{ textTransform: 'none' }}>
                  Clear all
                </Button>
              </Box>

              <CompareDiffTable
                metricComparisons={metricComparisons}
                addedSeries={addedSeries}
                metricsLoading={metricsLoading}
                seriesSearchText={seriesSearchText}
                onSeriesSearchChange={onSeriesSearchChange}
                displayConfig={displayConfig}
                onDisplayConfigChange={onDisplayConfigChange}
                selectedDashboard={selectedDashboard}
                selectedMetric={selectedMetric}
                onSavePresetClick={onSavePresetClick}
                showGraphs={showGraphs}
                graphData={graphData}
                graphLoading={graphLoading}
                onToggleGraph={onToggleGraph}
                testRun={testRun}
                testRunId={testRunId}
                selectedTestRun={selectedTestRun}
                relatedTestRuns={relatedTestRuns}
                showToast={showToast}
                events={events}
              />
            </Box>
          )}

        <PresetsAccordion count={presets.length} loading={presetsLoading}>
          <ComparePresetsTable
            presets={presets}
            loading={presetsLoading}
            currentUserId={currentUserId}
            onSelectPreset={onApplyPreset}
            onDeletePreset={onDeletePreset}
          />
        </PresetsAccordion>
        </>
      ) : (
        <Box sx={{ textAlign: 'center', py: 3 }}>
          <Typography variant="body2" color="text.secondary">
            No related test runs found for comparison
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Test runs must share the same system, environment, and workload to be comparable
          </Typography>
        </Box>
      )}

    </Box>
  );
}

export default CompareExpandedContent;
