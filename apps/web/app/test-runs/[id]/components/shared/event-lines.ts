import type { PerfanaEvent } from '@/lib/events';
import { eventShapes, type ChartTheme } from '@/lib/charts';

// Manual events: orange dotted lines
const EVENT_LINE_COLOR = 'rgba(255, 152, 0, 0.7)';
const EVENT_LINE_WIDTH = 1.5;

// Alerts: red solid lines
const ALERT_LINE_COLOR = 'rgba(244, 67, 54, 0.8)';
const ALERT_LINE_WIDTH = 1.5;

function isAlert(event: PerfanaEvent): boolean {
  return !!event.source && event.source !== 'manual';
}

function formatTimestamp(ts: string): string {
  return new Date(ts).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function buildHoverText(event: PerfanaEvent): string {
  const alert = isAlert(event);
  const lines = [`<b>${alert ? '\u26a0 ' : ''}${event.title}</b>`];
  if (alert && event.source) {
    lines.push(`Source: ${event.source}`);
  }
  lines.push(formatTimestamp(event.timestamp));
  if (event.description) {
    lines.push(`<i>${event.description}</i>`);
  }
  if (event.tags?.length) {
    lines.push(event.tags.join(', '));
  }
  return lines.join('<br>');
}

export function getLineStyle(event: PerfanaEvent) {
  if (isAlert(event)) {
    return { color: ALERT_LINE_COLOR, width: ALERT_LINE_WIDTH, dash: 'solid' as const };
  }
  return { color: EVENT_LINE_COLOR, width: EVENT_LINE_WIDTH, dash: 'dot' as const };
}

function getAnnotationStyle(event: PerfanaEvent) {
  if (isAlert(event)) {
    return {
      font: { size: 10, color: '#b71c1c' },
      bgcolor: 'rgba(255, 235, 238, 0.9)',
      hoverlabel: {
        bgcolor: '#ffebee',
        bordercolor: '#f44336',
        font: { size: 12, color: '#333', family: 'Roboto, sans-serif' },
      },
    };
  }
  return {
    font: { size: 10, color: '#e65100' },
    bgcolor: 'rgba(255, 243, 224, 0.85)',
    hoverlabel: {
      bgcolor: '#fff3e0',
      bordercolor: '#ff9800',
      font: { size: 12, color: '#333', family: 'Roboto, sans-serif' },
    },
  };
}

export function createEventShapes(events: PerfanaEvent[]) {
  return events.map((event) => {
    const ts = new Date(event.timestamp);
    return {
      type: 'line' as const,
      xref: 'x' as const,
      yref: 'paper' as const,
      x0: ts,
      x1: ts,
      y0: 0,
      y1: 1,
      line: getLineStyle(event),
    };
  });
}

export function createEventAnnotations(events: PerfanaEvent[]) {
  return events.map((event) => {
    const style = getAnnotationStyle(event);
    return {
      x: new Date(event.timestamp),
      y: 1,
      xref: 'x' as const,
      yref: 'paper' as const,
      text: event.title,
      hovertext: buildHoverText(event),
      showarrow: false,
      font: style.font,
      textangle: -30,
      xanchor: 'left',
      yanchor: 'bottom',
      bgcolor: style.bgcolor,
      borderpad: 2,
      hoverlabel: style.hoverlabel,
    };
  });
}

/**
 * A Plotly layout as far as this module cares: an open bag of properties, with
 * the two arrays event lines append to called out so they can be spread.
 */
export interface EventLayout extends Record<string, unknown> {
  shapes?: unknown[];
  annotations?: unknown[];
}

export function mergeEventShapesIntoLayout(
  layout: EventLayout,
  events: PerfanaEvent[],
): EventLayout {
  if (!events || events.length === 0) return layout;

  return {
    ...layout,
    shapes: [...(layout.shapes || []), ...createEventShapes(events)],
    annotations: [...(layout.annotations || []), ...createEventAnnotations(events)],
  };
}

const MAX_INSIDE_LABEL = 40;

/**
 * Event lines for a short time-axis chart with its legend on top: the labels sit inside the plot,
 * unrotated, so they cannot run into the legend. Labels turn left past the middle so none is cut
 * off at the right edge, and step down three rows so neighbours stay readable.
 */
export function mergeEventsInsidePlot(
  layout: EventLayout,
  events: PerfanaEvent[] | undefined,
  [fromMs, toMs]: [number, number],
): EventLayout {
  const inRange = (events ?? [])
    .filter((e) => Date.parse(e.timestamp) >= fromMs && Date.parse(e.timestamp) <= toMs)
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const merged = mergeEventShapesIntoLayout({ ...layout, annotations: [] }, inRange);
  const labels = (merged.annotations ?? []) as ReturnType<typeof createEventAnnotations>;
  return {
    ...merged,
    annotations: [
      ...(layout.annotations ?? []),
      ...labels.map((label, i) => ({
        ...label,
        text: label.text.length > MAX_INSIDE_LABEL ? `${label.text.slice(0, MAX_INSIDE_LABEL - 1)}…` : label.text,
        textangle: 0,
        xanchor: label.x.getTime() > (fromMs + toMs) / 2 ? 'right' : 'left',
        yanchor: 'top',
        yshift: -(i % 3) * 18,
      })),
    ],
  };
}

/** The events API returns events up to two minutes before and after the run. */
const EVENT_SLACK_MS = 120_000;

/** Event lines for a chart of time buckets that has no fixed x range: the Performance Analysis graphs. */
export function mergeEventsOverBuckets(
  layout: EventLayout,
  events: PerfanaEvent[] | undefined,
  buckets: Array<{ time_bucket: string }>,
  aggregationSeconds: number,
): EventLayout {
  if (!events?.length || buckets.length === 0) return layout;
  let from = Infinity;
  let to = -Infinity;
  for (const { time_bucket } of buckets) {
    const ms = Date.parse(time_bucket);
    if (ms < from) from = ms;
    if (ms > to) to = ms;
  }
  return mergeEventsInsidePlot(layout, events, [
    from - EVENT_SLACK_MS,
    to + aggregationSeconds * 1000 + EVENT_SLACK_MS,
  ]);
}

/**
 * For index-based x-axis charts (e.g. GraphsChart), find the closest index
 * for each event timestamp using binary search on sorted timestamps.
 */
function findClosestIndex(eventMs: number, sortedMs: number[]): number | null {
  if (sortedMs.length === 0) return null;
  if (eventMs <= sortedMs[0]) return 0;
  if (eventMs >= sortedMs[sortedMs.length - 1]) return sortedMs.length - 1;

  let lo = 0;
  let hi = sortedMs.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (sortedMs[mid] <= eventMs) lo = mid;
    else hi = mid;
  }
  // Return whichever is closer; interpolate between lo and hi
  const range = sortedMs[hi] - sortedMs[lo];
  if (range === 0) return lo;
  return lo + (eventMs - sortedMs[lo]) / range;
}

