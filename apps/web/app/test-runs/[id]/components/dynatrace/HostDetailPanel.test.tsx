import { render, screen } from '@testing-library/react';
import HostDetailPanel from './HostDetailPanel';
import {
  fetchHostProperties,
  fetchHostMetrics,
  fetchHostProblems,
  storeHostProperties,
} from '@/lib/dynatrace';

jest.mock('@/lib/dynatrace', () => ({
  fetchHostProperties: jest.fn(),
  fetchHostMetrics: jest.fn(),
  fetchHostProblems: jest.fn(),
  storeHostProperties: jest.fn().mockResolvedValue(undefined),
}));

// Markers instead of the real sections: they render charts and deep links.
jest.mock('./HostPropertiesSection', () => ({ __esModule: true, default: () => <div>properties-section</div> }));
jest.mock('./HostPerformanceGraphs', () => ({ __esModule: true, default: () => <div>graphs-section</div> }));
jest.mock('./HostProblemsSection', () => ({
  __esModule: true,
  default: ({ problems }: { problems: unknown[] }) => <div>problems-section ({problems.length})</div>,
}));

const props = jest.mocked(fetchHostProperties);
const metrics = jest.mocked(fetchHostMetrics);
const problems = jest.mocked(fetchHostProblems);

const host = {
  id: 'm1', entityId: 'HOST-A', entityDisplayName: 'web-1', entityType: 'HOST',
  systemUnderTestId: 'sys-1', level: 'sut', createdAt: '', updatedAt: '',
};
const testRun = {
  id: 'tr-1',
  start_time: '2026-07-22T10:00:00Z',
  end_time: '2026-07-22T10:30:00Z',
} as never;
const config = { id: 'c1' } as never;

describe('HostDetailPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(storeHostProperties).mockResolvedValue(undefined as never);
    jest.spyOn(console, 'error').mockImplementation(() => {});
    props.mockResolvedValue({ entityId: 'HOST-A', displayName: 'web-1', properties: {} } as never);
    metrics.mockResolvedValue({ cpu: [] } as never);
    problems.mockResolvedValue([{ problemId: 'p1' }] as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('renders all three sections when every call succeeds', async () => {
    render(<HostDetailPanel host={host} testRun={testRun} config={config} />);
    expect(await screen.findByText('properties-section')).toBeInTheDocument();
    expect(screen.getByText('graphs-section')).toBeInTheDocument();
    expect(screen.getByText('problems-section (1)')).toBeInTheDocument();
    expect(storeHostProperties).toHaveBeenCalled();
  });

  // One Promise.all used to blank the whole panel on any single failure.
  it('keeps the other sections when the problems call fails', async () => {
    problems.mockRejectedValue(new Error('Problems API forbidden'));
    render(<HostDetailPanel host={host} testRun={testRun} config={config} />);
    expect(await screen.findByTestId('host-problems-error')).toHaveTextContent('Problems API forbidden');
    expect(screen.getByText('properties-section')).toBeInTheDocument();
    expect(screen.getByText('graphs-section')).toBeInTheDocument();
    expect(screen.queryByText(/problems-section/)).not.toBeInTheDocument();
  });

  it('keeps the other sections when the metrics call fails', async () => {
    metrics.mockRejectedValue(new Error('timeout'));
    render(<HostDetailPanel host={host} testRun={testRun} config={config} />);
    expect(await screen.findByTestId('host-metrics-error')).toHaveTextContent('timeout');
    expect(screen.getByText('properties-section')).toBeInTheDocument();
    expect(screen.getByText('problems-section (1)')).toBeInTheDocument();
  });

  it('keeps the other sections when the properties call fails, and stores nothing', async () => {
    props.mockRejectedValue(new Error('no such host'));
    render(<HostDetailPanel host={host} testRun={testRun} config={config} />);
    expect(await screen.findByTestId('host-properties-error')).toHaveTextContent('no such host');
    expect(screen.getByText('graphs-section')).toBeInTheDocument();
    expect(screen.getByText('problems-section (1)')).toBeInTheDocument();
    expect(storeHostProperties).not.toHaveBeenCalled();
  });
});
