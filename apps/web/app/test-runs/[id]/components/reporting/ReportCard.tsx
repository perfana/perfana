'use client';

/**
 * Report Card Component
 *
 * Main orchestrator component for Custom Reporting feature.
 * Displays a collapsible card with report summary, list, and actions.
 *
 * Features:
 * - Collapsed view: Shows report count, status summary
 * - Expanded view: Report list, generate button, actions
 * - Auto-focus on expand (per CLAUDE.md UI standards)
 * - Support for multiple reports per test run
 *
 * @example
 * ```tsx
 * <ReportCard
 *   testRun={testRun}
 *   expanded={expanded}
 *   onExpand={() => setExpanded(!expanded)}
 * />
 * ```
 */

import type { TestRunChangeSource } from '@/types/test-runs';
import { buildSystemConfigUrl } from '@/lib/system-config-url';
import { useTestRunChange } from '../../hooks/useTestRunChange';
import { useState, useRef, useCallback, useEffect, useContext } from 'react';
import { TabActiveContext } from '../../context/TabActiveContext';
import { useRouter } from 'next/navigation';
import {
  Box,
  Card,
  CardContent,
  Collapse,
  Divider,
  CircularProgress,
  Typography,
  IconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Alert,
  Tooltip,
  Chip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Menu,
  MenuItem,
  ListItemText,
} from '@mui/material';
import {
  ExpandMore,
  ExpandLess,
  Add as AddIcon,
  Assessment as AssessmentIcon,
  Delete as DeleteIcon,
  Visibility as ViewIcon,
  Share as ShareIcon,
  Settings as SettingsIcon,
  Edit as EditIcon,
  History as HistoryIcon,
} from '@mui/icons-material';
import {
  getReportSummary,
  listReports,
  deleteReport,
  getReport,
  downloadPdf,
  getReportStatusLabel,
  getReportStatusColor,
  isCompletedStatus,
  buildShareUrl,
  enableSharing,
  disableSharing,
  type ReportSummary,
  type ReportListItem,
  type ReportStatus,
} from '@/lib/api/reports';
import KPIDisplay from '../shared/KPIDisplay';
import { useJiraIssues } from '../jira/JiraIssuesContext';
import { PublishToConfluenceDialog } from './PublishToConfluenceDialog';
import { safeConfluenceHref } from '@/lib/confluence';
import SoftBadge from '../shared/SoftBadge';
import { HtmlReportViewerModal } from '@/components/reports/HtmlReportViewerModal';
import { ReportVersionsDialog } from './ReportVersionsDialog';
import { groupReportRows } from '@/lib/report-version-rows';

// ==================== Types ====================

/**
 * Snackbar severity for MUI Snackbar notifications
 */
type SnackbarSeverity = 'success' | 'error' | 'warning' | 'info';

/** How often the Reporting tab re-reads a run's report summary while it is on screen. */
const REPORT_POLL_MS = 5000;

/**
 * Test run information needed by Report components
 */
export interface ReportTestRunInfo extends TestRunChangeSource {
  /** Test run UUID */
  id: string;
  /** Test run ID string (e.g., "my-test-run") */
  test_run_id: string;
  /** System under test ID */
  system_under_test_id?: string;
  /** Test environment */
  test_environment?: string;
  /** Workload name */
  workload?: string;
}

/**
 * Props for the main Report Card component
 */
export interface ReportCardProps {
  /** Test run information */
  testRun: ReportTestRunInfo;
  /** Whether the card is expanded */
  expanded: boolean;
  /** Callback when expand/collapse is toggled */
  onExpand: () => void;
  /** Callback when Generate Report button is clicked */
  onGenerateReport?: () => void;
  /** Callback when View Report is clicked */
  _onViewReport?: (reportId: string) => void;
  /** Callback when Edit is clicked: reopens the report's configuration in the builder */
  onEditReport?: (
    report: ReportListItem,
    focusSectionIndex?: number,
    options?: { returnToViewer?: boolean },
  ) => void;
  /** Asks the card to reopen the viewer on a report, after the builder it was left for closes. */
  reopenViewerFor?: { reportId: string } | null;
  /** Callback for snackbar notifications */
  onSnackbar?: (message: string, severity?: SnackbarSeverity) => void;
  /** Custom class name */
  className?: string;
  /** Trigger to refresh reports list (increment to trigger refresh) */
  refreshTrigger?: number;
}

