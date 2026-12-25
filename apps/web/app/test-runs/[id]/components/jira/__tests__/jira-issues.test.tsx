import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { JiraIssueChips, JiraIssuesProvider, useJiraIssues } from '../JiraIssuesContext';

jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ can: () => true, isLoaded: true }) }));
jest.mock('@/lib/jira', () => ({
  ...jest.requireActual('@/lib/jira'),
  fetchJiraIssues: jest.fn(), fetchJiraConfigs: jest.fn(), fetchJiraRunConfigs: jest.fn(), fetchJiraCreateMeta: jest.fn(), draftJiraIssue: jest.fn(), createJiraIssue: jest.fn(), searchJiraIssues: jest.fn(), linkJiraIssue: jest.fn(),
}));
jest.mock('@/lib/api/reports', () => ({ ...jest.requireActual('@/lib/api/reports'), listReports: jest.fn() }));
const api = jest.requireMock('@/lib/jira');
const { listReports } = jest.requireMock('@/lib/api/reports');

const issue = (over = {}) => ({ id: '1', key: 'PERF-1', url: 'https://jira.example.com/browse/PERF-1', summary: 'Slow', storyId: null, createdByName: 'Ann', createdAt: '', status: { name: 'In Progress', category: 'indeterminate' }, ...over });
const Open = () => { const jira = useJiraIssues()!; return <><button onClick={() => jira.openCreate()}>open</button><button onClick={() => jira.openCreate({ report: { id: 'r1', name: 'Weekly' } })}>open report</button><button onClick={() => jira.openCreate({ existing: true })}>open existing</button><button onClick={() => jira.openCreate({ report: { id: 'r1', name: 'Weekly' }, existing: true })}>report to existing</button>{jira.configured && <span>configured</span>}</>; };
const page = () => render(<JiraIssuesProvider runId="run-1" organizationId="org-a"><JiraIssueChips /><Open /></JiraIssuesProvider>);

