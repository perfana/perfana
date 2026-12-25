// Jira issues API client. Docs: docs/reference/Features/Jira Issues.md

import { authenticatedFetch } from './api';

export const JIRA_MASK = '[MASKED]';

export type JiraDeployment = 'cloud' | 'datacenter';

export interface JiraConfig {
  id: string;
  label: string;
  baseUrl: string;
  deployment: JiraDeployment;
  /** Cloud with a token that has scopes: the site's id; requests then go through api.atlassian.com. */
  cloudId: string | null;
  username: string | null;
  /** Always '[MASKED]'. Send the mask back unchanged to keep the stored token. */
  apiToken: string;
  projectKey: string;
  issueType: string;
  useProxy: boolean;
  organizationId: string;
}

export type JiraConfigInput = Omit<JiraConfig, 'id' | 'organizationId'> & { organizationId?: string };

export interface JiraRequiredField {
  key: string;
  name: string;
  kind: 'text' | 'number' | 'date' | 'select' | 'multiselect' | 'unsupported';
  options?: Array<{ id: string; label: string }>;
}

export interface JiraCreateMeta {
  projectKey: string;
  issueTypes: Array<{ id: string; name: string }>;
  issueTypeId: string | null;
  fields: JiraRequiredField[];
}

export type JiraIssueSection = 'slos' | 'regressions' | 'errors' | 'comments';

export interface LinkedJiraIssue {
  id: string;
  key: string;
  url: string;
  summary: string;
  storyId: string | null;
  createdByName: string;
  createdAt: string;
  /** Null when Jira could not be asked. `category` is Jira's own: new, indeterminate or done. */
  status: { name: string; category: string | null } | null;
  /** Only on a just created issue: charts or the PDF that did not arrive. */
  warning?: string;
}

export type FoundJiraIssue = Pick<LinkedJiraIssue, 'key' | 'summary' | 'status'>;

export interface JiraIssueLink {
  configId: string;
  /** Key, or the address of the issue in Jira. */
  issue: string;
  comment: string;
  storyId?: string;
  reportId?: string;
}

export interface NewJiraIssue {
  configId: string;
  projectKey: string;
  issueTypeId: string;
  summary: string;
  description: string;
  storyId?: string;
  /** The report the description was made from; its charts and PDF are attached. */
  reportId?: string;
  fields?: Record<string, string | string[]>;
}

async function call<T>(url: string, fallback: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await authenticatedFetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    // A 400 carries Jira's own reason.
    const message = ((await res.json().catch(() => null)) as { message?: string | string[] } | null)?.message;
    throw new Error((Array.isArray(message) ? message.join('; ') : message) || `${fallback}: ${res.statusText}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** A stored issue URL as an href, or undefined when it is not plain http(s). */
export const safeJiraHref = (url: string | null | undefined): string | undefined =>
  url && /^https?:\/\//i.test(url) ? url : undefined;

export const fetchJiraConfigs = (organizationId?: string | null) =>
  call<JiraConfig[]>(`/jira/configs${organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : ''}`, 'Failed to fetch Jira connections');

/** The connections a run can use; `projectKey` is the project of its system, or else the connection's. */
export const fetchJiraRunConfigs = (runId: string) =>
  call<JiraConfig[]>(`/jira/test-runs/${encodeURIComponent(runId)}/configs`, 'Failed to fetch Jira connections');

export const createJiraConfig = (input: JiraConfigInput) =>
  call<JiraConfig>('/jira/configs', 'Failed to create the Jira connection', 'POST', input);

export const updateJiraConfig = (id: string, input: Partial<JiraConfigInput>) =>
  call<JiraConfig>(`/jira/configs/${id}`, 'Failed to update the Jira connection', 'PATCH', input);

export const deleteJiraConfig = (id: string) => call<void>(`/jira/configs/${id}`, 'Failed to delete the Jira connection', 'DELETE');

export const testJiraConnection = (input: Omit<JiraConfigInput, 'label'>) =>
  call<{ success: boolean; message: string }>('/jira/configs/test-connection', 'Connection test failed', 'POST', input);

export const testSavedJiraConnection = (id: string) =>
  call<{ success: boolean; message: string }>(`/jira/configs/${id}/test-connection`, 'Connection test failed', 'POST');

export const fetchJiraCreateMeta = (id: string, projectKey?: string, issueTypeId?: string) => {
  const query = new URLSearchParams({ ...(projectKey ? { projectKey } : {}), ...(issueTypeId ? { issueTypeId } : {}) }).toString();
  return call<JiraCreateMeta>(`/jira/configs/${id}/create-meta${query ? `?${query}` : ''}`, 'Failed to read the project from Jira');
};

export const draftJiraIssue = (runId: string, include: JiraIssueSection[], from: { storyId?: string; reportId?: string; asComment?: boolean } = {}) =>
  call<{ summary: string; description: string }>(`/jira/test-runs/${encodeURIComponent(runId)}/draft`, 'Failed to prepare the issue', 'POST', { include, ...from });

export const createJiraIssue = (runId: string, issue: NewJiraIssue) =>
  call<LinkedJiraIssue>(`/jira/test-runs/${encodeURIComponent(runId)}/issues`, 'Creating the Jira issue failed', 'POST', issue);

/** Existing issues by key, start of a key, address or words of the title; the last changed without a query. */
export const searchJiraIssues = (runId: string, configId: string, query: string) =>
  call<FoundJiraIssue[]>(`/jira/test-runs/${encodeURIComponent(runId)}/issues/search?configId=${configId}&q=${encodeURIComponent(query)}`, 'Failed to search issues in Jira');

export const linkJiraIssue = (runId: string, link: JiraIssueLink) =>
  call<LinkedJiraIssue>(`/jira/test-runs/${encodeURIComponent(runId)}/issues/link`, 'Linking the Jira issue failed', 'POST', link);

export const fetchJiraIssues = (runId: string) =>
  call<LinkedJiraIssue[]>(`/jira/test-runs/${encodeURIComponent(runId)}/issues`, 'Failed to fetch the Jira issues');
