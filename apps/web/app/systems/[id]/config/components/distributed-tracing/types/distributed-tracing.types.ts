/**
 * Distributed tracing configuration types
 */

import { TracingService, TracingInstance } from '@/lib/distributed-tracing';

// Re-export for convenience
export type { TracingService, TracingInstance };

/**
 * Configuration level for tracing services
 */
export type ConfigLevel = 'system' | 'environment' | 'workload';

/**
 * Props for the DistributedTracingSection component
 */
export interface DistributedTracingSectionProps {
  systemId: string;
  systemName: string;
  selectedEnvironment: string;
  selectedWorkload: string;
}

/**
 * Form data for creating/editing a tracing service
 */
export interface TracingServiceFormData {
  level: ConfigLevel;
  environment: string;
  workload: string;
  tracing_instance_id: string;
  service_names: string[];
  /** Text as typed; blank means the default. Parsed by parseSampleSize. */
  sample_size: string;
  /** Text as typed; blank means the default. Parsed by parseFetchConcurrency. */
  fetch_concurrency: string;
  /** Span attribute names; blank means the default. Checked by traceAttributeError. */
  test_run_id_attribute: string;
  request_name_attribute: string;
}

/**
 * Traces analysed per summary or comparison request. Mirrors TRACE_SAMPLE_SIZE in
 * @perfana/shared; the web app cannot import that package, so the bounds are repeated here.
 */
export const TRACE_SAMPLE_SIZE = { DEFAULT: 20, MIN: 5, MAX: 100 } as const;

/**
 * Parse the sample-size field. Blank means "use the default" and is returned as null, which
 * the API stores as NULL. Anything else must be a whole number in the allowed range.
 */
export function parseSampleSize(
  raw: string,
): { ok: true; value: number | null } | { ok: false; error: string } {
  return parseBoundedWhole(raw, TRACE_SAMPLE_SIZE.MIN, TRACE_SAMPLE_SIZE.MAX);
}

/**
 * Trace bodies fetched from Tempo at once. Mirrors TRACE_FETCH_CONCURRENCY in @perfana/shared;
 * the bounds are repeated here for the same reason as TRACE_SAMPLE_SIZE.
 */
export const TRACE_FETCH_CONCURRENCY = { DEFAULT: 5, MIN: 1, MAX: 20 } as const;

/** Parse the fetch-concurrency field, with the same blank-means-default rule as the sample size. */
export function parseFetchConcurrency(
  raw: string,
): { ok: true; value: number | null } | { ok: false; error: string } {
  return parseBoundedWhole(raw, TRACE_FETCH_CONCURRENCY.MIN, TRACE_FETCH_CONCURRENCY.MAX);
}

function parseBoundedWhole(
  raw: string,
  min: number,
  max: number,
): { ok: true; value: number | null } | { ok: false; error: string } {
  const text = raw.trim();
  if (text === '') return { ok: true, value: null };
  const value = Number(text);
  if (!Number.isInteger(value)) {
    return { ok: false, error: 'Enter a whole number' };
  }
  if (value < min || value > max) {
    return { ok: false, error: `Enter a number from ${min} to ${max}` };
  }
  return { ok: true, value };
}

/**
 * What is wrong with a span attribute name, or null. Mirrors TRACE_ATTRIBUTE_NAME in
 * @perfana/shared: the name goes into a search query, so quotes and spaces are refused.
 */
export function traceAttributeError(raw: string): string | null {
  const text = raw.trim();
  return text === '' || /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/.test(text)
    ? null
    : 'Use letters, digits, dots, hyphens and underscores only';
}

/**
 * Initial form data for a new tracing service
 */
export const INITIAL_FORM_DATA: TracingServiceFormData = {
  level: 'system',
  environment: '',
  workload: '',
  tracing_instance_id: '',
  service_names: [],
  sample_size: '',
  fetch_concurrency: '',
  test_run_id_attribute: '',
  request_name_attribute: '',
};

/**
 * Snackbar notification state
 */
export interface SnackbarState {
  open: boolean;
  message: string;
  severity: 'success' | 'error';
}

/**
 * Props for the useDistributedTracingData hook
 */
export interface UseDistributedTracingDataProps {
  systemId: string;
  onSnackbar: (state: SnackbarState) => void;
}

/**
 * Get display label for config level based on service configuration
 */
export function getConfigLevelLabel(service: TracingService): string {
  if (service.workload) return 'Workload';
  if (service.testEnvironment) return 'Environment';
  return 'System';
}

/**
 * Get badge color for tracing UI type
 */
export function getUiTypeBadgeColor(
  uiType: string
): 'primary' | 'secondary' | 'success' | 'default' {
  switch (uiType) {
    case 'tempo':
      return 'primary';
    case 'jaeger':
      return 'secondary';
    case 'elastic':
      return 'success';
    default:
      return 'default';
  }
}

/**
 * Convert TracingService to form data for editing
 */
export function serviceToFormData(service: TracingService): TracingServiceFormData {
  return {
    level: service.workload
      ? 'workload'
      : service.testEnvironment
        ? 'environment'
        : 'system',
    environment: service.testEnvironment || '',
    workload: service.workload || '',
    tracing_instance_id: service.tracingInstanceId,
    service_names: service.serviceNames,
    sample_size: service.sampleSize == null ? '' : String(service.sampleSize),
    fetch_concurrency: service.fetchConcurrency == null ? '' : String(service.fetchConcurrency),
    test_run_id_attribute: service.testRunIdAttribute ?? '',
    request_name_attribute: service.requestNameAttribute ?? '',
  };
}

/**
 * Convert form data to API payload
 */
export function formDataToPayload(
  formData: TracingServiceFormData,
  systemId: string
): Record<string, unknown> {
  const sample = parseSampleSize(formData.sample_size);
  const concurrency = parseFetchConcurrency(formData.fetch_concurrency);
  return {
    systemUnderTestId: systemId,
    testEnvironment: formData.level !== 'system' ? formData.environment : undefined,
    workload: formData.level === 'workload' ? formData.workload : undefined,
    tracingInstanceId: formData.tracing_instance_id,
    serviceNames: formData.service_names,
    // null is sent explicitly when blank, so clearing the field resets to the default.
    // An invalid value is never sent: the dialog and the save both refuse it first.
    sampleSize: sample.ok ? sample.value : undefined,
    fetchConcurrency: concurrency.ok ? concurrency.value : undefined,
    testRunIdAttribute: formData.test_run_id_attribute.trim() || null,
    requestNameAttribute: formData.request_name_attribute.trim() || null,
  };
}