beforeEach(() => {
  listReports.mockResolvedValue({ items: [{ id: 'r1', name: 'Weekly', status: 'pdf_complete' }, { id: 'r2', name: 'Busy', status: 'processing' }] });
  api.fetchJiraIssues.mockResolvedValue([]);
  api.fetchJiraConfigs.mockResolvedValue([{ id: 'c1', label: 'Team Jira', projectKey: 'PERF' }]);
  api.fetchJiraRunConfigs.mockResolvedValue([{ id: 'c1', label: 'Team Jira', projectKey: 'PERF' }]);
  api.fetchJiraCreateMeta.mockResolvedValue({ projectKey: 'PERF', issueTypes: [{ id: '1', name: 'Bug' }], issueTypeId: '1', fields: [] });
  api.draftJiraIssue.mockReset().mockResolvedValue({ summary: 'Draft summary', description: 'Draft text' });
  api.searchJiraIssues.mockReset().mockResolvedValue([{ key: 'PERF-9', summary: 'Pool too small', status: { name: 'In Progress', category: 'indeterminate' } }]);
  api.linkJiraIssue.mockReset().mockResolvedValue(issue({ id: '9', key: 'PERF-9' }));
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
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('Draft text'));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'My text' } });
    fireEvent.click(screen.getByLabelText('Comments'));
    expect(api.draftJiraIssue).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Your edits are kept/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Create issue' }));
    await screen.findByText(/Created PERF-1/);
    expect(api.createJiraIssue).toHaveBeenCalledWith('run-1', expect.objectContaining({ configId: 'c1', projectKey: 'PERF', issueTypeId: '1', summary: 'Draft summary', description: 'My text' }));
    expect(api.fetchJiraConfigs).toHaveBeenCalledWith('org-a');
  });

  it('previews what is in the field, edits included, and keeps them', async () => {
    page();
    fireEvent.click(screen.getByText('open'));
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('Draft text'));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'h2. Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('heading', { name: 'Mine' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Description')).toHaveValue('h2. Mine');
  });

  it.each([
    ['Bold', '*slow pool*'], ['Italic', '_slow pool_'], ['Heading', 'h2. slow pool'], ['Bulleted list', '* slow pool'],
    ['Numbered list', '# slow pool'], ['Link', '[slow pool|https://]'],
  ])('writes Jira markup with the %s button, and offers no report values', async (button, expected) => {
    page();
    fireEvent.click(screen.getByText('open'));
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('Draft text'));
    const field = screen.getByLabelText<HTMLTextAreaElement>('Description');
    fireEvent.change(field, { target: { value: 'slow pool' } });
    field.setSelectionRange(0, 9);
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(field).toHaveValue(expected);
    expect(screen.queryByRole('button', { name: 'Insert value' })).toBeNull();
    if (button === 'Link') return;
    await act(() => new Promise((done) => { requestAnimationFrame(() => done(undefined)); }));
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(field).toHaveValue('slow pool');
  });

  it('waits for a required field, and refuses one it cannot fill in', async () => {
    api.fetchJiraCreateMeta.mockResolvedValue({ projectKey: 'PERF', issueTypes: [{ id: '1', name: 'Bug' }], issueTypeId: '1', fields: [{ key: 'cf', name: 'Squad', kind: 'text' }] });
    page();
    fireEvent.click(screen.getByText('open'));
    const squad = await screen.findByLabelText(/^Squad/);
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('Draft text'));
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeDisabled();
    fireEvent.change(squad, { target: { value: 'Core' } });
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeEnabled();
  });

  it('says where to add a connection when there is none', async () => {
    api.fetchJiraConfigs.mockResolvedValue([]);
    api.fetchJiraRunConfigs.mockResolvedValue([]);
    page();
    fireEvent.click(screen.getByText('open'));
    expect(await screen.findByText(/No Jira connection is set up/)).toBeInTheDocument();
    expect(api.draftJiraIssue).not.toHaveBeenCalled();
  });

  it('makes the issue from a report, and warns when a file did not arrive', async () => {
    api.createJiraIssue.mockResolvedValue(issue({ status: null, warning: 'The PDF may be missing' }));
    page();
    fireEvent.click(screen.getByText('open report'));
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('Draft text'));
    expect(api.draftJiraIssue).toHaveBeenCalledWith('run-1', expect.anything(), { reportId: 'r1' });
    expect(screen.queryByLabelText('Failed SLOs')).toBeNull();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Description from/ }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Key data of this test run', 'Report: Weekly']);
    fireEvent.click(screen.getByRole('option', { name: 'Report: Weekly' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create issue' }));
    expect(await screen.findByText('The PDF may be missing')).toBeInTheDocument();
    expect(api.createJiraIssue).toHaveBeenCalledWith('run-1', expect.objectContaining({ reportId: 'r1' }));
  });

  it('offers the report choice from the run menu too, and says when there is no report', async () => {
    listReports.mockResolvedValueOnce({ items: [] });
    page();
    fireEvent.click(screen.getByText('open'));
    expect(await screen.findByText(/has no finished report/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Description from/ })).toBeInTheDocument();
  });

  it('adds the run to an existing issue, once that issue is found', async () => {
    page();
    fireEvent.click(screen.getByText('open existing'));
    await waitFor(() => expect(screen.getByLabelText('Comment')).toHaveValue('Draft text'));
    expect(api.draftJiraIssue).toHaveBeenCalledWith('run-1', ['slos', 'regressions', 'errors'], { storyId: undefined, asComment: true });
    expect(screen.queryByLabelText(/^Summary/)).toBeNull();
    const add = screen.getByRole('button', { name: 'Add to issue' });
    expect(add).toBeDisabled();
    const field = screen.getByRole('combobox', { name: /^Issue/ });
    await waitFor(() => expect(api.searchJiraIssues).toHaveBeenCalledWith('run-1', 'c1', ''));
    fireEvent.change(field, { target: { value: 'PERF-' } });
    await waitFor(() => expect(api.searchJiraIssues).toHaveBeenCalledWith('run-1', 'c1', 'PERF-'));
    fireEvent.click(await screen.findByRole('option', { name: /PERF-9: Pool too small/ }));
    expect(await screen.findByText(/PERF-9: Pool too small \(In Progress\)/)).toBeInTheDocument();
    fireEvent.click(add);
    expect(await screen.findByText(/Added this test run to PERF-9/)).toBeInTheDocument();
    expect(api.linkJiraIssue).toHaveBeenCalledWith('run-1', { configId: 'c1', issue: 'PERF-9', comment: 'Draft text' });
    expect(screen.getByText(/PERF-9 · In Progress/)).toBeInTheDocument();
  });

  it('never sends to an issue that was found before the key changed, or that has this run already', async () => {
    api.fetchJiraIssues.mockResolvedValue([issue({ key: 'PERF-9' })]);
    page();
    await screen.findByText(/PERF-9 · In Progress/);
    fireEvent.click(screen.getByText('open existing'));
    await waitFor(() => expect(screen.getByLabelText('Comment')).toHaveValue('Draft text'));
    const field = screen.getByRole('combobox', { name: /^Issue/ });
    fireEvent.change(field, { target: { value: 'pool' } });
    fireEvent.click(await screen.findByRole('option', { name: /PERF-9: Pool too small/ }));
    expect(await screen.findByText(/already linked to it/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to issue' })).toBeDisabled();
    fireEvent.change(field, { target: { value: 'PERF-10' } });
    expect(field).toHaveValue('PERF-10');
    expect(screen.queryByText(/already linked to it/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Add to issue' })).toBeDisabled();
  });

  it('adds a report to an issue that has this run already, and keeps one badge', async () => {
    api.fetchJiraIssues.mockResolvedValue([issue({ key: 'PERF-9' })]);
    api.linkJiraIssue.mockResolvedValue(issue({ key: 'PERF-9' }));
    page();
    await screen.findByText(/PERF-9 · In Progress/);
    fireEvent.click(screen.getByText('report to existing'));
    await waitFor(() => expect(screen.getByLabelText('Comment')).toHaveValue('Draft text'));
    fireEvent.change(screen.getByRole('combobox', { name: /^Issue/ }), { target: { value: 'pool' } });
    fireEvent.click(await screen.findByRole('option', { name: /PERF-9: Pool too small/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to issue' }));
    await waitFor(() => expect(api.linkJiraIssue).toHaveBeenCalledWith('run-1', { configId: 'c1', issue: 'PERF-9', comment: 'Draft text', reportId: 'r1' }));
    await waitFor(() => expect(screen.getAllByText(/PERF-9 · In Progress/)).toHaveLength(1));
  });

  it('offers Rebuild after the text could not be written, also when the user typed one', async () => {
    api.draftJiraIssue.mockRejectedValueOnce(new Error('renderer down'));
    page();
    fireEvent.click(screen.getByText('open report'));
    expect(await screen.findByText('renderer down')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Mine' } });
    expect(screen.getByText(/You need to do this before you can continue/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Rebuild' }));
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('Draft text'));
    expect(screen.queryByRole('button', { name: 'Rebuild' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeEnabled();
  });

  it('offers Rebuild when the text of another source arrives after switching back', async () => {
    page();
    fireEvent.click(screen.getByText('open'));
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('Draft text'));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Existing issue' }));
    let arrive: (d: object) => void = () => undefined;
    api.draftJiraIssue.mockReturnValueOnce(new Promise((resolve) => { arrive = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Rebuild' }));
    fireEvent.click(screen.getByRole('button', { name: 'New issue' }));
    await act(async () => arrive({ summary: 's', description: 'A comment' }));
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Rebuild' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create issue' })).toBeEnabled());
  });

  it('writes the text again for the other kind of target, unless it was edited', async () => {
    page();
    fireEvent.click(screen.getByText('open'));
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('Draft text'));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Existing issue' }));
    expect(screen.getByLabelText('Comment')).toHaveValue('Mine');
    expect(api.draftJiraIssue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Rebuild' }));
    await waitFor(() => expect(screen.getByLabelText('Comment')).toHaveValue('Draft text'));
    expect(api.draftJiraIssue).toHaveBeenLastCalledWith('run-1', expect.anything(), expect.objectContaining({ asComment: true }));
  });
});
