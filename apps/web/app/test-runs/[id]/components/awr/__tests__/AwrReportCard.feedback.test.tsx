/**
 * Delete and Retry on the AWR card report back through the page's toast, and Retry re-parses
 * the report on the server rather than only refetching the list.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AwrReportCard } from '../AwrReportCard';
import { useAwrReports } from '../hooks/useAwrReports';
import { deleteAwrReport, reparseAwrReport } from '@/lib/api/awr-reports';

jest.mock('../hooks/useAwrReports', () => ({ useAwrReports: jest.fn() }));
jest.mock('../hooks/useAwrAnalysis', () => ({
  useAwrAnalysis: jest.fn(() => ({ analysis: null, loading: false, error: null, refetch: jest.fn() })),
}));
jest.mock('@/lib/api/awr-reports', () => ({
  deleteAwrReport: jest.fn(),
  reparseAwrReport: jest.fn(),
}));

const run = { id: 'run-1', test_run_id: 'TR-1' } as never;
const refetch = jest.fn();
const invalidateCache = jest.fn().mockResolvedValue(undefined);

const failedReport = {
  id: 'rep-1',
  testRunId: 'run-1',
  fileName: 'awrrpt_1.html',
  fileSize: 10,
  parseStatus: 'failed',
  parseError: 'AWR reports must be HTML; generate the report with report type html',
  uploadedAt: '2026-12-01T00:00:00Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  (useAwrReports as jest.Mock).mockReturnValue({
    reports: [failedReport], total: 1, loading: false, error: null, refetch, invalidateCache,
  });
});

afterEach(() => {
  (console.error as jest.Mock).mockRestore();
});

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const renderCard = (showToast = jest.fn()) => {
  render(
    <QueryClientProvider client={queryClient}>
      <AwrReportCard testRun={run} expanded onExpand={jest.fn()} showToast={showToast} />
    </QueryClientProvider>
  );
  return showToast;
};

describe('Retry parsing', () => {
  it('shows the stored parse error rather than a generic one', () => {
    renderCard();
    expect(screen.getByText(failedReport.parseError)).toBeInTheDocument();
  });

  it('re-parses the report on the server and says so', async () => {
    (reparseAwrReport as jest.Mock).mockResolvedValue({ id: 'rep-1', parseStatus: 'pending' });
    const showToast = renderCard();

    fireEvent.click(screen.getByRole('button', { name: 'Retry parsing the AWR report' }));

    await waitFor(() => expect(reparseAwrReport).toHaveBeenCalledWith('rep-1'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Parsing the AWR report again'));
    expect(invalidateCache).toHaveBeenCalled();
  });

  it('reports a refused re-parse with the API message', async () => {
    (reparseAwrReport as jest.Mock).mockRejectedValue(
      new Error('The content of this AWR report was not kept, so it cannot be parsed again. Upload the report again.')
    );
    const showToast = renderCard();

    fireEvent.click(screen.getByRole('button', { name: 'Retry parsing the AWR report' }));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/Upload the report again/))
    );
  });
});

describe('Delete', () => {
  const confirmDelete = () => {
    fireEvent.click(screen.getByTestId('DeleteIcon').closest('button')!);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  };

  it('toasts on success', async () => {
    (deleteAwrReport as jest.Mock).mockResolvedValue({ message: 'ok' });
    const showToast = renderCard();

    confirmDelete();

    await waitFor(() => expect(deleteAwrReport).toHaveBeenCalledWith('rep-1'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('AWR report deleted successfully'));
  });

  it('toasts the failure', async () => {
    (deleteAwrReport as jest.Mock).mockRejectedValue(new Error('Access denied to this report'));
    const showToast = renderCard();

    confirmDelete();

    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Access denied to this report'));
  });
});
