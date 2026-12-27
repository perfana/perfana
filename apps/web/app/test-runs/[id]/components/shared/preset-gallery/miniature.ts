import { runMean, unitFactor, unitFamily } from '@/lib/charts';
import type { GraphChartType } from '@/lib/graph-presets';

/** The miniature's drawing area. Stretched to the tile, so strokes must not scale with it. */
export const MINI = { width: 1000, height: 100 };

export interface MiniPath {
  d: string;
  /** Index in the preset's series list, for the colour. */
  index: number;
  /** `bars` is filled; the others are strokes, and a dot or a run mean's `bar` needs a wider one. */
  kind: 'line' | 'dot' | 'bar' | 'bars';
  /** The outline to shade under an area's line. */
  area?: string;
}

/** Bars on one tile, all series together. More than this and they are thinner than a pixel or two. */
const MAX_BARS = 120;

/**
 * One path per visible series with data. Every unit family is scaled to its own range, so a
 * percentage is not flattened by a byte count beside it. The range starts at zero unless
 * `fromZero` is false, matching the full chart it stands for. Bars need the zero.
 */
export function miniaturePaths(
  series: ReadonlyArray<{ id: string; hidden?: boolean; yAxisFormat?: string }>,
  points: Map<string, Array<{ time: string; value: number }>>,
  chartType: GraphChartType,
  fromZero = true,
): MiniPath[] {
  const drawn = series.flatMap((s, index) => {
    if (s.hidden) return [];
    const factor = unitFactor(s.yAxisFormat);
    const data = (points.get(s.id) ?? [])
      .map((p) => ({ t: Date.parse(p.time), value: p.value * factor }))
      .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.value))
      .sort((a, b) => a.t - b.t);
    if (data.length === 0) return [];
    const mean = chartType === 'summary' ? runMean(data) : null;
    return [{ index, family: unitFamily(s.yAxisFormat), data, mean }];
  });
  if (drawn.length === 0) return [];

  let from = Infinity;
  let to = -Infinity;
  const extent = new Map<string, { min: number; max: number }>();
  for (const s of drawn) {
    from = Math.min(from, s.data[0]!.t);
    to = Math.max(to, s.data[s.data.length - 1]!.t);
    const e = extent.get(s.family) ?? (fromZero ? { min: 0, max: 0 } : { min: Infinity, max: -Infinity });
    for (const v of s.mean === null ? s.data.map((p) => p.value) : [s.mean]) {
      e.min = Math.min(e.min, v);
      e.max = Math.max(e.max, v);
    }
    extent.set(s.family, e);
  }

  const round = (n: number) => Math.round(n * 10) / 10;
  const x = (t: number) => round(to === from ? MINI.width / 2 : ((t - from) / (to - from)) * MINI.width);
  const times = chartType === 'bars' ? new Set(drawn.flatMap((s) => s.data.map((p) => p.t))).size : 0;
  const slots = Math.min(times, Math.max(1, Math.floor(MAX_BARS / drawn.length)));
  const barWidth = Math.min(40, (MINI.width * 0.8) / (slots * drawn.length));
  return drawn.map(({ index, family, data, mean }, i): MiniPath => {
    const { min, max } = extent.get(family)!;
    // A constant drawn on its own range has none: put it in the middle, as the full chart does.
    const y = (v: number) =>
      round(!fromZero && max === min ? MINI.height / 2 : MINI.height - ((v - min) / (max - min || 1)) * MINI.height);
    if (mean !== null) {
      return { index, kind: 'bar', d: `M${round(((i + 0.5) / drawn.length) * MINI.width)} ${y(0)}V${y(mean)}` };
    }
    if (chartType === 'bars') {
      // The tallest of the samples that share a slot, or a peak disappears.
      const tallest = new Map<number, number>();
      for (const p of data) {
        const slot = to === from ? 0 : Math.round(((p.t - from) / (to - from)) * (slots - 1));
        const held = tallest.get(slot);
        if (held === undefined || Math.abs(p.value) > Math.abs(held)) tallest.set(slot, p.value);
      }
      const left = (slot: number) => ((slot + 0.5) / slots) * MINI.width + (i - drawn.length / 2) * barWidth;
      return {
        index,
        kind: 'bars',
        d: [...tallest].map(([slot, v]) => `M${round(left(slot))} ${y(0)}V${y(v)}h${round(barWidth)}V${y(0)}Z`).join(''),
      };
    }
    // A zero-length segment with a round cap is a dot; one point alone has no line to draw.
    if (chartType === 'points' || data.length === 1) {
      return { index, kind: 'dot', d: data.map((p) => `M${x(p.t)} ${y(p.value)}h0.01`).join('') };
    }
    const [first, ...rest] = data;
    const step = (p: { t: number; value: number }) =>
      chartType === 'step' ? `H${x(p.t)}V${y(p.value)}` : `L${x(p.t)} ${y(p.value)}`;
    const d = `M${x(first!.t)} ${y(first!.value)}${rest.map(step).join('')}`;
    if (chartType !== 'area') return { index, kind: 'line', d };
    return { index, kind: 'line', d, area: `${d}V${y(0)}H${x(first!.t)}Z` };
  });
}
