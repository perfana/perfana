import { createJiraIssue, issueUrl, JiraConnection, jiraIssueTypes, jiraRequiredFields } from '../jira.client';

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
});
