import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AlertFiltersSection from '../AlertFiltersSection';
import { createAlertTagFilter, deleteAlertTagFilter, fetchAlertTagFilters } from '@/lib/alert-tag-filters';

jest.mock('@/lib/alert-tag-filters', () => ({
  fetchAlertTagFilters: jest.fn(),
  createAlertTagFilter: jest.fn(),
  deleteAlertTagFilter: jest.fn(),
}));

const system = {
  id: 'sut-1', name: 'shop', organization_id: 'org-1',
  environments: [{ environment: 'acc', workloads: ['loadTest', 'stress'] }],
};
const filter = (id: string, tagKey: string, extra: object) =>
  ({ id, filterType: 'abort', alertSource: 'alertmanager', tagKey, organizationId: 'org-1', ...extra });

const pick = (label: string, option: string) => {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: option }));
};

beforeEach(() => {
  jest.clearAllMocks();
  (createAlertTagFilter as jest.Mock).mockResolvedValue({});
  (deleteAlertTagFilter as jest.Mock).mockResolvedValue(undefined);
  (fetchAlertTagFilters as jest.Mock).mockResolvedValue([
    filter('f-own', 'own', { systemUnderTestId: 'sut-1', workload: 'loadTest' }),
    filter('f-all', 'shared', { systemUnderTestId: null }),
    filter('f-other', 'other-system', { systemUnderTestId: 'sut-2' }),
    filter('f-omit', 'noisy-tag', { systemUnderTestId: 'sut-1', filterType: 'omit' }),
    filter('f-org', 'other-org', { systemUnderTestId: null, organizationId: 'org-2' }),
  ]);
});

it("lists the system's own filters and its organization's filters for all systems, and no others", async () => {
  render(<AlertFiltersSection filterType="abort" systemUnderTest={system} />);
  const own = (await screen.findByText('own')).closest('tr')!;
  expect(within(own).getByText('This system')).toBeInTheDocument();
  expect(within(own).getByText('loadTest')).toBeInTheDocument();
  expect(within(screen.getByText('shared').closest('tr')!).getByText('All systems')).toBeInTheDocument();
  expect(screen.queryByText('other-system')).not.toBeInTheDocument();
  expect(screen.queryByText('other-org')).not.toBeInTheDocument();
});

it('keeps omit and abort rules apart, and adds a rule of its own kind', async () => {
  render(<AlertFiltersSection filterType="omit" systemUnderTest={system} />);
  expect(await screen.findByText('noisy-tag')).toBeInTheDocument();
  expect(screen.queryByText('own')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Omit tags from alerts' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add omit rule' }));
  fireEvent.change(screen.getByLabelText(/Tag key/), { target: { value: 'pod' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(createAlertTagFilter).toHaveBeenCalledWith(
    expect.objectContaining({ filterType: 'omit', tagKey: 'pod' })));
});

it('saves the environment and workload of a rule for this system', async () => {
  render(<AlertFiltersSection filterType="abort" systemUnderTest={system} />);
  await screen.findByText('own');
  fireEvent.click(screen.getByRole('button', { name: 'Add abort rule' }));
  fireEvent.change(screen.getByLabelText(/Tag key/), { target: { value: ' severity ' } });
  pick('Environment', 'acc');
  pick('Workload', 'stress');
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(createAlertTagFilter).toHaveBeenCalledWith(expect.objectContaining({
    filterType: 'abort', tagKey: 'severity', systemUnderTestId: 'sut-1', testEnvironment: 'acc', workload: 'stress',
  })));
  await waitFor(() => expect(fetchAlertTagFilters).toHaveBeenCalledTimes(2));
});

it("saves a filter for all systems in this system's organization, without the environment picked before", async () => {
  render(<AlertFiltersSection filterType="abort" systemUnderTest={system} />);
  await screen.findByText('own');
  fireEvent.click(screen.getByRole('button', { name: 'Add abort rule' }));
  fireEvent.change(screen.getByLabelText(/Tag key/), { target: { value: 'pod' } });
  pick('Environment', 'acc');
  pick('Applies to', 'All systems in the organization');
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(createAlertTagFilter).toHaveBeenCalledWith(expect.objectContaining({
    tagKey: 'pod', systemUnderTestId: undefined, organizationId: 'org-1', testEnvironment: undefined,
  })));
});

it('warns that deleting a filter for all systems reaches the others, and shows why a delete failed', async () => {
  (deleteAlertTagFilter as jest.Mock).mockRejectedValueOnce(new Error('no access'));
  render(<AlertFiltersSection filterType="abort" systemUnderTest={system} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Delete abort rule for shared' }));
  expect(screen.getByText(/all systems in the organization, not only to shop/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  expect(await screen.findByText('no access')).toBeInTheDocument();
  expect(deleteAlertTagFilter).toHaveBeenCalledWith('f-all');
});

it('shows a failed load as an error, not as an empty list', async () => {
  (fetchAlertTagFilters as jest.Mock).mockRejectedValueOnce(new Error('down'));
  render(<AlertFiltersSection filterType="abort" systemUnderTest={system} />);
  expect(await screen.findByText('down')).toBeInTheDocument();
  expect(screen.queryByText(/No alerts abort/)).not.toBeInTheDocument();
});
