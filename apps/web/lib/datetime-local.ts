/**
 * A `<input type="datetime-local">` holds a wall-clock time with no zone, and the browser
 * reads it in the user's local zone. Filling it with `toISOString()` writes UTC, and
 * `new Date(value)` reads it back as local, so every edit outside UTC moved the time by the
 * zone offset. These two are the matched pair.
 */

/** A Date -> the browser-local `YYYY-MM-DDTHH:mm` a datetime-local input takes. */
export function toDatetimeLocalValue(date: Date): string {
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * A datetime-local value -> a Date, read in the browser's local zone. `null` for an empty or
 * unreadable value (the input is empty while the user clears it), so a caller can ignore it
 * instead of storing an Invalid Date.
 */
export function fromDatetimeLocalValue(value: string): Date | null {
  if (!value) return null;
  // `YYYY-MM-DDTHH:mm[:ss]` with no zone designator parses as local time (ECMA-262 Date Time String Format).
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
