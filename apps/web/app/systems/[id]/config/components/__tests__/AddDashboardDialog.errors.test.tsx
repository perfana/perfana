import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import AddDashboardDialog from '../AddDashboardDialog';
import type { GrafanaDashboard } from '../types';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));

const dash = { id: 'gd-1', name: 'JVM', uid: 'jvm', uri: 'db/jvm', datasource_type: 'prometheus', templating_variables: [] } as unknown as GrafanaDashboard;

describe('AddDashboardDialog — errors', () => {
  it('shows the API reason when the save is refused, and stays open', async () => {
    const onSubmit = jest.fn().mockRejectedValue(new Error('This environment already has this Grafana dashboard configured under the same label.'));
    render(
      <AddDashboardDialog open onClose={jest.fn()} onSubmit={onSubmit} availableDashboards={[dash]} systemName="App" environment="acc" loading={false} />,
    );
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(await screen.findByText('JVM'));
    await userEvent.click(screen.getByRole('button', { name: 'Add Dashboard' }));

    await waitFor(() => expect(screen.getByText(/already has this Grafana dashboard configured/)).toBeInTheDocument());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('says why the picker is empty', () => {
    render(
      <AddDashboardDialog
        open
        onClose={jest.fn()}
        onSubmit={jest.fn()}
        availableDashboards={[]}
        availableDashboardsNotice="No Grafana instance is configured for this organization."
        loading={false}
      />,
    );
    expect(screen.getByText('No Grafana instance is configured for this organization.')).toBeInTheDocument();
  });
});
