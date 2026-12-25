import { useCallback, useEffect, useRef, useState } from 'react';

/** Resting on a run opens it; passing over one on the way to the dialog does not. */
const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 250;

/**
 * Which run's dialog is open. Hover and focus open it until the pointer or focus leaves;
 * a click keeps it open, and then hovering another run changes nothing.
 */
export function useRunDialog() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const later = (delay: number, id: string | null) => {
    if (kept) return;
    cancel();
    timer.current = setTimeout(() => setOpenId(id), delay);
  };

  const close = useCallback(() => {
    cancel();
    setOpenId(null);
    setKept(false);
  }, [cancel]);

  const show = (id: string) => {
    if (kept) return;
    cancel();
    setOpenId(id);
  };

  const toggle = (id: string) => {
    if (kept && openId === id) return close();
    cancel();
    setOpenId(id);
    setKept(true);
  };

  return {
    openId,
    kept,
    hover: (id: string) => later(OPEN_DELAY_MS, id),
    leave: () => later(CLOSE_DELAY_MS, null),
    cancel,
    show,
    toggle,
    close,
  };
}
