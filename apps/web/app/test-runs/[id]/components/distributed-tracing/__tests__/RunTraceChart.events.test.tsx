import { render, waitFor } from '@testing-library/react';
import { RunTraceChart } from '../components/RunTraceChart';
import { fetchEventsByTestRun } from '@/lib/events';

jest.mock('@/lib/events', () => ({ fetchEventsByTestRun: jest.fn() }));
jest.mock('../hooks/useResponseTimeSeries', () => ({
  useResponseTimeSeries: () => ({ status: 'done', points: [] }),
}));
const mockPlot = jest.fn((_props: unknown) => null);
jest.mock('@/components/ResponsivePlot', () => ({ __esModule: true, default: (props: unknown) => mockPlot(props) }));

const mockedFetch = fetchEventsByTestRun as jest.Mock;
const event = (title: string) => ({ id: title, title, timestamp: '2026-11-25T10:05:00.000Z', source: 'manual' }) as never;
const chart = (events?: never[]) => (
  <RunTraceChart
    testRunId="run-1"
    startTime="2026-11-25T10:00:00.000Z"
    endTime="2026-11-25T11:00:00.000Z"
    transaction="Pay"
    sampler={null}
    label="Baseline run"
    accent="#000"
    samples={[]}
    window={[Date.parse('2026-11-25T10:00:00.000Z'), Date.parse('2026-11-25T11:00:00.000Z')]}
    onWindowChange={jest.fn()}
    events={events}
  />
);
const labels = () =>
  (mockPlot.mock.calls.at(-1)![0] as { layout: { annotations: Array<{ text: string }> } }).layout.annotations.map((a) => a.text);

beforeEach(() => jest.clearAllMocks());

it('loads and draws the events of its own run when none are given', async () => {
  mockedFetch.mockResolvedValue([event('baseline deploy')]);
  render(chart());
  await waitFor(() => expect(labels()).toEqual(['baseline deploy']));
  expect(mockedFetch).toHaveBeenCalledWith('run-1');
});

it('draws the events it is given without asking for them', () => {
  render(chart([event('deploy')]));
  expect(labels()).toEqual(['deploy']);
  expect(mockedFetch).not.toHaveBeenCalled();
});
