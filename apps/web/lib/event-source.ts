/**
 * Who created an event. `manual` and `perfana-cli` are annotations a person or a test run
 * placed on purpose; `grafana` and `alertmanager` are alerts, drawn in the error colour.
 *
 * Kept apart from `./events` so chart code can use it without pulling in the API client.
 */
export type EventSource = 'manual' | 'perfana-cli' | 'grafana' | 'alertmanager';

/** Sources whose events are annotations placed on purpose rather than alerts. */
const ANNOTATION_SOURCES: ReadonlySet<string> = new Set(['manual', 'perfana-cli']);

/**
 * True for an event raised by an alerting system. Any source other than the two
 * annotation sources counts as an alert, so a new alerting integration is red by default.
 */
export const isAlertEvent = (event: { source?: string | null }): boolean =>
  !!event.source && !ANNOTATION_SOURCES.has(event.source);
