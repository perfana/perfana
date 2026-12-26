'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Box, useTheme } from '@mui/material';
import {
  ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ResponsiveContainer, Legend,
} from 'recharts';
import { authenticatedFetch } from '@/lib/api';

interface SummaryBucket {
  timeSeconds: number;
  throughput: number;
  avgResponseTime: number;
  errorsPerSecond: number;
}

/** A vertical line, `offsetSeconds` from the run's start. */
export interface ChartMarker {
  key: string;
  offsetSeconds: number;
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  strokeOpacity?: number;
  /** Text beside the line. */
  label?: string;
}

/** An event may fall up to two minutes before the run, so an offset can be negative. */
export function formatOffset(totalSeconds: number): string {
  const s = Math.abs(Math.round(totalSeconds));
  const sign = Math.round(totalSeconds) < 0 ? '-' : '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return sign + (h > 0 ? `${h}h ${m}m ${sec}s` : m > 0 ? `${m}m ${sec}s` : `${sec}s`);
}

interface RunSummaryChartProps {
  /** The run's uuid. */
  testRunId: string;
  startMs: number;
  runSeconds: number;
  /** Drawn in order, so the last one is on top. The time axis widens to hold every marker. */
  markers: ChartMarker[];
  /** Fetches the series again when it changes, for a run that is still going. */
  refreshKey?: string;
}

/**
 * The run's throughput, average response time and errors per second, with vertical markers: the
 * same series the analysis time range dialog draws. Renders nothing for a run with no samples yet
 * or when the first read fails.
 */
export default function RunSummaryChart({ testRunId, startMs, runSeconds, markers, refreshKey }: RunSummaryChartProps) {
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const [buckets, setBuckets] = useState<SummaryBucket[]>([]);

  // Answers are ordered, not cancelled: a live run refetches on every update, and cancelling the
  // request in flight would drop every answer once the API is slower than the updates. A failed
  // refetch keeps the graph that is there.
  const requested = useRef(0);
  const applied = useRef(0);
  useEffect(() => {
    const request = ++requested.current;
    authenticatedFetch(`/test-runs/${testRunId}/summary-timeseries`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { buckets?: SummaryBucket[] } | null) => {
        if (!data?.buckets || request < applied.current) return;
        applied.current = request;
        // The endpoint counts bucket seconds from the run start floored to 5 s; shift them onto
        // the run's own start so a marker sits over the right bucket.
        const shift = (((startMs % 5000) + 5000) % 5000) / 1000;
        setBuckets(data.buckets.map((b) => ({ ...b, timeSeconds: b.timeSeconds - shift })));
      })
      .catch(() => undefined);
  }, [testRunId, startMs, refreshKey]);

  if (buckets.length === 0) return null;

  const offsets = markers.map((m) => m.offsetSeconds);
  const from = Math.min(0, ...offsets);
  const to = Math.max(runSeconds, ...offsets);

  return (
    <Box sx={{ height: 180, mb: 1, background: dark ? '#0f172a' : '#f8fafc', borderRadius: 1, p: 1 }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={buckets} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={dark ? '#1e293b' : '#e2e8f0'} />
          <XAxis
            dataKey="timeSeconds"
            type="number"
            domain={[from, to]}
            tickFormatter={formatOffset}
            tick={{ fontSize: 10, fill: '#94a3b8' }}
          />
          <YAxis yAxisId="left" tick={{ fontSize: 10, fill: '#94a3b8' }} />
          <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: '#94a3b8' }} />
          <Tooltip
            labelFormatter={(v) => formatOffset(Number(v))}
            contentStyle={{ background: '#1e293b', border: 'none', borderRadius: 6, fontSize: 12 }}
            labelStyle={{ color: '#94a3b8' }}
          />
          <Legend iconSize={8} wrapperStyle={{ fontSize: 11 }} />
          <Area yAxisId="left" type="monotone" dataKey="throughput" name="Throughput (tx/s)" fill="rgba(16,185,129,0.15)" stroke="#10b981" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Line yAxisId="right" type="monotone" dataKey="avgResponseTime" name="Avg RT (ms)" stroke="#6366f1" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Area yAxisId="left" type="monotone" dataKey="errorsPerSecond" name="Errors/s" fill="rgba(239,68,68,0.15)" stroke="#ef4444" strokeWidth={1} dot={false} isAnimationActive={false} />
          {markers.map(({ key, offsetSeconds, label, ...line }) => (
            <ReferenceLine
              key={key}
              yAxisId="left"
              x={offsetSeconds}
              {...line}
              label={label ? {
                value: label,
                // Turned left past the middle, so it is not cut off at the right edge.
                position: offsetSeconds > (from + to) / 2 ? 'insideTopRight' : 'insideTopLeft',
                fontSize: 11,
                fontWeight: 600,
                fill: theme.palette.text.primary,
              } : undefined}
            />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </Box>
  );
}
