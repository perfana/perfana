// Value: protects=a Tempo link keeps the Grafana organization the configured dashboard URL names,
// and a URL that already carries a query is not given a second '?'; fails_when=orgId is appended
// as a hardcoded 1; seam=pure URL builder.
import { generateTempoUrl, TracingService } from '@/lib/distributed-tracing';

const service = (tracingUrl: string) => ({
  id: 's', systemUnderTestId: 'sut', tracingInstanceId: 'i', serviceNames: [], createdAt: '', updatedAt: '',
  tracingInstance: { id: 'i', label: 'Tempo', tracingUrl, tracingUi: 'tempo', tracingIframeAllowed: true },
}) as TracingService;

const build = (url: string) => new URL(generateTempoUrl({
  tracingService: service(url), testRunId: 'run-1',
  startTime: '2026-01-01T10:00:00Z', endTime: '2026-01-01T11:00:00Z',
}));

it('keeps the orgId the configured dashboard URL names', () => {
  const url = build('https://grafana.example/d/abc/traces?orgId=3&var-env=acc');
  expect(url.pathname).toBe('/d/abc/traces');
  expect(url.searchParams.getAll('orgId')).toEqual(['3']);
  expect(url.searchParams.get('var-env')).toBe('acc');
  expect(url.searchParams.get('var-perfanaTestRunId')).toBe('run-1');
});

it('defaults to organization 1 when the URL names none', () => {
  expect(build('https://grafana.example/d/abc/traces/').searchParams.get('orgId')).toBe('1');
});
