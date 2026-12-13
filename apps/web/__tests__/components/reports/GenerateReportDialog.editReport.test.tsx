/**
 * Editing a generated report: the builder opens on that report's configuration instead of the
 * starting point, and only one section is expanded at a time.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { GenerateReportDialog, type ReportToEdit } from '@/components/reports/report-generation/GenerateReportDialog';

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

  it('still starts at the starting point for a new report', () => {
    openOn(null);

    expect(screen.getByText('Choose a Starting Point')).toBeInTheDocument();
    expect(screen.getByText('Generate Report')).toBeInTheDocument();
  });
});
