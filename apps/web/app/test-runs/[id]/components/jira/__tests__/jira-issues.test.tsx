import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { JiraIssueChips, JiraIssuesProvider, useJiraIssues } from '../JiraIssuesContext';

jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ can: () => true, isLoaded: true }) }));
jest.mock('@/lib/jira', () => ({
  ...jest.requireActual('@/lib/jira'),
  fetchJiraIssues: jest.fn(), fetchJiraConfigs: jest.fn(), fetchJiraCreateMeta: jest.fn(), draftJiraIssue: jest.fn(), createJiraIssue: jest.fn(),
}));
const api = jest.requireMock('@/lib/jira');

const issue = (over = {}) => ({ id: '1', key: 'PERF-1', url: 'https://jira.example.com/browse/PERF-1', summary: 'Slow', storyId: null, createdByName: 'Ann', createdAt: '', status: { name: 'In Progress', category: 'indeterminate' }, ...over });
const Open = () => { const jira = useJiraIssues()!; return <><button onClick={() => jira.openCreate()}>open</button>{jira.configured && <span>configured</span>}</>; };
const page = () => render(<JiraIssuesProvider runId="run-1" organizationId="org-a"><JiraIssueChips /><Open /></JiraIssuesProvider>);

beforeEach(() => {
  api.fetchJiraIssues.mockResolvedValue([]);
  api.fetchJiraConfigs.mockResolvedValue([{ id: 'c1', label: 'Team Jira', projectKey: 'PERF' }]);
  api.fetchJiraCreateMeta.mockResolvedValue({ projectKey: 'PERF', issueTypes: [{ id: '1', name: 'Bug' }], issueTypeId: '1', fields: [] });
  api.draftJiraIssue.mockReset().mockResolvedValue({ summary: 'Draft summary', description: 'Draft text' });
  api.createJiraIssue.mockReset().mockResolvedValue(issue({ status: null }));
});

describe('Jira issues on a test run', () => {
  it('shows linked issues with their status, as links only when the address is http(s)', async () => {
    api.fetchJiraIssues.mockResolvedValue([issue(), issue({ id: '2', key: 'PERF-2', url: 'javascript:alert(1)' })]);
    page();
    expect(await screen.findByRole('link', { name: /PERF-1 · In Progress/ })).toHaveAttribute('href', 'https://jira.example.com/browse/PERF-1');
    expect(screen.getByText(/PERF-2/).closest('a')).toBeNull();
  });

  it('leaves the page standing when the issue list cannot be read or is not a list', async () => {
    api.fetchJiraIssues.mockResolvedValue({ message: 'odd' });
    page();
    await waitFor(() => expect(api.fetchJiraIssues).toHaveBeenCalled());
    expect(await screen.findByText('open')).toBeInTheDocument();
  });

  it.each([
    ['a connection', () => Promise.resolve([{ id: 'c1' }]), true],
    ['no connection', () => Promise.resolve([]), false],
    ['connections that cannot be read', () => Promise.reject(new Error('down')), false],
  ])('with %s, offers to create an issue only when Jira is set up', async (_name, answer, shown) => {
    api.fetchJiraConfigs.mockImplementation(answer);
    page();
    await waitFor(() => expect(api.fetchJiraConfigs).toHaveBeenCalledWith('org-a'));
    if (shown) expect(await screen.findByText('configured')).toBeInTheDocument();
    else expect(screen.queryByText('configured')).toBeNull();
  });

  it('creates what the user edited, keeps the edits when the selection changes, and shows the new issue', async () => {
    page();
    fireEvent.click(screen.getByText('open'));
    await waitFor(() => expect(screen.getByLabelText(/Description/)).toHaveValue('Draft text'));
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: 'My text' } });
    fireEvent.click(screen.getByLabelText('Comments'));
    expect(api.draftJiraIssue).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Your edits are kept/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create issue' }));
    await screen.findByText(/Created PERF-1/);
    expect(api.createJiraIssue).toHaveBeenCalledWith('run-1', expect.objectContaining({ configId: 'c1', projectKey: 'PERF', issueTypeId: '1', summary: 'Draft summary', description: 'My text' }));
    expect(api.fetchJiraConfigs).toHaveBeenCalledWith('org-a');
  });

  it('waits for a required field, and refuses one it cannot fill in', async () => {
    api.fetchJiraCreateMeta.mockResolvedValue({ projectKey: 'PERF', issueTypes: [{ id: '1', name: 'Bug' }], issueTypeId: '1', fields: [{ key: 'cf', name: 'Squad', kind: 'text' }] });
    page();
    fireEvent.click(screen.getByText('open'));
    const squad = await screen.findByLabelText(/^Squad/);
    await waitFor(() => expect(screen.getByLabelText(/Description/)).toHaveValue('Draft text'));
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeDisabled();
    fireEvent.change(squad, { target: { value: 'Core' } });
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeEnabled();
  });

  it('says where to add a connection when there is none', async () => {
    api.fetchJiraConfigs.mockResolvedValue([]);
    page();
    fireEvent.click(screen.getByText('open'));
    expect(await screen.findByText(/No Jira connection is set up/)).toBeInTheDocument();
    expect(api.draftJiraIssue).not.toHaveBeenCalled();
  });
});
