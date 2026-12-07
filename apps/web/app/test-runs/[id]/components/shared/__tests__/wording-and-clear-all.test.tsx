// Value: protects=the Reporting-tab cards say what happened — a capped link names what it named, the
// Graphs add toast does not claim data it did not get — and Clear all asks once before wiping a
// chart (Graphs and Trends alike); fails_when=a panel-only link reads "a whole dashboard", an empty
// fetch is reported "with data", Clear all wipes on one click or shows on an empty chart;
// why_new=found while documenting the cards; seam=none; no_claim=the cascade's link walk itself
// (MetricSeriesCascade.preselect.test) or the fetch.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { linkCapMessage } from '../MetricSeriesCascade';
import { addedSeriesMessage } from '../../graphs/hooks/useGraphsData';
import { ClearAllSeriesButton } from '../ClearAllSeriesButton';

describe('linkCapMessage', () => {
  it('says "a whole dashboard" for a dashboard-only link', () => {
    expect(linkCapMessage(true, 120)).toBe(
      'That link named a whole dashboard: added the first 50 of 120 series. Add the rest from the picker.',
    );
  });
  it('says "a whole panel" for a panel-only link (Loki / Splunk panel menus)', () => {
    expect(linkCapMessage(false, 80)).toMatch(/^That link named a whole panel: added the first 50 of 80 series/);
  });
});

describe('addedSeriesMessage', () => {
  it('says "with data" only when every added series has some', () => {
    expect(addedSeriesMessage(3, 3)).toBe('Added 3 metrics with data');
    expect(addedSeriesMessage(1, 1)).toBe('Added 1 metric with data');
  });
  it('counts the series that came back empty', () => {
    expect(addedSeriesMessage(3, 1)).toBe('Added 3 metrics; 2 without data for this run');
    expect(addedSeriesMessage(2, 0)).toBe('Added 2 metrics; none has data for this run');
  });
});

describe('ClearAllSeriesButton', () => {
  it('renders nothing with no series', () => {
    const { container } = render(<ClearAllSeriesButton count={0} onClear={jest.fn()} mode="light" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('clears on the second click only', () => {
    const onClear = jest.fn();
    render(<ClearAllSeriesButton count={4} onClear={onClear} mode="light" />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(onClear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Clear 4?' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Clear all' })).toBeInTheDocument();
  });

  it('disarms by itself after 3 s', () => {
    jest.useFakeTimers();
    try {
      const onClear = jest.fn();
      render(<ClearAllSeriesButton count={2} onClear={onClear} mode="light" />);
      fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
      act(() => { jest.advanceTimersByTime(3000); });
      fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
      expect(onClear).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
