import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import JiraSection from '../JiraSection';
import { fetchJiraConfigs } from '@/lib/jira';
import { updateSystemUnderTest } from '@/lib/systems';

const can = jest.fn();
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ can }) }));
jest.mock('@/lib/jira', () => ({ fetchJiraConfigs: jest.fn() }));
jest.mock('@/lib/systems', () => ({ updateSystemUnderTest: jest.fn() }));

const system = { id: 'sut-1', name: 'MyApp', organization_id: 'org-1', jira_project_keys: { c1: 'OLD', gone: 'KEPT' } };

beforeEach(() => {
  can.mockReset().mockReturnValue(true);
  (fetchJiraConfigs as jest.Mock).mockResolvedValue([{ id: 'c1', label: 'Team Jira', projectKey: 'PERF' }]);
  (updateSystemUnderTest as jest.Mock).mockReset().mockImplementation(async (_id, dto) => dto);
});

it.each([[' pay ', { c1: 'PAY', gone: 'KEPT' }], ['', { gone: 'KEPT' }]])('saves "%s", keeping entries of other connections', async (value, saved) => {
  const onUpdate = jest.fn();
  render(<JiraSection systemUnderTest={system} onUpdate={onUpdate} />);
  const field = await screen.findByLabelText('Project key for Team Jira');
  expect(fetchJiraConfigs).toHaveBeenCalledWith('org-1');
  expect(screen.getByRole('button', { name: /save/i })).toBeDisabled();
  fireEvent.change(field, { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: /save/i }));
  await waitFor(() => expect(updateSystemUnderTest).toHaveBeenCalledWith('sut-1', { jira_project_keys: saved }));
  await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ name: 'MyApp', jira_project_keys: saved })));
});

it('is read-only for who may not manage the connection', async () => {
  can.mockReturnValue(false);
  render(<JiraSection systemUnderTest={system} onUpdate={jest.fn()} />);
  expect(await screen.findByLabelText('Project key for Team Jira')).toBeDisabled();
});
