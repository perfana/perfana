import { render, waitFor } from '@testing-library/react';
import { authenticatedFetch } from '@/lib/api';
import type { PerfanaEvent } from '@/lib/events';
import { PerformanceAnalysisDialogs } from '../components/PerformanceAnalysisDialogs';

jest.mock('@/lib/api', () => ({ ...jest.requireActual('@/lib/api'), authenticatedFetch: jest.fn() }));
const mockPlot = jest.fn((_props: unknown) => null);
jest.mock('@/components/ResponsivePlot', () => ({ __esModule: true, default: (props: unknown) => mockPlot(props) }));

type Props = Parameters<typeof PerformanceAnalysisDialogs>[0];

const events = [
  { id: '1', title: 'Deploy', source: 'manual', timestamp: '2026-12-24T10:01:00.000Z' },
  { id: '2', title: 'High CPU', source: 'alertmanager', timestamp: '2026-12-24T10:09:00.000Z' },
  // The API returns events up to two minutes after the run ended.
  { id: '3', title: 'Run aborted', source: 'grafana', timestamp: '2026-12-24T10:11:30.000Z' },
] as PerfanaEvent[];

const points = ['10:00', '10:05', '10:10'].map((t) => ({
  time_bucket: `2026-12-24T${t}:00.000Z`,
  avg_response_time: 100,
  total_count: 1,
  passed_count: 1,
  failed_count: 0,
}));

const dialogs = (open: Partial<Props>) => (
  <PerformanceAnalysisDialogs
    {...({
      testRunId: 'run-1',
      transactions: [],
      showToast: jest.fn(),
      errorModalConfig: {},
      requestGraphModalData: { transactionName: 'Pay', samplerName: 'GET /pay' },
      graphModalTransactionName: 'Pay',
      detailsModalSamplers: [],
      ...Object.fromEntries([
        'configDialogOpen', 'thresholdDialogOpen', 'sloDialogOpen', 'aggregatedSloDialogOpen', 'baselineDialogOpen',
        'thresholdsManagementDialogOpen', 'errorsModalOpen', 'graphModalOpen', 'requestGraphModalOpen',
        'detailsModalOpen', 'samplerDetailsModalOpen',
      ].map((key) => [key, false])),
      events,
      ...open,
    } as unknown as Props)}
  />
);

interface DrawnLayout {
  shapes: Array<{ x0: Date; line: { dash: string } }>;
  annotations: Array<{ text: string; yanchor: string; textangle: number; xanchor: string }>;
}

it.each([
  ['transaction', { graphModalOpen: true }, { transaction_data: points, sampler_data: {}, aggregation_seconds: 60 }],
  ['request', { requestGraphModalOpen: true }, points],
])('draws events and alerts on the %s graph, labelled inside the plot', async (_name, open, body) => {
  mockPlot.mockClear();
  (authenticatedFetch as jest.Mock).mockResolvedValue({ ok: true, status: 200, json: async () => body });
  render(dialogs(open));

  await waitFor(() => expect(mockPlot).toHaveBeenCalled());
  const { shapes, annotations } = (mockPlot.mock.calls.at(-1)![0] as { layout: DrawnLayout }).layout;
  expect(shapes.map((s) => [s.x0.toISOString(), s.line.dash])).toEqual([
    [events[0]!.timestamp, 'dot'],
    [events[1]!.timestamp, 'solid'],
    [events[2]!.timestamp, 'solid'],
  ]);
  expect(annotations.map((a) => a.text)).toEqual(['Deploy', 'High CPU', 'Run aborted']);
  // Above the plot they are cut off: the top margin is 24px.
  expect(annotations.every((a) => a.yanchor === 'top' && a.textangle === 0)).toBe(true);
  expect(annotations.map((a) => a.xanchor)).toEqual(['left', 'right', 'right']);
});
