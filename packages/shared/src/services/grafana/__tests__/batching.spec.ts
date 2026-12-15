import { batchPanelQueries, processBatchedResponses } from '../batching';

/**
 * A batch Grafana refused outright (401 bad credentials, 403, a proxy's 502) carries no
 * per-query `results`. Until this was handled every query read "No result found for query
 * A", the same words as a panel with no data, so an expired token or a stored API key that
 * overrode a working username/password was indistinguishable from an empty dashboard.
 */
describe('processBatchedResponses: batch-level HTTP errors', () => {
  const panel = {
    test_run_id: 'run-1',
    application_dashboard_id: 'ad-1',
    dashboard_uid: 'uid-1',
    panel_id: 1,
    panel_title: 'Pods CPU',
    dashboard_label: 'K8s',
    benchmark_ids: null,
    errors: null,
    requests: [{
      endpoint: '/api/ds/query',
      method: 'POST',
      request_body: { queries: [{ refId: 'A', expr: 'a' }, { refId: 'B', expr: 'b' }], from_: '2026-01-01T00:00:00Z', to: '2026-01-01T01:00:00Z' },
    }],
    updated_at: new Date(),
  } as unknown as Parameters<typeof batchPanelQueries>[0][number];

  it('reports every query of a rejected batch with its status and Grafana\'s message', () => {
    const batches = batchPanelQueries([panel], 20);
    const [result] = processBatchedResponses(batches, [{ status: 401, response: { message: 'Unauthorized', traceID: '' } }]);

    expect(result.data).toBeNull();
    expect(result.errors).toHaveLength(2);
    for (const e of result.errors!) {
      expect(e).toMatchObject({ status_code: 401, type: 'batchError', message: 'Grafana answered HTTP 401: Unauthorized' });
    }
  });

  it('still judges queries one by one when an error status carries results', () => {
    const batches = batchPanelQueries([panel], 20);
    const [a, b] = batches[0].ref_id_mapping.map((m) => m.ref_id);
    const response = { status: 400, response: { results: { [a]: { status: 400, error: 'bad query' }, [b]: { frames: [] } } } };

    const [result] = processBatchedResponses(batches, [response]);

    expect(result.errors).toEqual([expect.objectContaining({ type: 'requestError', status_code: 400, detail: 'bad query' })]);
  });

  it('leaves a 200 with a missing query as missingResult', () => {
    const batches = batchPanelQueries([panel], 20);
    const [, b] = batches[0].ref_id_mapping.map((m) => m.ref_id);
    const [result] = processBatchedResponses(batches, [{ status: 200, response: { results: { [b]: { frames: [] } } } }]);

    expect(result.errors).toEqual([expect.objectContaining({ type: 'missingResult' })]);
  });
});
