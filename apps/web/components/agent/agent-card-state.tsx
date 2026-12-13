'use client';

import { createContext, useContext, useEffect } from 'react';

/**
 * What the cards on a test run page have set up (a chart's series, a title, a zoom), published so
 * Ask Perfana can see the user's current view. Held as serialised JSON per card, in a ref-backed
 * Map owned by AgentChatPanel: a publish does not re-render anything, and the chat reads the map
 * only when a message is sent.
 */
export type CardStateStore = Map<string, { title: string; state: unknown }>;

export const CardStateContext = createContext<CardStateStore | null>(null);

/** Publishes a card's state under `card`. `null` publishes nothing; unmount removes it. */
export function useAgentCardState(
  card: string,
  title: string,
  state: unknown
): void {
  const store = useContext(CardStateContext);
  const serialised = state == null ? null : JSON.stringify(state);

  useEffect(() => {
    if (!store || serialised === null) return;
    store.set(card, { title, state: JSON.parse(serialised) });
    return () => {
      store.delete(card);
    };
  }, [store, card, title, serialised]);
}

/** The map as the request body carries it: `{ [card]: { title, state } }`. Empty means no field. */
export function viewStateOf(
  store: CardStateStore
): Record<string, { title: string; state: unknown }> | undefined {
  if (store.size === 0) return undefined;
  return Object.fromEntries(store);
}
