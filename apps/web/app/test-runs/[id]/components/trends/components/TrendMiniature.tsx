'use client';

import React, { useCallback, useMemo, useRef } from 'react';
import { PresetType, type TrendsPreset } from '@/lib/trends-presets';
import type { TestRun } from '@/types/test-runs';
import { PresetTile } from '../../shared/preset-gallery/PresetTile';
import { miniaturePaths } from '../../shared/preset-gallery/miniature';
import { chartTypeOfTrend, presetView, runPoints } from '../utils/preset-view';
import { fetchTrendsStatistics, type TrendsFetchOptions } from '../utils/trends-fetch';
import type { TimeRange } from '../types';

interface TrendMiniatureProps
  extends Pick<React.ComponentProps<typeof PresetTile>, 'refresh' | 'open' | 'onToggle' | 'onEdit' | 'onDelete'> {
  preset: TrendsPreset;
  testRun: TestRun | null;
  testRunId: string;
  range: TimeRange;
  /** Emptied by the owner when `refresh` changes. */
  cache: TrendsFetchOptions['cache'];
}

/** A saved trend drawn small, over the card's time range. */
export function TrendMiniature({ preset, testRun, testRunId, range, cache, ...tile }: TrendMiniatureProps) {
  const view = useMemo(() => presetView(preset), [preset]);
  const run = useRef(testRun);
  run.current = testRun;
  const load = useCallback(async () => {
    let failed = false;
    const rows = await fetchTrendsStatistics(
      run.current, testRunId, view.series.filter((s) => !s.hidden), view.evaluateType, range,
      { cache, onError: () => { failed = true; } },
    );
    const type = chartTypeOfTrend(view.series);
    // Bars start at zero, in the full chart too.
    return { paths: miniaturePaths(view.series, runPoints(rows), type, type === 'bars'), failed };
  }, [view, testRunId, range, cache]);

  return (
    <PresetTile
      {...tile}
      name={preset.name}
      description={preset.description}
      createdAt={preset.created_at}
      byAgent={preset.author_kind === 'agent'}
      detail={`${view.evaluateType}${preset.preset_type === PresetType.SPECIFIC ? ' · This run only' : ''}`}
      colorSlots={view.series.map((s) => s.colorSlot)}
      load={load}
      emptyText={view.series.length > 0 ? 'No data in this time range' : 'No series saved'}
      testId="trend-preset-miniature"
    />
  );
}
