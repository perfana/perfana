'use client';

import type { PerfanaEvent } from '@/lib/events';
import React from 'react';
import { Box, Typography, Chip, Collapse, CircularProgress, IconButton, ToggleButton, ToggleButtonGroup, Button } from '@mui/material';
import { ExpandMore, ExpandLess, ArrowUpward, ArrowDownward, UnfoldMore } from '@mui/icons-material';
import {
  MetricComparison,
  RelatedTestRun,
  Panel,
  ApplicationDashboard,
  GraphData,
  CompareSeries,
} from '../types/compare.types';
import {
  DisplayConfig,
  toDiffThresholds,
  getMetricColumns,
  METRIC_COLUMN_LABELS,
  graphKeyOf,
  formatCompareNumber,
  baselineDisplayName,
  isControlGroupOption,
} from '../utils/compare-utils';
import { controlGroupRunCount } from '@/lib/control-group-baseline';
import {
  bandOf,
  worstBand,
  gatedDiffPercent,
  absoluteDelta,
  BAND_COLORS,
  Band,
  DiffThresholds,
} from '../utils/compare-bands';
import ComparisonPlot from './ComparisonPlot';
import { unitLabel } from '@/lib/units';
import { isUrlPanel } from '@/lib/url-perf-panels';
import { ClippedUrl } from '@/components/ui/clipped-url';
import { TestRun } from '@/types/test-runs';
import { ALL_AGGREGATED_OPTION } from '@/lib/aggregated-perf-series';
import HostLabelChips from '@/components/HostLabelChips';
import type { GraphChartType } from '@/lib/graph-presets';

interface MetricRow {
  metricName: string;
  dashboardId: string;
  panelId: number;
  yAxesFormat?: string;
  isAggregated: boolean;
  url?: string;
  /** The panel's direction preference; see MetricComparison.higherIsBetter. */
  higherIsBetter?: boolean | null;
  byColumn: Record<string, MetricComparison>;
}

interface MetricsComparisonTableProps {
  /** Leaves out the explanation and the baseline's name, which an open preset shows in its header. */
  brief?: boolean;
  metricComparisons: MetricComparison[];
  selectedTestRun: RelatedTestRun;
  testRunId: string;
  displayConfig: DisplayConfig;
  onDisplayConfigChange: (cfg: DisplayConfig) => void;
  seriesSearchText: string;
  seriesSearchRegex: boolean;
  selectedMetric: Panel | null;
  selectedDashboard: ApplicationDashboard | null;
  showGraphs: Record<string, boolean>;
  graphData: Record<string, GraphData>;
  graphLoading: Record<string, boolean>;
  onToggleGraph: (row: { dashboardId: string; panelId: number; metricName: string }) => void;
  testRun: TestRun | null;
  relatedTestRuns: RelatedTestRun[];
  showToast: (message: string) => void;
  events?: PerfanaEvent[];
  addedSeries: CompareSeries[];
}

const fmt = (v: number | null | undefined, unit?: string): string =>
  v == null ? '—' : formatCompareNumber(v, unit);

/**
 * The change chip. `amount` is what it prints: the % change, or the absolute change in the
 * panel's units, per the Δ toggle. The colour is always the % change's band, because the
 * thresholds are percentages, so switching the toggle never recolours a cell.
 */
function DeltaChip({ diff, amount, mode, thresholds, higherIsBetter }: {
  diff: number | null; amount: number | null; mode: SortMode; thresholds: DiffThresholds; higherIsBetter?: boolean | null;
}) {
  if (amount == null || amount === 0) {
    return (
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', px: 1, py: 0.25,
        borderRadius: '999px', bgcolor: 'action.hover', color: 'text.secondary',
        fontSize: '0.72rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>—</Box>
    );
  }
  const band = bandOf(diff, thresholds, higherIsBetter);
  const color = BAND_COLORS[band];
  const arrow = amount > 0 ? '▲' : '▼';
  const shown = mode === 'absolute' ? formatCompareNumber(amount) : `${amount.toFixed(1)}%`;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.25,
      borderRadius: '999px', bgcolor: `${color}22`, color, fontSize: '0.72rem', fontWeight: 700,
      fontVariantNumeric: 'tabular-nums' }}>
      {arrow} {amount > 0 ? '+' : ''}{shown}
    </Box>
  );
}

