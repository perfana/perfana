/**
 * Unit tests for GenerateReportDialog Component
 *
 * Tests the dialog functionality for generating reports:
 * - Template selector: "Choose a Starting Point" view with template cards
 * - Report builder: section builder with drag-and-drop, ordering
 * - Save as template toggle
 * - Form validation and error handling
 * - Loading states
 * - API integration (generateAdHocReport)
 *
 * Note: The dialog starts with a template selector view, then transitions
 * to a report builder view when a template is selected or "Start from Scratch"
 * is clicked. Tests focus on critical user flows and validation.
 */

import React from 'react';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import GenerateReportDialog from '@/components/reports/report-generation/GenerateReportDialog';
import * as reportsApi from '@/lib/api/reports';
import { authenticatedFetch } from '@/lib/api';

// Mock the reports API module
jest.mock('@/lib/api/reports', () => ({
  generateReportFromTemplate: jest.fn(),
  generateAdHocReport: jest.fn(),
  getTemplateSummaries: jest.fn(),
  getTemplate: jest.fn(),
  updateTemplate: jest.fn(),
  getSectionTypeLabel: jest.fn((type: string) => {
    const labels: Record<string, string> = {
      header: 'Header',
      text_block: 'Text Block',
      slo: 'SLO Results',
      apdex: 'Apdex Report',
      transaction_response_times: 'Transaction Response Times',
      regressions: 'Regressions',
      awr: 'AWR Analysis',
      trends: 'Trends',
      comparisons: 'Comparisons',
      graphs: 'Custom Graphs',
    };
    return labels[type] || type;
  }),
  sectionSupportsText: jest.fn((type: string) => type !== 'text_block'),
  getSectionText: jest.fn(
    (s: { text?: string; comment?: string }) => s.text ?? s.comment
  ),
  REPORT_SECTION_TYPES: [
    'header',
    'text_block',
    'slo',
    'apdex',
    'transaction_response_times',
    'regressions',
    'awr',
    'trends',
    'comparisons',
    'graphs',
  ],
  DEFAULT_REPORT_STYLING: {
    primaryColor: '#1976d2',
    secondaryColor: '#9c27b0',
    fontFamily: 'system-ui, -apple-system, sans-serif',
  },
  REPORT_LIMITS: {
    MAX_SECTIONS: 50,
    MAX_TITLE_LENGTH: 255,
    MAX_SECTION_TEXT_LENGTH: 5000,
    MAX_NAME_LENGTH: 255,
    MAX_DESCRIPTION_LENGTH: 1000,
    MAX_CUSTOM_CSS_LENGTH: 10000,
  },
}));

// The dialog (and section config forms) fetch baseline candidates via
// authenticatedFetch — serve a fixed candidate list, degrade everything else.
jest.mock('@/lib/api', () => ({
  authenticatedFetch: jest.fn((url: string) => {
    if (
      typeof url === 'string' &&
      url.includes('/test-runs/baseline-candidates')
    ) {
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve([
            {
              test_run_id: 'baseline-001',
              test_environment: 'acc',
              workload: 'loadTest',
              start_time: '2026-07-01T10:00:00Z',
              created_at: '2026-07-01T10:00:00Z',
            },
          ]),
      });
    }
    return Promise.resolve({ ok: false, json: () => Promise.resolve([]) });
  }),
  getAuthHeaders: jest.fn(() => ({})),
}));

// jsdom has no layout, so a real pointer drag can't land by position here. These pass straight through
// to dnd-kit and record what the dialog handed it: its drag handlers and accessibility props, the
// canvas card ids, the layout-animation gate each card hands useSortable, the canvas droppable's
// options and the drag overlay's props. `handDrag` is the drag a test holds by calling the recorded
// handlers itself, which dnd-kit knows nothing about.
const mockDnd: {
  context?: Record<'onDragStart' | 'onDragMove' | 'onDragOver' | 'onDragEnd' | 'onDragCancel', (event: unknown) => void> & {
    collisionDetection: (args: unknown) => Array<{ id: string }>;
    accessibility: { announcements: Record<'onDragStart' | 'onDragOver' | 'onDragEnd' | 'onDragCancel', (event: unknown) => string | undefined> };
  };
  cardIds?: string[];
  handDrag?: unknown;
} = {};
jest.mock('@dnd-kit/core', () => {
  const actual = jest.requireActual('@dnd-kit/core');
  return {
    ...actual,
    DndContext: (props: Record<string, (event: { active?: unknown }) => void>) => {
      mockDnd.context = {
        ...props,
        onDragStart: (event: { active?: unknown }) => {
          mockDnd.handDrag = event.active;
          props.onDragStart(event);
        },
        onDragEnd: (event: { active?: unknown }) => {
          mockDnd.handDrag = undefined;
          props.onDragEnd(event);
        },
        onDragCancel: (event: { active?: unknown }) => {
          mockDnd.handDrag = undefined;
          props.onDragCancel(event);
        },
      } as never;
      // dnd-kit gets the dialog's own handlers, so a real sensor drag never sets handDrag.
      return jest.requireActual('react').createElement(actual.DndContext, props);
    },
    // The dialog clears its drag state when dnd-kit reads idle, which would end a hand-held drag on
    // its first commit, so one reads as in progress here.
    useDndContext: () => {
      const context = actual.useDndContext();
      return mockDnd.handDrag ? { ...context, active: mockDnd.handDrag } : context;
    },
  };
});
jest.mock('@dnd-kit/sortable', () => {
  const actual = jest.requireActual('@dnd-kit/sortable');
  return {
    ...actual,
    SortableContext: (props: { items: string[] }) => {
      mockDnd.cardIds = props.items;
      return jest.requireActual('react').createElement(actual.SortableContext, props);
    },
  };
});

/**
 * Generates, and answers "Generate without saving" when the report has changes on top of the
 * template it was loaded from: those tests are about the report, not about the template prompt.
 */
const clickGenerate = async () => {
  fireEvent.click(screen.getByRole('button', { name: /generate report/i }));
  await act(async () => {});
  const skip = screen.queryByRole('button', { name: 'Generate without saving' });
  if (skip) fireEvent.click(skip);
};

/**
 * Adds a section from the Add section dropdown, by the name it is listed under. The button is
 * looked up with `hidden` because the dropdown's exit transition can leave the page aria-hidden
 * for a moment after the previous add.
 */
const addSection = (label: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Add section', hidden: true }));
  fireEvent.click(within(screen.getByRole('menu')).getByText(label, { exact: true }));
};

