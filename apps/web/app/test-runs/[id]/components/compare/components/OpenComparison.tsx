'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Box, Divider, Typography, useTheme } from '@mui/material';
import { AnalystChartCard } from '@/components/charts';
import type { PerfanaEvent } from '@/lib/events';
import type { TestRun } from '@/types/test-runs';
import { BaselineTestRunSelect } from '../../shared/BaselineTestRunSelect';
import { useOpenSeriesTargets } from '../../shared/metric-card-links';
import { LoadFailedAlert, OpenChartActions, OpenChartMenu, OpenChartMenuItem } from '../../shared/preset-gallery/OpenChartControls';
import type { GraphData, MetricComparison, RelatedTestRun } from '../types';
import type { ControlGroup } from '@/lib/control-group-baseline';
import { useCompareGraphs } from '../hooks/useCompareHandlers';
import { fetchComparison, type CompareFetchOptions } from '../utils/compare-fetch';
import { baselineDisplayName } from '../utils/compare-utils';
import type { OpenComparisonState } from '../utils/preset-view';
import { CompareDiffTable } from './CompareDiffTable';

interface OpenComparisonProps {
  comparison: OpenComparisonState;
  name: string;
  /** Its baseline belongs to the preset, so it is not offered for a change here. */
  locked: boolean;
  testRun: TestRun | null;
  testRunId: string;
  baselines: RelatedTestRun[];
  relatedTestRuns: RelatedTestRun[];
  controlGroup: ControlGroup | null;
  /** Dynatrace host labels by dashboard label. */
  hostLabels: Map<string, string[] | undefined>;
  cache: CompareFetchOptions['cache'];
  /** Changes when there is new data to read. */
  refresh: number;
  events?: PerfanaEvent[];
  showToast: (message: string) => void;
  onChange: (next: Partial<OpenComparisonState>) => void;
  onEdit: () => void;
  onClose: () => void;
  /** Omitted for someone else's preset. */
  onDelete?: () => void;
  /** False when it is the only comparison open, which has the whole width already. */
  resizable: boolean;
}

/** One opened preset, to read rather than to build: Edit swaps the editor in. */
export function OpenComparison({
  comparison, name, locked, baselines, relatedTestRuns, controlGroup, onChange, onEdit, onClose, onDelete, resizable, ...rest
}: OpenComparisonProps) {
  const mode = useTheme().palette.mode === 'dark' ? 'dark' : 'light';
  const targets = useOpenSeriesTargets('compare', comparison.series);
  const baseline = baselines.find((b) => b.test_run_id === comparison.baselineId) ?? null;

  return (
    <Box data-testid="open-comparison">
      <AnalystChartCard
        title={name}
        subtitle={baseline ? `vs ${baselineDisplayName(baseline)}` : undefined}
        mode={mode}
        actions={
          <>
            <OpenChartActions
              wide={comparison.wide}
              onResize={resizable ? () => onChange({ wide: !comparison.wide }) : undefined}
              onEdit={onEdit}
              editTitle="Change the series and the baseline of this comparison"
            />
            <OpenChartMenu name={name} onClose={onClose}>
              {targets.map((t) => (
                <OpenChartMenuItem key={t.card} onClick={t.open}>{t.label}</OpenChartMenuItem>
              ))}
              {onDelete && targets.length > 0 && <Divider />}
              {onDelete && <OpenChartMenuItem danger onClick={onDelete}>Delete preset</OpenChartMenuItem>}
            </OpenChartMenu>
          </>
        }
      >
        <Box sx={{ px: 1, pt: 1, pb: 1.5, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {!(locked && baseline) && (
            <BaselineTestRunSelect
              relatedTestRuns={relatedTestRuns}
              controlGroup={controlGroup}
              value={baseline}
              onChange={(next) => onChange({ baselineId: next?.test_run_id ?? null })}
              label="Compare with"
              size="small"
              helperText={null}
              showCaption={false}
              disableClearable={baseline !== null}
            />
          )}
          {baseline ? (
            // A new baseline starts over: its rows and graphs must not mix with the last one's.
            <Comparison
              key={baseline.test_run_id}
              {...rest}
              comparison={comparison}
              baseline={baseline}
              relatedTestRuns={relatedTestRuns}
              onChange={onChange}
            />
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 3 }}>
              This preset has no baseline that this run can be compared with. Choose one above.
            </Typography>
          )}
        </Box>
      </AnalystChartCard>
    </Box>
  );
}

function Comparison({
  comparison, baseline, hostLabels, testRun, testRunId, relatedTestRuns, cache, refresh, events, showToast, onChange,
}: Pick<OpenComparisonProps, 'comparison' | 'hostLabels' | 'testRun' | 'testRunId' | 'relatedTestRuns' | 'cache' | 'refresh' | 'events' | 'showToast' | 'onChange'> & {
  baseline: RelatedTestRun;
}) {
  const [rows, setRows] = useState<MetricComparison[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showGraphs, setShowGraphs] = useState<Record<string, boolean>>({});
  const [graphData, setGraphData] = useState<Record<string, GraphData>>({});
  const [graphLoading, setGraphLoading] = useState<Record<string, boolean>>({});
  const { toggleGraph } = useCompareGraphs({
    testRun, testRunId, showToast, selectedTestRun: baseline, showGraphs, setShowGraphs, setGraphData, setGraphLoading,
  });

  // The run and the baseline get a new identity on every realtime update; `refresh` says when to read.
  const latest = useRef({ testRun, baseline });
  latest.current = { testRun, baseline };
  const { series } = comparison;
  useEffect(() => {
    const { testRun: run, baseline: against } = latest.current;
    if (!run) return undefined;
    let stale = false;
    let bad = false;
    void fetchComparison(run, against, series, { cache, onError: () => { bad = true; } }).then((next) => {
      if (stale) return;
      // A refresh that could not read everything leaves the rows as they are.
      setRows((drawn) => (bad && drawn.length > 0 ? drawn : next));
      setFailed(bad);
      setLoading(false);
    });
    return () => { stale = true; };
  }, [series, cache, refresh, attempt]);

  return (
    <Box>
      {failed && <LoadFailedAlert noun="comparison" onRetry={() => { setRows([]); setLoading(true); setAttempt((n) => n + 1); }} />}
      {!(failed && rows.length === 0) && (
        <CompareDiffTable
          brief
          metricComparisons={rows}
          addedSeries={series.map((s) => ({ ...s, hostLabels: hostLabels.get(s.dashboardLabel) }))}
          metricsLoading={loading}
          seriesSearchText={comparison.searchText}
          onSeriesSearchChange={(searchText) => onChange({ searchText })}
          displayConfig={comparison.displayConfig}
          onDisplayConfigChange={(displayConfig) => onChange({ displayConfig })}
          selectedDashboard={null}
          selectedMetric={null}
          showGraphs={showGraphs}
          graphData={graphData}
          graphLoading={graphLoading}
          onToggleGraph={toggleGraph}
          testRun={testRun}
          testRunId={testRunId}
          selectedTestRun={baseline}
          relatedTestRuns={relatedTestRuns}
          showToast={showToast}
          events={events}
        />
      )}
    </Box>
  );
}
