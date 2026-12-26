'use client';

import React from 'react';
import type { PerfanaEvent } from '@/lib/events';
import type { TestRun } from '@/types/test-runs';
import { getLineStyle } from '../../shared/event-lines';
import RunSummaryChart, { type ChartMarker } from './RunSummaryChart';

const MAX_LABEL = 60;

/** One marker per event. The highlighted one is thick, named and on top; the others fade. */
export function eventMarkers(events: PerfanaEvent[], startMs: number, highlightedId: string | null): ChartMarker[] {
  const highlighted = events.find((e) => e.id === highlightedId);
  const ordered = highlighted ? [...events.filter((e) => e !== highlighted), highlighted] : events;
  return ordered.map((event) => {
    const { color, width, dash } = getLineStyle(event);
    const isHighlighted = event === highlighted;
    return {
      key: event.id,
      offsetSeconds: (new Date(event.timestamp).getTime() - startMs) / 1000,
      stroke: color,
      strokeWidth: isHighlighted ? 4 : width,
      strokeDasharray: dash === 'dot' ? '4 3' : undefined,
      strokeOpacity: highlighted && !isHighlighted ? 0.3 : 1,
      label: isHighlighted
        ? event.title.length > MAX_LABEL ? `${event.title.slice(0, MAX_LABEL - 1)}…` : event.title
        : undefined,
    };
  });
}

interface EventsChartProps {
  testRun: TestRun;
  events: PerfanaEvent[];
  highlightedId: string | null;
}

/** The run's summary graph with every event and alert on it. */
export default function EventsChart({ testRun, events, highlightedId }: EventsChartProps) {
  const startMs = testRun.start_time ? new Date(testRun.start_time).getTime() : NaN;
  // On a live run end_time trails "now", and each update of it fetches the newer samples.
  const endMs = testRun.end_time ? new Date(testRun.end_time).getTime() : Date.now();
  const runSeconds = Math.floor((endMs - startMs) / 1000);
  if (!(runSeconds > 0) || events.length === 0) return null;

  return (
    <RunSummaryChart
      testRunId={testRun.id}
      startMs={startMs}
      runSeconds={runSeconds}
      markers={eventMarkers(events, startMs, highlightedId)}
      refreshKey={testRun.end_time ?? undefined}
    />
  );
}
