'use client';

import React, { useState } from 'react';
import type { MetricStatistic } from '../types';
import { useTrendsPlot } from '../hooks/useTrendsPlot';
import { TrendsChart, type TrendsChartProps } from './TrendsChart';

type PlotProps = 'plotData' | 'plotLayout' | 'plotConfig' | 'rows' | 'runIds' | 'traceIndexOf' | 'runMeta' | 'lanesNote' | 'cursorIndex' | 'onCursorChange';

interface TrendGraphProps extends Omit<TrendsChartProps, PlotProps> {
  metricsData: MetricStatistic[];
  expanded: boolean;
  /** The run this page is showing. */
  currentRunId: string;
  /** Beside another trend, where half as many date labels fit. */
  halfWidth?: boolean;
}

/** One trend. It owns the cursor, so hovering redraws this chart and not the whole card. */
export function TrendGraph({ metricsData, expanded, currentRunId, halfWidth, ...chart }: TrendGraphProps) {
  const [cursorIndex, setCursorIndex] = useState<number | null>(null);
  const plot = useTrendsPlot({
    metricsData,
    trendsExpanded: expanded,
    addedSeries: chart.addedSeries,
    cursorIndex,
    currentRunId,
    maxTicks: halfWidth ? 6 : 12,
  });
  return <TrendsChart {...chart} {...plot} cursorIndex={cursorIndex} onCursorChange={setCursorIndex} />;
}
