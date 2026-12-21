import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RequiresPermission } from '@/components/auth/RequiresPermission';
import {
  useDynatraceEditPermission,
  DYNATRACE_UPDATE_ACTION,
  DYNATRACE_EDIT_DENIED_REASON,
} from '../useDynatraceEditPermission';

jest.mock('@/lib/dynatrace', () => ({
  fetchDynatraceConfigs: jest.fn(),
}));
// The member holds no capability at all, so only the per-config answer can allow the button.
jest.mock('@/lib/api/permissions', () => ({
  fetchPermissions: jest.fn().mockResolvedValue({ global: [], byOrg: {} }),
}));

const { fetchDynatraceConfigs } = jest.requireMock('@/lib/dynatrace');

function Gated({ skip = false }: { skip?: boolean }) {
  const permission = useDynatraceEditPermission({ skip });
  return (
    <RequiresPermission
      action={DYNATRACE_UPDATE_ACTION}
      resourcePermissions={permission}
      disabledReason={DYNATRACE_EDIT_DENIED_REASON}
    >
      <button>Add Query</button>
    </RequiresPermission>
  );
}

function renderGated(skip = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Gated skip={skip} />
    </QueryClientProvider>,
  );
}

describe('useDynatraceEditPermission', () => {
  beforeEach(() => fetchDynatraceConfigs.mockReset());

  it('disables the action for a user who can update none of the Dynatrace connections', async () => {
    fetchDynatraceConfigs.mockResolvedValue([
      { id: 'a', _permissions: { update: false, delete: false } },
      { id: 'b', _permissions: { update: false, delete: false } },
    ]);

    renderGated();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Add Query' })).toBeDisabled());
  });

  it('enables it when any connection is updatable, even with no org capability loaded', async () => {
    fetchDynatraceConfigs.mockResolvedValue([
      { id: 'a', _permissions: { update: false, delete: false } },
      { id: 'b', _permissions: { update: true, delete: true } },
    ]);

    renderGated();

    await waitFor(() => expect(fetchDynatraceConfigs).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Add Query' })).not.toBeDisabled();
  });

  it('leaves the action enabled while loading and when the list fails to load (the server decides)', async () => {
    fetchDynatraceConfigs.mockRejectedValue(new Error('boom'));

    renderGated();

    expect(screen.getByRole('button', { name: 'Add Query' })).not.toBeDisabled();
    await waitFor(() => expect(fetchDynatraceConfigs).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Add Query' })).not.toBeDisabled();
  });

  it('fetches nothing when the parent already answered', () => {
    renderGated(true);
    expect(fetchDynatraceConfigs).not.toHaveBeenCalled();
  });
});