/**
 * Merge event annotations into an index-based chart layout.
 * sortedTimestamps: the chart's sorted timestamp strings from buildTimestampMapping.
 *
 * Pass `theme` to draw them in the Analyst style — a hairline in `muted` with a mono
 * label haloed in the plot background — instead of the orange-and-cream callout boxes.
 * Without it the original styling is kept, which is what the time-axis charts
 * (`mergeEventsInsidePlot`, `mergeEventsOverBuckets`) still render.
 */
export function mergeEventShapesIntoIndexedLayout(
  layout: EventLayout,
  events: PerfanaEvent[],
  sortedTimestamps: string[],
  theme?: ChartTheme,
): EventLayout {
  if (!events || events.length === 0 || sortedTimestamps.length === 0) return layout;

  const sortedMs = sortedTimestamps.map(ts => new Date(ts).getTime());

  if (theme) {
    const placed: Array<{ event: PerfanaEvent; x: number }> = [];
    for (const event of events) {
      const idx = findClosestIndex(new Date(event.timestamp).getTime(), sortedMs);
      if (idx !== null) placed.push({ event, x: idx });
    }
    const styled = eventShapes(placed, theme);
    return {
      ...layout,
      shapes: [...(layout.shapes || []), ...styled.shapes],
      annotations: [...(layout.annotations || []), ...styled.annotations],
    };
  }

  const shapes: Record<string, unknown>[] = [];
  const annotations: Record<string, unknown>[] = [];

  for (const event of events) {
    const eventMs = new Date(event.timestamp).getTime();
    const idx = findClosestIndex(eventMs, sortedMs);
    if (idx === null) continue;

    const lineStyle = getLineStyle(event);
    const annStyle = getAnnotationStyle(event);

    shapes.push({
      type: 'line',
      xref: 'x',
      yref: 'paper',
      x0: idx,
      x1: idx,
      y0: 0,
      y1: 1,
      line: lineStyle,
    });

    annotations.push({
      x: idx,
      y: 1,
      xref: 'x',
      yref: 'paper',
      text: event.title,
      hovertext: buildHoverText(event),
      showarrow: false,
      font: annStyle.font,
      textangle: -30,
      xanchor: 'left',
      yanchor: 'bottom',
      bgcolor: annStyle.bgcolor,
      borderpad: 2,
      hoverlabel: annStyle.hoverlabel,
    });
  }

  return {
    ...layout,
    shapes: [...(layout.shapes || []), ...shapes],
    annotations: [...(layout.annotations || []), ...annotations],
  };
}

/**
 * The bucket a graph marker is drawn on (design R14): the index whose timestamp is nearest
 * `iso`, or null when `iso` lies outside the plotted buckets, so a pin is hidden rather than
 * pinned to the edge of a chart that does not reach its moment. Same binary search as events,
 * rounded, because a marker snaps to a bucket where an event line may sit between two.
 */
export function nearestBucketIndex(iso: string, sortedTimestamps: string[]): number | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || sortedTimestamps.length === 0) return null;
  const sortedMs = sortedTimestamps.map((ts) => Date.parse(ts));
  if (ms < sortedMs[0]! || ms > sortedMs[sortedMs.length - 1]!) return null;
  const idx = findClosestIndex(ms, sortedMs);
  return idx === null ? null : Math.round(idx);
}
