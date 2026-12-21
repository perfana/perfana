// Value: protects=a failed tracing-services load shows an error with Retry instead of hiding the card (which made
// tracing look unconfigured), the card still hides when nothing is configured, and Traces Diff is offered for Tempo
// only; fails_when=the card returns null on a failed load, the empty list is reported as an error, or the Traces Diff
// tab reappears for Jaeger/Elastic; seam=authenticatedFetch mocked; no_claim=the API's tracing-services answer
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import DistributedTracingCard from '../DistributedTracingCard';
import { authenticatedFetch } from '@/lib/api';

jest.mock('@/lib/api', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('../TracesDiffTab', () => ({ __esModule: true, default: () => <div data-testid="diff-tab" /> }));

const mockedFetch = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;

const testRun = {
  id: 'uuid-1',
  test_run_id: 'Shop-acc-load-00009',
  system_under_test_id: 'sut-1',
  start_time: '2026-11-25T10:00:00.000Z',
  end_time: '2026-11-25T10:30:00.000Z',
  test_environment: 'acc',
  workload: 'load',
};

const service = (tracingUi: 'tempo' | 'jaeger' | 'elastic') => ({
  id: `svc-${tracingUi}`,
  systemUnderTestId: 'sut-1',
  tracingInstanceId: 'ti',
  tracingInstance: { id: 'ti', label: 'T', tracingUrl: 'https://trace.example.com', tracingUi, tracingIframeAllowed: false },
  serviceNames: ['orders'],
  createdAt: '',
  updatedAt: '',
});

const json = (body: unknown, ok = true) => ({ ok, json: () => Promise.resolve(body) }) as unknown as Response;

function answer(services: unknown, ok = true) {
  mockedFetch.mockImplementation(async (url: string) => {
    if (url.startsWith('/tracing-services')) return json(services, ok);
    return json([]);
  });
}

const renderCard = (expanded: boolean, onConfigurationStatus = jest.fn()) =>
  render(<DistributedTracingCard testRun={testRun} expanded={expanded} onExpand={jest.fn()} onConfigurationStatus={onConfigurationStatus} />);

describe('DistributedTracingCard', () => {
  beforeEach(() => mockedFetch.mockReset());

  it('stays hidden when nothing is configured', async () => {
    answer([]);
    const { container } = renderCard(false);
    await waitFor(() => expect(mockedFetch).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('shows the not-configured message when expanded with nothing configured', async () => {
    answer([]);
    renderCard(true);
    expect(await screen.findByText(/No distributed tracing configured for this test run/)).toBeInTheDocument();
  });

  it('shows a failed load instead of hiding, and Retry reloads', async () => {
    answer({ message: 'boom' }, false);
    const { rerender } = renderCard(false);
    expect(await screen.findByText('Failed to load')).toBeInTheDocument();

    rerender(<DistributedTracingCard testRun={testRun} expanded onExpand={jest.fn()} />);
    expect(await screen.findByText(/Could not load the tracing configuration/)).toBeInTheDocument();

    answer([service('tempo')]);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText(/Could not load the tracing configuration/)).not.toBeInTheDocument());
    expect(screen.getByText('Traces Diff')).toBeInTheDocument();
  });

  it.each([
    ['jaeger', 'Traces Diff is available for Grafana Tempo and Elastic APM only.'],
    ['elastic', 'Set a Backend API URL on this tracing instance to use the summary and Traces Diff.'],
  ] as const)('offers no Traces Diff for %s without an API to read, and says why', async (ui, why) => {
    answer([service(ui)]);
    renderCard(true);
    expect(await screen.findByText(why)).toBeInTheDocument();
    expect(screen.queryByText('Traces Diff')).not.toBeInTheDocument();
  });

  it('offers Traces Diff for Elastic APM once its API URL is set', async () => {
    const elastic = service('elastic');
    answer([{ ...elastic, tracingInstance: { ...elastic.tracingInstance, tracingApiUrl: 'http://es:9200' } }]);
    renderCard(true);
    expect(await screen.findByText('Traces Diff')).toBeInTheDocument();
  });
});
