// Value: protects=a long event description can be read in full on the Events card; fails_when=the
// row no longer expands, the full text loses its line breaks, or using a row's actions toggles it;
// seam=pure render; no_claim=the ellipsis itself, which jsdom does not lay out.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import EventsList from '../EventsList';
import type { PerfanaEvent } from '@/lib/events';

const DESCRIPTION = 'Container afterburner-fe-1 uses 83% CPU.\nCheck the hot methods first.';

const ev = (over: Partial<PerfanaEvent>): PerfanaEvent => ({
  id: 'e',
  title: 'CPU over 70%',
  systemUnderTestId: 's',
  testEnvironment: 'acc',
  timestamp: '2026-01-01T10:00:00Z',
  source: 'alertmanager',
  createdAt: '',
  updatedAt: '',
  ...over,
});

const renderList = (events: PerfanaEvent[]) =>
  render(<EventsList events={events} onRefetch={jest.fn()} showToast={jest.fn()} />);

const fullDescription = () => document.getElementById('event-description-e');

describe('EventsList description', () => {
  it('shows the full description, line breaks kept, when the row is clicked, and hides it again', () => {
    renderList([ev({ description: DESCRIPTION })]);
    expect(fullDescription()).toBeNull();

    fireEvent.click(screen.getByText('CPU over 70%'));
    expect(fullDescription()!.textContent).toBe(DESCRIPTION);
    expect(fullDescription()!.querySelector('p')).toHaveStyle({ whiteSpace: 'pre-wrap' });

    fireEvent.click(screen.getByText('CPU over 70%'));
    expect(fullDescription()).toBeNull();
  });

  it('toggles once from the arrow button, which reports its state', () => {
    renderList([ev({ description: DESCRIPTION })]);
    fireEvent.click(screen.getByRole('button', { name: 'Show full description of CPU over 70%' }));
    expect(fullDescription()).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Hide full description of CPU over 70%' }))
      .toHaveAttribute('aria-expanded', 'true');
  });

  it('does not expand when an action in the row is used', () => {
    renderList([ev({ description: DESCRIPTION })]);
    fireEvent.click(screen.getByTestId('DeleteIcon'));
    expect(screen.getByText('Delete Event')).toBeInTheDocument();
    expect(fullDescription()).toBeNull();
  });

  it('offers nothing to expand on an event without a description', () => {
    renderList([ev({ description: undefined })]);
    expect(screen.queryByRole('button', { name: /full description/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('CPU over 70%'));
    expect(fullDescription()).toBeNull();
  });
});
