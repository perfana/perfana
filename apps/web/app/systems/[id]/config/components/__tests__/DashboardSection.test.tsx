import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import DashboardSection from '../DashboardSection';
import type { ApplicationDashboard } from '../types';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/lib/api/config-copy', () => ({ copyDashboards: jest.fn() }));
// The copy dialog has its own suite; here it reports the count it was given and copies.
jest.mock('../shared/CopyToScopeDialog', () => ({
  CopyToScopeDialog: (props: { open: boolean; itemCount: number; selectedCount?: number; onCopy: (t: unknown) => void }) =>
    props.open ? (
      <div data-testid="copy-dialog">
        count={props.itemCount} selected={String(props.selectedCount)}
        <button onClick={() => props.onCopy({ systemUnderTestId: 'sut-2', testEnvironment: 'prod', conflictStrategy: 'skip' })}>
          do-copy
        </button>
      </div>
    ) : null,
}));

import { authenticatedFetch } from '@/lib/api';
import { copyDashboards } from '@/lib/api/config-copy';

const mockFetch = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;
const mockCopy = copyDashboards as jest.MockedFunction<typeof copyDashboards>;

const row = (id: string, uid: string): ApplicationDashboard =>
  ({
    id,
    system_under_test_id: 'sut-1',
    test_environment: 'acc',
    dashboard_name: `Dash ${id}`,
    dashboard_uid: uid,
    dashboard_label: `Label ${id}`,
    variables: [],
    tags: [],
    created_at: '',
    updated_at: '',
  }) as ApplicationDashboard;

const REAL = [row('a', 'jvm'), row('b', 'k8s')];
const PLACEHOLDERS = [row('p1', 'performance-test-metrics-x'), row('p2', 'dynatrace-host-1')];

function renderSection(props: Partial<React.ComponentProps<typeof DashboardSection>> = {}) {
  const all = {
    systemId: 'sut-1',
    systemName: 'My App',
    selectedEnvironment: 'acc',
    selectedWorkload: '',
    dashboards: [...REAL, ...PLACEHOLDERS],
    loading: false,
    searchText: '',
    onSearchChange: jest.fn(),
    selectedTags: [],
    onTagToggle: jest.fn(),
    onClearTags: jest.fn(),
    onAddDashboard: jest.fn(),
    onEditDashboard: jest.fn(),
    onDeleteDashboard: jest.fn(),
    onBatchDelete: jest.fn().mockResolvedValue(undefined),
    ...props,
  };
  render(<DashboardSection {...all} />);
  return all;
}

describe('DashboardSection', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers Add Dashboard when the environment has no dashboards yet', async () => {
    const props = renderSection({ dashboards: [] });
    await userEvent.click(screen.getByRole('button', { name: /add dashboard/i }));
    expect(props.onAddDashboard).toHaveBeenCalled();
  });

  it('treats an environment holding only placeholders as empty, with the Add button', () => {
    renderSection({ dashboards: PLACEHOLDERS });
    expect(screen.getByText(/No Grafana dashboards configured/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add dashboard/i })).toBeInTheDocument();
  });

  it('select-all selects only the visible rows and reads as fully checked', async () => {
    renderSection();
    const selectAll = screen.getByRole('checkbox', { name: 'Select all dashboards' });
    await userEvent.click(selectAll);
    expect(screen.getByText('2 dashboards selected')).toBeInTheDocument();
    expect(selectAll).toBeChecked();
  });

  it('"Copy all" counts and sends the visible rows, not the placeholders', async () => {
    mockCopy.mockResolvedValue({ copied: 2, skipped: 0, total: 2 } as never);
    renderSection();
    await userEvent.click(screen.getByRole('button', { name: /copy all to/i }));
    expect(screen.getByTestId('copy-dialog')).toHaveTextContent('count=2');
    await userEvent.click(screen.getByText('do-copy'));
    expect(mockCopy).toHaveBeenCalledWith(expect.objectContaining({ ids: ['a', 'b'] }));
  });

  it('keeps the batch delete dialog open and shows why the queue refused it', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ orphanedDashboards: [], nonOrphanedCount: 2 }) } as Response);
    const onBatchDelete = jest.fn().mockRejectedValue(new Error('Queue unavailable'));
    renderSection({ onBatchDelete });

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all dashboards' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete selected' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /delete 2 dashboards/i }));

    await waitFor(() => expect(within(dialog).getByText('Queue unavailable')).toBeInTheDocument());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText(/queued for deletion/)).not.toBeInTheDocument();
  });
});
