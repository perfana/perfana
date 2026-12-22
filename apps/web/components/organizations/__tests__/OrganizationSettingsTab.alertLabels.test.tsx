import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OrganizationSettingsTab } from '../OrganizationSettingsTab';

const mutateAsync = jest.fn().mockResolvedValue({});
jest.mock('@/lib/hooks/use-organizations', () => ({
  useUpdateOrganization: () => ({ mutateAsync, isPending: false }),
  useDeleteOrganization: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('../AgentSettingsSection', () => ({ AgentSettingsSection: () => null }));

const organization = {
  id: 'org-1', name: 'Acme', created_at: '', updated_at: '',
  alert_system_labels: ['job'], alert_environment_labels: null,
};

describe('OrganizationSettingsTab alert labels', () => {
  it('shows the stored labels and saves edited ones as lists', async () => {
    render(<OrganizationSettingsTab organization={organization} />);
    const system = screen.getByLabelText('Alert labels for system under test');
    const save = screen.getByRole('button', { name: 'Save Changes' });
    expect(system).toHaveValue('job');
    expect(save).toBeDisabled();

    fireEvent.change(system, { target: { value: ' job,  app, job ' } });
    fireEvent.change(screen.getByLabelText('Alert labels for test environment'), { target: { value: 'namespace' } });
    fireEvent.click(save);

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({
      id: 'org-1',
      dto: expect.objectContaining({
        alert_system_labels: ['job', 'app'], alert_environment_labels: ['namespace'],
      }),
    }));
  });
});