// ==================== Main Component ====================

/**
 * ReportCard - Main orchestrator component for Custom Reporting
 */
export function ReportCard({
  testRun,
  expanded,
  onExpand,
  onGenerateReport,
  _onViewReport,
  onEditReport,
  reopenViewerFor,
  onSnackbar,
  className,
  refreshTrigger = 0,
}: ReportCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const jira = useJiraIssues();

  // State for report data
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [reports, setReports] = useState<ReportListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [reportToDelete, setReportToDelete] = useState<{ id: string; name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // State for report viewer modal
  const [viewerModalOpen, setViewerModalOpen] = useState(false);
  const [viewerReportId, setViewerReportId] = useState<string | undefined>(undefined);
  const [viewerReportName, setViewerReportName] = useState<string>('');
  const [viewerShareId, setViewerShareId] = useState<string | undefined>(undefined);
  const [viewerHtmlContent, setViewerHtmlContent] = useState<string | undefined>(undefined);

  // Which report's share menu is open, and what it is anchored to
  const [shareMenu, setShareMenu] = useState<{ anchor: HTMLElement; report: ReportListItem } | null>(null);
  const [confluenceReport, setConfluenceReport] = useState<ReportListItem | null>(null);
  // Lineages whose earlier versions are shown under their newest row
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  // Report whose version history is open (from the list or from the viewer)
  const [versionsOf, setVersionsOf] = useState<{ id: string; name: string } | null>(null);

  // Snackbar callback - defined early to avoid initialization errors
  const handleSnackbar = useCallback(
    (message: string, severity?: SnackbarSeverity) => {
      if (onSnackbar) {
        onSnackbar(message, severity || 'info');
      }
    },
    [onSnackbar]
  );

  // Fetch summary on mount
  useEffect(() => {
    const fetchSummary = async () => {
      try {
        setLoading(true);
        setError(null);
        const summaryData = await getReportSummary(testRun.id);
        setSummary(summaryData);
      } catch (err) {
        const errorMessage = err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to fetch report summary';
        setError(errorMessage);
      } finally {
        setLoading(false);
      }
    };

    fetchSummary();
  }, [testRun.id]);

  // Fetch reports list when expanded
  useEffect(() => {
    if (!expanded) return;

    const fetchReports = async () => {
      try {
        const response = await listReports(testRun.id, { limit: 50 });
        setReports(response.items);
      } catch (err) {
        const errorMessage = err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to fetch reports';
        handleSnackbar(errorMessage, 'error');
      }
    };

    fetchReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, testRun.id]);

  // Re-read the summary, and the list when expanded, without the loading flag: the figures stay
  // on screen until the reply lands. A reply for a run the card has since left is dropped.
  const runIdRef = useRef(testRun.id);
  runIdRef.current = testRun.id;
  // `showErrors` is true only for the user-triggered refresh; a realtime refresh runs on every
  // status move during analysis, so its failures are logged rather than shown as a snackbar each time.
  const refreshSilently = useCallback(async (showErrors: boolean) => {
    const runId = testRun.id;
    try {
      // Refresh summary
      const summaryData = await getReportSummary(runId);
      if (runIdRef.current !== runId) return;
      setSummary(summaryData);

      // Refresh reports list if expanded
      if (expanded) {
        const response = await listReports(runId, { limit: 50 });
        if (runIdRef.current !== runId) return;
        setReports(response.items);
      }
    } catch (err) {
      const errorMessage = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to refresh reports';
      if (showErrors) handleSnackbar(errorMessage, 'error');
      else console.warn(errorMessage, err);
    }
  }, [testRun.id, expanded, handleSnackbar]);

  // Refresh reports when refreshTrigger changes
  useEffect(() => {
    if (refreshTrigger === 0) return; // Skip initial render
    refreshSilently(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTrigger, testRun.id, expanded, handleSnackbar]);

  // A report can be created outside this card (the Ask Perfana agent, another browser) and never
  // reaches it through refreshTrigger or a test-run change. While the Reporting tab is on screen the
  // summary is re-read every few seconds; the list is re-read only when a count moves.
  const tabActive = useContext(TabActiveContext);
  const summaryRef = useRef<ReportSummary | null>(null);
  summaryRef.current = summary;
  useEffect(() => {
    if (!tabActive) return;
    const runId = testRun.id;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    // Warn once per outage, not on every failed tick while the tab stays open.
    let warned = false;
    const tick = async () => {
      try {
        const next = await getReportSummary(runId);
        warned = false;
        if (cancelled || runIdRef.current !== runId) return;
        const prev = summaryRef.current;
        const countsMoved =
          !prev ||
          prev.total_reports !== next.total_reports ||
          prev.pending_reports !== next.pending_reports ||
          prev.completed_reports !== next.completed_reports ||
          prev.failed_reports !== next.failed_reports;
        if (JSON.stringify(prev) !== JSON.stringify(next)) setSummary(next);
        if (countsMoved && expanded) {
          const response = await listReports(runId, { limit: 50 });
          if (!cancelled && runIdRef.current === runId) setReports(response.items);
        }
      } catch (err) {
        if (!warned) console.warn('Report poll failed', err);
        warned = true;
      }
      if (!cancelled) timer = setTimeout(tick, REPORT_POLL_MS);
    };
    // Refetch at once when the tab is shown: a timer re-armed on show would leave a report made
    // while hidden on screen for up to REPORT_POLL_MS.
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [tabActive, testRun.id, expanded]);

  // A realtime change (a re-evaluate or a finished analysis) refreshes the same way. The page
  // passes the full run, which the narrower ReportTestRunInfo type does not show; the hook reads
  // only status and completed from it.
  useTestRunChange(testRun, () => {
    refreshSilently(false);
  });

  // Handle expand with auto-focus
  const handleExpand = useCallback(() => {
    const wasCollapsed = !expanded;
    onExpand();

    // Auto-focus the card after expansion (only when expanding)
    if (wasCollapsed) {
      setTimeout(() => {
        const expandedCard = document.querySelector(
          '[data-testid="report-card-expanded"]'
        );
        if (expandedCard) {
          (expandedCard as HTMLElement).focus({ preventScroll: true });
        }
      }, 300);
    }
  }, [expanded, onExpand]);

  // Handle delete button click
  const handleDeleteClick = useCallback((report: ReportListItem) => {
    setReportToDelete({
      id: report.id,
      name: report.name,
    });
    setDeleteDialogOpen(true);
  }, []);

  // Handle delete confirmation
  const handleDeleteConfirm = useCallback(async () => {
    if (!reportToDelete) return;

    setIsDeleting(true);
    try {
      await deleteReport(reportToDelete.id);

      // Immediately remove from local state for instant UI update
      setReports(prevReports => prevReports.filter(r => r.id !== reportToDelete.id));

      // Refresh summary in the background
      const summaryData = await getReportSummary(testRun.id);
      setSummary(summaryData);

      handleSnackbar('Report deleted successfully', 'success');
    } catch (err) {
      const errorMessage = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to delete report';
      handleSnackbar(errorMessage, 'error');

      // Refetch reports on error to ensure consistency
      try {
        const response = await listReports(testRun.id, { limit: 50 });
        setReports(response.items);
      } catch (refetchErr) {
        console.error('Failed to refetch reports after delete error:', refetchErr);
      }
    } finally {
      setIsDeleting(false);
      setDeleteDialogOpen(false);
      setReportToDelete(null);
    }
  }, [reportToDelete, testRun.id, handleSnackbar]);

  // Handle delete cancel
  const handleDeleteCancel = useCallback(() => {
    setDeleteDialogOpen(false);
    setReportToDelete(null);
  }, []);

  // Handle manage templates - navigate to system config reporting templates tab
  const handleManageTemplates = useCallback(() => {
    if (!testRun.system_under_test_id) {
      handleSnackbar('System under test not available', 'error');
      return;
    }

    // tab 7 = Reporting Templates
    router.push(buildSystemConfigUrl({
      systemId: testRun.system_under_test_id,
      tab: '7',
      environment: testRun.test_environment,
      workload: testRun.workload,
      fromTestRun: testRun.test_run_id,
    }));
  }, [testRun.system_under_test_id, testRun.test_environment, testRun.workload, testRun.test_run_id, router, handleSnackbar]);

  // Handle view report
  const handleViewReport = useCallback(async (reportId: string) => {
    try {
      const report = await getReport(reportId);

      if (!report.html_content) {
        handleSnackbar('Report HTML not available', 'warning');
        return;
      }

      // Set modal state and open
      setViewerReportId(report.id);
      setViewerReportName(report.name);
      setViewerShareId(report.share_enabled ? report.share_id : undefined);
      setViewerHtmlContent(report.html_content);
      setViewerModalOpen(true);
    } catch (err) {
      const errorMessage = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to open report';
      handleSnackbar(errorMessage, 'error');
    }
  }, [handleSnackbar]);

  // Handle close viewer modal
  const handleCloseViewerModal = useCallback(() => {
    setViewerModalOpen(false);
    // Clear state after animation completes
    setTimeout(() => {
      setViewerReportId(undefined);
      setViewerReportName('');
      setViewerShareId(undefined);
      setViewerHtmlContent(undefined);
    }, 300);
  }, []);

  // Reopen the viewer on a report once the builder it was left for has closed. Keyed on the request
  // object, so a re-render with a new handleViewReport identity does not open the viewer again.
  const handledReopen = useRef<object | null>(null);
  useEffect(() => {
    if (!reopenViewerFor || handledReopen.current === reopenViewerFor) return;
    handledReopen.current = reopenViewerFor;
    void handleViewReport(reopenViewerFor.reportId);
  }, [reopenViewerFor, handleViewReport]);

  // Edit the report being viewed: close the viewer and reopen its configuration in the builder.
  // The builder offers to return here, so the viewer is reopened from there when it is left.
  const handleEditFromViewer = useCallback((sectionIndex?: number) => {
    const report = reports.find((r) => r.id === viewerReportId);
    handleCloseViewerModal();
    if (report && onEditReport) onEditReport(report, sectionIndex, { returnToViewer: true });
  }, [reports, viewerReportId, handleCloseViewerModal, onEditReport]);

  // Handle copy share link
  const handleCopyShareLink = useCallback(async (report: ReportListItem) => {
    if (!report.share_enabled) {
      handleSnackbar('Sharing is disabled for this report', 'warning');
      return;
    }

    const shareUrl = buildShareUrl(report.share_id);
    try {
      await navigator.clipboard.writeText(shareUrl);
      handleSnackbar('Share link copied to clipboard', 'success');
    } catch (err) {
      handleSnackbar('Failed to copy share link', 'error');
    }
  }, [handleSnackbar]);

  const setRowShared = useCallback((reportId: string, shared: boolean) => {
    setReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, share_enabled: shared } : r)));
  }, []);

  // Turn the public link on, then hand it over: asking for it is why someone opened this menu.
  const handleEnableSharing = useCallback(async (report: ReportListItem) => {
    setShareMenu(null);
    try {
      await enableSharing(report.id);
    } catch (err) {
      handleSnackbar(err instanceof Error ? err.message : 'Failed to turn on sharing', 'error');
      return;
    }
    setRowShared(report.id, true);
    try {
      await navigator.clipboard.writeText(buildShareUrl(report.share_id));
      handleSnackbar('Sharing is on. Link copied to clipboard', 'success');
    } catch {
      // A browser can refuse the clipboard after a network round trip. The link itself is fine.
      handleSnackbar('Sharing is on. Copy the link from the share menu', 'success');
    }
  }, [handleSnackbar, setRowShared]);

  const handleDisableSharing = useCallback(async (report: ReportListItem) => {
    setShareMenu(null);
    try {
      await disableSharing(report.id);
    } catch (err) {
      handleSnackbar(err instanceof Error ? err.message : 'Failed to turn off sharing', 'error');
      return;
    }
    setRowShared(report.id, false);
    handleSnackbar('Sharing is off. Existing links no longer work', 'success');
  }, [handleSnackbar, setRowShared]);

  // Handle download PDF
  const _handleDownloadPdf = useCallback(async (report: ReportListItem) => {
    if (!report.has_pdf) {
      handleSnackbar('PDF not available for this report', 'warning');
      return;
    }

    try {
      const blob = await downloadPdf(report.id);

      // Create a download link and trigger download
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${report.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Clean up the blob URL
      setTimeout(() => URL.revokeObjectURL(url), 100);

      handleSnackbar('PDF download started', 'success');
    } catch (err) {
      const errorMessage = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to download PDF';
      handleSnackbar(errorMessage, 'error');
    }
  }, [handleSnackbar]);

  // Get accent color based on status
  const getAccentColor = (): string => {
    if (!loading && summary) {
      if (summary.failed_reports > 0) {
        return '#d32f2f'; // Red for failed
      }
      if (summary.pending_reports > 0) {
        return '#1976d2'; // Blue for in-progress
      }
      if (summary.completed_reports > 0) {
        return '#4caf50'; // Green for completed
      }
    }
    return '#1976d2'; // Default blue
  };

  // Format date for display
  const formatDate = (dateString: string): string => {
    return new Date(dateString).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  // Get status badge color for SoftBadge
  const _getStatusBadgeColor = (status: ReportStatus): 'blue' | 'green' | 'red' | 'orange' | 'neutral' => {
    switch (status) {
      case 'pending':
      case 'processing':
      case 'pdf_processing':
        return 'blue';
      case 'html_complete':
      case 'pdf_complete':
        return 'green';
      case 'failed':
        return 'red';
      default:
        return 'neutral';
    }
  };

  // Render collapsed view content
  const renderCollapsedContent = () => (
    <Box sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      {/* Primary KPI Display */}
      <Box sx={{ py: 1 }}>
        <KPIDisplay
          value={loading ? '—' : error ? 'Error' : summary?.report_count ?? summary?.total_reports ?? 0}
          label="Reports"
          loading={loading}
          color={!summary?.total_reports ? 'neutral' : 'primary'}
        />
      </Box>

      {/* Secondary Content - Soft Badges */}
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 1,
          justifyContent: 'center',
        }}
      >
        {loading && <SoftBadge label="Loading..." color="blue" />}

        {!loading && !error && summary && summary.total_reports > 0 && (
          <>
            {summary.report_count !== undefined && summary.total_reports > summary.report_count && (
              <SoftBadge count={summary.total_reports} label="versions" color="neutral" />
            )}
            {summary.completed_reports > 0 && (
              <SoftBadge count={summary.completed_reports} label="ready" color="green" />
            )}
            {summary.pending_reports > 0 && (
              <SoftBadge count={summary.pending_reports} label="generating" color="blue" />
            )}
            {summary.failed_reports > 0 && (
              <SoftBadge count={summary.failed_reports} label="failed" color="red" />
            )}
            {summary.total_downloads > 0 && (
              <SoftBadge count={summary.total_downloads} label="downloads" color="neutral" />
            )}
          </>
        )}

        {!loading && !error && (!summary || summary.total_reports === 0) && (
          <SoftBadge label="No reports generated" color="neutral" />
        )}
      </Box>
    </Box>
  );

  // Render expanded view content
  const renderExpandedContent = () => (
    <Box>
      {/* Actions Row */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          mb: 2,
        }}
      >
        <Typography variant="subtitle2" color="text.secondary">
          Generated Reports
        </Typography>

        {/* Action Buttons */}
        <Box sx={{ display: 'flex', gap: 1 }}>
          {/* Manage Templates Button */}
          <Tooltip title="Manage Reporting Templates">
            <IconButton
              onClick={(e) => {
                e.stopPropagation();
                handleManageTemplates();
              }}
              sx={{
                border: '1px solid',
                borderColor: 'divider',
                '&:hover': { borderColor: 'primary.main' },
              }}
            >
              <SettingsIcon />
            </IconButton>
          </Tooltip>

          {/* Generate Report Button */}
          <Tooltip title="Generate New Report">
            <span>
            <IconButton
              color="primary"
              onClick={onGenerateReport}
              sx={{
                border: '1px solid',
                borderColor: 'divider',
                '&:hover': { borderColor: 'primary.main' },
              }}
            >
              <AddIcon />
            </IconButton>
            </span>
          </Tooltip>
        </Box>
      </Box>

      {/* Reports Table */}
      {reports.length > 0 && (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Created</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {groupReportRows(reports, openGroups).map(({ report, groupSize, isOlder, groupKey }) => {
                const groupOpen = openGroups.has(groupKey);
                const toggleGroup = () =>
                  setOpenGroups((prev) => {
                    const next = new Set(prev);
                    if (next.has(groupKey)) next.delete(groupKey);
                    else next.add(groupKey);
                    return next;
                  });
                const earlier = groupSize - 1;
                return (
                <TableRow
                  key={report.id}
                  hover
                  sx={isOlder ? { bgcolor: 'action.hover' } : undefined}
                >
                  <TableCell sx={isOlder ? { pl: 5 } : undefined}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
                      {!isOlder && groupSize > 1 && (
                        <IconButton
                          size="small"
                          aria-expanded={groupOpen}
                          aria-label={
                            groupOpen
                              ? `Hide earlier versions of ${report.name}`
                              : `Show ${earlier} earlier version${earlier === 1 ? '' : 's'} of ${report.name}`
                          }
                          onClick={toggleGroup}
                        >
                          {groupOpen ? <ExpandLess fontSize="small" /> : <ExpandMore fontSize="small" />}
                        </IconButton>
                      )}
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" noWrap sx={{ maxWidth: 200 }}>
                          {report.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {report.template_name}
                        </Typography>
                      </Box>
                      {((report.version_number ?? 1) > 1 || groupSize > 1) && (
                        <Chip size="small" variant="outlined" label={`v${report.version_number ?? 1}`} />
                      )}
                    </Box>
                  </TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      label={getReportStatusLabel(report.status)}
                      color={getReportStatusColor(report.status)}
                    />
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption">
                      {formatDate(report.created_at)}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.5 }}>
                      {/* View */}
                      <Tooltip title="View Report">
                        <span>
                          <IconButton
                            size="small"
                            onClick={() => handleViewReport(report.id)}
                            disabled={!isCompletedStatus(report.status)}
                          >
                            <ViewIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>

                      {/* Edit: reopens this report's configuration in the builder to generate a new one */}
                      {onEditReport && (
                        <Tooltip title="Edit configuration and generate a new report">
                          <span>
                            <IconButton
                              size="small"
                              aria-label={`Edit ${report.name}`}
                              onClick={() => onEditReport(report)}
                              disabled={!isCompletedStatus(report.status)}
                            >
                              <EditIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      )}

                      {/* Versions: each regeneration from the builder adds one */}
                      <Tooltip title="Versions and changes">
                        <span>
                          <IconButton
                            size="small"
                            aria-label={`Versions of ${report.name}`}
                            onClick={() => setVersionsOf({ id: report.id, name: report.name })}
                            disabled={!isCompletedStatus(report.status)}
                          >
                            <HistoryIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>

                      {/* Share */}
                      <Tooltip title={report.share_enabled ? 'Shared: anyone with the link can view it' : 'Share Report'}>
                        <span>
                          <IconButton
                            size="small"
                            color={report.share_enabled ? 'primary' : 'default'}
                            aria-label={report.share_enabled ? `Sharing options for ${report.name}, sharing is on` : `Share ${report.name}`}
                            aria-haspopup="menu"
                            onClick={(e) => setShareMenu({ anchor: e.currentTarget, report })}
                            disabled={!isCompletedStatus(report.status)}
                          >
                            <ShareIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>

                      {/* Delete */}
                      <Tooltip title="Delete Report">
                        <IconButton
                          size="small"
                          color="error"
                          onClick={() => handleDeleteClick(report)}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Box>
                  </TableCell>
                </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Menu
        anchorEl={shareMenu?.anchor}
        open={shareMenu !== null}
        onClose={() => setShareMenu(null)}
      >
        {shareMenu?.report.share_enabled
          ? [
              <MenuItem
                key="copy"
                onClick={() => {
                  const { report } = shareMenu;
                  setShareMenu(null);
                  void handleCopyShareLink(report);
                }}
              >
                Copy share link
              </MenuItem>,
              <MenuItem key="stop" onClick={() => void handleDisableSharing(shareMenu.report)}>
                Stop sharing
              </MenuItem>,
            ]
          : shareMenu && (
              <MenuItem onClick={() => void handleEnableSharing(shareMenu.report)}>
                <ListItemText
                  primary="Create share link"
                  secondary="Anyone with the link can view this report without signing in"
                />
              </MenuItem>
            )}
        {shareMenu && (
          <MenuItem
            onClick={() => {
              setConfluenceReport(shareMenu.report);
              setShareMenu(null);
            }}
          >
            <ListItemText
              primary={shareMenu.report.confluence_page_url ? 'Publish to Confluence again' : 'Publish to Confluence'}
              secondary="Creates a page in your Confluence space, charts included"
            />
          </MenuItem>
        )}
        {shareMenu && safeConfluenceHref(shareMenu.report.confluence_page_url) && (
          <MenuItem
            component="a"
            href={safeConfluenceHref(shareMenu.report.confluence_page_url)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setShareMenu(null)}
          >
            Open Confluence page
          </MenuItem>
        )}
        {shareMenu && jira?.configured && jira.canCreate && isCompletedStatus(shareMenu.report.status) && (
          <MenuItem
            onClick={() => {
              jira.openCreate({ report: { id: shareMenu.report.id, name: shareMenu.report.name } });
              setShareMenu(null);
            }}
          >
            <ListItemText primary="Create Jira issue" secondary="Puts the report in a new issue, charts included" />
          </MenuItem>
        )}
        {shareMenu && jira?.configured && jira.canCreate && isCompletedStatus(shareMenu.report.status) && (
          <MenuItem
            onClick={() => {
              jira.openCreate({ report: { id: shareMenu.report.id, name: shareMenu.report.name }, existing: true });
              setShareMenu(null);
            }}
          >
            <ListItemText primary="Add to existing Jira issue" secondary="Places the report as a comment, charts included" />
          </MenuItem>
        )}
      </Menu>

      <PublishToConfluenceDialog
        report={confluenceReport}
        onClose={() => setConfluenceReport(null)}
        onPublished={(reportId, publication) =>
          setReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, confluence_page_url: publication.url } : r)))
        }
      />

      {/* Loading State */}
      {loading && (
        <Box textAlign="center" py={4}>
          <CircularProgress size={32} />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Loading reports...
          </Typography>
        </Box>
      )}

      {/* Error State */}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {/* Empty State */}
      {!loading && !error && reports.length === 0 && (
        <Box textAlign="center" py={4}>
          <AssessmentIcon sx={{ fontSize: 48, color: 'text.disabled', mb: 1 }} />
          <Typography variant="body2" color="text.secondary">
            No reports generated yet.
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Click the + button to generate your first report.
          </Typography>
        </Box>
      )}
    </Box>
  );

  return (
    <Box className={className}>
      <Card
        ref={cardRef}
        tabIndex={-1}
        data-testid={
          expanded ? 'report-card-expanded' : 'report-card-collapsed'
        }
        elevation={0}
        sx={{
          cursor: expanded ? 'default' : 'pointer',
          height: expanded ? 'auto' : '293px',
          borderRadius: 3,
          bgcolor: 'background.paper',
          border: 'none',
          borderTop: expanded ? 'none' : `3px solid ${getAccentColor()}`,
          boxShadow: (theme) => theme.palette.mode === 'dark'
            ? '0 1px 3px rgba(0, 0, 0, 0.3), 0 4px 12px rgba(0, 0, 0, 0.2)'
            : '0 1px 3px rgba(0, 0, 0, 0.08), 0 4px 12px rgba(0, 0, 0, 0.04)',
          transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
          position: 'relative',
          overflow: expanded ? 'visible' : 'hidden',
          '&:hover': expanded
            ? {}
            : {
                transform: 'translateY(-4px)',
                boxShadow: (theme) => theme.palette.mode === 'dark'
                  ? '0 4px 12px rgba(0, 0, 0, 0.4), 0 8px 24px rgba(0, 0, 0, 0.3)'
                  : '0 4px 12px rgba(0, 0, 0, 0.1), 0 8px 24px rgba(0, 0, 0, 0.08)',
              },
        }}
        onClick={expanded ? undefined : handleExpand}
      >
        <CardContent
          sx={{
            display: 'flex',
            flexDirection: 'column',
            height: '100%',
            p: 3.5,
            pt: 4,
            '&:last-child': { pb: 3.5 },
          }}
        >
          {/* Header — expanded, the whole bar collapses the card, like the Compare card */}
          {expanded ? (
            <Box
              display="flex"
              justifyContent="center"
              alignItems="center"
              mb={2}
              onClick={handleExpand}
              sx={{
                cursor: 'pointer',
                py: 1, px: 1.25, mx: -1.25,
                borderRadius: 2,
                transition: 'background-color 0.2s ease',
                position: 'sticky',
                top: 0,
                zIndex: 10,
                bgcolor: 'background.paper',
                borderBottom: '1px solid',
                borderColor: 'divider',
                '&:hover': { backgroundColor: 'action.hover' },
              }}
            >
              <Box textAlign="center">
                <Typography variant="h5" component="h2" sx={{
                  fontWeight: 600, color: 'text.primary', fontSize: '1.25rem', lineHeight: 1.2
                }}>
                  Reports
                </Typography>
                <Typography variant="body2" color="text.secondary">Click to collapse</Typography>
              </Box>
              <IconButton
                onClick={(e) => {
                  e.stopPropagation();
                  handleExpand();
                }}
                size="medium"
                sx={{
                  position: 'absolute', right: 0, backgroundColor: 'action.hover',
                  '&:hover': { backgroundColor: getAccentColor(), color: 'primary.contrastText' },
                  transition: 'all 0.2s ease',
                }}
              >
                <ExpandLess />
              </IconButton>
            </Box>
          ) : (
            <Box display="flex" justifyContent="center" alignItems="center" mb={2} position="relative">
              <Typography
                variant="subtitle1"
                component="h2"
                sx={{
                  fontWeight: 600,
                  color: 'text.secondary',
                  fontSize: '0.875rem',
                  letterSpacing: '0.01em',
                  textTransform: 'uppercase',
                  textAlign: 'center',
                }}
              >
                Reports
              </Typography>

              {/* Expand Button */}
              <IconButton
                onClick={(e) => {
                  e.stopPropagation();
                  handleExpand();
                }}
                size="small"
                sx={{
                  position: 'absolute',
                  right: 0,
                  width: 32,
                  height: 32,
                  color: 'text.secondary',
                  '&:hover': {
                    backgroundColor: `${getAccentColor()}15`,
                    color: getAccentColor(),
                  },
                  transition: 'all 0.2s ease',
                }}
              >
                <ExpandMore />
              </IconButton>
            </Box>
          )}

          {/* Collapsed Content */}
          {!expanded && renderCollapsedContent()}

          {/* Expanded Content */}
          <Collapse in={expanded}>
            <Divider sx={{ my: 2 }} />
            {renderExpandedContent()}
          </Collapse>
        </CardContent>
      </Card>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={deleteDialogOpen}
        onClose={handleDeleteCancel}
        aria-labelledby="delete-report-dialog-title"
        aria-describedby="delete-report-dialog-description"
      >
        <DialogTitle id="delete-report-dialog-title">Delete Report</DialogTitle>
        <DialogContent>
          <Typography id="delete-report-dialog-description">
            Are you sure you want to delete the report <strong>{reportToDelete?.name}</strong>?
            This action cannot be undone.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleDeleteCancel} disabled={isDeleting}>
            Cancel
          </Button>
          <Button
            onClick={handleDeleteConfirm}
            color="error"
            variant="contained"
            disabled={isDeleting}
            autoFocus
          >
            {isDeleting ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Report Viewer Modal */}
      <HtmlReportViewerModal
        open={viewerModalOpen}
        onClose={handleCloseViewerModal}
        reportId={viewerReportId}
        shareId={viewerShareId}
        reportName={viewerReportName}
        htmlContent={viewerHtmlContent}
        onError={(error) => handleSnackbar(error, 'error')}
        onEdit={onEditReport && viewerReportId ? () => handleEditFromViewer() : undefined}
        onEditSection={onEditReport && viewerReportId ? handleEditFromViewer : undefined}
        onShowVersions={viewerReportId ? () => setVersionsOf({ id: viewerReportId, name: viewerReportName }) : undefined}
      />

      {versionsOf && (
        <ReportVersionsDialog
          open
          onClose={() => setVersionsOf(null)}
          reportId={versionsOf.id}
          reportName={versionsOf.name}
        />
      )}
    </Box>
  );
}

export default ReportCard;
