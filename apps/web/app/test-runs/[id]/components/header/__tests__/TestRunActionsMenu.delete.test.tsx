import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TestRunActionsMenu from '../TestRunActionsMenu';
import type { TestRun } from '@/types/test-runs';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/hooks/useJobProgress', () => ({
  useJobProgress: () => ({ isRunning: false, isBlocked: false, isStuck: false, blockingInfo: null, progress: null }),
}));
jest.mock('@/components/dialogs/RefreshSourcesDialog', () => ({ RefreshMissingDataDialog: () => null }));
jest.mock('@/lib/refresh-sources', () => ({
  fetchAvailableSources: jest.fn(),
  getTestRunScope: jest.fn(() => ({})),
}));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: jest.fn() }));
const { usePermissions } = require('@/hooks/usePermissions');
const { authenticatedFetch } = require('@/lib/api');

const testRun = {
  id: 'uuid-1',
  test_run_id: 'run-1',
  system_under_test_id: 'sut-1',
  test_environment: 'acc',
  workload: 'load',
  organizationId: 'org-a',
} as unknown as TestRun;

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'actions' }));

describe('TestRunActionsMenu Delete gate', () => {
  beforeEach(() => {
    usePermissions.mockReset();
    authenticatedFetch.mockReset();
  });

  it('disables Delete for a user without test-run:delete in the run organization', () => {
    usePermissions.mockReturnValue({ can: () => false, isLoaded: true });
    render(<TestRunActionsMenu testRun={testRun} />);
    openMenu();

    const item = screen.getByRole('menuitem', { name: /delete/i });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(item);
    expect(screen.queryByText('Delete Test Run')).not.toBeInTheDocument();
  });

  it('checks the capability against the run organization', () => {
    const can = jest.fn().mockReturnValue(true);
    usePermissions.mockReturnValue({ can, isLoaded: true });
    render(<TestRunActionsMenu testRun={testRun} />);
    openMenu();

    expect(can).toHaveBeenCalledWith('test-run:delete', expect.objectContaining({ organizationId: 'org-a' }));
    expect(screen.getByRole('menuitem', { name: /delete/i })).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('shows the API reason when the delete is refused', async () => {
    usePermissions.mockReturnValue({ can: () => true, isLoaded: true });
    authenticatedFetch.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ message: 'Only an organization admin can delete this test run' }),
    });
    const onError = jest.fn();
    render(<TestRunActionsMenu testRun={testRun} onError={onError} />);
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /delete/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(onError).toHaveBeenCalledWith('Only an organization admin can delete this test run'));
  });
});
