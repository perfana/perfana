const ATTENTION_CHANGED = 'perfana:attention-changed';

/** The user opened a run or read a card's comments, so what needs their attention changed. */
export const notifyAttentionChanged = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ATTENTION_CHANGED));
};

export const onAttentionChanged = (listener: () => void) => {
  window.addEventListener(ATTENTION_CHANGED, listener);
  return () => window.removeEventListener(ATTENTION_CHANGED, listener);
};
