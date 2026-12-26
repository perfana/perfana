// Value: protects=the expanded Events card draws every event on the run graph and pointing at a row
// highlights that event's line; fails_when=an event outside the run is dropped, the row's hover no
// longer reaches the graph, or a collapsed card fetches the series; seam=render the card with
// recharts' lines and axis recorded; no_claim=the drawn pixels.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import EventsCard from '../../EventsCard';
import { formatOffset } from '../RunSummaryChart';
import type { PerfanaEvent } from '@/lib/events';
import type { TestRun } from '@/types/test-runs';

const mockFetch = jest.fn();
jest.mock('@/lib/api', () => ({ authenticatedFetch: (...args: unknown[]) => mockFetch(...args) }));
jest.mock('recharts', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  const None = () => null;
  return {
    ResponsiveContainer: Pass, ComposedChart: Pass,
    Area: None, Line: None, YAxis: None, CartesianGrid: None, Tooltip: None, Legend: None,
    XAxis: ({ domain }: { domain: number[] }) => <i data-testid="axis">{domain.join()}</i>,
    ReferenceLine: ({ x, strokeWidth, label }: { x: number; strokeWidth: number; label?: { value: string } }) => (
      <i data-testid="line">{`${x}|${strokeWidth}|${label?.value ?? ''}`}</i>
    ),
  };
});

const ev = (id: string, timestamp: string, source: PerfanaEvent['source']): PerfanaEvent => ({
  id, title: `Event ${id}`, systemUnderTestId: 's', testEnvironment: 'acc', timestamp, source, createdAt: '', updatedAt: '',
});
const events = [ev('a', '2026-01-01T09:59:00Z', 'manual'), ev('b', '2026-01-01T10:10:00Z', 'alertmanager')];
const testRun = {
  id: 'uuid-1', completed: true, start_time: '2026-01-01T10:00:00Z', end_time: '2026-01-01T10:30:00Z',
} as TestRun;

const renderCard = async (expanded: boolean) => {
  await act(async () => {
    render(<EventsCard testRun={testRun} expanded={expanded} onExpand={jest.fn()} showToast={jest.fn()} events={events} loading={false} onRefetch={jest.fn()} />);
  });
};
const lines = () => screen.getAllByTestId('line').map((l) => l.textContent);

beforeEach(() => {
  mockFetch.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({ buckets: [{ timeSeconds: 0, throughput: 1, avgResponseTime: 1, errorsPerSecond: 0 }] }),
  });
});

it('draws every event, widening the axis for one before the run, and highlights the hovered row', async () => {
  await renderCard(true);
  expect(screen.getByTestId('axis').textContent).toBe('-60,1800');
  expect(lines()).toEqual(['-60|1.5|', '600|1.5|']);

  const row = screen.getByText('Event a').closest('tr')!;
  fireEvent.mouseEnter(row);
  expect(lines()).toEqual(['600|1.5|', '-60|4|Event a']);
  fireEvent.mouseLeave(row);
  expect(lines()).toEqual(['-60|1.5|', '600|1.5|']);
});

it('fetches nothing while the card is collapsed', async () => {
  await renderCard(false);
  expect(mockFetch).not.toHaveBeenCalled();
});

it('formats an offset before the run start', () => {
  expect(formatOffset(-65)).toBe('-1m 5s');
  expect(formatOffset(3725)).toBe('1h 2m 5s');
});
