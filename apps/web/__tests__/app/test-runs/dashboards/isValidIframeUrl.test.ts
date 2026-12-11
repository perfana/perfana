import {
  isValidIframeUrl,
  parseHttpHostList,
} from '@/app/test-runs/[id]/components/dashboards/components/DashboardDialog';

describe('parseHttpHostList', () => {
  it('splits on commas and whitespace, trims, lowercases and drops blanks', () => {
    expect(parseHttpHostList(' Grafana.Internal , grafana2.lan\nmetrics.local ,, ')).toEqual([
      'grafana.internal',
      'grafana2.lan',
      'metrics.local',
    ]);
  });

  it('reduces a pasted URL or host:port to its hostname, since the iframe check compares hostnames', () => {
    expect(
      parseHttpHostList('http://grafana.internal:3000, grafana2.lan:8080, https://metrics.local/grafana/'),
    ).toEqual(['grafana.internal', 'grafana2.lan', 'metrics.local']);
  });

  it('drops entries that do not parse as a host', () => {
    expect(parseHttpHostList('http://[::nope, ok.lan')).toEqual(['ok.lan']);
  });

  it('returns an empty list for unset or blank input', () => {
    expect(parseHttpHostList(undefined)).toEqual([]);
    expect(parseHttpHostList('')).toEqual([]);
    expect(parseHttpHostList('  ,  ')).toEqual([]);
  });
});

describe('isValidIframeUrl', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  // Production is where the rule bites: outside it, http: is always allowed.
  const inProduction = () => {
    process.env.NODE_ENV = 'production';
  };

  it('accepts https in production', () => {
    inProduction();
    expect(isValidIframeUrl('https://grafana.example.com/d/abc')).toBe(true);
  });

  it('rejects plain http to a non-local host in production', () => {
    inProduction();
    expect(isValidIframeUrl('http://grafana.internal.example.com/d/abc')).toBe(false);
  });

  it('accepts plain http to localhost in production', () => {
    inProduction();
    expect(isValidIframeUrl('http://localhost:3000/d/abc')).toBe(true);
  });

  it('accepts plain http to an allowlisted host in production', () => {
    inProduction();
    expect(
      isValidIframeUrl('http://grafana.internal.example.com/d/abc', ['grafana.internal.example.com']),
    ).toBe(true);
  });

  it('accepts an allowlisted host from a list written as host:port or a URL', () => {
    inProduction();
    const allowed = parseHttpHostList('http://grafana.internal.example.com:3000');
    expect(isValidIframeUrl('http://grafana.internal.example.com:3000/d/abc', allowed)).toBe(true);
  });

  it('matches allowlisted hosts exactly, not by suffix or prefix', () => {
    inProduction();
    const allowed = ['grafana.internal.example.com'];
    expect(isValidIframeUrl('http://example.com/d/abc', allowed)).toBe(false);
    expect(isValidIframeUrl('http://evil-grafana.internal.example.com/d/abc', allowed)).toBe(false);
    expect(isValidIframeUrl('http://grafana.internal.example.com.evil.test/d/abc', allowed)).toBe(false);
  });

  it('does not let an allowlisted host turn on other protocols', () => {
    inProduction();
    const allowed = ['grafana.internal.example.com'];
    expect(isValidIframeUrl('ftp://grafana.internal.example.com/d/abc', allowed)).toBe(false);
    expect(isValidIframeUrl('javascript:alert(1)', allowed)).toBe(false);
    expect(isValidIframeUrl('data:text/html,hi', allowed)).toBe(false);
  });

  it('allows http outside production regardless of the list', () => {
    process.env.NODE_ENV = 'development';
    expect(isValidIframeUrl('http://grafana.internal.example.com/d/abc')).toBe(true);
  });

  it('rejects empty and malformed input', () => {
    inProduction();
    expect(isValidIframeUrl('')).toBe(false);
    expect(isValidIframeUrl('not a url', ['not a url'])).toBe(false);
  });
});
