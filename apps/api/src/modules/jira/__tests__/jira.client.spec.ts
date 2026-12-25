import { attachToJiraIssue, commentOnJiraIssue, createJiraIssue, issueUrl, JiraConnection, jiraIssue, searchJiraIssues, jiraIssueTypes, jiraRequiredFields, updateJiraDescription } from '../jira.client';

const DC: JiraConnection = { baseUrl: 'https://jira.example.com/jira', deployment: 'datacenter', apiToken: 'pat' };
const ISSUE = { projectKey: 'PERF', issueTypeId: '1', summary: 's', description: 'd' };

/** Answers each call from the list, in order, and records them. */
function fakeJira(...answers: Array<{ status?: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit & { headers: Record<string, string> } }> = [];
  const fetchImpl = (async (url: string, init: never) => {
    calls.push({ url, init });
    const a = answers[calls.length - 1]!;
    return new Response(typeof a.body === 'string' ? a.body : JSON.stringify(a.body), { status: a.status ?? 200 });
  }) as unknown as typeof fetch;
  return { calls, opts: { fetchImpl } };
}

describe('jira client', () => {
  it.each([
    ['Data Center PAT', DC, 'https://jira.example.com/jira/rest', 'Bearer pat'],
    ['Cloud account token', { baseUrl: 'https://a.atlassian.net', deployment: 'cloud', username: 'me@x', apiToken: 't' }, 'https://a.atlassian.net/rest', `Basic ${Buffer.from('me@x:t').toString('base64')}`],
    ['Cloud scoped token', { baseUrl: 'https://a.atlassian.net', deployment: 'cloud', cloudId: 'abc', apiToken: 't' }, 'https://api.atlassian.com/ex/jira/abc/rest', 'Bearer t'],
  ] as Array<[string, JiraConnection, string, string]>)('%s: address, credentials, no redirects', async (_n, conn, prefix, auth) => {
    const { calls, opts } = fakeJira({ body: { issueTypes: [] } });
    await jiraIssueTypes(conn, 'PERF', opts);
    expect(calls[0]!.url.startsWith(prefix)).toBe(true);
    expect(calls[0]!.init.headers.Authorization).toBe(auth);
    expect(calls[0]!.init.redirect).toBe('error');
  });

  it.each([
    ['a timeout', () => { throw new Error('timeout'); }],
    ["a proxy's 504", () => new Response('', { status: 504 })],
    ['a page instead of JSON', () => new Response('<html>')],
  ])('says the issue or comment may exist after %s, so nobody blindly tries again', async (_n, answer) => {
    const post = { fetchImpl: (async (_u: string, init: RequestInit) => (init.method === 'GET' ? new Response('{"fields":[]}') : answer())) as unknown as typeof fetch };
    await expect(createJiraIssue(DC, ISSUE, post)).rejects.toThrow(/the issue may exist already. Check in Jira/);
    await expect(commentOnJiraIssue(DC, 'PERF-1', 'x', post)).rejects.toThrow(/the comment may exist already. Check in Jira/);
  });

  it('does not say so when Jira refused, or was never asked to create anything', async () => {
    const refused = fakeJira({ body: { fields: [] } }, { status: 400, body: { errorMessages: ['no'] } });
    await expect(createJiraIssue(DC, ISSUE, refused.opts)).rejects.toThrow(/^Jira refused this: no$/);
    const down = { fetchImpl: (async () => { throw new Error('down'); }) as unknown as typeof fetch };
    await expect(createJiraIssue(DC, ISSUE, down)).rejects.toThrow(/^Could not reach Jira/);
  });

  it('links to the site, never the gateway', () => {
    expect(issueUrl({ baseUrl: 'https://a.atlassian.net/' }, 'PERF-1')).toBe('https://a.atlassian.net/browse/PERF-1');
  });

  it.each(['issueTypes', 'values'])('reads issue types from %s and leaves out sub-tasks', async (key) => {
    const { opts } = fakeJira({ body: { [key]: [{ id: 1, name: 'Bug' }, { id: 2, name: 'Sub', subtask: true }] } });
    expect(await jiraIssueTypes(DC, 'PERF', opts)).toEqual([{ id: '1', name: 'Bug' }]);
  });

  const FIELDS = [
    { fieldId: 'summary', name: 'Summary', required: true, schema: { type: 'string' } },
    { fieldId: 'priority', name: 'Priority', required: true, hasDefaultValue: true, schema: { type: 'priority' } },
    { fieldId: 'optional', name: 'Optional', required: false, schema: { type: 'string' } },
    { fieldId: 'components', name: 'Component', required: true, schema: { type: 'array', items: 'component' }, allowedValues: [{ id: '7', name: 'API' }] },
    { fieldId: 'labels', name: 'Labels', required: true, schema: { type: 'array', items: 'string' } },
    { fieldId: 'cf_1', name: 'Points', required: true, schema: { type: 'number' } },
  ];

  it('asks only for required fields it does not fill in and Jira has no default for', async () => {
    const { opts } = fakeJira({ body: { fields: FIELDS } });
    expect((await jiraRequiredFields(DC, 'PERF', '1', opts)).map((f) => [f.key, f.kind])).toEqual([['components', 'multiselect'], ['labels', 'text'], ['cf_1', 'number']]);
  });

  it('sends each field in the shape Jira expects, and nothing the caller made up', async () => {
    const { calls, opts } = fakeJira({ body: { fields: FIELDS } }, { status: 201, body: { key: 'PERF-9' } });
    const key = await createJiraIssue(DC, { ...ISSUE, fields: { components: ['7'], labels: 'perf, slow', cf_1: '3', assignee: 'boss' } }, opts);
    expect(key).toBe('PERF-9');
    expect(JSON.parse(calls[1]!.init.body as string).fields).toEqual({
      project: { key: 'PERF' }, issuetype: { id: '1' }, summary: 's', description: 'd', components: [{ id: '7' }], labels: ['perf', 'slow'], cf_1: 3,
    });
  });

  it('does not create when a required field is missing or cannot be filled in', async () => {
    const missing = fakeJira({ body: { fields: FIELDS } });
    await expect(createJiraIssue(DC, ISSUE, missing.opts)).rejects.toThrow('"Component"');
    expect(missing.calls).toHaveLength(1);
    const user = fakeJira({ body: { fields: [{ fieldId: 'cf_2', name: 'Owner', required: true, schema: { type: 'user' } }] } });
    await expect(createJiraIssue(DC, ISSUE, user.opts)).rejects.toThrow('cannot fill in');
  });

  it("passes on Jira's reason, and recognises a login page", async () => {
    const refused = fakeJira({ body: { fields: [] } }, { status: 400, body: { errorMessages: [], errors: { summary: 'too long' } } });
    await expect(createJiraIssue(DC, ISSUE, refused.opts)).rejects.toThrow('summary: too long');
    await expect(jiraIssueTypes(DC, 'PERF', fakeJira({ body: '<html>' }).opts)).rejects.toThrow('other than JSON');
  });

  it('uploads files as multipart in batches, and accepts the empty answer to an update', async () => {
    const { calls, opts } = fakeJira({ body: [] }, { body: [] });
    const files = Array.from({ length: 11 }, (_, i) => ({ filename: `chart-${i}.png`, data: Buffer.from('PNG'), contentType: 'image/png' }));
    await attachToJiraIssue(DC, 'PERF-1', files, opts);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toMatch(/\/issue\/PERF-1\/attachments$/);
    expect(calls[0]!.init.headers['X-Atlassian-Token']).toBe('no-check');
    expect(calls[0]!.init.headers['Content-Type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(String(calls[1]!.init.body)).toContain('name="file"; filename="chart-10.png"');

    const put = jest.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await updateJiraDescription(DC, 'PERF-1', 'text', { fetchImpl: put });
    expect(put.mock.calls[0][1]).toMatchObject({ method: 'PUT', body: '{"fields":{"description":"text"}}' });
  });

  it.each([['datacenter', '/search'], ['cloud', '/search/jql']] as const)('searches titles on %s, with nothing of the text left to act as JQL', async (deployment, path) => {
    const { calls, opts } = fakeJira({ body: { issues: [{ key: 'PERF-1', fields: { summary: 'Slow' } }] } });
    expect(await searchJiraIssues({ ...DC, deployment }, 'PERF', ['Slow"', ')', 'OR'], 50, opts)).toEqual([{ key: 'PERF-1', summary: 'Slow', status: null }]);
    expect(calls[0]!.url.endsWith(`/rest/api/2${path}`)).toBe(true);
    expect(JSON.parse(calls[0]!.init.body as string).jql).toBe('project = "PERF" AND (summary ~ "slow or" OR summary ~ "slow* or*") ORDER BY updated DESC');
  });

  it('reads an issue under the key Jira knows it by now, and comments on it', async () => {
    const { calls, opts } = fakeJira({ body: { key: 'NEW-7', fields: { summary: 'Slow', status: { name: 'Done', statusCategory: { key: 'done' } } } } }, { status: 201, body: { id: '1' } });
    expect(await jiraIssue(DC, 'OLD-7', opts)).toEqual({ key: 'NEW-7', summary: 'Slow', status: { name: 'Done', category: 'done' } });
    await commentOnJiraIssue(DC, 'NEW-7', 'solved', opts);
    expect(calls[1]!.url).toMatch(/\/issue\/NEW-7\/comment$/);
    expect(calls[1]!.init.body).toBe('{"body":"solved"}');
  });
});
