// Value: protects=the Create Event dialog's run slider writes the moment it points at into the
// timestamp field (and back); fails_when=the slider's offset is not added to the run start, or
// the field loses the seconds the slider set; seam=render the dialog; no_claim=the POST itself.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CreateEventDialog from '../CreateEventDialog';

jest.mock('@/lib/events', () => ({ createEvent: jest.fn() }));
const mockFetch = jest.fn();
jest.mock('@/lib/api', () => ({ authenticatedFetch: (...args: unknown[]) => mockFetch(...args) }));

const start = new Date(2026, 0, 1, 10, 0, 0);
const end = new Date(2026, 0, 1, 10, 30, 0);

function setup(extra: { testRunId?: string } = {}) {
  render(
    <CreateEventDialog
      open
      onClose={() => {}}
      systemUnderTest="s"
      testEnvironment="acc"
      runStart={start.toISOString()}
      runEnd={end.toISOString()}
      {...extra}
      onCreated={() => {}}
      showToast={() => {}}
    />,
  );
  return screen.getByLabelText(/^Timestamp/) as HTMLInputElement;
}

it('sets the timestamp to run start + the slider offset', () => {
  const field = setup();
  fireEvent.change(screen.getByRole('slider'), { target: { value: 125 } });
  expect(new Date(field.value).getTime()).toBe(start.getTime() + 125_000);
  expect(screen.getByText('+2m 5s into the run')).toBeInTheDocument();
});

it('says so when the typed timestamp is outside the run', () => {
  const field = setup();
  fireEvent.change(field, { target: { value: '2026-01-01T11:00' } });
  expect(screen.getByText('Outside the test run')).toBeInTheDocument();
});

it('fetches the run summary series for the chart above the slider', async () => {
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({ buckets: [] }) });
  setup({ testRunId: 'uuid-1' });
  await waitFor(() => expect(mockFetch).toHaveBeenCalledWith('/test-runs/uuid-1/summary-timeseries'));
});
