import { useRef } from 'react';
import type { TraceSample } from '../components/TraceDurationChart';

interface PointEvent {
  points?: ReadonlyArray<{ customdata?: unknown }>;
}

/**
 * Makes the trace markers of a Plotly chart open their trace. Each marker's `customdata` is its
 * index into `samples`; a point without one (a response-time line) does nothing.
 */
export function useTracePointLink(samples: TraceSample[], traceLink?: (sample: TraceSample) => string | null) {
  const rootRef = useRef<HTMLDivElement>(null);
  const linkOf = (event: PointEvent): string | null => {
    const index = event.points?.[0]?.customdata;
    const sample = typeof index === 'number' ? samples[index] : undefined;
    return sample && traceLink ? traceLink(sample) : null;
  };
  const setPointHover = (on: boolean) => rootRef.current?.setAttribute('data-point-hover', on ? 'true' : 'false');

  return {
    rootRef,
    // Plotly sets an inline cursor on its drag layer, so the pointer is a CSS rule that overrides it,
    // switched on by an attribute while a trace point that opens something is under the mouse.
    pointerSx: { '&[data-point-hover="true"] .nsewdrag': { cursor: 'pointer !important' } },
    clickHint: traceLink ? '<br><i>click to open this trace</i>' : '',
    plotHandlers: {
      onHover: (event: PointEvent) => setPointHover(linkOf(event) !== null),
      onUnhover: () => setPointHover(false),
      onClick: (event: PointEvent) => {
        const url = linkOf(event);
        // A new tab, and no opener: the trace viewer is another origin and needs no handle on this one.
        if (url) globalThis.open(url, '_blank', 'noopener,noreferrer');
      },
    },
  };
}