function MagnitudeBar({ diff, band }: { diff: number | null; band: Band }) {
  let left = 50, width = 0;
  if (diff != null) {
    const mag = Math.min(Math.abs(diff), 100) / 2; // 100% fills half the track
    if (diff >= 0) { left = 50; width = mag; } else { width = mag; left = 50 - mag; }
  }
  return (
    <Box sx={{ position: 'relative', width: 110, height: 4, borderRadius: 2, bgcolor: 'action.disabledBackground' }}>
      <Box sx={{ position: 'absolute', left: '50%', top: -2, width: '1px', height: 8, bgcolor: 'divider' }} />
      <Box sx={{ position: 'absolute', top: 0, height: '100%', borderRadius: 2,
        left: `${left}%`, width: `${width}%`, bgcolor: BAND_COLORS[band] }} />
    </Box>
  );
}

type SortDir = 'asc' | 'desc';
type SortMode = 'percentage' | 'absolute';

function SortIndicator({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <UnfoldMore sx={{ fontSize: 13, opacity: 0.35 }} />;
  return dir === 'asc'
    ? <ArrowUpward sx={{ fontSize: 13 }} />
    : <ArrowDownward sx={{ fontSize: 13 }} />;
}

/**
 * Build a metric-name filter. Empty search → null (no filtering). Regex mode
 * compiles a case-insensitive RegExp; an invalid pattern matches nothing so the
 * table clears (the search field surfaces the "invalid" state separately).
 */
export function buildNameMatcher(rawSearch: string, regex: boolean): ((n: string) => boolean) | null {
  const q = rawSearch.trim();
  if (!q) return null;
  if (regex) {
    try { const re = new RegExp(q, 'i'); return (n) => re.test(n); }
    catch { return () => false; }
  }
  const lower = q.toLowerCase();
  return (n) => n.toLowerCase().includes(lower);
}

/** Signed sort value for a row's column, or NaN when the cell is missing. */
export function sortValueOf(c: MetricComparison | undefined, mode: SortMode, minAbsolute: number): number {
  if (!c) return NaN;
  if (mode === 'absolute') {
    if (c.current_value == null || c.selected_value == null) return NaN;
    return c.current_value - c.selected_value;
  }
  const d = gatedDiffPercent(c.current_value, c.selected_value, c.percentage_difference, minAbsolute, c.yAxesFormat);
  return d == null ? NaN : d;
}

function Cell({ c, thresholds, mode }: { c: MetricComparison | undefined; thresholds: DiffThresholds; mode: SortMode }) {
  if (!c) return <Box sx={{ px: 1, py: 1.5, textAlign: 'right', color: 'text.secondary' }}>—</Box>;
  const d = gatedDiffPercent(c.current_value, c.selected_value, c.percentage_difference, thresholds.minAbsolute, c.yAxesFormat);
  const band = bandOf(d, thresholds, c.higherIsBetter);
  // A gated percentage (under minAbsolute) is "no change" in both modes, so its absolute
  // change reads as none too rather than as a small real number.
  const amount = d === 0 ? 0
    : mode === 'absolute' ? absoluteDelta(c.current_value, c.selected_value, c.yAxesFormat)
    : d;
  return (
    <Box sx={{ px: 1, py: 1.5, display: 'flex', flexDirection: 'column', gap: 0.75, alignItems: 'flex-end' }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
        <Typography component="span" sx={{ fontSize: '0.9rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
          {fmt(c.current_value, c.yAxesFormat)}
        </Typography>
        <Typography component="span" sx={{ fontSize: '0.72rem', fontWeight: 600, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
          vs {fmt(c.selected_value, c.yAxesFormat)}
        </Typography>
      </Box>
      <DeltaChip diff={d} amount={amount} mode={mode} thresholds={thresholds} higherIsBetter={c.higherIsBetter} />
      <MagnitudeBar diff={d} band={band} />
    </Box>
  );
}

export default function MetricsComparisonTable({
  brief = false,
  metricComparisons,
  selectedTestRun,
  displayConfig,
  onDisplayConfigChange,
  seriesSearchText,
  seriesSearchRegex,
  selectedMetric,
  showGraphs,
  graphData,
  graphLoading,
  onToggleGraph,
  testRun,
  relatedTestRuns,
  showToast,
  events,
  addedSeries,
}: MetricsComparisonTableProps) {
  // The comparison rows carry only the dashboard label, so take the host's labels
  // off the series that produced them.
  const hostLabelsByDashboard = React.useMemo(
    () =>
      new Map(
        addedSeries
          .filter((s) => s.hostLabels && s.hostLabels.length > 0)
          .map((s) => [s.dashboardLabel, s.hostLabels as string[]]),
      ),
    [addedSeries],
  );

  const againstControlGroup = isControlGroupOption(selectedTestRun);
  const controlGroupRuns = selectedTestRun.control_group ? controlGroupRunCount(selectedTestRun.control_group) : 0;

  const thresholds = toDiffThresholds(displayConfig);
  const columns = getMetricColumns(displayConfig);
  const gridTemplateColumns = `minmax(160px, 2fr) ${columns.map(() => 'minmax(130px, 1fr)').join(' ')} 44px`;
  // Narrower than its columns (half the card, a small window) the table scrolls rather than clips.
  const minWidth = 160 + columns.length * 130 + 44 + 5;

  // Row sorting (view-only). sortKey is 'metric' or an evaluate_type column; null = insertion order.
  const [sortKey, setSortKey] = React.useState<string | null>(null);
  const [sortDir, setSortDir] = React.useState<SortDir>('desc');
  const [sortMode, setSortMode] = React.useState<SortMode>('percentage');
  // One events switch for every row's graph, kept here so collapsing a row does not reset it.
  const [showEvents, setShowEvents] = React.useState(true);
  const toggleEvents = React.useCallback(() => setShowEvents((on) => !on), []);
  // The chart type lives in the display config, so a saved compare preset keeps it. One choice
  // for every row's graph.
  const chartType: GraphChartType = displayConfig.chartType ?? 'line';
  const setChartType = React.useCallback(
    (next: GraphChartType) => onDisplayConfigChange({ ...displayConfig, chartType: next }),
    [displayConfig, onDisplayConfigChange],
  );

  // Band filter driven by the status chips, the card's overall bar and each panel's header.
  // Empty = show all. Keys are the three chip bands: a neutral row is counted and filtered as
  // "within range" (`statusKey`), so the counts and the filter can never disagree about it.
  const [bandFilter, setBandFilter] = React.useState<Set<Band>>(new Set());
  const toggleBand = (b: Band) =>
    setBandFilter(prev => {
      const next = new Set(prev);
      if (next.has(b)) next.delete(b); else next.add(b);
      return next;
    });
  const statusKey = (b: Band): Exclude<Band, 'neutral'> => (b === 'bad' || b === 'warn' ? b : 'good');

  const bandChip = (band: Band, count: number, label: string) => {
    const active = bandFilter.has(band);
    const dimmed = bandFilter.size > 0 && !active;
    return (
      <Chip size="small" label={`${count} ${label}`} onClick={() => toggleBand(band)}
        variant={active ? 'filled' : 'outlined'}
        aria-pressed={active}
        sx={{
          cursor: 'pointer', fontWeight: 700, color: BAND_COLORS[band],
          bgcolor: active ? `${BAND_COLORS[band]}33` : `${BAND_COLORS[band]}22`,
          borderColor: active ? BAND_COLORS[band] : 'transparent',
          opacity: dimmed ? 0.45 : 1,
          '&:hover': { bgcolor: `${BAND_COLORS[band]}3a` },
        }} />
    );
  };

  const onHeaderClick = (key: string) => {
    if (sortKey === key) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(key); setSortDir('desc'); }
  };

  const sortRows = (rows: MetricRow[]): MetricRow[] => {
    if (!sortKey) return rows;
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sortKey === 'metric') return a.metricName.localeCompare(b.metricName) * mult;
      const av = sortValueOf(a.byColumn[sortKey], sortMode, thresholds.minAbsolute ?? 0);
      const bv = sortValueOf(b.byColumn[sortKey], sortMode, thresholds.minAbsolute ?? 0);
      const aNaN = isNaN(av), bNaN = isNaN(bv);
      if (aNaN && bNaN) return 0;
      if (aNaN) return 1;   // missing cells always sort to the end
      if (bNaN) return -1;
      return (av - bv) * mult;
    });
  };

  // Build rows, grouped dashboard -> panel -> metric.
  // Row filter: substring (case-insensitive) or, when seriesSearchRegex is on,
  // a case-insensitive regex. An invalid regex matches nothing.
  const matchName = buildNameMatcher(seriesSearchText, seriesSearchRegex);
  const dashboards = new Map<string, Map<string, MetricRow[]>>();
  const rowsByMetric = new Map<string, MetricRow>();

  for (const c of metricComparisons) {
    if (matchName && !matchName(c.metric_name)) continue;
    const dashboardId = c.dashboardId ?? 'unknown';
    const panelId = c.panelId ?? 0;
    const rowKey = graphKeyOf(dashboardId, panelId, c.metric_name);
    let row = rowsByMetric.get(rowKey);
    if (!row) {
      row = {
        metricName: c.metric_name,
        dashboardId,
        panelId,
        yAxesFormat: c.yAxesFormat,
        isAggregated: c.metric_name.startsWith(`${ALL_AGGREGATED_OPTION} — `),
        url: c.url,
        higherIsBetter: c.higherIsBetter,
        byColumn: {},
      };
      rowsByMetric.set(rowKey, row);
      const dashLabel = c.dashboard_label ?? 'Metrics';
      const panelLabel = c.panel_title ?? '';
      if (!dashboards.has(dashLabel)) dashboards.set(dashLabel, new Map());
      const panels = dashboards.get(dashLabel)!;
      if (!panels.has(panelLabel)) panels.set(panelLabel, []);
      panels.get(panelLabel)!.push(row);
    }
    row.byColumn[c.evaluate_type] = c;
  }

  const rowDiffs = (row: MetricRow): (number | null)[] =>
    columns.map((col) => {
      const c = row.byColumn[col];
      return c ? gatedDiffPercent(c.current_value, c.selected_value, c.percentage_difference, thresholds.minAbsolute, c.yAxesFormat) : null;
    });

  // The overall status chips count every panel's rows, leaving out the "All aggregated" roll-up
  // exactly as the panel headers do, so the bar's totals are the panel totals added up.
  const overall = { bad: 0, warn: 0, good: 0 };
  let overallDirectionKnown = false;
  dashboards.forEach(panels => panels.forEach(rows => {
    if (rows.some(r => r.higherIsBetter != null)) overallDirectionKnown = true;
    rows.forEach(row => {
      if (row.isAggregated) return;
      overall[statusKey(worstBand(rowDiffs(row), thresholds, row.higherIsBetter))]++;
    });
  }));

  const legendDot = (color: string, label: string) => (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
      <Box component="span" sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: color }} /> {label}
    </Box>
  );

  return (
    <Box>
      {/* Legend */}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2.5, mb: 3,
        color: 'text.secondary', fontSize: '0.78rem' }}>
        {!brief && <span>Each cell: <strong>current</strong> · vs {againstControlGroup ? 'control group' : 'baseline'} · Δ as % or absolute (the Δ by toggle). Bar shows the % size of the change; its colour judges it by the metric&apos;s direction (higher or lower is better, from its compare config), or by size alone when it has none.</span>}
        {legendDot(BAND_COLORS.good, `≤ ${displayConfig.warningThreshold}%`)}
        {legendDot(BAND_COLORS.warn, `${displayConfig.warningThreshold}–${displayConfig.regressionThreshold}%`)}
        {legendDot(BAND_COLORS.bad, `> ${displayConfig.regressionThreshold}%`)}
        {displayConfig.minAbsolute > 0 && <span>changes &lt; {displayConfig.minAbsolute} treated as none</span>}
        <Box component="span" sx={{ ml: 'auto', display: 'inline-flex', alignItems: 'center', gap: 1 }}>
          <span style={{ color: 'inherit' }}>Δ by</span>
          <ToggleButtonGroup size="small" exclusive value={sortMode}
            onChange={(_e, v: SortMode | null) => v && setSortMode(v)} aria-label="Delta magnitude mode"
            sx={{ '& .MuiToggleButton-root': { py: 0, px: 0.75, fontSize: '0.65rem', minHeight: 20, textTransform: 'none' } }}>
            <ToggleButton value="absolute" aria-label="Show absolute difference">Abs</ToggleButton>
            <ToggleButton value="percentage" aria-label="Show percentage difference">%</ToggleButton>
          </ToggleButtonGroup>
        </Box>
        {!brief && (
          <Box component="span" sx={{ color: 'text.disabled' }}>
            baseline: {baselineDisplayName(selectedTestRun)}
          </Box>
        )}
      </Box>

      {/* Overall status filter: the panel headers' chips, counted over the whole card. Selecting
          one shows only the panels that have such a row, and only those rows inside them. */}
      <Box role="group" aria-label="Filter by status"
        sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 2.5 }}>
        <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em',
          color: 'text.secondary', mr: 0.5 }}>Status</Typography>
        {bandChip('bad', overall.bad, overallDirectionKnown ? 'regressions' : 'large changes')}
        {bandChip('warn', overall.warn, overallDirectionKnown ? 'warnings' : 'notable changes')}
        {bandChip('good', overall.good, 'within range')}
        {bandFilter.size > 0 && (
          <Button size="small" onClick={() => setBandFilter(new Set())} sx={{ textTransform: 'none', fontWeight: 700 }}>
            Clear
          </Button>
        )}
      </Box>

      <Box sx={{ overflowX: 'auto' }}>
      <Box sx={{ minWidth }}>
      {Array.from(dashboards.entries())
        .filter(([, panels]) => !bandFilter.size ||
          Array.from(panels.values()).some(rows =>
            rows.some(row => bandFilter.has(statusKey(worstBand(rowDiffs(row), thresholds, row.higherIsBetter))))))
        .map(([dashLabel, panels]) => (
        <Box key={dashLabel} sx={{ mb: 4 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5, pl: 1.5,
            borderLeft: '4px solid', borderColor: 'primary.main' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {dashLabel}
            </Typography>
            <HostLabelChips labels={hostLabelsByDashboard.get(dashLabel)} />
          </Box>

          {Array.from(panels.entries()).map(([panelLabel, rows]) => {
            const bandByRow = new Map(rows.map(row => [row, statusKey(worstBand(rowDiffs(row), thresholds, row.higherIsBetter))]));
            // The aggregate row summarises the transactions beside it, so counting it
            // alongside them double-counts: "3 regressions" could mean two transactions
            // plus their own roll-up. It is excluded from the tallies, but NOT from the
            // status filter: under "Regressions" only the roll-up's own regression stays.
            // With no known direction a large move is not a regression, only a large move.
            const directionKnown = rows.some(r => r.higherIsBetter != null);
            let reg = 0, warn = 0, ok = 0;
            bandByRow.forEach((b, row) => {
              if (row.isAggregated) return;
              if (b === 'bad') reg++; else if (b === 'warn') warn++; else ok++;
            });
            const visibleRows = bandFilter.size
              ? rows.filter(row => bandFilter.has(bandByRow.get(row)!))
              : rows;
            // Hide panels with nothing matching the active filter.
            if (bandFilter.size && visibleRows.length === 0) return null;

            // The unit is a property of the panel, not of the value, so it is printed once
            // here instead of on every cell. Only when the panel's rows agree on exactly one
            // known unit: if they disagree, or the code is unknown/unitless, showing one
            // label would imply the other rows share it. `unitLabel` returns '' for a code
            // that is not in the units table rather than echoing it.
            // NOT filtered: an unlabelled row is a row this unit is not true of, so it has to
            // count against the "they all share one" test the same way a different unit does.
            // Filtering it out would print one row's unit over rows that never had it — and
            // would disagree with sharedUnitLabel in comparisons-renderer.ts, so the report and
            // the card it was previewed from would label the same panel differently.
            const panelUnits = new Set(rows.map(r => unitLabel(r.yAxesFormat)));
            const panelUnit = panelUnits.size === 1 ? [...panelUnits][0] : '';

            return (
              <Box key={panelLabel} sx={{ mb: 2.5, border: '1px solid', borderColor: 'divider',
                borderRadius: 1, overflow: 'hidden' }}>
                {/* Panel header */}
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  gap: 1, px: 2, py: 1.25, bgcolor: 'action.hover', borderBottom: '1px solid', borderColor: 'divider' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{panelLabel || 'Metrics'}</Typography>
                    {panelUnit && (
                      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', px: 0.75, py: 0.125,
                        borderRadius: '999px', bgcolor: 'action.hover', color: 'text.secondary',
                        fontSize: '0.7rem', fontWeight: 700, flexShrink: 0 }}>{panelUnit}</Box>
                    )}
                  </Box>
                  <Box sx={{ display: 'flex', gap: 0.75 }}>
                    {reg > 0 && bandChip('bad', reg, directionKnown ? 'regressions' : 'large changes')}
                    {warn > 0 && bandChip('warn', warn, directionKnown ? 'warnings' : 'notable changes')}
                    {ok > 0 && bandChip('good', ok, 'within range')}
                  </Box>
                </Box>

                {/* Column header */}
                <Box sx={{ display: 'grid', gridTemplateColumns, alignItems: 'center',
                  borderBottom: '2px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
                  <Box role="button" tabIndex={0} onClick={() => onHeaderClick('metric')}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onHeaderClick('metric'); } }}
                    sx={{ px: 2, py: 1, display: 'flex', alignItems: 'center', gap: 0.5, cursor: 'pointer', userSelect: 'none',
                      '&:hover': { bgcolor: 'action.hover' } }}>
                    <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'text.secondary' }}>Metric</Typography>
                    <SortIndicator active={sortKey === 'metric'} dir={sortDir} />
                  </Box>
                  {columns.map((col) => (
                    <Box key={col} role="button" tabIndex={0} onClick={() => onHeaderClick(col)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onHeaderClick(col); } }}
                      sx={{ px: 1, py: 1, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 0.5,
                        cursor: 'pointer', userSelect: 'none', '&:hover': { bgcolor: 'action.hover' } }}>
                      <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'text.secondary' }}>
                        {METRIC_COLUMN_LABELS[col] ?? col.toUpperCase()}
                      </Typography>
                      <SortIndicator active={sortKey === col} dir={sortDir} />
                    </Box>
                  ))}
                  <Box />
                </Box>

                {/* Metric rows */}
                {sortRows(visibleRows).map((row) => {
                  const band = worstBand(rowDiffs(row), thresholds, row.higherIsBetter);
                  const gKey = graphKeyOf(row.dashboardId, row.panelId, row.metricName);
                  const open = !!showGraphs[gKey];
                  const loading = !!graphLoading[gKey];
                  return (
                    <Box key={gKey}>
                      <Box sx={{ display: 'grid', gridTemplateColumns, alignItems: 'stretch',
                        borderBottom: '1px solid', borderColor: 'divider',
                        borderLeft: '3px solid', borderLeftColor: BAND_COLORS[band] }}>
                        <Box sx={{ px: 2, py: 1.5, display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
                            <Typography variant="body2" sx={{ fontWeight: 500, wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                              {row.metricName}
                            </Typography>
                            {/* Since it started filling all four columns with the same
                                band border and delta chips as the transactions inside
                                it, it reads as their peer. */}
                            {row.isAggregated && (
                              <Chip label="aggregate" size="small" variant="outlined"
                                sx={{ height: 18, fontSize: '0.65rem', flexShrink: 0 }} />
                            )}
                          </Box>
                          {row.url && (
                            <Box sx={{ mt: 0.25 }}>
                              <ClippedUrl url={row.url} sx={{ fontSize: '0.75rem' }} />
                            </Box>
                          )}
                        </Box>
                        {columns.map((col) => (
                          <Cell key={col} c={row.byColumn[col]} thresholds={thresholds} mode={sortMode} />
                        ))}
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {/* URL/perf-test panels are aggregate-only (no ds_metrics time-series), so no graph. */}
                          {!row.isAggregated && !isUrlPanel(row.panelId) && (
                            <IconButton size="small" onClick={() => onToggleGraph(row)} disabled={loading}
                              aria-label={open ? 'Hide graph' : 'Show graph'}>
                              {loading ? <CircularProgress size={16} /> : open ? <ExpandLess fontSize="small" /> : <ExpandMore fontSize="small" />}
                            </IconButton>
                          )}
                        </Box>
                      </Box>
                      <Collapse in={open} unmountOnExit>
                        <Box sx={{ p: 2, bgcolor: 'action.hover', borderBottom: '1px solid', borderColor: 'divider' }}>
                          <ComparisonPlot
                            metricName={row.metricName}
                            graphData={graphData[gKey]}
                            graphLoading={loading}
                            selectedMetric={selectedMetric}
                            // The row's OWN unit. `selectedMetric` is the cascade's first
                            // pick, which is the wrong panel whenever several are compared.
                            panelUnit={row.yAxesFormat}
                            testRun={testRun}
                            relatedTestRuns={relatedTestRuns}
                            showToast={showToast}
                            events={events}
                            showEvents={showEvents}
                            onToggleEvents={toggleEvents}
                            chartType={chartType}
                            onChartTypeChange={setChartType}
                            // The group's pooled mean is the `avg` cell's baseline; it is
                            // the only level a pooled distribution can draw as a line.
                            controlGroup={againstControlGroup
                              ? { mean: row.byColumn.avg?.selected_value ?? null, runCount: controlGroupRuns }
                              : undefined}
                          />
                        </Box>
                      </Collapse>
                    </Box>
                  );
                })}
              </Box>
            );
          })}
        </Box>
      ))}
      </Box>
      </Box>
    </Box>
  );
}
