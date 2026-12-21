import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ManualTestRunDialog } from './ManualTestRunDialog';
import { authenticatedFetch } from '@/lib/api';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));

const mockFetch = authenticatedFetch as unknown as jest.Mock;

const okJson = (body: unknown) => ({ ok: true, json: async () => body }) as unknown as Response;
const errJson = (body: unknown) => ({ ok: false, status: 400, json: async () => body }) as unknown as Response;

const EMPTY_OPTIONS = { systems: [], environments: [], workloads: [] };
const initial = { system: 'sut-a', environment: 'perf', workload: 'nightly' };

function renderDialog() {
  const props = {
    open: true,
    onClose: jest.fn(),
    onCreated: jest.fn(),
    organizationId: 'org-1',
    initial,
  };
  render(<ManualTestRunDialog {...props} />);
  return props;
}

const postCall = () => mockFetch.mock.calls.find(([, init]) => init?.method === 'POST');

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (_path: string, init?: RequestInit) =>
    init?.method === 'POST' ? okJson({}) : okJson(EMPTY_OPTIONS),
  );
});

describe('ManualTestRunDialog', () => {
  it('starts from the list filters and scopes the option lookup to them', async () => {
    renderDialog();

    expect(screen.getByRole('combobox', { name: /System Under Test/ })).toHaveValue('sut-a');
    // The first lookup runs before the open-reset copies the filters into state; the scoped one is the last.
    await waitFor(() => expect(mockFetch.mock.calls.at(-1)?.[0]).toContain('system=sut-a'));

    const url = mockFetch.mock.calls.at(-1)?.[0] as string;
    expect(url).toMatch(/^\/test-runs\/filter-options\?/);
    expect(url).toContain('organizationId=org-1');
    expect(url).toContain('system=sut-a');
    expect(url).toContain('environment=perf');
    expect(url).toContain('workload=nightly');
  });

  it('keeps Create disabled until at least one tag is given', async () => {
    const user = userEvent.setup();
    renderDialog();

    const create = screen.getByRole('button', { name: 'Create test run' });
    expect(create).toBeDisabled();

    await user.type(screen.getByRole('combobox', { name: /tags/i }), 'nightly{Enter}');
    expect(create).toBeEnabled();
  });

  it('posts the run with the planned duration converted to seconds', async () => {
    const user = userEvent.setup();
    const { onCreated, onClose } = renderDialog();

    await user.type(screen.getByRole('combobox', { name: /tags/i }), 'nightly{Enter}');
    await user.type(screen.getByRole('textbox', { name: /Application version/ }), '1.4.2');
    await user.click(screen.getByRole('button', { name: 'Create test run' }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();

    const post = postCall();
    expect(post?.[0]).toBe('/test-runs/manual');
    expect(JSON.parse((post?.[1] as RequestInit).body as string)).toEqual({
      systemUnderTest: 'sut-a',
      testEnvironment: 'perf',
      workload: 'nightly',
      tags: ['nightly'],
      plannedDuration: 3600, // default 60 minutes
      version: '1.4.2',
      organizationId: 'org-1',
    });
  });

  it('sends the window as ISO times, with no planned duration, when start and end are given', async () => {
    const user = userEvent.setup();
    const { onCreated } = renderDialog();

    await user.type(screen.getByRole('combobox', { name: /tags/i }), 'nightly{Enter}');
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '2026-12-08T09:00' } });
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '2026-12-08T09:30' } });
    expect(screen.getByRole('spinbutton', { name: /Planned duration/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Create test run' }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const body = JSON.parse((postCall()?.[1] as RequestInit).body as string);
    expect(body).toEqual({
      systemUnderTest: 'sut-a',
      testEnvironment: 'perf',
      workload: 'nightly',
      tags: ['nightly'],
      startTime: new Date('2026-12-08T09:00').toISOString(),
      endTime: new Date('2026-12-08T09:30').toISOString(),
      organizationId: 'org-1',
    });
  });

  it('keeps Create disabled until both times are given, with the end after the start', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.type(screen.getByRole('combobox', { name: /tags/i }), 'nightly{Enter}');
    const create = screen.getByRole('button', { name: 'Create test run' });

    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '2026-12-08T09:00' } });
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '2026-12-08T08:00' } });
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '2026-12-08T09:30' } });
    expect(create).toBeEnabled();
  });

  it('shows the API validation messages and keeps the dialog open', async () => {
    const user = userEvent.setup();
    mockFetch.mockImplementation(async (_path: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? errJson({ message: ['workload must match the allowed pattern', 'tags must contain at least 1 element'] })
        : okJson(EMPTY_OPTIONS),
    );
    const { onCreated, onClose } = renderDialog();

    await user.type(screen.getByRole('combobox', { name: /tags/i }), 'nightly{Enter}');
    await user.click(screen.getByRole('button', { name: 'Create test run' }));

    expect(
      await screen.findByText('workload must match the allowed pattern; tags must contain at least 1 element'),
    ).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