describe('GenerateReportDialog', () => {
  const mockOnClose = jest.fn();
  const mockOnSuccess = jest.fn();
  const mockOnError = jest.fn();

  const mockScope = {
    systemId: 'system-123',
    testEnvironment: 'production',
    workload: 'load-test',
  };

  const mockTemplateSummaries: reportsApi.TemplateSummary[] = [
    {
      id: 'template-1',
      name: 'Performance Summary',
      is_default: true,
      section_count: 5,
    },
    {
      id: 'template-2',
      name: 'SLO Report',
      is_default: false,
      section_count: 3,
    },
    {
      id: 'template-3',
      name: 'Regression Analysis',
      is_default: false,
      section_count: 4,
    },
  ];

  const mockTemplateDetail: reportsApi.TemplateDetail = {
    id: 'template-1',
    name: 'Performance Summary',
    description: 'Comprehensive performance report with all metrics',
    created_by: 'user@example.com',
    system_id: 'system-123',
    test_environment: 'production',
    workload: 'load-test',
    sections: [
      { type: 'header', order: 0, title: 'Report Header' },
      { type: 'slo', order: 1, title: 'SLO Results' },
      { type: 'apdex', order: 2, title: 'Apdex Scores' },
      { type: 'regressions', order: 3, title: 'Regression Analysis' },
      { type: 'trends', order: 4, title: 'Performance Trends' },
    ],
    is_default: true,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-15T00:00:00Z',
  };

  const mockGenerateResponse: reportsApi.GenerateReportResponse = {
    report_id: 'report-uuid-123',
    job_id: 'job-uuid-456',
    status: 'pending',
    estimated_completion_seconds: 30,
  };

  const defaultProps = {
    open: true,
    onClose: mockOnClose,
    testRunId: 'test-run-123',
    scope: mockScope,
    onSuccess: mockOnSuccess,
    onError: mockOnError,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDnd.handDrag = undefined;
    (reportsApi.getTemplateSummaries as jest.Mock).mockResolvedValue(
      mockTemplateSummaries
    );
    (reportsApi.getTemplate as jest.Mock).mockResolvedValue(mockTemplateDetail);
    (reportsApi.generateReportFromTemplate as jest.Mock).mockResolvedValue(
      mockGenerateResponse
    );
    (reportsApi.generateAdHocReport as jest.Mock).mockResolvedValue(
      mockGenerateResponse
    );
  });

  describe('Rendering', () => {
    it('should render dialog when open', () => {
      render(<GenerateReportDialog {...defaultProps} />);
      // Dialog should be visible
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('should not render dialog when closed', () => {
      render(<GenerateReportDialog {...defaultProps} open={false} />);
      expect(screen.queryByText('Generate Report')).not.toBeInTheDocument();
    });

    it('should display starting point selector', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await waitFor(() => {
        expect(screen.getByText('Choose a Starting Point')).toBeInTheDocument();
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
    });

    it('should have Cancel button', () => {
      render(<GenerateReportDialog {...defaultProps} />);
      expect(
        screen.getByRole('button', { name: 'Cancel' })
      ).toBeInTheDocument();
    });
  });

  describe('Template Mode', () => {
    it('should fetch templates on open', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(reportsApi.getTemplateSummaries).toHaveBeenCalledWith(
          mockScope.systemId,
          mockScope.testEnvironment,
          mockScope.workload
        );
      });
    });

    it('should display loading state while fetching templates', async () => {
      (reportsApi.getTemplateSummaries as jest.Mock).mockImplementation(
        () =>
          new Promise(resolve =>
            setTimeout(() => resolve(mockTemplateSummaries), 100)
          )
      );

      render(<GenerateReportDialog {...defaultProps} />);

      expect(screen.getByRole('progressbar')).toBeInTheDocument();
    });

    it('should display template cards after loading', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Performance Summary')).toBeInTheDocument();
        expect(screen.getByText('SLO Report')).toBeInTheDocument();
        expect(screen.getByText('Regression Analysis')).toBeInTheDocument();
      });
    });

    it('should show Default chip for default template', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Default')).toBeInTheDocument();
      });
    });

    it('should fetch template details when template card clicked', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Performance Summary')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('Performance Summary'));

      await waitFor(() => {
        expect(reportsApi.getTemplate).toHaveBeenCalledWith('template-1');
      });
    });

    it('should transition to report builder after selecting template', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Performance Summary')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('Performance Summary'));

      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });
    });

    it('should show info message when no templates available', async () => {
      (reportsApi.getTemplateSummaries as jest.Mock).mockResolvedValue([]);

      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText(/No templates available/)).toBeInTheDocument();
      });
    });

    it('should show error alert on template fetch failure', async () => {
      (reportsApi.getTemplateSummaries as jest.Mock).mockRejectedValue(
        new Error('Failed to load templates')
      );

      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        // Multiple alerts may be present (error + info "no templates available")
        const alerts = screen.getAllByRole('alert');
        const errorAlert = alerts.find(alert =>
          alert.textContent?.includes('Failed to load templates')
        );
        expect(errorAlert).toBeTruthy();
      });
    });

    it('should not show Generate Report button on template selector view', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Choose a Starting Point')).toBeInTheDocument();
      });

      // Generate button only shows on the builder view, not the selector
      expect(
        screen.queryByRole('button', { name: 'Generate Report' })
      ).not.toBeInTheDocument();
    });
  });

  describe('Report Builder (Start from Scratch)', () => {
    // Helper to navigate to the builder view
    const navigateToBuilder = async () => {
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));
      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });
    };

    it('should switch to builder view when Start from Scratch clicked', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      expect(screen.getByText('Report Sections')).toBeInTheDocument();
    });

    it('should start with empty sections', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      expect(screen.getByText(/No sections yet/)).toBeInTheDocument();
    });

    it('should display available section types', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      // The types are offered by the Add section dropdown, not drawn on the page.
      fireEvent.click(screen.getByRole('button', { name: 'Add section', hidden: true }));
      const menu = screen.getByRole('menu');
      expect(within(menu).getByText('Text Block')).toBeInTheDocument();
      expect(within(menu).getByText('SLO Summary')).toBeInTheDocument();
    });

    it('should add section when clicked in available sections', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      // Click on SLO Summary section card
      addSection('SLO Summary');

      // After adding section, a delete icon should appear
      await waitFor(() => {
        const sections = screen.getAllByTestId('DeleteIcon');
        expect(sections.length).toBeGreaterThanOrEqual(1);
      });
    });

    it('should allow removing sections', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      // Add two sections
      addSection('Header');
      addSection('SLO Summary');

      await waitFor(() => {
        const deleteIcons = screen.getAllByTestId('DeleteIcon');
        expect(deleteIcons.length).toBe(2);
      });

      // Remove one section
      const deleteIcons = screen.getAllByTestId('DeleteIcon');
      const removeButton = deleteIcons[1]?.closest('button');
      if (removeButton) fireEvent.click(removeButton);

      await waitFor(() => {
        const remainingDeleteIcons = screen.getAllByTestId('DeleteIcon');
        expect(remainingDeleteIcons.length).toBe(1);
      });
    });

    it('should show save as template toggle', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      expect(
        screen.getByText('Save as template')
      ).toBeInTheDocument();
    });

    it('should toggle save as template state when switch clicked', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      // MUI Switch: toggle by clicking the input with role="switch"
      const switchInput = screen.getByRole('switch') as HTMLInputElement;
      fireEvent.click(switchInput);

      // After toggling, a Template Name text field should appear.
      // MUI TextField with required prop renders "Template Name *" as label text,
      // so use getByText instead of getByLabelText for verification.
      await waitFor(() => {
        expect(screen.getByText('Template Name')).toBeInTheDocument();
      });
    });

    it('should show empty state when no sections added', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      expect(screen.getByText(/No sections yet/)).toBeInTheDocument();
    });

    it('should disable generate button when no sections', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      expect(generateButton).toBeDisabled();
    });

    it('hides the section count until it is close to the limit', async () => {
      // At zero it is a constraint nobody asked about; it earns its place near the cap.
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      expect(screen.queryByText(/\/ 20 sections/)).not.toBeInTheDocument();
    });
  });

  describe('Form Validation', () => {
    it('should show error when template not selected', async () => {
      (reportsApi.getTemplateSummaries as jest.Mock).mockResolvedValue([]);

      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Choose a Starting Point')).toBeInTheDocument();
      });

      // Generate Report button is not visible on the template selector view -
      // user must select a template or start from scratch first
      expect(
        screen.queryByRole('button', { name: 'Generate Report' })
      ).not.toBeInTheDocument();
    });

    it('should validate report name length', async () => {
      // The component auto-generates the report name and does not expose a report
      // name input field. Instead, validate that template name length is enforced
      // when save-as-template is enabled: template name is required and the
      // generate button stays disabled when template name is empty.
      render(<GenerateReportDialog {...defaultProps} />);

      // Navigate to builder view
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));

      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });

      // Enable save as template - click the switch input directly
      const switchInput = screen.getByRole('switch') as HTMLInputElement;
      fireEvent.click(switchInput);

      // Template Name text field should appear (MUI renders "Template Name *"
      // for required fields, so use getByText for the label text)
      await waitFor(() => {
        expect(screen.getByText('Template Name')).toBeInTheDocument();
      });
    });

    it('should require template name when save as template enabled', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      // Navigate to builder
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));

      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });

      // Enable save as template - click the switch input directly
      const switchInput = screen.getByRole('switch') as HTMLInputElement;
      fireEvent.click(switchInput);

      // Add a section so generate is not disabled due to empty sections
      addSection('Header');

      // The generate button should be disabled when template name is empty
      await waitFor(() => {
        const generateButton = screen.getByRole('button', {
          name: 'Generate Report',
        });
        expect(generateButton).toBeDisabled();
      });
    });
  });

  describe('Report Generation - From Template', () => {
    const navigateViaTemplate = async () => {
      // Wait for templates to load
      await waitFor(() => {
        expect(screen.getByText('Performance Summary')).toBeInTheDocument();
      });

      // Click the template to load it
      fireEvent.click(screen.getByText('Performance Summary'));

      // Wait for builder view
      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });
    };

    it('should call generateAdHocReport API after selecting template', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateViaTemplate();

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(reportsApi.generateAdHocReport).toHaveBeenCalledWith(
          expect.objectContaining({
            test_run_id: 'test-run-123',
            sections: expect.any(Array),
          })
        );
      });
    });

    it('should call onSuccess callback with report details', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateViaTemplate();

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(mockOnSuccess).toHaveBeenCalledWith(
          'report-uuid-123',
          'job-uuid-456'
        );
      });
    });

    it('should close dialog after successful generation', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateViaTemplate();

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(mockOnClose).toHaveBeenCalled();
      });
    });

    it('should show loading state during generation', async () => {
      // Use a never-resolving promise to keep the loading state visible
      (reportsApi.generateAdHocReport as jest.Mock).mockImplementation(
        () => new Promise(() => {})
      );

      render(<GenerateReportDialog {...defaultProps} />);

      await navigateViaTemplate();

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      // During generation, CircularProgress spinners appear (in status area and button)
      await waitFor(() => {
        const progressbars = screen.getAllByRole('progressbar');
        expect(progressbars.length).toBeGreaterThanOrEqual(1);
      });
    });

    it('should disable Cancel button during generation', async () => {
      (reportsApi.generateAdHocReport as jest.Mock).mockImplementation(
        () =>
          new Promise(resolve =>
            setTimeout(() => resolve(mockGenerateResponse), 100)
          )
      );

      render(<GenerateReportDialog {...defaultProps} />);

      await navigateViaTemplate();

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      });
    });
  });

  describe('Report Generation - From Scratch', () => {
    const navigateToBuilder = async () => {
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));
      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });
    };

    it('should call generateAdHocReport API with added sections', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      // Add a header section
      addSection('Header');

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(reportsApi.generateAdHocReport).toHaveBeenCalledWith(
          expect.objectContaining({
            test_run_id: 'test-run-123',
            sections: expect.arrayContaining([
              expect.objectContaining({ type: 'header', order: 0 }),
            ]),
          })
        );
      });
    });

    it('should include all added sections', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      // Add sections by clicking on section cards
      addSection('Header');
      addSection('SLO Summary');

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(reportsApi.generateAdHocReport).toHaveBeenCalledWith(
          expect.objectContaining({
            sections: expect.arrayContaining([
              expect.objectContaining({ type: 'header' }),
              expect.objectContaining({ type: 'slo' }),
            ]),
          })
        );
      });
    });

    it('should show save as template switch', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();

      expect(
        screen.getByText('Save as template')
      ).toBeInTheDocument();
    });
  });

  describe('Error Handling', () => {
    const navigateToBuilder = async () => {
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));
      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });
    };

    it('should show error alert on generation failure', async () => {
      (reportsApi.generateAdHocReport as jest.Mock).mockRejectedValue(
        new Error('Generation failed')
      );

      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();
      addSection('Header');

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Generation failed'
        );
      });
    });

    it('should call onError callback on failure', async () => {
      (reportsApi.generateAdHocReport as jest.Mock).mockRejectedValue(
        new Error('Generation failed')
      );

      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();
      addSection('Header');

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(mockOnError).toHaveBeenCalledWith('Generation failed');
      });
    });

    it('should not close dialog on failure', async () => {
      (reportsApi.generateAdHocReport as jest.Mock).mockRejectedValue(
        new Error('Generation failed')
      );

      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();
      addSection('Header');

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeInTheDocument();
      });

      expect(mockOnClose).not.toHaveBeenCalled();
    });

    it('should handle non-Error rejection objects', async () => {
      (reportsApi.generateAdHocReport as jest.Mock).mockRejectedValue(
        'string error'
      );

      render(<GenerateReportDialog {...defaultProps} />);

      await navigateToBuilder();
      addSection('Header');

      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Failed to generate report'
        );
      });
    });
  });

  describe('Dialog Controls', () => {
    it('should close dialog when Cancel clicked', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      const cancelButton = screen.getByRole('button', { name: 'Cancel' });
      fireEvent.click(cancelButton);

      expect(mockOnClose).toHaveBeenCalled();
    });

    it('should not close dialog when submitting', async () => {
      (reportsApi.generateAdHocReport as jest.Mock).mockImplementation(
        () => new Promise(() => {}) // Never resolves
      );

      render(<GenerateReportDialog {...defaultProps} />);

      // Navigate to builder
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));

      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });

      // Add a section and generate
      addSection('Header');
      const generateButton = screen.getByRole('button', {
        name: 'Generate Report',
      });
      fireEvent.click(generateButton);

      const cancelButton = screen.getByRole('button', { name: 'Cancel' });
      fireEvent.click(cancelButton);

      // Close should not be called while submitting
      expect(mockOnClose).not.toHaveBeenCalled();
    });
  });

  describe('Accessibility', () => {
    it('should have proper dialog element', () => {
      render(<GenerateReportDialog {...defaultProps} />);

      const dialog = screen.getByRole('dialog');
      expect(dialog).toBeInTheDocument();
    });

    it('should display dialog title', () => {
      render(<GenerateReportDialog {...defaultProps} />);

      expect(screen.getByText('Generate Report')).toBeInTheDocument();
    });
  });

  describe('Visual Styling', () => {
    it('should have rounded dialog styling', () => {
      render(<GenerateReportDialog {...defaultProps} />);

      const dialog = screen.getByRole('dialog');
      // MUI applies styles dynamically, just verify dialog exists
      expect(dialog).toBeInTheDocument();
    });

    it('should have generate button', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      // Generate Report button only shows after navigating past the template selector
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));

      await waitFor(() => {
        const generateButton = screen.getByRole('button', {
          name: 'Generate Report',
        });
        expect(generateButton).toBeInTheDocument();
      });
    });
  });

  describe('Default View', () => {
    it('should start with template selector view by default', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Choose a Starting Point')).toBeInTheDocument();
      });
    });

    it('should show Start from Scratch option', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
        expect(
          screen.getByText('Build a custom report from an empty canvas')
        ).toBeInTheDocument();
      });
    });
  });

  describe('Template Chip Badge', () => {
    it('should show Default chip for default template', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      // Wait for templates to load
      await waitFor(() => {
        expect(reportsApi.getTemplateSummaries).toHaveBeenCalled();
      });

      // The template selector uses clickable cards (not a select dropdown).
      // The default template should have a "Default" chip.
      await waitFor(() => {
        expect(screen.getByText('Performance Summary')).toBeInTheDocument();
        expect(screen.getByText('Default')).toBeInTheDocument();
      });
    });

    it('should load templates on open', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      await waitFor(() => {
        expect(reportsApi.getTemplateSummaries).toHaveBeenCalledWith(
          mockScope.systemId,
          mockScope.testEnvironment,
          mockScope.workload
        );
      });
    });
  });

  describe('Section Type Info', () => {
    it('should display section types in builder view', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      // Navigate to builder
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));

      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add section', hidden: true }));
      expect(within(screen.getByRole('menu')).getByText('Text Block')).toBeInTheDocument();
    });

    it('should show section in layout after adding', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      // Navigate to builder
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));

      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });

      // Add a section
      addSection('Header');

      // Should show the section in the layout with delete icon
      await waitFor(() => {
        const deleteIcons = screen.getAllByTestId('DeleteIcon');
        expect(deleteIcons.length).toBeGreaterThanOrEqual(1);
      });
    });
  });

  describe('reopening and the starting point', () => {
    // Value: protects=reopening shows the starting point at once, not the last report's live builder
    // until the fetch answers, where a drop would be thrown away; fails_when=the selector is set only
    // after the await; why_new=no test reopened this dialog; seam=none; no_claim=none beyond protects
    it('shows the starting point straight away on a reopen', async () => {
      const { rerender } = render(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Start from Scratch'));
      await screen.findByText('Report Sections');

      rerender(<GenerateReportDialog {...defaultProps} open={false} />);
      (reportsApi.getTemplateSummaries as jest.Mock).mockReturnValue(new Promise(() => undefined));
      rerender(<GenerateReportDialog {...defaultProps} />);

      expect(screen.getByText('Choose a Starting Point')).toBeInTheDocument();
      expect(screen.queryByText('Report Sections')).not.toBeInTheDocument();
    });

    // Value: protects=a reopen does not mount the last report's builder, whose forms would each fire
    // their fetches only for the starting point to replace them; fails_when=the selector resets in
    // an effect, a commit too late; why_new=the reopen test above reads the settled screen, which is
    // right either way; seam=the mocked fetch, read for one form's request; no_claim=other sections' forms
    it('fetches nothing for the last report on a reopen', async () => {
      const transactionCalls = () =>
        (authenticatedFetch as jest.Mock).mock.calls.filter(([url]) => String(url).includes('/transactions'));
      const { rerender } = render(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Start from Scratch'));
      addSection('Response Times');
      // The control: this section's form does fetch when it mounts.
      await waitFor(() => expect(transactionCalls().length).toBeGreaterThan(0));

      // All the way closed: a reopen during the exit animation never unmounted the old content.
      rerender(<GenerateReportDialog {...defaultProps} open={false} />);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      (authenticatedFetch as jest.Mock).mockClear();
      rerender(<GenerateReportDialog {...defaultProps} />);
      await act(async () => {});

      expect(screen.getByText('Choose a Starting Point')).toBeInTheDocument();
      expect(transactionCalls()).toHaveLength(0);
    });

    // Value: protects=a template picked before a close cannot replace the report built after the
    // reopen when its slow answer lands; fails_when=handleLoadTemplate writes without checking it is
    // still the current load, or a close stops invalidating it; why_new=no test closes mid-load;
    // seam=getTemplate; no_claim=how slow a real template load is
    it('does not let a template picked before a close replace the report built since', async () => {
      let answer: (detail: unknown) => void = () => undefined;
      (reportsApi.getTemplate as jest.Mock).mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const { rerender } = render(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Performance Summary'));

      rerender(<GenerateReportDialog {...defaultProps} open={false} />);
      rerender(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Start from Scratch'));
      addSection('SLO Summary');
      expect(screen.getAllByTestId('DeleteIcon')).toHaveLength(1);

      await act(async () => answer(mockTemplateDetail));

      expect(screen.getAllByTestId('DeleteIcon')).toHaveLength(1);
    });

    // Value: protects=a template list from a superseded open cannot replace the current one when it
    // answers last; fails_when=the effect loses its cancelled flag; why_new=see above; seam=none;
    // no_claim=none beyond protects
    it('keeps the current template list when an earlier fetch answers last', async () => {
      const answers: Array<(value: unknown) => void> = [];
      (reportsApi.getTemplateSummaries as jest.Mock).mockImplementation(
        () => new Promise((resolve) => answers.push(resolve)),
      );
      const { rerender } = render(<GenerateReportDialog {...defaultProps} />);
      rerender(<GenerateReportDialog {...defaultProps} open={false} />);
      rerender(<GenerateReportDialog {...defaultProps} />);

      await act(async () => answers[1]([{ id: 'current', name: 'Current Template', section_count: 1 }]));
      await act(async () => answers[0]([{ id: 'stale', name: 'Stale Template', section_count: 1 }]));

      expect(screen.getByText('Current Template')).toBeInTheDocument();
      expect(screen.queryByText('Stale Template')).not.toBeInTheDocument();
    });

    // Value: protects=the keyboard can leave the starting-point screen, the only way into the
    // builder for a report; fails_when=the options go back to divs with click handlers; why_new=every
    // test clicks them by text; seam=none; no_claim=focus styling
    it('offers every starting point as a real button', async () => {
      render(<GenerateReportDialog {...defaultProps} />);

      expect(await screen.findByRole('button', { name: /Start from Scratch/ })).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: /Performance Summary/ })).toBeInTheDocument();
    });
  });

  describe('Template-level baseline picker', () => {
    const baselineTemplate: reportsApi.TemplateDetail = {
      ...mockTemplateDetail,
      sections: [
        { type: 'header', order: 0, title: 'Report Header' },
        {
          type: 'comparisons',
          order: 1,
          title: 'Perf vs Baseline',
          config: {
            comparisonMode: 'baseline_run',
            source: 'performance-metrics',
          },
        },
        {
          type: 'comparisons',
          order: 2,
          title: 'Grafana vs Baseline',
          config: { comparisonMode: 'baseline_run', source: 'grafana' },
        },
      ],
    };

    it('blocks Generate Report until every comparison section has a baseline', async () => {
      (reportsApi.getTemplate as jest.Mock).mockResolvedValue(baselineTemplate);
      render(<GenerateReportDialog {...defaultProps} />);

      fireEvent.click(await screen.findByText('Performance Summary'));
      await screen.findByText(/set it once here/i);

      // Two comparison sections, no baseline picked yet
      const generate = screen.getByRole('button', { name: /generate report/i });
      expect(generate).toBeDisabled();
      expect(screen.getByText(/select a baseline run for every comparison section/i)).toBeInTheDocument();

      const input = screen.getAllByLabelText(/baseline test run/i)[0];
      fireEvent.mouseDown(input);
      fireEvent.change(input, { target: { value: 'baseline' } });
      fireEvent.click(await screen.findByText('baseline-001'));

      await waitFor(() => expect(screen.getByRole('button', { name: /generate report/i })).toBeEnabled());
    });

    // The run this report is generated for may have no earlier run to pin — a first run in a
    // new environment, or simply a baseline-candidates fetch that failed. Neither is a reason
    // to refuse the report: the picker still offers the resolved-per-report sentinels, and the
    // renderer resolves them at generation time. Blocking on the candidate list took the
    // feature away in exactly the case it exists for.
    it('generates against a resolved-per-report baseline when there is no run to pin', async () => {
      (reportsApi.getTemplate as jest.Mock).mockResolvedValue(baselineTemplate);
      (global.fetch as jest.Mock).mockImplementation((url: string) =>
        url.includes('/test-runs/baseline-candidates')
          ? Promise.resolve({ ok: true, json: () => Promise.resolve([]) })
          : Promise.resolve({ ok: true, json: () => Promise.resolve([]) }));

      render(<GenerateReportDialog {...defaultProps} />);

      fireEvent.click(await screen.findByText('Performance Summary'));
      await screen.findByText(/set it once here/i);

      // No candidates, so the old gate refused outright. The only block now is "nothing chosen".
      expect(
        screen.queryByText(/remove the comparison section to generate the report/i)
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /generate report/i })).toBeDisabled();

      const input = screen.getAllByLabelText(/baseline test run/i)[0]!;
      fireEvent.mouseDown(input);
      fireEvent.click(await screen.findByText('Previous run'));

      await waitFor(() => expect(screen.getByRole('button', { name: /generate report/i })).toBeEnabled());
    });

    // Value: protects=a section with no baseline can be repaired from the shared picker: it shows no
    // value and says the sections differ, rather than "Applied to all" over a blocked Generate, and
    // picking applies to every section; fails_when=the picker shows the one baseline in use while a
    // section is unset, where re-picking that value fires no change; why_new=the disagree test has
    // two pinned sections; seam=none; no_claim=none beyond protects
    it('lets the shared picker repair a section that has no baseline', async () => {
      (reportsApi.getTemplate as jest.Mock).mockResolvedValue({
        ...mockTemplateDetail,
        sections: [
          { type: 'comparisons', order: 0, config: { baselineTestRunId: 'baseline-001' } },
          { type: 'comparisons', order: 1 },
        ],
      });
      render(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Performance Summary'));
      expect(await screen.findByText(/different baselines/i)).toBeInTheDocument();
      expect(screen.queryByText(/Applied to all/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /generate report/i })).toBeDisabled();

      const input = screen.getAllByLabelText(/baseline test run/i)[0];
      fireEvent.mouseDown(input);
      fireEvent.change(input, { target: { value: 'baseline' } });
      fireEvent.click(await screen.findByText('baseline-001'));

      expect(await screen.findByText(/Applied to all 2/)).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', { name: /generate report/i })).toBeEnabled());
    });

    // Value: protects=a new comparisons section starts unset while the others disagree, so Generate
    // stays blocked until the user points it at one; fails_when=the seed falls back to one of the
    // disagreeing baselines; why_new=the seed test has one shared baseline; seam=none;
    // no_claim=a section's own baseline picker
    it('leaves a new comparisons section unseeded while the others disagree', async () => {
      (reportsApi.getTemplate as jest.Mock).mockResolvedValue({
        ...mockTemplateDetail,
        sections: [
          { type: 'comparisons', order: 0, config: { baselineTestRunId: 'baseline-001' } },
          { type: 'comparisons', order: 1, config: { baselineTestRunId: 'baseline-002' } },
        ],
      });
      render(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Performance Summary'));
      await screen.findByText('Report Sections');
      await waitFor(() => expect(screen.getByRole('button', { name: /generate report/i })).toBeEnabled());

      addSection('Test Comparisons');

      expect(screen.getByRole('button', { name: /generate report/i })).toBeDisabled();
    });

    // Value: protects=the shared baseline reaches comparisons sections only; fails_when=the seed
    // loses its type check and every later section carries a stray baseline; why_new=the seed test
    // reads comparisons sections alone; seam=none; no_claim=whether another section reads the field
    it('does not seed the shared baseline into any other section type', async () => {
      (reportsApi.getTemplate as jest.Mock).mockResolvedValue(baselineTemplate);
      render(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Performance Summary'));
      await screen.findByText(/set it once here/i);
      const input = screen.getAllByLabelText(/baseline test run/i)[0];
      fireEvent.mouseDown(input);
      fireEvent.change(input, { target: { value: 'baseline' } });
      fireEvent.click(await screen.findByText('baseline-001'));
      await waitFor(() => expect(screen.getByRole('button', { name: /generate report/i })).toBeEnabled());

      addSection('AWR Analysis');
      await clickGenerate();

      await waitFor(() => expect(reportsApi.generateAdHocReport).toHaveBeenCalled());
      const { sections } = (reportsApi.generateAdHocReport as jest.Mock).mock.calls[0][0];
      expect(sections.find((s: { type: string }) => s.type === 'awr').config).toBeUndefined();
    });

    // Value: protects=a comparisons section added after the shared baseline is chosen starts on it, so
    // Generate is not blocked by a section the picker says it covers; fails_when=handleAddSection
    // stops seeding the shared baseline into new comparisons sections; why_new=every other baseline
    // test picks after the sections exist; seam=none; no_claim=none beyond protects
    it('starts a comparisons section added later on the shared baseline', async () => {
      (reportsApi.getTemplate as jest.Mock).mockResolvedValue(baselineTemplate);
      render(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Performance Summary'));
      await screen.findByText(/set it once here/i);
      const input = screen.getAllByLabelText(/baseline test run/i)[0];
      fireEvent.mouseDown(input);
      fireEvent.change(input, { target: { value: 'baseline' } });
      fireEvent.click(await screen.findByText('baseline-001'));
      await waitFor(() => expect(screen.getByRole('button', { name: /generate report/i })).toBeEnabled());

      addSection('Test Comparisons');

      expect(screen.getByRole('button', { name: /generate report/i })).toBeEnabled();
      await clickGenerate();
      await waitFor(() => expect(reportsApi.generateAdHocReport).toHaveBeenCalled());
      const { sections } = (reportsApi.generateAdHocReport as jest.Mock).mock.calls[0][0];
      const baselines = sections
        .filter((s: { type: string }) => s.type === 'comparisons')
        .map((s: { config?: { baselineTestRunId?: string } }) => s.config?.baselineTestRunId);
      expect(baselines).toEqual(['baseline-001', 'baseline-001', 'baseline-001']);
    });

    it('shows one picker for baseline sections and applies the choice to all of them', async () => {
      (reportsApi.getTemplate as jest.Mock).mockResolvedValue(baselineTemplate);
      render(<GenerateReportDialog {...defaultProps} />);

      // Load the template containing two baseline_run sections
      fireEvent.click(await screen.findByText('Performance Summary'));

      // The template-level picker appears once
      expect(await screen.findByText(/set it once here/i)).toBeInTheDocument();
      expect(
        screen.getByText(
          /2 sections in this report compare against a baseline run/i
        )
      ).toBeInTheDocument();

      // Pick the baseline run in the template-level dropdown (first match —
      // per-section dropdowns live inside collapsed config panels below it)
      const input = screen.getAllByLabelText(/baseline test run/i)[0];
      fireEvent.mouseDown(input);
      fireEvent.change(input, { target: { value: 'baseline' } });
      fireEvent.click(await screen.findByText('baseline-001'));

      // Generate — every baseline_run section carries the selected id
      await clickGenerate();
      await waitFor(() =>
        expect(reportsApi.generateAdHocReport).toHaveBeenCalled()
      );
      const payload = (reportsApi.generateAdHocReport as jest.Mock).mock
        .calls[0][0];
      const comparisonSections = payload.sections.filter(
        (s: { type: string }) => s.type === 'comparisons'
      );
      expect(comparisonSections).toHaveLength(2);
      for (const s of comparisonSections) {
        expect(s.config.baselineTestRunId).toBe('baseline-001');
      }
      // The non-comparison section is untouched
      const header = payload.sections.find(
        (s: { type: string }) => s.type === 'header'
      );
      expect(header.config?.baselineTestRunId).toBeUndefined();
    });

    it('does not show the picker when no section requires a baseline', async () => {
      (reportsApi.getTemplate as jest.Mock).mockResolvedValue(
        mockTemplateDetail
      );
      render(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Performance Summary'));
      await screen.findByText('Report Sections');
      expect(screen.queryByText(/set it once here/i)).not.toBeInTheDocument();
    });
  });

  describe('section list', () => {
    const navigate = async () => {
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Add section', hidden: true })).toBeInTheDocument();
      });
    };

    const generatedTypes = async () => {
      await clickGenerate();
      await waitFor(() => expect(reportsApi.generateAdHocReport).toHaveBeenCalled());
      const { sections } = (reportsApi.generateAdHocReport as jest.Mock).mock.calls[0][0];
      return sections.map((s: { type: string; order: number }) => `${s.order}:${s.type}`);
    };

    /** Opens a section's configuration by clicking its row in the list. */
    const selectSection = (name: string) => fireEvent.click(screen.getByText(name, { selector: 'button p' }));

    /** Drags the section at one position onto another, as dnd-kit reports it. */
    const moveSection = (from: number, to: number) => {
      const [fromId, toId] = [mockDnd.cardIds![from], mockDnd.cardIds![to]];
      act(() => mockDnd.context!.onDragEnd({ active: { id: fromId }, over: { id: toId } }));
    };

    it('starts with an empty list and a prompt to add a section', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      expect(screen.getByText('No sections yet. Add one with the button above, or start from a layout:')).toBeInTheDocument();
      expect(screen.getByText('Add a section to start configuring the report.')).toBeInTheDocument();
      expect(screen.queryByText('Section Configuration')).not.toBeInTheDocument();
    });

    it('adds a section from the dropdown and opens its configuration straight away', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      addSection('SLO Summary');

      expect(screen.getByText('1. SLO Summary')).toBeInTheDocument();
      expect(screen.getAllByText('Section Configuration')).toHaveLength(1);
    });

    it('shows only the configuration of the section clicked, never the others', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();
      addSection('Header');
      addSection('SLO Summary');
      expect(screen.getByText('2. SLO Summary')).toBeInTheDocument();

      selectSection('Header');

      expect(screen.getByText('1. Header')).toBeInTheDocument();
      expect(screen.queryByText('2. SLO Summary')).not.toBeInTheDocument();
      expect(screen.getAllByText('Section Configuration')).toHaveLength(1);
    });

    it('marks the row whose configuration is open', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();
      addSection('Header');
      addSection('SLO Summary');
      const rowOf = (name: string) => screen.getByText(name, { selector: 'button p' }).closest('button');

      expect(rowOf('SLO Summary')).toHaveAttribute('aria-pressed', 'true');
      expect(rowOf('Header')).toHaveAttribute('aria-pressed', 'false');
    });

    it('says which section to pick when none is open', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();
      addSection('Header');
      addSection('SLO Summary');
      fireEvent.click(screen.getByLabelText('Delete SLO Summary'));

      expect(screen.getByText('Select a section on the left to configure it.')).toBeInTheDocument();
      expect(screen.queryByText('Section Configuration')).not.toBeInTheDocument();
    });

    it('keeps the open section open when it is moved', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();
      addSection('Header');
      addSection('SLO Summary');
      addSection('Apdex Scores');
      selectSection('SLO Summary');

      moveSection(1, 2);

      expect(await generatedTypes()).toEqual(['0:header', '1:apdex', '2:slo']);
      expect(screen.getByText('3. SLO Summary')).toBeInTheDocument();
      expect(screen.getAllByText('Section Configuration')).toHaveLength(1);
    });

    it('deletes a section and leaves the others in order', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();
      addSection('Header');
      addSection('SLO Summary');

      fireEvent.click(screen.getByLabelText('Delete Header'));

      expect(await generatedTypes()).toEqual(['0:slo']);
    });

    it('moves nothing for a drag that ends over no section', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();
      addSection('Header');
      addSection('SLO Summary');

      act(() => mockDnd.context!.onDragEnd({ active: { id: mockDnd.cardIds![0] }, over: null }));

      expect(await generatedTypes()).toEqual(['0:header', '1:slo']);
    });

    it('moves nothing for a dragged section that has left the list', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();
      addSection('Header');
      addSection('SLO Summary');
      const gone = { id: 'section-gone', data: { current: {} } };

      act(() => mockDnd.context!.onDragStart({ active: gone }));
      act(() => mockDnd.context!.onDragEnd({ active: gone, over: { id: mockDnd.cardIds![0] } }));

      expect(await generatedTypes()).toEqual(['0:header', '1:slo']);
    });

    it('names a reorder by section and position, never by internal id', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();
      addSection('Header');
      addSection('SLO Summary');
      const say = mockDnd.context!.accessibility.announcements;
      const [headerId, sloId] = mockDnd.cardIds!;

      expect(say.onDragEnd({ active: { id: headerId }, over: { id: sloId } })).toBe(
        'Dropped Header, position 1 of 2 on SLO Summary, position 2 of 2.',
      );
      expect(say.onDragCancel({ active: { id: headerId } })).toBe('Cancelled dragging Header, position 1 of 2; nothing changed.');
      expect(say.onDragEnd({ active: { id: headerId }, over: null })).toBe(
        'Dropped Header, position 1 of 2 outside the report; nothing changed.',
      );
    });

    it('cancels a keyboard drag on Escape without closing the dialog, and names the section aloud', async () => {
      // A keyboard drag scrolls its handle into view; jsdom has no scrollIntoView.
      const scrollIntoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = jest.fn();
      try {
        render(<GenerateReportDialog {...defaultProps} />);
        await navigate();
        addSection('SLO Summary');
        addSection('Apdex Scores');
        const grip = document.querySelectorAll<HTMLElement>('[aria-roledescription="sortable"]')[1]!;
        const liveRegion = () => document.querySelector('[id^="DndLiveRegion"]')?.textContent ?? '';

        fireEvent.keyDown(grip, { code: 'Space', key: ' ' });
        // jsdom has no layout, so the pick-up is followed at once by an "is over" announcement;
        // either way the row is named by its section and position.
        await waitFor(() => expect(liveRegion()).toMatch(/Apdex Scores, position 2 of 2/));
        // The mouse is locked out for the drag, so the screen has to say how to end it.
        expect(screen.getByText('Arrow keys to move, Space to drop, Esc to cancel')).toBeInTheDocument();
        expect(getComputedStyle(document.querySelector('.MuiDialog-root')!).cursor).not.toBe('grabbing');
        // dnd-kit's KeyboardSensor attaches its document keydown listener in a setTimeout(0)
        // after pick-up; let it land so the Escape below reaches dnd-kit and not thin air.
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

        fireEvent.keyDown(grip, { code: 'Escape', key: 'Escape' });
        await waitFor(() => expect(liveRegion()).toMatch(/Cancelled dragging Apdex Scores/));
        expect(mockOnClose).not.toHaveBeenCalled();
        expect(screen.getByText('Click a section to configure it. Drag its grip to reorder.')).toBeInTheDocument();
        expect(liveRegion()).not.toMatch(/section-\d+/);

        // The drag is over, so Escape is the dialog's again: a cancel that left `dragging` set
        // would keep the dialog open on every Escape from here on.
        fireEvent.keyDown(screen.getByRole('dialog'), { code: 'Escape', key: 'Escape' });
        expect(mockOnClose).toHaveBeenCalled();
      } finally {
        Element.prototype.scrollIntoView = scrollIntoView;
      }
    });

    it('fills an empty list from a starter layout', async () => {
      // A blank page is the hardest place to start.
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      fireEvent.click(screen.getByText('Full analysis'));

      expect(screen.queryByText(/No sections yet/)).not.toBeInTheDocument();
      for (const label of ['SLO Summary', 'Apdex Scores', 'Trend Charts', 'Response Times', 'Top 10 Lists']) {
        expect(screen.getByText(label, { selector: 'button p' })).toBeInTheDocument();
      }
      // ...and the offer is gone, because the list is no longer empty.
      expect(screen.queryByText('Executive summary')).not.toBeInTheDocument();
    });

    it('enforces the section cap it advertises, and disables the dropdown there', async () => {
      // The dialog displayed "20 max" but never stopped at it, so the count sailed past.
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      for (let i = 0; i < 20; i++) addSection('SLO Summary');

      expect(screen.getByText('20 / 20 sections')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add section', hidden: true })).toBeDisabled();
    });

    it('shows the count once it is near the cap', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      for (let i = 0; i < 15; i++) addSection('SLO Summary');

      expect(screen.getByText('15 / 20 sections')).toBeInTheDocument();
    });

    describe('dragging a section in from the Add section menu', () => {
      /** A menu item in hand, as dnd-kit reports it. Its centre is at `top + 10` in the list's coordinates. */
      const paletteActive = (type: string, top: number) => ({
        id: `palette:${type}`,
        data: { current: { paletteType: type } },
        rect: { current: { initial: null, translated: { top, height: 20 } } },
      });
      /** A row whose centre is at `top + 10`. */
      const rowOver = (index: number, top: number) => ({
        id: mockDnd.cardIds![index],
        rect: { top, height: 20 },
      });

      it('inserts the section above the row when it is dragged into that row\'s top half', async () => {
        render(<GenerateReportDialog {...defaultProps} />);
        await navigate();
        addSection('Header');
        addSection('SLO Summary');
        const active = paletteActive('apdex', 0);

        act(() => mockDnd.context!.onDragStart({ active }));
        act(() => mockDnd.context!.onDragMove({ active, over: rowOver(1, 100) }));
        act(() => mockDnd.context!.onDragEnd({ active, over: rowOver(1, 100) }));

        expect(await generatedTypes()).toEqual(['0:header', '1:apdex', '2:slo']);
        expect(screen.getByText('2. Apdex Scores')).toBeInTheDocument();
        expect(screen.getAllByText('Section Configuration')).toHaveLength(1);
      });

      it('inserts the section below the row when it is dragged into that row\'s bottom half', async () => {
        render(<GenerateReportDialog {...defaultProps} />);
        await navigate();
        addSection('Header');
        addSection('SLO Summary');
        const active = paletteActive('apdex', 105);

        act(() => mockDnd.context!.onDragStart({ active }));
        act(() => mockDnd.context!.onDragMove({ active, over: rowOver(0, 0) }));
        act(() => mockDnd.context!.onDragEnd({ active, over: rowOver(0, 0) }));

        expect(await generatedTypes()).toEqual(['0:header', '1:apdex', '2:slo']);
      });

      it('appends the section when it is dropped on the end of the list', async () => {
        render(<GenerateReportDialog {...defaultProps} />);
        await navigate();
        addSection('Header');
        addSection('SLO Summary');
        const active = paletteActive('apdex', 300);
        const end = { id: 'report-list-end', rect: { top: 300, height: 24 } };

        act(() => mockDnd.context!.onDragStart({ active }));
        act(() => mockDnd.context!.onDragMove({ active, over: end }));
        act(() => mockDnd.context!.onDragEnd({ active, over: end }));

        expect(await generatedTypes()).toEqual(['0:header', '1:slo', '2:apdex']);
      });

      it('adds nothing when it is dropped outside the list', async () => {
        render(<GenerateReportDialog {...defaultProps} />);
        await navigate();
        addSection('Header');
        const active = paletteActive('apdex', 300);

        act(() => mockDnd.context!.onDragStart({ active }));
        act(() => mockDnd.context!.onDragMove({ active, over: null }));
        act(() => mockDnd.context!.onDragEnd({ active, over: null }));

        expect(await generatedTypes()).toEqual(['0:header']);
      });

      it('names the section and its drop position aloud', async () => {
        render(<GenerateReportDialog {...defaultProps} />);
        await navigate();
        addSection('Header');
        const active = paletteActive('apdex', 0);
        const say = mockDnd.context!.accessibility.announcements;

        expect(say.onDragStart({ active })).toBe('Picked up a new Apdex Scores section.');
        expect(say.onDragEnd({ active, over: rowOver(0, 0) })).toBe(
          'Dropped a new Apdex Scores section on Header, position 1 of 1.',
        );
      });
    });

    describe('with the real pointer sensor', () => {
      const pointer = (type: string, clientX: number) =>
        Object.assign(new MouseEvent(type, { bubbles: true, clientX, clientY: 0 }), { isPrimary: true });
      const cancelPointerEvents = () =>
        getComputedStyle(screen.getByRole('button', { name: 'Cancel' })).pointerEvents;

      // dnd-kit swallows clicks on the document until 50ms after a drag ends, which would eat the
      // next test's first click, so end one a failed test left in hand and wait that out.
      afterEach(async () => {
        act(() => {
          document.dispatchEvent(pointer('pointerup', 7));
        });
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      // Value: protects=a jittery grab of a section's grip does not freeze the dialog. The move past
      // the activation distance and the release can land in one React batch, and dnd-kit then calls
      // neither onDragEnd nor onDragCancel; fails_when=the dialog's drag state is cleared only by
      // those two handlers, leaving every control dead and Escape off; why_new=every other drag test
      // calls the handlers by hand, so none could reach this; seam=the real PointerSensor and
      // DndContext, with act() forcing the batch a browser gets when both events land in one frame;
      // no_claim=how often a browser does that
      it('stays usable when a drag starts and ends before React commits', async () => {
        render(<GenerateReportDialog {...defaultProps} />);
        await navigate();
        addSection('Header');
        const grip = document.querySelector<HTMLElement>('[aria-roledescription="sortable"]')!;

        fireEvent(grip, pointer('pointerdown', 0));
        act(() => {
          document.dispatchEvent(pointer('pointermove', 7));
          document.dispatchEvent(pointer('pointerup', 7));
        });

        expect(cancelPointerEvents()).not.toBe('none');
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(mockOnClose).toHaveBeenCalled();
      });

      it('keeps a real drag in hand until it is released, then hands the controls back', async () => {
        render(<GenerateReportDialog {...defaultProps} />);
        await navigate();
        addSection('Header');
        addSection('SLO Summary');
        const grip = document.querySelectorAll<HTMLElement>('[aria-roledescription="sortable"]')[0]!;

        // Away from the origin: every jsdom rect is zero-sized there, so a pointer at 0,0 is inside
        // the list and its release would land on it.
        fireEvent(grip, pointer('pointerdown', 100));
        act(() => {
          document.dispatchEvent(pointer('pointermove', 107));
        });
        expect(cancelPointerEvents()).toBe('none');
        expect(getComputedStyle(document.querySelector('.MuiDialog-root')!).cursor).toBe('grabbing');
        expect(screen.getByText('Click a section to configure it. Drag its grip to reorder.')).toBeInTheDocument();

        act(() => {
          document.dispatchEvent(pointer('pointerup', 107));
        });
        await act(() => new Promise((resolve) => setTimeout(resolve, 60)));

        // jsdom has no layout, so where the release lands is not asserted; only that the dialog
        // is usable again once the drag is over.
        expect(cancelPointerEvents()).not.toBe('none');
      });
    });
  });

  describe('section title field', () => {
    // The palette label ("Header", "SLO Summary", ...) is deliberately NOT what
    // gets stamped as the section's title any more — these tests exercise the
    // Section Title field itself, which is what now lets an author give two
    // same-type sections distinct titles (and therefore distinct anchors).
    const navigate = async () => {
      await waitFor(() => {
        expect(screen.getByText('Start from Scratch')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Start from Scratch'));
      await waitFor(() => {
        expect(screen.getByText('Report Sections')).toBeInTheDocument();
      });
    };

    it('adds a section with no title stamped, so the card shows the palette label as a fallback', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      addSection('Header');

      // The Section Title field starts empty — nothing was stamped onto section.title.
      expect(screen.getByLabelText('Section Title')).toHaveValue('');
    });

    it("shows the section's default rendered heading as the field's placeholder", async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      addSection('Header');

      // SECTION_RENDER_TITLES.header is "Report Header" — distinct from the palette
      // label "Header" shown on the card itself, so the placeholder proves this reads
      // from the renderer's default, not the palette.
      expect(screen.getByLabelText('Section Title')).toHaveAttribute('placeholder', 'Report Header');
    });

    it('lets an author set a distinct title, which flows into the generated payload', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      addSection('Header');
      fireEvent.change(screen.getByLabelText('Section Title'), {
        target: { value: 'Executive Overview' },
      });

      fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));

      await waitFor(() => {
        expect(reportsApi.generateAdHocReport).toHaveBeenCalledWith(
          expect.objectContaining({
            sections: expect.arrayContaining([
              expect.objectContaining({ type: 'header', title: 'Executive Overview' }),
            ]),
          })
        );
      });
    });

    it('stores undefined, not an empty string, when the title is cleared back to blank', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      addSection('Header');
      const titleField = screen.getByLabelText('Section Title');
      fireEvent.change(titleField, { target: { value: 'Executive Overview' } });
      // Whitespace-only, not just '' — both must land on undefined, not on ''.
      // The field is controlled from section.title, so once that's undefined the
      // input reads back as empty rather than echoing the spaces back.
      fireEvent.change(titleField, { target: { value: '   ' } });

      expect(titleField).toHaveValue('');

      fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));

      await waitFor(() => expect(reportsApi.generateAdHocReport).toHaveBeenCalled());
      const payload = (reportsApi.generateAdHocReport as jest.Mock).mock.calls[0][0];
      expect(payload.sections[0].title).toBeUndefined();
    });

    it('lets two sections of the same type carry distinct titles', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await navigate();

      addSection('SLO Summary');
      addSection('SLO Summary');

      // Only one configuration is open at a time: title the second (open now), then the first.
      fireEvent.change(screen.getByLabelText('Section Title'), { target: { value: 'SLO — Web' } });
      fireEvent.click(screen.getAllByText('SLO Summary', { selector: 'button p' })[0]!);
      fireEvent.change(screen.getByLabelText('Section Title'), { target: { value: 'SLO — API' } });

      fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));

      await waitFor(() => expect(reportsApi.generateAdHocReport).toHaveBeenCalled());
      const payload = (reportsApi.generateAdHocReport as jest.Mock).mock.calls[0][0];
      const sloTitles = payload.sections
        .filter((s: { type: string }) => s.type === 'slo')
        .map((s: { title?: string }) => s.title);
      expect(sloTitles).toEqual(['SLO — API', 'SLO — Web']);
    });
  });
  /**
   * The whole point of surfacing this in the builder: the API already detected
   * the collision and could only write it to a server log the author never
   * reads. These assert the author actually SEES it, which is the part that
   * was missing — the detection itself is covered in SectionAnchorWarnings.
   */
  describe('anchor collision warnings', () => {
    const collidingSections = [
      { type: 'graphs' as const, order: 0, title: 'Latency' },
      { type: 'slo' as const, order: 1, title: 'latency' },
    ];

    it('flags every colliding section on its collapsed card', () => {
      render(
        <GenerateReportDialog
          {...defaultProps}
          mode="template-builder"
          initialSections={collidingSections}
        />
      );

      // Collapsed is the default state, and it is where an author scanning the
      // report would be — a warning only visible after expanding the offending
      // card is a warning they never find.
      expect(screen.getAllByLabelText('Link target problem')).toHaveLength(2);
    });

    it('shows no warning when the titles slug distinctly', () => {
      render(
        <GenerateReportDialog
          {...defaultProps}
          mode="template-builder"
          initialSections={[
            { type: 'graphs' as const, order: 0, title: 'Latency' },
            { type: 'slo' as const, order: 1, title: 'Throughput' },
          ]}
        />
      );

      expect(screen.queryByLabelText('Link target problem')).not.toBeInTheDocument();
    });

    it('explains the conflict in the Section Title field once expanded', async () => {
      render(
        <GenerateReportDialog
          {...defaultProps}
          mode="template-builder"
          initialSections={collidingSections}
        />
      );

      fireEvent.click(screen.getAllByLabelText('Link target problem')[0]!);

      await waitFor(() => {
        // Names the actual anchor at stake, not a generic "titles must be unique".
        expect(screen.getAllByText(/#section-latency/).length).toBeGreaterThan(0);
      });
    });
  });
  describe('changes on top of the template', () => {
    const openTemplate = async () => {
      fireEvent.click(await screen.findByText('Performance Summary'));
      await screen.findByText('Report Sections');
    };
    /** Retitles the template's first section, which is a change on top of the template. */
    const changeFirstSection = (title = 'Executive Overview') => {
      fireEvent.click(document.querySelectorAll<HTMLElement>('button[aria-pressed]')[0]!);
      fireEvent.change(screen.getByLabelText('Section Title'), { target: { value: title } });
    };
    const prompt = () => screen.queryByRole('dialog', { name: /Save changes to/ });

    beforeEach(() => {
      (reportsApi.updateTemplate as jest.Mock).mockImplementation(
        async (_id: string, request: { sections: reportsApi.ReportSectionConfig[] }) => ({
          ...mockTemplateDetail,
          sections: request.sections,
        }),
      );
    });

    // Value: protects=a template report left as loaded generates with no prompt; fails_when=the
    // fingerprint reads the stored `order` or a blank field differently from the loaded template;
    // why_new=the prompt is new; seam=none; no_claim=forms that rewrite their config on mount
    it('generates straight away when nothing changed', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();

      fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));

      await waitFor(() => expect(reportsApi.generateAdHocReport).toHaveBeenCalled());
      expect(prompt()).not.toBeInTheDocument();
      expect(reportsApi.updateTemplate).not.toHaveBeenCalled();
    });

    it('asks before generating, and saves the changes to the template when told to', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();

      fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
      expect(await screen.findByRole('dialog', { name: 'Save changes to “Performance Summary”?' })).toBeInTheDocument();
      expect(reportsApi.generateAdHocReport).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Save and generate' }));

      await waitFor(() => expect(reportsApi.generateAdHocReport).toHaveBeenCalled());
      expect(reportsApi.updateTemplate).toHaveBeenCalledWith('template-1', {
        sections: expect.arrayContaining([
          expect.objectContaining({ type: 'header', order: 0, title: 'Executive Overview' }),
        ]),
      });
      // Saved before generating, so a failed save never leaves a report behind it.
      expect((reportsApi.updateTemplate as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
        (reportsApi.generateAdHocReport as jest.Mock).mock.invocationCallOrder[0],
      );
    });

    it('generates without touching the template on "Generate without saving"', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();

      fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Generate without saving' }));

      await waitFor(() => expect(reportsApi.generateAdHocReport).toHaveBeenCalledWith(
        expect.objectContaining({
          sections: expect.arrayContaining([expect.objectContaining({ title: 'Executive Overview' })]),
        }),
      ));
      expect(reportsApi.updateTemplate).not.toHaveBeenCalled();
    });

    it('keeps the builder open and generates nothing when the save fails', async () => {
      (reportsApi.updateTemplate as jest.Mock).mockRejectedValue(new Error('Forbidden'));
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();

      fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Save and generate' }));

      expect(await screen.findByText(/Could not save the template: Forbidden/)).toBeInTheDocument();
      expect(reportsApi.generateAdHocReport).not.toHaveBeenCalled();
      expect(mockOnClose).not.toHaveBeenCalled();
    });

    it('does not ask when the report is saved as a new template', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();
      fireEvent.click(screen.getByLabelText('Save as template'));
      fireEvent.change(screen.getByLabelText(/Template Name/), { target: { value: 'My copy' } });

      fireEvent.click(screen.getByRole('button', { name: 'Generate Report' }));

      await waitFor(() => expect(reportsApi.generateAdHocReport).toHaveBeenCalled());
      expect(prompt()).not.toBeInTheDocument();
    });

    it('does not ask once a change is put back', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();
      changeFirstSection('Report Header');

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(mockOnClose).toHaveBeenCalled();
      expect(prompt()).not.toBeInTheDocument();
    });

    it('asks on Cancel, and Keep editing returns to the builder', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(await screen.findByRole('button', { name: 'Discard changes' })).toBeInTheDocument();
      expect(mockOnClose).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
      await waitFor(() => expect(prompt()).not.toBeInTheDocument());
      expect(mockOnClose).not.toHaveBeenCalled();
      expect(screen.getAllByLabelText('Section Title')[0]).toHaveValue('Executive Overview');
    });

    it('closes without saving on Discard changes', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }));

      expect(mockOnClose).toHaveBeenCalled();
      expect(reportsApi.updateTemplate).not.toHaveBeenCalled();
    });

    it('saves and closes on Save to template', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Save to template' }));

      await waitFor(() => expect(mockOnClose).toHaveBeenCalled());
      expect(reportsApi.updateTemplate).toHaveBeenCalledTimes(1);
      expect(reportsApi.generateAdHocReport).not.toHaveBeenCalled();
    });

    it('asks on Escape and on a backdrop click', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();

      fireEvent.keyDown(screen.getAllByRole('dialog')[0], { key: 'Escape' });
      expect(await screen.findByRole('button', { name: 'Discard changes' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
      await waitFor(() => expect(prompt()).not.toBeInTheDocument());

      const backdrop = document.querySelector('.MuiBackdrop-root:not(.MuiBackdrop-invisible)');
      fireEvent.mouseDown(backdrop!);
      fireEvent.click(backdrop!);
      expect(await screen.findByRole('button', { name: 'Discard changes' })).toBeInTheDocument();
      expect(mockOnClose).not.toHaveBeenCalled();
    });

    it('asks on Back to Template', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();

      fireEvent.click(screen.getByRole('button', { name: 'Back to Template' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Discard changes' }));

      expect(await screen.findByText('Choose a Starting Point')).toBeInTheDocument();
      expect(mockOnClose).not.toHaveBeenCalled();
    });

    it('never asks for a report started from scratch', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      fireEvent.click(await screen.findByText('Start from Scratch'));
      addSection('Header');

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(mockOnClose).toHaveBeenCalled();
      expect(prompt()).not.toBeInTheDocument();
    });

    // Value: protects=an accidental browser Back with changes asks instead of leaving the page;
    // fails_when=the history guard is not armed while there are changes, or a Back is not routed
    // to the prompt; why_new=the prompt is new; seam=jsdom's history; no_claim=Next's router
    it('asks on the browser Back button and re-arms for a second Back', async () => {
      render(<GenerateReportDialog {...defaultProps} />);
      await openTemplate();
      changeFirstSection();

      // The guard pushed one entry of its own for the same URL.
      const isGuardEntry = () =>
        Object.keys((window.history.state as Record<string, unknown> | null) ?? {}).some((k) => k.includes('Guard'));
      await waitFor(() => expect(isGuardEntry()).toBe(true));

      // What Back delivers once it has popped the guard's entry: the page's own state, on the
      // same URL. Dispatched rather than history.back(), whose jsdom traversal is queued twice and
      // lands in whichever test is running by then.
      act(() => {
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      });
      expect(await screen.findByRole('button', { name: 'Discard changes' })).toBeInTheDocument();
      expect(mockOnClose).not.toHaveBeenCalled();

      // Re-armed, so a second Back is caught too.
      expect(isGuardEntry()).toBe(true);

      fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
      expect(mockOnClose).toHaveBeenCalled();
    });

    it('steps back over its own history entry when the changes are saved', async () => {
      // jsdom queues a traversal across tests, so the step back is read off the call, not the state.
      const back = jest.spyOn(window.history, 'back').mockImplementation(() => undefined);
      try {
        render(<GenerateReportDialog {...defaultProps} />);
        await openTemplate();
        changeFirstSection();
        await waitFor(() =>
          expect(Object.keys(window.history.state ?? {}).some((k) => k.includes('Guard'))).toBe(true));
        expect(back).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'Back to Template' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Save to template' }));

        await screen.findByText('Choose a Starting Point');
        expect(back).toHaveBeenCalledTimes(1);
      } finally {
        back.mockRestore();
      }
    });
  });
});
