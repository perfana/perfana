import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { authenticatedFetch } from '@/lib/api';
import { AgentSkillsSection } from '../AgentSkillsSection';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));

const fetchMock = authenticatedFetch as jest.Mock;
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const builtin = { name: 'Performance engineer', content: 'Ours', defaultContent: 'Default text', customized: true, defaultChanged: false };
const checkout = { id: 's1', name: 'Checkout', description: 'When asked about checkout', content: 'Look at payments', enabled: true };

/** The list answers GETs; the first write gets `write`. */
const serve = (list: unknown, write: unknown = ok({})) =>
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => (init?.method ? write : ok(list)));
const writes = () => fetchMock.mock.calls.filter(([, init]) => init?.method).map(([url, init]) => [init.method, url, init.body && JSON.parse(init.body)]);

describe('AgentSkillsSection', () => {
  beforeEach(() => fetchMock.mockReset());

  it('adds a skill once every field is filled in', async () => {
    serve({ builtin, skills: [] });
    render(<AgentSkillsSection organizationId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add skill' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText(/Name/), { target: { value: 'Checkout' } });
    fireEvent.change(dialog.getByLabelText(/When to use it/), { target: { value: 'Checkout runs' } });
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText(/Instructions/), { target: { value: 'Look at payments' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(writes()).toEqual([['POST', '/agent/skills?organizationId=o1', { name: 'Checkout', description: 'Checkout runs', content: 'Look at payments' }]]);
  });

  it("puts Perfana's version back by loading and saving it", async () => {
    serve({ builtin, skills: [] });
    render(<AgentSkillsSection organizationId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Performance engineer' }));
    fireEvent.click(screen.getByRole('button', { name: "Load Perfana's version" }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes()).toEqual([['PUT', '/agent/skills/builtin?organizationId=o1', { content: 'Default text' }]]));
  });

  it("says when Perfana's version changed, and lets an unchanged one be saved again", async () => {
    serve({ builtin: { ...builtin, defaultChanged: true }, skills: [] });
    render(<AgentSkillsSection organizationId="o1" />);
    expect(await screen.findByText(/has changed since you saved yours/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Performance engineer' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('keeps the text and shows the reason when saving is refused', async () => {
    serve({ builtin, skills: [checkout] }, { ok: false, status: 409, json: async () => ({ message: 'A skill named "X" already exists' }) });
    render(<AgentSkillsSection organizationId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Checkout' }));
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: 'X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('A skill named "X" already exists')).toBeInTheDocument();
    expect(screen.getByLabelText(/Name/)).toHaveValue('X');
  });

  it('switches a skill off, and deletes only after confirmation', async () => {
    serve({ builtin, skills: [checkout] });
    render(<AgentSkillsSection organizationId="o1" />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Use Checkout' }));
    await waitFor(() => expect(writes()).toEqual([['PUT', '/agent/skills/s1', { enabled: false }]]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete Checkout' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Delete Checkout' }));
    expect(writes()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(writes()[1]).toEqual(['DELETE', '/agent/skills/s1', undefined]));
  });

  it('shows nothing to someone who is not an organization admin', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403, json: async () => ({}) });
    const { container } = render(<AgentSkillsSection organizationId="o1" />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
