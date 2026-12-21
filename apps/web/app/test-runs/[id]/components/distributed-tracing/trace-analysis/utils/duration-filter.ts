/** The Min/Max Duration fields as numbers; an empty or unreadable field is no limit. */
export function durationFilter(min: string, max: string): { minDurationMs?: number; maxDurationMs?: number } {
  const read = (v: string): number | undefined => {
    const n = v.trim() === '' ? NaN : Number(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  return { minDurationMs: read(min), maxDurationMs: read(max) };
}

/** The filter in words, or null when neither limit is set. */
export function durationFilterText(minMs?: number, maxMs?: number): string | null {
  if (minMs !== undefined && maxMs !== undefined) return `between ${minMs} and ${maxMs} ms`;
  if (minMs !== undefined) return `of ${minMs} ms or longer`;
  if (maxMs !== undefined) return `of ${maxMs} ms or shorter`;
  return null;
}
