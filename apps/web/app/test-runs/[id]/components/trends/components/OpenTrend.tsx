'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Box, Divider } from '@mui/material';
import type { TestRun } from '@/types/test-runs';
import { EVALUATE_TYPE_OPTIONS, type MetricStatistic, type TimeRange } from '../types';
import { TREND_CHART_TYPES, chartTypeOfTrend, withChartType, type OpenTrendState } from '../utils/preset-view';
import { fetchTrendsStatistics, keepDrawn, type TrendsFetchOptions } from '../utils/trends-fetch';
import { useOpenSeriesTargets } from '../../shared/metric-card-links';
import { LoadFailedAlert, OpenChartActions, OpenChartMenu, OpenChartMenuItem } from '../../shared/preset-gallery/OpenChartControls';
import { TrendGraph } from './TrendGraph';

interface OpenTrendProps {
  trend: OpenTrendState;
  /** The preset's name, which is what its miniature is called. */
  name: string;
  testRun: TestRun | null;
  testRunId: string;
  expanded: boolean;
  range: TimeRange;
  cache: TrendsFetchOptions['cache'];
  /** Changes when there is new data to read. */
  refresh: number;
  showToast: (message: string) => void;
  onChange: (next: Partial<OpenTrendState>) => void;
  onEdit: () => void;
  onClose: () => void;
  /** Omitted for someone else's preset. */
  onDelete?: () => void;
  /** False when it is the only trend open, which has the whole width already. */
  resizable: boolean;
}

/** One opened preset, to read rather than to build: Edit swaps the editor in. */
export function OpenTrend({
  trend, name, testRun, testRunId, expanded, range, cache, refresh, showToast, onChange, onEdit, onClose, onDelete, resizable,
}: OpenTrendProps) {
  const [data, setData] = useState<MetricStatistic[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const targets = useOpenSeriesTargets('trends', trend.series);

  // Read by the fetch, which must not run again for a new identity: the run changes on every
  // realtime update, and hiding a series makes a new list of the same series.
  const latest = useRef({ testRun, series: trend.series });
  latest.current = { testRun, series: trend.series };
  const seriesKey = trend.series.map((s) => s.id).join('|');
  const lastRefresh = useRef(refresh);

  useEffect(() => {
    let stale = false;
    let bad = false;
    // New data for the same chart lands in place; anything else shows that it is loading.
    const silent = lastRefresh.current !== refresh;
    lastRefresh.current = refresh;
    if (!silent) setLoading(true);
    const { testRun: run, series } = latest.current;
    void fetchTrendsStatistics(run, testRunId, series, trend.evaluateType, range, {
      cache,
      onError: () => { bad = true; },
    }).then((rows) => {
      if (stale) return;
      setData((drawn) => (bad && silent ? keepDrawn(drawn, rows) : rows));
      setFailed(bad);
      setLoading(false);
    });
    return () => { stale = true; };
  }, [testRunId, seriesKey, trend.evaluateType, range, cache, refresh, attempt]);

  return (
    <Box data-testid="open-trend">
      <TrendGraph
        title={`${name} (${trend.evaluateType})`}
        showToast={showToast}
        addedSeries={trend.series}
        metricsData={data}
        metricsLoading={loading}
        expanded={expanded}
        halfWidth={resizable && !trend.wide}
        currentRunId={testRun?.test_run_id ?? testRunId}
        onToggleSeriesVisibility={(id) =>
          onChange({ series: trend.series.map((s) => (s.id === id ? { ...s, hidden: !s.hidden } : s)) })}
        actions={
          <OpenChartActions
            wide={trend.wide}
            onResize={resizable ? () => onChange({ wide: !trend.wide }) : undefined}
            onEdit={onEdit}
          />
        }
        trailing={
          <OpenChartMenu name={name} onClose={onClose}>
            {TREND_CHART_TYPES.map((t) => (
              <OpenChartMenuItem
                key={t.value}
                radio
                checked={chartTypeOfTrend(trend.series) === t.value}
                title={t.title}
                onClick={() => onChange({ series: withChartType(trend.series, t.value) })}
              >
                {t.label}
              </OpenChartMenuItem>
            ))}
            <Divider />
            {EVALUATE_TYPE_OPTIONS.map((o) => (
              <OpenChartMenuItem
                key={o.value}
                radio
                checked={trend.evaluateType === o.value}
                title={o.description}
                onClick={() => onChange({ evaluateType: o.value })}
              >
                {o.label}
              </OpenChartMenuItem>
            ))}
            <Divider />
            {targets.map((t) => (
              <OpenChartMenuItem key={t.card} onClick={t.open}>{t.label}</OpenChartMenuItem>
            ))}
            {onDelete && <OpenChartMenuItem danger onClick={onDelete}>Delete preset</OpenChartMenuItem>}
          </OpenChartMenu>
        }
      />
      {failed && !loading && <LoadFailedAlert onRetry={() => setAttempt((n) => n + 1)} />}
    </Box>
  );
}
