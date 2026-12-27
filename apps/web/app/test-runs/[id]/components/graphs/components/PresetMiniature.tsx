'use client';

import React, { useCallback, useMemo } from 'react';
import type { GraphPreset } from '@/lib/graph-presets';
import { PresetTile } from '../../shared/preset-gallery/PresetTile';
import { miniaturePaths } from '../../shared/preset-gallery/miniature';
import { presetView } from '../utils/preset-view';
import { fetchSeriesBatch, type SeriesFetchOptions } from '../utils/series-fetch';

/** Enough for the shape of a line on a tile about 250px wide. */
const POINTS_PER_SERIES = 100;

interface PresetMiniatureProps
  extends Pick<React.ComponentProps<typeof PresetTile>, 'refresh' | 'open' | 'onToggle' | 'onEdit' | 'onDelete'> {
  preset: GraphPreset;
  runId: string;
  /** Emptied by the owner when `refresh` changes. */
  cache: NonNullable<SeriesFetchOptions['cache']>;
}

/** A saved graph drawn small on this run's data. */
export function PresetMiniature({ preset, runId, cache, ...tile }: PresetMiniatureProps) {
  const view = useMemo(() => presetView(preset), [preset]);
  const load = useCallback(async () => {
    let failed = false;
    const points = await fetchSeriesBatch(runId, view.series.filter((s) => !s.hidden), null, {
      pointsPerSeries: POINTS_PER_SERIES,
      cache,
      onPanelError: () => { failed = true; },
    });
    return { paths: miniaturePaths(view.series, new Map(points), view.chartType), failed };
  }, [view, runId, cache]);

  return (
    <PresetTile
      {...tile}
      name={preset.name}
      description={preset.description}
      createdAt={preset.createdAt}
      byAgent={preset.authorKind === 'agent'}
      detail={preset.isGlobal ? undefined : 'This run only'}
      colorSlots={view.series.map((s) => s.colorSlot)}
      load={load}
      emptyText="No data for this run"
      testId="graph-preset-miniature"
    />
  );
}
