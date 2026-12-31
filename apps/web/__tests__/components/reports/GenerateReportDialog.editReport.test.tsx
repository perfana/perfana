/**
 * Editing a generated report: the builder opens on that report's configuration instead of the
 * starting point, and only one section is expanded at a time.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { GenerateReportDialog, type ReportToEdit } from '@/components/reports/report-generation/GenerateReportDialog';
import { generateAdHocReport } from '@/lib/api/reports';

beforeEach(() => jest.clearAllMocks());

jest.mock('@/lib/api/reports', () => ({
  ...jest.requireActual('@/lib/api/reports'),
  generateAdHocReport: jest.fn(),
  getTemplateSummaries: jest.fn(() => Promise.resolve([])),
  getTemplate: jest.fn(),
  updateTemplate: jest.fn(),
}));

// The section forms fetch their option lists through authenticatedFetch; answer nothing useful.
jest.mock('@/lib/api', () => ({
  authenticatedFetch: jest.fn(() => Promise.resolve({ ok: false, json: () => Promise.resolve([]) })),
  getAuthHeaders: jest.fn(() => ({})),
}));

const scope = { systemId: 'sut-1', testEnvironment: 'acc', workload: 'load' };

const reportToEdit: ReportToEdit = {
  language: 'nl',
  sections: [
    { type: 'header', order: 0, title: 'Report intro' },
    { type: 'apdex', order: 1, title: 'Apdex overview' },
  ],
};

/** Mounted closed, then opened, the way the test-run page keeps the dialog. */
function openOn(report: ReportToEdit | null) {
  const props = { onClose: jest.fn(), scope, testRunId: 'run-1' };
  const { rerender } = render(<GenerateReportDialog open={false} {...props} reportToEdit={report} />);
  rerender(<GenerateReportDialog open {...props} reportToEdit={report} />);
}

describe('GenerateReportDialog opened on a generated report', () => {
  it('starts in the builder on that report, not at the starting point', () => {
    openOn(reportToEdit);

    expect(screen.getByText('Edit Report')).toBeInTheDocument();
    expect(screen.queryByText('Choose a Starting Point')).not.toBeInTheDocument();
    expect(screen.getByText('Report intro')).toBeInTheDocument();
    expect(screen.getByText('Apdex overview')).toBeInTheDocument();
  });

  it('opens one section configuration at a time, and the list stays in view', () => {
    openOn(reportToEdit);

    // Nothing is open until a section is clicked in the list.
    expect(screen.getByText('Select a section on the left to configure it.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Section Title')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Report intro'));
    expect(screen.getByLabelText('Section Title')).toHaveValue('Report intro');
    expect(screen.getAllByText('Section Configuration')).toHaveLength(1);

    // Opening another replaces the first, and the list still shows both.
    fireEvent.click(screen.getByText('Apdex overview'));
    expect(screen.getByLabelText('Section Title')).toHaveValue('Apdex overview');
    expect(screen.getAllByText('Section Configuration')).toHaveLength(1);
    expect(screen.getByText('Report intro')).toBeInTheDocument();
  });

  it('opens straight on the section the viewer asked for', () => {
    openOn({ ...reportToEdit, focusSectionIndex: 1 });

    expect(screen.getByLabelText('Section Title')).toHaveValue('Apdex overview');
    expect(screen.getAllByText('Section Configuration')).toHaveLength(1);
  });

  it('opens on no section when the index is out of range', () => {
    openOn({ ...reportToEdit, focusSectionIndex: 7 });

    expect(screen.getByText('Select a section on the left to configure it.')).toBeInTheDocument();
  });

  it('offers Back to viewer, not Back to Template, for a report opened from the viewer', () => {
    const onBackToViewer = jest.fn();
    const props = { onClose: jest.fn(), onBackToViewer, scope, testRunId: 'run-1' };
    const { rerender } = render(<GenerateReportDialog open={false} {...props} reportToEdit={null} />);
    rerender(<GenerateReportDialog open {...props} reportToEdit={{ ...reportToEdit, returnToViewer: true }} />);

    expect(screen.queryByRole('button', { name: 'Back to Template' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to viewer' }));
    expect(onBackToViewer).toHaveBeenCalledTimes(1);
  });

  it('Back to viewer on an untouched report only returns to the viewer', () => {
    const onBackToViewer = jest.fn();
    const props = { onClose: jest.fn(), onBackToViewer, scope, testRunId: 'run-1' };
    const { rerender } = render(<GenerateReportDialog open={false} {...props} reportToEdit={null} />);
    rerender(<GenerateReportDialog open {...props} reportToEdit={{ ...reportToEdit, reportId: 'report-1', returnToViewer: true }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Back to viewer' }));
    expect(onBackToViewer).toHaveBeenCalledTimes(1);
    expect(generateAdHocReport).not.toHaveBeenCalled();
  });

  it('Back to viewer on a changed report generates it as a new version, then the viewer opens on it', async () => {
    const onBackToViewer = jest.fn();
    const onSuccess = jest.fn();
    (generateAdHocReport as jest.Mock).mockResolvedValue({ report_id: 'report-2', job_id: 'job-2' });
    const props = { onClose: jest.fn(), onBackToViewer, onSuccess, scope, testRunId: 'run-1' };
    const { rerender } = render(<GenerateReportDialog open={false} {...props} reportToEdit={null} />);
    rerender(<GenerateReportDialog open {...props} reportToEdit={{ ...reportToEdit, reportId: 'report-1', reportName: 'Weekly', returnToViewer: true }} />);

    fireEvent.click(screen.getByText('Report intro'));
    fireEvent.change(screen.getByLabelText('Section Title'), { target: { value: 'Changed intro' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back to viewer' }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('report-2', 'job-2'));
    expect(onBackToViewer).not.toHaveBeenCalled();
    expect(generateAdHocReport).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Weekly',
      version_of_report_id: 'report-1',
      sections: expect.arrayContaining([expect.objectContaining({ title: 'Changed intro' })]),
    }));
  });

  it('includes comments unless switched off, on sections that have a card', async () => {
    (generateAdHocReport as jest.Mock).mockResolvedValue({ report_id: 'report-2', job_id: 'job-2' });
    openOn({ ...reportToEdit, focusSectionIndex: 0 });
    expect(screen.queryByRole('switch', { name: 'Include comments' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Apdex overview'));
    const toggle = screen.getByRole('switch', { name: 'Include comments' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
    await waitFor(() => expect(generateAdHocReport).toHaveBeenCalled());
    const { sections } = (generateAdHocReport as jest.Mock).mock.calls[0][0];
    expect(sections[1].config).toEqual({ includeComments: false });
  });

  it('still starts at the starting point for a new report', () => {
    openOn(null);

    expect(screen.getByText('Choose a Starting Point')).toBeInTheDocument();
    expect(screen.getByText('Generate Report')).toBeInTheDocument();
  });
});
