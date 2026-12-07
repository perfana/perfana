// Value: protects=a dashboard link opens in the Grafana organization its instance is configured
// for, and the fallback system/environment variables survive special characters; fails_when=orgId
// is hardcoded to 1 or the fallback values are interpolated raw; seam=pure URL builder.
import { buildGrafanaIframeUrl, buildVariablesQueryString } from '../grafana-url-utils';

const testRun = {
  start_time: '2026-01-01T10:00:00Z',
  end_time: '2026-01-01T11:00:00Z',
  completed: true,
  test_environment: 'acc & test',
  systems_under_test: { name: 'Shop #1' },
} as never;

const dashboard = (org_id?: string) => ({
  id: 'd', dashboard_label: 'L', dashboard_name: 'My Dash', dashboard_uid: 'abc', dashboard_id: 1,
  grafana_instance: { client_url: 'https://grafana.example', org_id },
}) as never;

it('uses the instance’s Grafana organization', () => {
  expect(buildGrafanaIframeUrl(dashboard('7'), testRun)).toContain('?orgId=7&');
});

it('falls back to organization 1 when the instance carries none', () => {
  expect(buildGrafanaIframeUrl(dashboard(undefined), testRun)).toContain('?orgId=1&');
  expect(buildGrafanaIframeUrl(dashboard('  '), testRun)).toContain('?orgId=1&');
});

it('URL-encodes the fallback system and environment variables', () => {
  expect(buildVariablesQueryString(dashboard('1'), testRun))
    .toBe('&var-system_under_test=Shop%20%231&var-test_environment=acc%20%26%20test');
});
