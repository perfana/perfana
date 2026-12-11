'use client';

import { useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import type { LinkableCard } from './metric-card-links';

/**
 * `?card=<card>&preset=<id>`: load that saved view once the card's preset list holds it. The page
 * already expands and scrolls to the card; Ask Perfana's save tools link here.
 */
export function usePresetDeepLink<P extends { id: string }>(card: LinkableCard, presets: P[], apply: (preset: P) => unknown): void {
  const params = useSearchParams();
  const wanted = params.get('card') === card ? params.get('preset') : null;
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!wanted || done.current === wanted) return;
    const preset = presets.find((p) => p.id === wanted);
    if (!preset) return;
    done.current = wanted;
    void apply(preset);
  }, [wanted, presets, apply]);
}
