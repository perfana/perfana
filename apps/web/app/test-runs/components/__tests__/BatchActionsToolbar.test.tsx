import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { BatchActionsToolbar } from '../BatchActionsToolbar';
import type { TestRun } from '@/types/test-runs';

jest.mock('@/hooks/usePermissions', () => ({
  usePermissions: jest.fn(),
}));
const { usePermissions } = require('@/hooks/usePermissions');

const run = (id: string, organization_id: string) => ({ id, test_run_id: id, organization_id }) as unknown as TestRun;

/** test-run:delete granted only in the listed organizations. */
const grantDeleteIn = (...orgs: string[]) =>
  usePermissions.mockReturnValue({
    can: (action: string, ctx?: { organizationId?: string }) =>
      action === 'test-run:delete' && !!ctx?.organizationId && orgs.includes(ctx.organizationId),
    isLoaded: true,
  });

const renderToolbar = (runs: TestRun[], onDelete = jest.fn()) => {
  render(
    <BatchActionsToolbar
      selectedCount={runs.length}
      selectedTestRuns={runs}
      onReEvaluate={jest.fn()}
      onRefresh={jest.fn()}
      onMarkChangepoint={jest.fn()}
      onRemoveChangepoint={jest.fn()}
      onDelete={onDelete}
      onClearSelection={jest.fn()}
    />,
  );
  return onDelete;
};

describe('BatchActionsToolbar Delete gate', () => {
  beforeEach(() => usePermissions.mockReset());

  it('enables Delete for an org admin of every selected run', () => {
    grantDeleteIn('org-a', 'org-b');
    const onDelete = renderToolbar([run('1', 'org-a'), run('2', 'org-b')]);

    const btn = screen.getByRole('button', { name: 'Delete' });
    expect(btn).not.toBeDisabled();
    fireEvent.click(btn);
    expect(onDelete).toHaveBeenCalled();
  });

  it('disables Delete when one selected run is in an organization the user is not an admin of', () => {
    // The API refuses the whole bulk delete in that case, so offering it would only produce a 403.
    grantDeleteIn('org-a');
    const onDelete = renderToolbar([run('1', 'org-a'), run('2', 'org-b')]);

    const btn = screen.getByRole('button', { name: 'Delete' });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('disables Delete for an org member, who holds test-run:update but not test-run:delete', () => {
    grantDeleteIn();
    renderToolbar([run('1', 'org-a')]);

    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    // The other batch actions stay available.
    expect(screen.getAllByRole('button').filter((b) => !(b as HTMLButtonElement).disabled).length).toBeGreaterThan(0);
  });

  it('reads the camelCase organizationId too', () => {
    grantDeleteIn('org-a');
    renderToolbar([{ id: '1', test_run_id: '1', organizationId: 'org-a' } as unknown as TestRun]);

    expect(screen.getByRole('button', { name: 'Delete' })).not.toBeDisabled();
  });
});
