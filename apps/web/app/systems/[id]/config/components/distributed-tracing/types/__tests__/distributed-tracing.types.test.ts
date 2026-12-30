import type { TracingService } from '@/lib/distributed-tracing';
import {
  formDataToPayload,
  INITIAL_FORM_DATA,
  parseFetchConcurrency,
  parseSampleSize,
  serviceToFormData,
  traceAttributeError,
  TRACE_FETCH_CONCURRENCY,
  TRACE_SAMPLE_SIZE,
} from '../distributed-tracing.types';

const service = (overrides: Partial<TracingService> = {}): TracingService =>
  ({
    id: 'svc-1',
    systemUnderTestId: 'sut-1',
    testEnvironment: null,
    workload: null,
    tracingInstanceId: 'ti-1',
    tracingInstance: { id: 'ti-1' },
    serviceNames: ['checkout'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }) as unknown as TracingService;

describe('parseSampleSize', () => {
  it('treats a blank field as the default, sent as null', () => {
    expect(parseSampleSize('')).toEqual({ ok: true, value: null });
    expect(parseSampleSize('   ')).toEqual({ ok: true, value: null });
  });

  it('accepts whole numbers in the allowed range, including both bounds', () => {
    expect(parseSampleSize('5')).toEqual({ ok: true, value: 5 });
    expect(parseSampleSize(' 100 ')).toEqual({ ok: true, value: 100 });
    expect(parseSampleSize('50')).toEqual({ ok: true, value: 50 });
  });

  it('refuses a number outside the range', () => {
    expect(parseSampleSize('4').ok).toBe(false);
    expect(parseSampleSize('101').ok).toBe(false);
  });

  it('refuses a fraction or text', () => {
    expect(parseSampleSize('20.5').ok).toBe(false);
    expect(parseSampleSize('twenty').ok).toBe(false);
  });

  it('keeps the bounds the API enforces', () => {
    expect(TRACE_SAMPLE_SIZE).toEqual({ DEFAULT: 20, MIN: 5, MAX: 100 });
  });
});

describe('serviceToFormData and formDataToPayload', () => {
  it('shows a stored size in the field', () => {
    expect(serviceToFormData(service({ sampleSize: 50 })).sample_size).toBe('50');
  });

  it('shows a blank field for the default, whether null or unset', () => {
    expect(serviceToFormData(service({ sampleSize: null })).sample_size).toBe('');
    expect(serviceToFormData(service()).sample_size).toBe('');
  });

  it('sends an explicit null when the field is blank, so clearing it resets to the default', () => {
    const payload = formDataToPayload({ ...INITIAL_FORM_DATA, tracing_instance_id: 'ti-1' }, 'sut-1');
    expect(payload).toHaveProperty('sampleSize', null);
  });

  it('sends the parsed number when one is set', () => {
    const payload = formDataToPayload({ ...INITIAL_FORM_DATA, sample_size: ' 40 ' }, 'sut-1');
    expect(payload.sampleSize).toBe(40);
  });

  it('round-trips a stored size through the form and back into the payload', () => {
    const form = serviceToFormData(service({ sampleSize: 75 }));
    expect(formDataToPayload(form, 'sut-1').sampleSize).toBe(75);
  });

  it('leaves the size out of the payload when it is invalid, so nothing bad is sent', () => {
    const payload = formDataToPayload({ ...INITIAL_FORM_DATA, sample_size: '500' }, 'sut-1');
    expect(payload.sampleSize).toBeUndefined();
  });
});

describe('parseFetchConcurrency', () => {
  it('treats a blank field as the default, sent as null', () => {
    expect(parseFetchConcurrency('  ')).toEqual({ ok: true, value: null });
  });

  it('accepts whole numbers including both bounds', () => {
    expect(parseFetchConcurrency(String(TRACE_FETCH_CONCURRENCY.MIN))).toEqual({ ok: true, value: 1 });
    expect(parseFetchConcurrency(String(TRACE_FETCH_CONCURRENCY.MAX))).toEqual({ ok: true, value: 20 });
  });

  it('refuses a number outside 1-20, a fraction or text', () => {
    expect(parseFetchConcurrency('0').ok).toBe(false);
    expect(parseFetchConcurrency('21').ok).toBe(false);
    expect(parseFetchConcurrency('2.5').ok).toBe(false);
    expect(parseFetchConcurrency('many').ok).toBe(false);
  });

  it('keeps the bounds the API enforces', () => {
    expect(TRACE_FETCH_CONCURRENCY).toEqual({ DEFAULT: 5, MIN: 1, MAX: 20 });
  });
});

describe('span attribute names in the form and payload', () => {
  it('round-trips a stored name, and sends null for a blank one so clearing resets to the default', () => {
    const form = serviceToFormData(service({ testRunIdAttribute: 'messaging.header.perfana_test_run_id' }));
    const payload = formDataToPayload(form, 'sut-1');
    expect(payload).toHaveProperty('testRunIdAttribute', 'messaging.header.perfana_test_run_id');
    expect(payload).toHaveProperty('requestNameAttribute', null);
  });

  it('refuses what the API refuses', () => {
    expect(traceAttributeError(' perfana-test-run-id ')).toBeNull();
    expect(traceAttributeError('')).toBeNull();
    expect(traceAttributeError('a" || "b')).not.toBeNull();
  });
});

describe('fetchConcurrency in the form and payload', () => {
  it('shows a stored value and sends the parsed one', () => {
    const form = serviceToFormData({ ...service(), fetchConcurrency: 8 } as TracingService);
    expect(form.fetch_concurrency).toBe('8');
    expect(formDataToPayload(form, 'sut-1')).toHaveProperty('fetchConcurrency', 8);
  });

  it('sends an explicit null when the field is blank, and leaves an invalid value out', () => {
    expect(formDataToPayload({ ...INITIAL_FORM_DATA, fetch_concurrency: '' }, 'sut-1'))
      .toHaveProperty('fetchConcurrency', null);
    expect(formDataToPayload({ ...INITIAL_FORM_DATA, fetch_concurrency: '99' }, 'sut-1').fetchConcurrency)
      .toBeUndefined();
  });
});
