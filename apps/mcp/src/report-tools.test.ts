import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PerfanaClient } from './perfana-client.js';
import { generateReport, listReportTemplates } from './report-tools.js';

const originalFetch = globalThis.fetch;
type Call = { url: string; init: { method?: string; body?: string } };

/** Answers each request with the next queued body, keyed by a URL substring. */
function mockFetch(routes: Array<[string, unknown]>) {
  const calls: Call[] = [];
  globalThis.fetch = mock.fn(async (url: string, init: Call['init']) => {
    calls.push({ url, init });
    const i = routes.findIndex(([k]) => url.includes(k));
    assert.notEqual(i, -1, `unexpected request ${url}`);
    const [, body] = routes.splice(i, 1)[0];
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  }) as unknown as typeof fetch;
  return calls;
}

const textOf = (r: { content: Array<{ text: string }> }) => JSON.parse(r.content[0].text);
const noSleep = async () => {};

describe('report tools', () => {
  const client = new PerfanaClient('http://api', 'key');
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("lists the templates of the run's own scope", async () => {
    const calls = mockFetch([
      ['/test-runs/', { system_under_test_id: 'sut-1', test_environment: 'acc', workload: 'load test' }],
      ['/report-templates/summaries', [{ id: 't1', name: 'Nightly', section_count: 7, is_default: true }]],
    ]);
    const out = textOf(await listReportTemplates(client, { testRunId: 'shop-1' }));
    assert.equal(calls[1].url, 'http://api/report-templates/summaries?system_id=sut-1&test_environment=acc&workload=load+test');
    assert.deepEqual(out.templates, [{ id: 't1', name: 'Nightly', sections: 7, isDefault: true }]);
    assert.equal(out.note, undefined);
  });

  it('starts generation, polls until rendered and never returns the HTML', async () => {
    const calls = mockFetch([
      ['/reports/generate', { report_id: 'r1', status: 'pending' }],
      ['/reports/r1', { id: 'r1', name: 'Nightly', status: 'processing' }],
      ['/reports/r1', { id: 'r1', name: 'Nightly', status: 'html_complete', share_enabled: false, html_content: '<html>' }],
    ]);
    const out = textOf(await generateReport(client, 'http://web', { testRunId: 'shop 1', templateName: 'Nightly', language: 'nl' }, noSleep));
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].init.body!), { test_run_id: 'shop 1', template_name: 'Nightly', language: 'nl' });
    assert.equal(out.status, 'html_complete');
    assert.equal(out.link, 'http://web/test-runs/shop%201');
    assert.equal(out.html_content, undefined);
    assert.equal(calls.length, 3);
  });

  it('reports a failure with its reason', async () => {
    mockFetch([
      ['/reports/generate', { report_id: 'r2', status: 'pending' }],
      ['/reports/r2', { id: 'r2', name: 'x', status: 'failed', error_message: 'Template has no sections' }],
    ]);
    const out = textOf(await generateReport(client, 'http://web', { testRunId: 'shop-1' }, noSleep));
    assert.equal(out.error, 'Template has no sections');
  });

  it('stops waiting at the deadline and says not to retry', async () => {
    const calls = mockFetch([
      ['/reports/generate', { report_id: 'r3', status: 'pending' }],
      ['/reports/r3', { id: 'r3', name: 'x', status: 'processing' }],
    ]);
    const out = textOf(await generateReport(client, 'http://web', { testRunId: 'shop-1', waitSeconds: 0 }, noSleep));
    assert.equal(out.status, 'processing');
    assert.match(out.next, /do not call generate_report again/);
    assert.equal(calls.length, 2);
  });
});
