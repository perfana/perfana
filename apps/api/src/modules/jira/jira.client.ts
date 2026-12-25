import { describeFetchError } from '@perfana/shared/services/splunk/client';
import type { JiraDeployment } from '@perfana/shared/entities';
import { guardRefusal } from '../../common/security/guarded-fetch';

/**
 * The few Jira REST calls creating an issue or commenting on one needs. All of them are API v2 on both deployments: v2
 * takes the description as wiki markup on Cloud and Data Center alike, where v3 (Cloud only) wants
 * Atlassian Document Format. Data Center needs 8.14+ (personal access tokens).
 */

export interface JiraConnection {
  baseUrl: string;
  deployment: JiraDeployment;
  cloudId?: string | null;
  username?: string | null;
  apiToken: string;
}

export interface JiraRequestOptions {
  dispatcher?: unknown;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class JiraError extends Error {
  /** `unanswered`: the request went out but no usable answer came back, so Jira may have carried it out. */
  constructor(message: string, readonly status?: number, readonly unanswered = false) {
    super(message);
    this.name = 'JiraError';
  }
}

type JiraFieldKind = 'text' | 'number' | 'date' | 'select' | 'multiselect' | 'unsupported';

/** A field Jira requires for an issue type and Perfana does not fill in itself. */
export interface JiraRequiredField {
  key: string;
  name: string;
  kind: JiraFieldKind;
  options?: Array<{ id: string; label: string }>;
}

const authorization = (c: JiraConnection): string =>
  c.deployment === 'cloud' && c.username
    ? `Basic ${Buffer.from(`${c.username}:${c.apiToken}`).toString('base64')}`
    : `Bearer ${c.apiToken}`;

/** Scoped tokens answer 401 on the site URL and only work through the gateway. */
export const apiRoot = (c: Pick<JiraConnection, 'baseUrl' | 'deployment' | 'cloudId'>): string =>
  c.deployment === 'cloud' && c.cloudId ? `https://api.atlassian.com/ex/jira/${encodeURIComponent(c.cloudId)}` : c.baseUrl;

/** Browser address of an issue: always the site, never the gateway or a URL Jira answered with. */
export const issueUrl = (c: Pick<JiraConnection, 'baseUrl'>, key: string): string =>
  `${c.baseUrl.replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}`;

function reasonOf(body: string): string | undefined {
  try {
    const j = JSON.parse(body) as { errorMessages?: string[]; errors?: Record<string, string>; message?: string };
    const parts = [...(j.errorMessages ?? []), ...Object.entries(j.errors ?? {}).map(([k, v]) => `${k}: ${v}`)];
    return (parts.length ? parts.join('; ') : j.message)?.slice(0, 1000) || undefined;
  } catch {
    return undefined;
  }
}

interface RawBody { type: string; data: Buffer }

async function call<T>(c: JiraConnection, path: string, opts: JiraRequestOptions, body?: unknown, raw?: RawBody, method = body === undefined && !raw ? 'GET' : 'POST'): Promise<T> {
  const url = `${apiRoot(c)}/rest/api/2${path}`;
  let status: number;
  let ok: boolean;
  let text: string;
  try {
    const res = await (opts.fetchImpl ?? fetch)(url, {
      method,
      headers: {
        Authorization: authorization(c),
        Accept: 'application/json',
        // Jira's XSRF check refuses an upload without the second header.
        ...(raw ? { 'Content-Type': raw.type, 'X-Atlassian-Token': 'no-check' } : body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(raw ? { body: raw.data } : body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      // Never follow a redirect: the token must only ever reach the configured host.
      redirect: 'error',
      ...(opts.dispatcher ? { dispatcher: opts.dispatcher } : {}),
    } as RequestInit);
    ({ status, ok } = res);
    text = await res.text();
  } catch (err) {
    const refused = guardRefusal(err, url);
    throw new JiraError(refused ?? `Could not reach Jira at ${new URL(url).host}: ${describeFetchError(err)}`, undefined, !refused);
  }
  if (!ok) {
    const reason = reasonOf(text);
    if (status === 401) throw new JiraError('Jira rejected the credentials (401)', 401);
    if (status === 403) throw new JiraError(`The Jira account lacks permission for this (403)${reason ? `: ${reason}` : ''}`, 403);
    throw new JiraError(reason ? `Jira refused this: ${reason}` : `Jira answered HTTP ${status} to ${method} ${path.split('?')[0]}`, status, status >= 500);
  }
  if (status === 204) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // An SSO login page or a proxy's error page answers 200 with HTML.
    throw new JiraError(`Jira answered with something other than JSON. Is ${c.baseUrl} the Jira base URL?`, undefined, true);
  }
}

/** For a call that must not be repeated blindly: a timeout says nothing about whether Jira did it. */
async function once<T>(what: string, request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (err) {
    if (!(err instanceof JiraError) || !err.unanswered) throw err;
    throw new JiraError(`Jira gave no usable answer, so ${what} may exist already. Check in Jira before you try again. (${err.message})`, err.status, true);
  }
}

export async function jiraProjectName(c: JiraConnection, projectKey: string, opts: JiraRequestOptions = {}): Promise<string> {
  return (await call<{ name: string }>(c, `/project/${encodeURIComponent(projectKey)}`, opts)).name;
}

/** Issue types this account may create in the project, sub-tasks left out (they need a parent). */
export async function jiraIssueTypes(c: JiraConnection, projectKey: string, opts: JiraRequestOptions = {}): Promise<Array<{ id: string; name: string }>> {
  type Type = { id: string; name: string; subtask?: boolean };
  // Cloud answers `issueTypes`, Data Center `values`.
  const res = await call<{ issueTypes?: Type[]; values?: Type[] }>(c, `/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes?maxResults=200`, opts);
  return (res.issueTypes ?? res.values ?? []).filter((t) => !t.subtask).map(({ id, name }) => ({ id: String(id), name }));
}

interface MetaField {
  fieldId?: string;
  key?: string;
  name: string;
  required?: boolean;
  hasDefaultValue?: boolean;
  schema?: { type?: string; items?: string };
  allowedValues?: Array<{ id?: string | number; name?: string; value?: string }>;
}

const FILLED_IN = new Set(['project', 'issuetype', 'summary', 'description', 'reporter']);

function kindOf(f: MetaField): JiraFieldKind {
  const type = f.schema?.type;
  if (f.allowedValues?.length) return type === 'array' ? 'multiselect' : 'select';
  if (type === 'string') return 'text';
  if (type === 'number') return 'number';
  if (type === 'date') return 'date';
  // Labels are an array of plain strings without a list of allowed values.
  if (type === 'array' && f.schema?.items === 'string') return 'text';
  return 'unsupported';
}

/** Whether a 'text' field is really a list of strings (labels); Jira wants an array there. */
const isStringList = (f: MetaField): boolean => f.schema?.type === 'array' && !f.allowedValues?.length;

async function requiredMeta(c: JiraConnection, projectKey: string, issueTypeId: string, opts: JiraRequestOptions): Promise<MetaField[]> {
  const res = await call<{ fields?: MetaField[]; values?: MetaField[] }>(
    c, `/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(issueTypeId)}?maxResults=200`, opts);
  return (res.fields ?? res.values ?? []).filter((f) => {
    const key = f.fieldId ?? f.key;
    return key && f.required && !f.hasDefaultValue && !FILLED_IN.has(key);
  });
}

export async function jiraRequiredFields(c: JiraConnection, projectKey: string, issueTypeId: string, opts: JiraRequestOptions = {}): Promise<JiraRequiredField[]> {
  return (await requiredMeta(c, projectKey, issueTypeId, opts)).map((f) => ({
    key: (f.fieldId ?? f.key)!,
    name: f.name,
    kind: kindOf(f),
    ...(f.allowedValues?.length
      ? { options: f.allowedValues.filter((v) => v.id != null).map((v) => ({ id: String(v.id), label: v.name ?? v.value ?? String(v.id) })) }
      : {}),
  }));
}

export interface NewJiraIssue {
  projectKey: string;
  issueTypeId: string;
  summary: string;
  description: string;
  /** Values for the required fields, by field key; an option field takes option ids. */
  fields?: Record<string, string | string[]>;
}

/**
 * Creates the issue and returns its key. Only fields Jira says are required are sent from
 * `issue.fields`, so a caller cannot set anything else through the shared account.
 */
export async function createJiraIssue(c: JiraConnection, issue: NewJiraIssue, opts: JiraRequestOptions = {}): Promise<string> {
  const extra: Record<string, unknown> = {};
  for (const f of await requiredMeta(c, issue.projectKey, issue.issueTypeId, opts)) {
    const key = (f.fieldId ?? f.key)!;
    const kind = kindOf(f);
    if (kind === 'unsupported') {
      throw new JiraError(`Jira requires the field "${f.name}" for this issue type, and Perfana cannot fill in that kind of field. Pick another issue type, or make the field optional in Jira.`);
    }
    const given = [issue.fields?.[key] ?? []].flat().map((v) => v.trim()).filter(Boolean);
    if (given.length === 0) throw new JiraError(`Jira requires the field "${f.name}"`);
    if (kind === 'multiselect') extra[key] = given.map((id) => ({ id }));
    else if (kind === 'select') extra[key] = { id: given[0] };
    else if (kind === 'number') {
      const n = Number(given[0]);
      if (!Number.isFinite(n)) throw new JiraError(`"${f.name}" must be a number`);
      extra[key] = n;
    } else extra[key] = isStringList(f) ? given.flatMap((v) => v.split(/[\s,]+/)).filter(Boolean) : given[0];
  }
  const created = await once('the issue', call<{ key?: string }>(c, '/issue', opts, {
    fields: {
      ...extra,
      project: { key: issue.projectKey },
      issuetype: { id: issue.issueTypeId },
      summary: issue.summary,
      description: issue.description,
    },
  }));
  if (!created?.key) throw new JiraError('Jira did not answer with an issue key; check in Jira whether the issue was created');
  return created.key;
}

export interface JiraAttachment {
  filename: string;
  data: Buffer;
  contentType: string;
}

// Keep one upload well under a proxy's body limit.
const FILES_PER_REQUEST = 10;

export async function attachToJiraIssue(c: JiraConnection, key: string, files: JiraAttachment[], opts: JiraRequestOptions = {}): Promise<void> {
  for (let i = 0; i < files.length; i += FILES_PER_REQUEST) {
    const form = new FormData();
    for (const f of files.slice(i, i + FILES_PER_REQUEST)) form.append('file', new Blob([new Uint8Array(f.data)], { type: f.contentType }), f.filename);
    // Serialised here: the guarded fetch comes from the undici package and does not know Node's own FormData.
    const encoded = new Response(form);
    await call(c, `/issue/${encodeURIComponent(key)}/attachments`, { ...opts, timeoutMs: 120_000 }, undefined,
      { type: encoded.headers.get('content-type')!, data: Buffer.from(await encoded.arrayBuffer()) });
  }
}

export async function updateJiraDescription(c: JiraConnection, key: string, description: string, opts: JiraRequestOptions = {}): Promise<void> {
  await call(c, `/issue/${encodeURIComponent(key)}`, opts, { fields: { description } }, undefined, 'PUT');
}

export interface JiraIssueStatus {
  name: string;
  /** Jira's status category: `new`, `indeterminate` or `done`. */
  category: string | null;
}

interface IssueFields { summary?: string; status?: { name?: string; statusCategory?: { key?: string } } }

const statusOf = (s: IssueFields['status']): JiraIssueStatus | null => (s?.name ? { name: s.name, category: s.statusCategory?.key ?? null } : null);

export async function jiraIssueStatus(c: JiraConnection, key: string, opts: JiraRequestOptions = {}): Promise<JiraIssueStatus | null> {
  return statusOf((await call<{ fields?: IssueFields }>(c, `/issue/${encodeURIComponent(key)}?fields=status`, opts)).fields?.status);
}

export interface JiraIssue {
  key: string;
  summary: string;
  status: JiraIssueStatus | null;
}

/** The key Jira answers with can differ from the one asked for: a moved issue still answers to its old key. */
export async function jiraIssue(c: JiraConnection, key: string, opts: JiraRequestOptions = {}): Promise<JiraIssue> {
  const res = await call<{ key?: string; fields?: IssueFields }>(c, `/issue/${encodeURIComponent(key)}?fields=summary,status`, opts);
  return { key: res.key ?? key, summary: res.fields?.summary ?? '', status: statusOf(res.fields?.status) };
}

/** Issues of one project, last changed first; `words` narrows them to titles holding all of them, the start of a word included. */
export async function searchJiraIssues(c: JiraConnection, projectKey: string, words: string[], maxResults: number, opts: JiraRequestOptions = {}): Promise<JiraIssue[]> {
  // Letters and digits only, lower case: nothing in it can be JQL or a search operator.
  const clean = words.map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
  // A wildcard term is not stemmed, so whole words are searched as well.
  const title = clean.length ? ` AND (summary ~ "${clean.join(' ')}" OR summary ~ "${clean.map((w) => `${w}*`).join(' ')}")` : '';
  const jql = `project = "${projectKey.replace(/[^A-Za-z0-9_]/g, '')}"${title} ORDER BY updated DESC`;
  // Cloud removed /search (CHANGE-2046); Data Center has no /search/jql.
  const res = await call<{ issues?: Array<{ key: string; fields?: IssueFields }> }>(
    c, c.deployment === 'cloud' ? '/search/jql' : '/search', opts, { jql, fields: ['summary', 'status'], maxResults });
  return (res.issues ?? []).map((i) => ({ key: i.key, summary: i.fields?.summary ?? '', status: statusOf(i.fields?.status) }));
}

export async function commentOnJiraIssue(c: JiraConnection, key: string, body: string, opts: JiraRequestOptions = {}): Promise<void> {
  await once('the comment', call(c, `/issue/${encodeURIComponent(key)}/comment`, opts, { body }));
}
