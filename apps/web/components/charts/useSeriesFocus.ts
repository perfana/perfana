'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { nearestTraceAt } from '@/lib/plotly';

type EmitterDiv = HTMLElement & {
  on?: (event: string, fn: () => void) => void;
  removeListener?: (event: string, fn: () => void) => void;
};

/**
 * Which series the reader is looking at: the hovered table row, else the line nearest the
 * pointer on the chart.
 *
 * The series table is the only hover readout (no floating tooltip), and with many series
 * the row for the line under the pointer sits below the screen. So the chart reports its
 * nearest line here, and the card fades the others, names it in the header and scrolls the
 * table to its row.
 *
 * `traceIds[i]` is the series id of Plotly trace `i`; a trace with no id (an overlay line)
 * is never focused.
 */
export function useSeriesFocus(graph: HTMLElement | null, traceIds: readonly (string | undefined)[]) {
  const [rowId, setRowId] = useState<string | null>(null);
  const [chartId, setChartId] = useState<string | null>(null);
  const idsRef = useRef(traceIds);
  idsRef.current = traceIds;

  useEffect(() => {
    // A stub graph in a test, or a div Plotly has not finished with: nothing to listen to.
    if (typeof graph?.addEventListener !== 'function') return;
    const gd = graph as EmitterDiv;
    let lastY: number | null = null;
    const update = () => {
      const i = lastY === null ? null : nearestTraceAt(gd, lastY);
      setChartId(i === null ? null : idsRef.current[i] ?? null);
    };
    const move = (e: MouseEvent) => {
      lastY = e.clientY;
      update();
    };
    const clear = () => setChartId(null);
    const leave = () => {
      lastY = null;
      clear();
    };
    gd.addEventListener('mousemove', move);
    gd.addEventListener('mouseleave', leave);
    // Plotly throttles its hover, so `_hoverdata` can land after our mousemove: recompute
    // when it does. Unhover clears it when the pointer leaves the plot area for a margin.
    gd.on?.('plotly_hover', update);
    gd.on?.('plotly_unhover', clear);
    return () => {
      gd.removeEventListener('mousemove', move);
      gd.removeEventListener('mouseleave', leave);
      gd.removeListener?.('plotly_hover', update);
      gd.removeListener?.('plotly_unhover', clear);
      setChartId(null);
    };
  }, [graph]);

  const onHoverRow = useCallback((id: string | null) => setRowId(id), []);
  const focusId = rowId ?? chartId;
  const focusIndex = focusId === null ? null : traceIds.indexOf(focusId);

  return {
    /** Row hover wins over the chart. */
    focusId,
    /** The trace index to keep at full opacity, for `focusTraces`. */
    focusIndex: focusIndex === -1 || focusIndex === null ? null : focusIndex,
    /** Only what the chart reported — the header names it; a hovered row is already on screen. */
    chartFocusId: chartId,
    onHoverRow,
  };
}
