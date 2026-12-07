import { apiErrorMessage, filterDashboards, grafanaDashboardUrl, visibleDashboards } from '../dashboard-list';
import type { ApplicationDashboard } from '../types';

const row = (over: Partial<ApplicationDashboard>): ApplicationDashboard =>
  ({
    id: 'id',
    system_under_test_id: 'sut',
    test_environment: 'acc',
    dashboard_name: 'JVM',
    dashboard_uid: 'jvm',
    dashboard_label: 'JVM - acc',
    variables: [],
    tags: [],
    created_at: '',
    updated_at: '',
    ...over,
  }) as ApplicationDashboard;

describe('visibleDashboards / filterDashboards', () => {
  const rows = [
    row({ id: 'real', dashboard_uid: 'jvm', tags: ['java'] }),
    row({ id: 'pt', dashboard_uid: 'performance-test-metrics-abc' }),
    row({ id: 'dt', dashboard_uid: 'dynatrace-host' }),
    row({ id: 'splunk', dashboard_uid: 'splunk-x' }),
    row({ id: 'k8s', dashboard_uid: 'k8s', dashboard_name: 'Kubernetes', tags: ['k8s'] }),
  ];

  it('hides the artificial placeholders', () => {
    expect(visibleDashboards(rows).map((d) => d.id)).toEqual(['real', 'k8s']);
  });

  it('filters the visible rows by search and tags, never resurrecting a placeholder', () => {
    expect(filterDashboards(rows, 'kube', []).map((d) => d.id)).toEqual(['k8s']);
    expect(filterDashboards(rows, '', ['java']).map((d) => d.id)).toEqual(['real']);
    expect(filterDashboards(rows, 'performance', []).map((d) => d.id)).toEqual([]);
  });
});

describe('grafanaDashboardUrl', () => {
  it('builds a link from the instance client_url, uid, org and variables', () => {
    const url = grafanaDashboardUrl(
      row({
        grafana_instance: { id: 'i', label: 'Prod', client_url: 'https://grafana.example.com/', org_id: '3' },
        variables: [
          { name: 'system_under_test', values: ['ignored'] },
          { name: 'service', values: ['api', 'web'] },
          { name: 'pod', values: ['All'] },
        ],
      } as Partial<ApplicationDashboard>),
      'My App',
    );
    const u = new URL(url!);
    expect(u.origin + u.pathname).toBe('https://grafana.example.com/d/jvm');
    expect(u.searchParams.get('orgId')).toBe('3');
    expect(u.searchParams.get('var-system_under_test')).toBe('My App');
    expect(u.searchParams.get('var-test_environment')).toBe('acc');
    expect(u.searchParams.getAll('var-service')).toEqual(['api', 'web']);
    expect(u.searchParams.get('var-pod')).toBe('$__all');
  });

  it('is null without an instance URL, without a uid, or for a non-http scheme', () => {
    expect(grafanaDashboardUrl(row({}))).toBeNull();
    expect(
      grafanaDashboardUrl(row({ dashboard_uid: '', grafana_instance: { id: 'i', label: 'x', client_url: 'https://g' } })),
    ).toBeNull();
    expect(
      grafanaDashboardUrl(row({ grafana_instance: { id: 'i', label: 'x', client_url: 'javascript:alert(1)' } })),
    ).toBeNull();
  });
});

describe('apiErrorMessage', () => {
  const res = (body: unknown, status = 409) =>
    ({ status, statusText: 'Conflict', json: () => (body === undefined ? Promise.reject(new Error('x')) : Promise.resolve(body)) }) as unknown as Response;

  it('prefers the body message, joining a validation list', async () => {
    await expect(apiErrorMessage(res({ message: 'Duplicate label' }), 'Failed')).resolves.toBe('Duplicate label');
    await expect(apiErrorMessage(res({ message: ['a', 'b'] }, 400), 'Failed')).resolves.toBe('a, b');
  });

  it('falls back to the status when the body says nothing', async () => {
    await expect(apiErrorMessage(res(undefined, 500), 'Failed to add')).resolves.toBe('Failed to add (HTTP 500 Conflict)');
  });
});
