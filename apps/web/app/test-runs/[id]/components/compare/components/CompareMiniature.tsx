'use client';

import React, { useCallback, useMemo, useRef } from 'react';
import { Box, useTheme } from '@mui/material';
import { MONO, chartTheme } from '@/lib/charts';
import { PresetType, presetBaselineLabel, type ComparePreset } from '@/lib/compare-presets';
import type { TestRun } from '@/types/test-runs';
import { PresetTile } from '../../shared/preset-gallery/PresetTile';
import type { RelatedTestRun } from '../types';
import { BAND_COLORS, bandOf, type DiffThresholds } from '../utils/compare-bands';
import { fetchComparison, type CompareFetchOptions } from '../utils/compare-fetch';
import { toDiffThresholds } from '../utils/compare-utils';
import { changeLabels, changeText, changesOf, presetView, shortRunId, type Change } from '../utils/preset-view';

/** Rows that fit a tile. With more series the last one says how many are left out. */
const ROWS = 5;

/** One bar per series from a centre line: left is lower than the baseline, right is higher. */
export function ChangeBars({ changes, thresholds }: { changes: Change[]; thresholds: DiffThresholds }) {
  const theme = chartTheme(useTheme().palette.mode === 'dark' ? 'dark' : 'light');
  const shown = changes.length > ROWS ? changes.slice(0, ROWS - 1) : changes;
  const labels = changeLabels(shown);
  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', fontSize: 11, lineHeight: '18px' }}>
      {shown.map((c, i) => {
        const width = Math.min(Math.abs(c.diff), 100) / 2; // 100% fills one side, as in the table
        return (
          <Box
            key={c.key}
            title={[c.name, c.panel, c.dashboard].filter(Boolean).join(' · ')}
            sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 72px 58px', columnGap: 1, alignItems: 'center' }}
          >
            <Box
              sx={{
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: theme.muted, textAlign: 'left',
                // Puts the ellipsis at the start; <bdi> keeps the text itself left to right.
                direction: labels[i]!.keepEnd ? 'rtl' : 'ltr',
              }}
            >
              <bdi>{labels[i]!.text}</bdi>
            </Box>
            <Box aria-hidden="true" sx={{ position: 'relative', height: 8 }}>
              <Box
                data-testid="change-bar"
                sx={{
                  position: 'absolute', top: 0, bottom: 0, borderRadius: '1px',
                  bgcolor: BAND_COLORS[bandOf(Number.isFinite(c.diff) ? c.diff : null, thresholds, c.higherIsBetter)],
                }}
                style={{ left: `${c.diff < 0 ? 50 - width : 50}%`, width: `${width}%` }}
              />
              <Box sx={{ position: 'absolute', left: '50%', top: -5, bottom: -5, width: '1px', bgcolor: theme.divider }} />
            </Box>
            <Box sx={{ fontFamily: MONO, textAlign: 'right', whiteSpace: 'nowrap', color: theme.text }}>{changeText(c.diff)}</Box>
          </Box>
        );
      })}
      {changes.length > shown.length && <Box sx={{ color: theme.muted }}>+{changes.length - shown.length} more</Box>}
    </Box>
  );
}

interface CompareMiniatureProps
  extends Pick<React.ComponentProps<typeof PresetTile>, 'refresh' | 'open' | 'onToggle' | 'onEdit' | 'onDelete'> {
  preset: ComparePreset;
  testRun: TestRun | null;
  testRunId: string;
  baselines: RelatedTestRun[];
  /** Emptied by the owner when `refresh` changes. */
  cache: CompareFetchOptions['cache'];
}

/** A saved comparison drawn small: how much each series changed. */
export function CompareMiniature({ preset, testRun, testRunId, baselines, cache, ...tile }: CompareMiniatureProps) {
  const view = useMemo(() => presetView(preset, baselines), [preset, baselines]);
  const run = useRef(testRun);
  run.current = testRun;
  const load = useCallback(async () => {
    const baseline = baselines.find((b) => b.test_run_id === view.baselineId);
    if (!run.current || !baseline) return { failed: false };
    let failed = false;
    const comparisons = await fetchComparison(run.current, baseline, view.series, { cache, onError: () => { failed = true; } });
    const changes = changesOf(comparisons, view.displayConfig.minAbsolute);
    return {
      body: changes.length > 0 && <ChangeBars changes={changes} thresholds={toDiffThresholds(view.displayConfig)} />,
      failed,
    };
  }, [view, baselines, cache]);

  const saved = preset.baseline_test_run_id;
  return (
    <PresetTile
      {...tile}
      name={preset.name}
      description={preset.description}
      createdAt={preset.created_at}
      byAgent={preset.author_kind === 'agent'}
      detail={[
        saved && `vs ${shortRunId(presetBaselineLabel(saved), testRun?.test_run_id ?? testRunId)}`,
        preset.preset_type === PresetType.SPECIFIC && 'locked',
      ].filter(Boolean).join(' · ')}
      colorSlots={view.series.map(() => undefined)}
      load={load}
      emptyText={
        view.series.length === 0 ? 'No series saved'
          : view.baselineId ? 'No data for this run'
            : saved ? 'Its baseline is not available' : 'No baseline saved'
      }
      testId="compare-preset-miniature"
      noun="comparison"
    />
  );
}
