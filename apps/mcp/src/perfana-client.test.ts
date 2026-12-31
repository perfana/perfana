import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PerfanaClient } from './perfana-client.js';

// ─── Fetch mock setup ────────────────────────────────────────────────────────

const originalFetch = globalThis.fetch;

function mockFetch(status: number, body: unknown, rawText?: string) {
  const text = rawText ?? JSON.stringify(body);
  const fn = mock.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => text,
  }));
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

function mockFetchSequence(responses: Array<{ status: number; body: unknown }>) {
  let callIndex = 0;
  const fn = mock.fn(async () => {
    const resp = responses[callIndex] ?? responses[responses.length - 1];
    callIndex++;
    return {
      ok: resp.status >= 200 && resp.status < 300,
      status: resp.status,
      json: async () => resp.body,
      text: async () => JSON.stringify(resp.body),
    };
  });
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

describe('PerfanaClient', () => {
  const client = new PerfanaClient('http://localhost:3001/api', 'test-api-key');

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('reads an empty control group answer as no baseline runs', async () => {
    mockFetch(200, null, '');
    assert.equal(await client.getControlGroup('run 1'), null);
    mockFetch(500, null, 'boom');
    await assert.rejects(client.getControlGroup('run 1'), /500/);
  });

  // ─── Auth headers ──────────────────────────────────────────────────────────

  describe('authentication', () => {
    it('sends Authorization header when API key is set', async () => {
      const fetchMock = mockFetch(200, { test_run_id: 'run-1' });
      await client.getTestRun('run-1');

      const call = fetchMock.mock.calls[0] as { arguments: unknown[] };
      const options = call.arguments[1] as RequestInit;
      const headers = options.headers as Record<string, string>;
      assert.equal(headers['Authorization'], 'Bearer test-api-key');
    });

    it('omits Authorization header when API key is empty', async () => {
      const noKeyClient = new PerfanaClient('http://localhost:3001/api', '');
      const fetchMock = mockFetch(200, { test_run_id: 'run-1' });
      await noKeyClient.getTestRun('run-1');

      const call = fetchMock.mock.calls[0] as { arguments: unknown[] };
      const options = call.arguments[1] as RequestInit;
      const headers = options.headers as Record<string, string>;
      assert.equal(headers['Authorization'], undefined);
    });
  });

  // ─── getTestRun ────────────────────────────────────────────────────────────

  describe('getTestRun', () => {
    it('fetches from correct URL', async () => {
      const fetchMock = mockFetch(200, { test_run_id: 'my-run' });
      await client.getTestRun('my-run');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.equal(url, 'http://localhost:3001/api/test-runs/my-run');
    });

    it('encodes special characters in test run ID', async () => {
      const fetchMock = mockFetch(200, { test_run_id: 'run with spaces' });
      await client.getTestRun('run with spaces');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('run%20with%20spaces'));
    });

    it('throws on 404', async () => {
      mockFetch(404, { message: 'Not found' });
      await assert.rejects(
        () => client.getTestRun('nonexistent'),
        (err: Error) => {
          assert.ok(err.message.includes('404'));
          return true;
        },
      );
    });

    it('throws on 500', async () => {
      mockFetch(500, { message: 'Server error' });
      await assert.rejects(
        () => client.getTestRun('run-1'),
        (err: Error) => {
          assert.ok(err.message.includes('500'));
          return true;
        },
      );
    });
  });

  // ─── getRecentRuns ─────────────────────────────────────────────────────────

  describe('getRecentRuns', () => {
    it('sends correct pagination params', async () => {
      const fetchMock = mockFetch(200, { data: [] });
      await client.getRecentRuns('MyApp', 'production', 'loadtest', 5);

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('sortBy=startTime'));
      assert.ok(url.includes('sortOrder=DESC'));
      assert.ok(url.includes('pageSize=50'));
    });

    it('filters by system_under_test name', async () => {
      mockFetch(200, {
        data: [
          { test_run_id: 'r1', systems_under_test: { name: 'MyApp' }, test_environment: 'prod', workload: 'load' },
          { test_run_id: 'r2', systems_under_test: { name: 'OtherApp' }, test_environment: 'prod', workload: 'load' },
          { test_run_id: 'r3', systems_under_test: { name: 'MyApp' }, test_environment: 'staging', workload: 'load' },
        ],
      });
      const result = await client.getRecentRuns('MyApp', 'prod', 'load', 10);

      assert.equal(result.length, 1);
      assert.equal(result[0].test_run_id, 'r1');
    });

    it('respects limit', async () => {
      mockFetch(200, {
        data: [
          { test_run_id: 'r1', systems_under_test: { name: 'App' }, test_environment: 'prod', workload: 'load' },
          { test_run_id: 'r2', systems_under_test: { name: 'App' }, test_environment: 'prod', workload: 'load' },
          { test_run_id: 'r3', systems_under_test: { name: 'App' }, test_environment: 'prod', workload: 'load' },
        ],
      });
      const result = await client.getRecentRuns('App', 'prod', 'load', 2);

      assert.equal(result.length, 2);
    });

    it('returns empty when no matches', async () => {
      mockFetch(200, { data: [] });
      const result = await client.getRecentRuns('NoSuch', 'prod', 'load');

      assert.equal(result.length, 0);
    });

    it('caps pageSize at 100', async () => {
      const fetchMock = mockFetch(200, { data: [] });
      await client.getRecentRuns('App', 'prod', 'load', 50);

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      // limit * 10 = 500, capped at 100
      assert.ok(url.includes('pageSize=100'));
    });
  });

  // ─── getTransactionStats ───────────────────────────────────────────────────

  describe('getTransactionStats', () => {
    it('includes excludeRampUp param', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getTransactionStats('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('excludeRampUp=true'));
    });

    it('includes sinceMinutes when provided', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getTransactionStats('run-1', 10);

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('sinceMinutes=10'));
    });

    it('omits sinceMinutes when not provided', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getTransactionStats('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(!url.includes('sinceMinutes'));
    });
  });

  // ─── getTestRunConfigs ─────────────────────────────────────────────────────

  describe('getTestRunConfigs', () => {
    it('fetches from correct URL', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getTestRunConfigs('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.equal(url, 'http://localhost:3001/api/test-runs/run-1/configs');
    });
  });

  // ─── getCheckResults ───────────────────────────────────────────────────────

  describe('getCheckResults', () => {
    it('fetches from correct URL', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getCheckResults('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.equal(url, 'http://localhost:3001/api/test-runs/run-1/check-results');
    });
  });

  // ─── getAdaptConclusion ────────────────────────────────────────────────────

  describe('getAdaptConclusion', () => {
    it('fetches from correct URL', async () => {
      const fetchMock = mockFetch(200, { conclusion: 'pass' });
      await client.getAdaptConclusion('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.equal(url, 'http://localhost:3001/api/adapt/conclusion/run-1/enriched');
    });
  });

  // ─── Empty-body / invalid-JSON guard (PerfanaClient.get) ──────────────────

  describe('empty-body and invalid-JSON guard', () => {
    it('throws descriptive error when API returns empty body on 200', async () => {
      mockFetch(200, null, '');
      await assert.rejects(
        () => client.getAdaptConclusion('run-3'),
        (err: Error) => {
          assert.ok(err.message.includes('empty body'), `unexpected: ${err.message}`);
          assert.ok(err.message.includes('/adapt/conclusion/run-3/enriched'));
          assert.ok(err.message.includes('status: 200'));
          return true;
        },
      );
    });

    it('throws descriptive error when API returns whitespace-only body', async () => {
      mockFetch(200, null, '   \n  ');
      await assert.rejects(
        () => client.getAdaptConclusion('run-4'),
        (err: Error) => {
          assert.ok(err.message.includes('empty body'), `unexpected: ${err.message}`);
          return true;
        },
      );
    });

    it('throws descriptive error when API returns non-JSON body', async () => {
      mockFetch(200, null, 'not valid json {{{');
      await assert.rejects(
        () => client.getAdaptConclusion('run-5'),
        (err: Error) => {
          assert.ok(err.message.includes('invalid JSON'), `unexpected: ${err.message}`);
          assert.ok(err.message.includes('/adapt/conclusion/run-5/enriched'));
          return true;
        },
      );
    });

    it('returns parsed data when body is valid JSON', async () => {
      const payload = { conclusion: 'passed', regressions: [] };
      mockFetch(200, payload);
      const result = await client.getAdaptConclusion('run-6');
      assert.deepEqual(result, payload);
    });
  });

  // ─── getTrackedRegressions ─────────────────────────────────────────────────

  describe('getTrackedRegressions', () => {
    it('passes testRunId as query param', async () => {
      const fetchMock = mockFetch(200, { regressions: [] });
      await client.getTrackedRegressions('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('testRunId=run-1'));
    });
  });

  // ─── getDeepLinks ──────────────────────────────────────────────────────────

  describe('getDeepLinks', () => {
    it('fetches test run then deep links then resolves each', async () => {
      const fetchMock = mockFetchSequence([
        // 1. getTestRun
        {
          status: 200,
          body: {
            test_run_id: 'run-1',
            system_under_test_id: 'sut-1',
            test_environment: 'prod',
            workload: 'load',
          },
        },
        // 2. deep-links list
        {
          status: 200,
          body: [{ id: 'dl-1', name: 'Grafana', url: 'http://grafana/d/1', tags: [] }],
        },
        // 3. resolve dl-1
        {
          status: 200,
          body: { id: 'dl-1', name: 'Grafana', url: 'http://grafana/d/1?from=...', tags: [], hasUnresolvedVariables: false },
        },
      ]);

      const result = await client.getDeepLinks('run-1');

      assert.equal(result.length, 1);
      assert.equal(result[0].id, 'dl-1');
      assert.equal(fetchMock.mock.calls.length, 3);
    });

    it('skips failed individual resolve calls', async () => {
      mockFetchSequence([
        // 1. getTestRun
        {
          status: 200,
          body: {
            test_run_id: 'run-1',
            system_under_test_id: 'sut-1',
            test_environment: 'prod',
            workload: 'load',
          },
        },
        // 2. deep-links list
        {
          status: 200,
          body: [
            { id: 'dl-1', name: 'Link1', url: 'http://a', tags: [] },
            { id: 'dl-2', name: 'Link2', url: 'http://b', tags: [] },
          ],
        },
        // 3. resolve dl-1 — succeeds
        {
          status: 200,
          body: { id: 'dl-1', name: 'Link1', url: 'http://a', tags: [], hasUnresolvedVariables: false },
        },
        // 4. resolve dl-2 — fails
        { status: 500, body: { message: 'error' } },
      ]);

      const result = await client.getDeepLinks('run-1');

      // Only the successful one should be returned
      assert.equal(result.length, 1);
      assert.equal(result[0].id, 'dl-1');
    });
  });

  // ─── getConnectedSources ──────────────────────────────────────────────────

  describe('getConnectedSources', () => {
    it('fetches from correct URL', async () => {
      const body = { grafana: { available: true }, tempo: { available: false }, pyroscope: { available: false }, dynatrace: { available: false } };
      const fetchMock = mockFetch(200, body);
      await client.getConnectedSources('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.equal(url, 'http://localhost:3001/api/test-runs/run-1/data-sources');
    });

    it('throws on 404', async () => {
      mockFetch(404, { message: 'Not found' });
      await assert.rejects(
        () => client.getConnectedSources('nonexistent'),
        (err: Error) => { assert.ok(err.message.includes('404')); return true; },
      );
    });
  });

  // ─── getSlowTraces ────────────────────────────────────────────────────────

  describe('getSlowTraces', () => {
    it('fetches with default params', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getSlowTraces('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('/test-runs/run-1/traces/slow'));
      assert.ok(url.includes('limit=10'));
    });

    it('includes service filter when provided', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getSlowTraces('run-1', 'checkout-service', 5);

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('service=checkout-service'));
      assert.ok(url.includes('limit=5'));
    });
  });

  // ─── getTraceSummary / compareTraces ──────────────────────────────────────

  describe('getTraceSummary', () => {
    it('sends the request filter and the window, leaving out what was not given', async () => {
      const fetchMock = mockFetch(200, { totalCount: 0, analyzedCount: 0, durationMs: null, samples: [] });
      await client.getTraceSummary('run-1', { service: 'checkout', scenario: 'Checkout', transaction: 'T04' });

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('/test-runs/run-1/traces/summary?'));
      assert.ok(url.includes('service=checkout'));
      assert.ok(url.includes('transaction=T04'));
      assert.ok(!url.includes('sampler='));
      assert.ok(!url.includes('startTime='));
      assert.ok(!url.includes('undefined'));
    });

    it('passes a window through as given', async () => {
      const fetchMock = mockFetch(200, {});
      await client.getTraceSummary('run-1', {
        service: 'checkout', scenario: 'Checkout', transaction: 'T04',
        startTime: '2026-12-01T10:15:00.000Z', endTime: '2026-12-01T10:30:00.000Z',
      });

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('startTime=2026-12-01T10%3A15%3A00.000Z'));
      assert.ok(url.includes('endTime=2026-12-01T10%3A30%3A00.000Z'));
    });
  });

  describe('compareTraces', () => {
    it('sends the baseline run with the request filter', async () => {
      const fetchMock = mockFetch(200, {});
      await client.compareTraces('run-1', 'run-0', { service: 'checkout', scenario: 'Checkout', transaction: 'T04', sampler: 'POST /pay' });

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('/test-runs/run-1/traces/compare?'));
      assert.ok(url.includes('baselineTestRunId=run-0'));
      assert.ok(url.includes('sampler=POST+%2Fpay'));
    });
  });

  // ─── getErrorTraces ───────────────────────────────────────────────────────

  describe('getErrorTraces', () => {
    it('fetches from correct URL with params', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getErrorTraces('run-1', 'api-gateway', 20);

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('/test-runs/run-1/traces/errors'));
      assert.ok(url.includes('service=api-gateway'));
      assert.ok(url.includes('limit=20'));
    });

    it('omits service when not provided', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getErrorTraces('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(!url.includes('service='));
    });
  });

  // ─── getTraceDetail ───────────────────────────────────────────────────────

  describe('getTraceDetail', () => {
    it('fetches from correct URL', async () => {
      const fetchMock = mockFetch(200, { traceId: 'abc123', spans: [], durationMs: 100, spanCount: 0 });
      await client.getTraceDetail('run-1', 'abc123');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.equal(url, 'http://localhost:3001/api/test-runs/run-1/traces/abc123');
    });

    it('encodes traceId with special chars', async () => {
      const fetchMock = mockFetch(200, { traceId: 'a/b', spans: [], durationMs: 0, spanCount: 0 });
      await client.getTraceDetail('run-1', 'a/b');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('a%2Fb'));
    });
  });

  // ─── getFlamegraph ────────────────────────────────────────────────────────

  describe('getFlamegraph', () => {
    it('sends service and default detailLevel', async () => {
      const fetchMock = mockFetch(200, { collapsedStacks: '', stackCount: 0, truncated: false, totalSamples: 0 });
      await client.getFlamegraph('run-1', 'my-app');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('service=my-app'));
      assert.ok(url.includes('detailLevel=summary'));
    });

    it('sends full detailLevel when specified', async () => {
      const fetchMock = mockFetch(200, { collapsedStacks: '', stackCount: 0, truncated: false, totalSamples: 0 });
      await client.getFlamegraph('run-1', 'my-app', 'full');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('detailLevel=full'));
    });
  });

  // ─── compareFlamegraphs ───────────────────────────────────────────────────

  describe('compareFlamegraphs', () => {
    it('sends the baseline and service, and the profiler only when given', async () => {
      const fetchMock = mockFetch(200, { increases: [], decreases: [] });
      await client.compareFlamegraphs('run-2', 'run-1', 'my-app');
      await client.compareFlamegraphs('run-2', 'run-1', 'my-app', 'memory:x');

      const urls = fetchMock.mock.calls.map((c) => (c as { arguments: unknown[] }).arguments[0] as string);
      assert.ok(urls[0]?.includes('/test-runs/run-2/flamegraph/compare?baselineTestRunId=run-1&service=my-app'));
      assert.ok(!urls[0]?.includes('profiler'));
      assert.ok(urls[1]?.includes('profiler=memory%3Ax'));
    });
  });

  // ─── getHotspots ──────────────────────────────────────────────────────────

  describe('getHotspots', () => {
    it('sends service and default limit', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getHotspots('run-1', 'my-app');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('service=my-app'));
      assert.ok(url.includes('limit=20'));
    });

    it('respects custom limit', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getHotspots('run-1', 'my-app', 5);

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('limit=5'));
    });
  });

  // ─── getDashboardSnapshot ─────────────────────────────────────────────────

  describe('getDashboardSnapshot', () => {
    it('sends dashboard as query param', async () => {
      const fetchMock = mockFetch(200, { dashboardName: 'CPU', panels: [] });
      await client.getDashboardSnapshot('run-1', 'Docker container metrics');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.ok(url.includes('/test-runs/run-1/dashboard-snapshot'));
      assert.ok(url.includes('dashboard=Docker+container+metrics'));
    });
  });

  // ─── getDynatraceProblems ─────────────────────────────────────────────────

  describe('getDynatraceProblems', () => {
    it('fetches from correct URL', async () => {
      const fetchMock = mockFetch(200, []);
      await client.getDynatraceProblems('run-1');

      const url = (fetchMock.mock.calls[0] as { arguments: unknown[] }).arguments[0] as string;
      assert.equal(url, 'http://localhost:3001/api/test-runs/run-1/dynatrace/problems');
    });

    it('returns parsed problems array', async () => {
      const problems = [{ problemId: 'P-1', title: 'High CPU', severity: 'ERROR', status: 'OPEN', impact: 'APPLICATION', startTime: '2024-01-01T00:00:00Z', endTime: null, affectedEntities: [] }];
      mockFetch(200, problems);
      const result = await client.getDynatraceProblems('run-1');

      assert.equal(result.length, 1);
      assert.equal(result[0].problemId, 'P-1');
    });
  });
});

describe('PerfanaClient timeout', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('turns a hung request into a readable error instead of hanging', async () => {
    // A fetch that only ever settles when its signal aborts. AbortSignal.timeout's timer is
    // unref'd, and this stub opens no socket, so a ref'd keep-alive stands in for the socket a
    // real fetch holds; without it the event loop drains and the runner cancels the test.
    globalThis.fetch = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        const keepAlive = setTimeout(() => {}, 10_000);
        init.signal!.addEventListener('abort', () => {
          clearTimeout(keepAlive);
          reject(init.signal!.reason);
        });
      })) as unknown as typeof fetch;
    const slow = new PerfanaClient('http://localhost:3001/api', 'k', 20);
    await assert.rejects(slow.getTestRun('run-1'), /did not answer \/test-runs\/run-1 within 20 ms/);
  });
});
