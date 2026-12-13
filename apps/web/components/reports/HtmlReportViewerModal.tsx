'use client';

/**
 * HTML Report Viewer Modal
 *
 * A modal component that displays HTML reports in a sandboxed iframe for XSS protection.
 *
 * Features:
 * - Sandboxed iframe for security (no script execution, no form submission)
 * - Fullscreen mode toggle
 * - Loading and error states
 * - Download as PDF option
 * - Responsive design
 * - Proper accessibility with ARIA attributes
 *
 * @example
 * ```tsx
 * <HtmlReportViewerModal
 *   open={showViewer}
 *   onClose={() => setShowViewer(false)}
 *   reportId="abc-123"
 *   reportName="Performance Report - Jan 2024"
 * />
 * ```
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Typography,
  IconButton,
  Tooltip,
  CircularProgress,
  Alert,
  Slide,
  useMediaQuery,
  useTheme,
  Snackbar,
} from '@mui/material';
import type { TransitionProps } from '@mui/material/transitions';
import {
  Close as CloseIcon,
  Fullscreen as FullscreenIcon,
  FullscreenExit as FullscreenExitIcon,
  Refresh as RefreshIcon,
  OpenInNew as OpenInNewIcon,
  PictureAsPdf as PdfIcon,
  Download as DownloadIcon,
  Share as ShareIcon,
  Edit as EditIcon,
  History as HistoryIcon,
} from '@mui/icons-material';
import { forwardRef, type ReactElement, type Ref } from 'react';
import { getReport, getPublicReport, buildShareUrl, generatePdf, downloadPdf } from '@/lib/api/reports';

// ==================== Types ====================

/**
 * Props for the HtmlReportViewerModal component
 */
export interface HtmlReportViewerModalProps {
  /** Whether the modal is open */
  open: boolean;
  /** Callback when the modal should close */
  onClose: () => void;
  /** The report ID to fetch and display (for authenticated access) */
  reportId?: string;
  /** The share ID to fetch and display (for public access) */
  shareId?: string;
  /** The report name for display in the title */
  reportName?: string;
  /** Pre-loaded HTML content (optional - if provided, skips fetch) */
  htmlContent?: string;
  /** Whether to start in fullscreen mode */
  defaultFullscreen?: boolean;
  /** Whether to show the toolbar actions */
  showToolbar?: boolean;
  /** Callback when the report is loaded successfully */
  onLoad?: () => void;
  /** Callback when loading the report fails */
  onError?: (error: string) => void;
  /** Opens the report in the builder to edit it and regenerate as a new version */
  onEdit?: () => void;
  /** Opens the version history of this report */
  onShowVersions?: () => void;
  /**
   * Opens the report editor on one section. Given the section's position in the report, and an edit
   * icon is drawn beside each section in the report body.
   */
  onEditSection?: (sectionIndex: number) => void;
}

/**
 * The edit icon drawn into a report section's marker. The report has no script of its own, so the
 * icon and its click handler are added from the app side, through the frame's same-origin document
 * (IFRAME_SANDBOX allows same-origin). They are never part of the stored HTML, so a download or
 * print of the report does not carry them.
 */
const EDIT_STYLE_ID = 'perfana-section-edit-style';
const EDIT_STYLE = `
  .report-section-edit { position: relative; height: 0; }
  .report-section-edit-button {
    position: absolute; right: 0; top: 6px; z-index: 1;
    display: inline-flex; align-items: center; justify-content: center;
    width: 28px; height: 28px; padding: 0; border: 1px solid #c4cad4; border-radius: 6px;
    background: #ffffff; color: #1f2a37; cursor: pointer; font: inherit;
  }
  .report-section-edit-button:hover, .report-section-edit-button:focus-visible { background: #eef2f7; }
  .report-section-edit-button svg { width: 16px; height: 16px; }
  @media print { .report-section-edit-button { display: none; } }
`;
const PENCIL_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';

/**
 * Adds an edit icon to every section marker in a loaded report, and routes its click to
 * `onEditSection`. Safe to call once per document load: it skips a document it already decorated.
 */
export function decorateSectionEdits(doc: Document, onEditSection: (sectionIndex: number) => void): void {
  if (doc.getElementById(EDIT_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = EDIT_STYLE_ID;
  style.textContent = EDIT_STYLE;
  doc.head.appendChild(style);
  doc.querySelectorAll<HTMLElement>('[data-section-index]').forEach((marker) => {
    const index = Number(marker.dataset.sectionIndex);
    if (!Number.isInteger(index)) return;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'report-section-edit-button';
    button.dataset.sectionIndex = String(index);
    button.setAttribute('aria-label', 'Edit this section');
    button.title = 'Edit this section';
    button.innerHTML = PENCIL_SVG;
    marker.classList.add('report-section-edit');
    marker.appendChild(button);
  });
  doc.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const button = target?.closest?.('.report-section-edit-button') as HTMLElement | null | undefined;
    if (!button) return;
    event.preventDefault();
    onEditSection(Number(button.dataset.sectionIndex));
  });
}

// ==================== Transition Component ====================

/**
 * Slide transition for the dialog
 */
const SlideTransition = forwardRef(function Transition(
  props: TransitionProps & { children: ReactElement },
  ref: Ref<unknown>
) {
  return <Slide direction="up" ref={ref} {...props} />;
});

// ==================== Sandbox Configuration ====================

/**
 * Iframe sandbox permissions - restrictive for security
 * - allow-same-origin: Required for the report document to load/render properly
 * - allow-popups: Allows links to open in new windows/tabs
 *
 * NOT included for security:
 * - allow-scripts: Prevents any JavaScript execution
 * - allow-forms: Prevents form submissions
 * - allow-modals: Prevents alert/confirm/prompt
 * - allow-top-navigation: Prevents navigation of parent window
 */
const IFRAME_SANDBOX = 'allow-same-origin allow-popups';

// ==================== Main Component ====================

/**
 * HtmlReportViewerModal - Modal component for viewing HTML reports safely
 */
export function HtmlReportViewerModal({
  open,
  onClose,
  reportId,
  shareId,
  reportName = 'Report',
  htmlContent: initialHtmlContent,
  defaultFullscreen = false,
  showToolbar = true,
  onLoad,
  onError,
  onEdit,
  onShowVersions,
  onEditSection,
}: HtmlReportViewerModalProps) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  // State
  const [loading, setLoading] = useState(!initialHtmlContent);
  const [error, setError] = useState<string | null>(null);
  const [htmlContent, setHtmlContent] = useState<string | null>(initialHtmlContent || null);
  const [isFullscreen, setIsFullscreen] = useState(defaultFullscreen || isMobile);
  const [displayName, setDisplayName] = useState(reportName);

  // Update displayName when reportName prop changes
  useEffect(() => {
    setDisplayName(reportName);
  }, [reportName]);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState('');
  const [snackbarSeverity, setSnackbarSeverity] = useState<'success' | 'error' | 'info'>('info');
  // The blob URL currently assigned to the iframe's src (see the iframe render below
  // for why we use a blob URL instead of srcDoc).
  const [iframeBlobUrl, setIframeBlobUrl] = useState<string | null>(null);

  // Ref for the iframe
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Build a blob: URL for the iframe whenever the HTML content changes, and revoke the
  // previous one. A blob document gets its own base URL (unlike about:srcdoc, which
  // inherits the PARENT document's URL), so in-report anchor links like
  // <a href="#slo-results"> resolve to a same-document fragment instead of navigating
  // the iframe to the app's own URL and destroying the report view.
  //
  // `open` is also a dependency, not just `htmlContent`: closing the modal only
  // flips the parent's `open` flag, it does not necessarily clear `htmlContent`
  // (that only happens in the reset-on-close effect below, and it deliberately
  // skips clearing when content came in via the `htmlContent` prop). Without
  // `open` here, a host that keeps this component mounted across opens — the
  // normal shape for a reusable viewer — would retain the closed report's blob
  // URL, and the memory behind it, for the tab's lifetime. Depending on `open`
  // makes this effect's cleanup run on close too, same mechanism as the
  // existing revoke-on-change and revoke-on-unmount behaviour.
  useEffect(() => {
    if (!htmlContent || !open) {
      setIframeBlobUrl(null);
      return;
    }
    const blob = new Blob([htmlContent], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    setIframeBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [htmlContent, open]);

  // Snackbar helper
  const showSnackbar = useCallback((message: string, severity: 'success' | 'error' | 'info' = 'info') => {
    setSnackbarMessage(message);
    setSnackbarSeverity(severity);
    setSnackbarOpen(true);
  }, []);

  // Fetch report content
  const fetchReportContent = useCallback(async () => {
    // Skip if we have initial content
    if (initialHtmlContent) {
      setHtmlContent(initialHtmlContent);
      setLoading(false);
      return;
    }

    // Skip if we don't have a report ID or share ID
    if (!reportId && !shareId) {
      setError('No report ID or share ID provided');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      let content: string;

      if (shareId) {
        // Public access via share ID
        const response = await getPublicReport(shareId);
        content = response.html_content;
        setDisplayName(response.name || reportName);
      } else if (reportId) {
        // Authenticated access via report ID - fetch full report for name
        const fullReport = await getReport(reportId);
        content = fullReport.html_content || '';
        setDisplayName(fullReport.name || reportName);
      } else {
        throw new Error('No report source provided');
      }

      setHtmlContent(content);
      onLoad?.();
    } catch (err) {
      const errorMessage =
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to load report';
      setError(errorMessage);
      onError?.(errorMessage);
    } finally {
      setLoading(false);
    }
  }, [reportId, shareId, initialHtmlContent, reportName, onLoad, onError]);

  // Fetch content when modal opens
  useEffect(() => {
    if (open) {
      fetchReportContent();
    }
  }, [open, fetchReportContent]);

  // Reset state when modal closes
  useEffect(() => {
    if (!open) {
      // Don't reset htmlContent if it was provided as prop
      if (!initialHtmlContent) {
        setHtmlContent(null);
      }
      setError(null);
      // Reset displayName to default prop value
      setDisplayName(reportName);
    }
  }, [open, initialHtmlContent, reportName]);

  // Handle fullscreen toggle
  const handleFullscreenToggle = useCallback(() => {
    setIsFullscreen((prev) => !prev);
  }, []);

  // Handle refresh
  const handleRefresh = useCallback(() => {
    fetchReportContent();
  }, [fetchReportContent]);

  // Handle open in new tab
  const handleOpenInNewTab = useCallback(() => {
    if (shareId) {
      // Use frontend HTML view page for public access
      // A click handler only runs in the browser, so the origin is always known.
      const htmlViewUrl = `${window.location.origin}/reports/share/${shareId}`;
      window.open(htmlViewUrl, '_blank');
    } else if (htmlContent) {
      // Create a blob URL for authenticated content
      const blob = new Blob([htmlContent], { type: 'text/html' });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      // Revoke after a delay to allow the window to load
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }, [shareId, htmlContent]);

  // Handle HTML download — the report HTML is self-contained, so no backend round-trip
  const handleDownloadHtml = useCallback(() => {
    if (!htmlContent) return;
    const blob = new Blob([htmlContent], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${displayName.replace(/[^a-z0-9\s-]/gi, '_').replace(/\s+/g, '_').toLowerCase()}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 100);
    showSnackbar('HTML downloaded', 'success');
  }, [htmlContent, displayName, showSnackbar]);

  // Handle PDF generation and download
  const handleGeneratePdf = useCallback(async () => {
    if (!reportId) {
      showSnackbar('Cannot generate PDF: Report ID not available', 'error');
      return;
    }

    setGeneratingPdf(true);
    try {
      // Step 1: Queue PDF generation job
      showSnackbar('Queueing PDF generation...', 'info');
      const generateResponse = await generatePdf(reportId);

      if (generateResponse.status === 'pdf_complete') {
        // PDF already generated, download immediately
        showSnackbar('PDF ready, downloading...', 'info');
      } else {
        // Step 2: Poll for completion (check every 2 seconds, max 60 seconds)
        showSnackbar('Generating PDF... This may take a moment.', 'info');

        let attempts = 0;
        const maxAttempts = 30; // 30 * 2s = 60s timeout
        let pdfReady = false;

        while (attempts < maxAttempts && !pdfReady) {
          await new Promise(resolve => setTimeout(resolve, 2000)); // Wait 2 seconds

          try {
            const report = await getReport(reportId);

            if (report.status === 'pdf_complete') {
              pdfReady = true;
              showSnackbar('PDF ready, downloading...', 'success');
            } else if (report.status === 'failed') {
              throw new Error(report.error_message || 'PDF generation failed');
            } else if (report.status === 'pdf_processing') {
              // Still processing, continue polling
              attempts++;
            } else {
              throw new Error(`Unexpected status: ${report.status}`);
            }
          } catch (pollError) {
            // If polling fails, break the loop and try downloading anyway
            console.error('Error polling report status:', pollError);
            break;
          }
        }

        if (!pdfReady && attempts >= maxAttempts) {
          throw new Error('PDF generation timed out. Please try again later.');
        }
      }

      // Step 3: Download the PDF
      const blob = await downloadPdf(reportId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;

      // Sanitize filename similar to backend
      const sanitizedName = displayName
        .replace(/[^a-z0-9\s-]/gi, '_')
        .replace(/\s+/g, '_')
        .toLowerCase();

      link.download = `${sanitizedName}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 100);

      showSnackbar('PDF downloaded successfully', 'success');
    } catch (err) {
      const errorMessage =
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to generate PDF';
      showSnackbar(errorMessage, 'error');
    } finally {
      setGeneratingPdf(false);
    }
  }, [reportId, displayName, showSnackbar]);

  // Handle copy share URL
  const handleCopyShareUrl = useCallback(async () => {
    if (!shareId) {
      showSnackbar('Share URL not available for this report', 'error');
      return;
    }

    try {
      const shareUrl = buildShareUrl(shareId);
      await navigator.clipboard.writeText(shareUrl);
      showSnackbar('Share URL copied to clipboard', 'success');
    } catch (err) {
      const errorMessage =
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to copy share URL';
      showSnackbar(errorMessage, 'error');
    }
  }, [shareId, showSnackbar]);

  // Render loading state
  const renderLoading = () => (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        minHeight: 300,
      }}
    >
      <CircularProgress size={40} />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        Loading report...
      </Typography>
    </Box>
  );

  // Render error state
  const renderError = () => (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        minHeight: 300,
        p: 3,
      }}
    >
      <Alert
        severity="error"
        sx={{ mb: 2, maxWidth: 400 }}
        action={
          <Button color="inherit" size="small" onClick={handleRefresh}>
            Retry
          </Button>
        }
      >
        {error}
      </Alert>
    </Box>
  );

  // Render iframe content
  const renderContent = () => {
    // Wait for the blob URL before mounting the iframe — an iframe with no src
    // would otherwise briefly render about:blank.
    if (!htmlContent || !iframeBlobUrl) return null;

    return (
      <Box
        sx={{
          width: '100%',
          height: '100%',
          position: 'relative',
          bgcolor: 'background.paper',
        }}
      >
        <iframe
          ref={iframeRef}
          src={iframeBlobUrl}
          sandbox={IFRAME_SANDBOX}
          title={`Report: ${displayName}`}
          style={{
            width: '100%',
            height: '100%',
            border: 'none',
            display: 'block',
          }}
          aria-label={`HTML report viewer for ${displayName}`}
          onLoad={() => {
            const doc = iframeRef.current?.contentDocument;
            if (doc && onEditSection) decorateSectionEdits(doc, onEditSection);
          }}
        />
      </Box>
    );
  };

  // Render toolbar actions
  const renderToolbarActions = () => {
    if (!showToolbar) return null;

    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        {/* Refresh */}
        <Tooltip title="Refresh">
          <IconButton
            size="small"
            onClick={handleRefresh}
            disabled={loading}
            aria-label="Refresh report"
          >
            <RefreshIcon fontSize="small" />
          </IconButton>
        </Tooltip>

        {/* Download HTML */}
        <Tooltip title="Download as HTML">
          <IconButton
            size="small"
            onClick={handleDownloadHtml}
            disabled={loading || !!error || !htmlContent}
            aria-label="Download report as HTML"
          >
            <DownloadIcon fontSize="small" />
          </IconButton>
        </Tooltip>

        {/* Generate and Download PDF */}
        <Tooltip title="Generate and Download PDF">
          <IconButton
            size="small"
            onClick={handleGeneratePdf}
            disabled={loading || !!error || !reportId || generatingPdf}
            aria-label="Generate and download PDF"
          >
            {generatingPdf ? (
              <CircularProgress size={16} />
            ) : (
              <PdfIcon fontSize="small" />
            )}
          </IconButton>
        </Tooltip>

        {/* Edit in builder (regenerates as a new version) */}
        {onEdit && (
          <Tooltip title="Edit report">
            <span>
              <IconButton
                size="small"
                onClick={onEdit}
                disabled={loading || !!error}
                aria-label="Edit report"
              >
                <EditIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        )}

        {/* Version history */}
        {onShowVersions && (
          <Tooltip title="Report versions">
            <span>
              <IconButton
                size="small"
                onClick={onShowVersions}
                aria-label="Report versions"
              >
                <HistoryIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        )}

        {/* Copy Share URL */}
        <Tooltip title={shareId ? 'Copy Share URL' : "Sharing is off. Turn it on from this report's share menu in the list"}>
          <span>
            <IconButton
              size="small"
              onClick={handleCopyShareUrl}
              disabled={loading || !!error || !shareId}
              aria-label="Copy share URL to clipboard"
            >
              <ShareIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>

        {/* Open in new tab */}
        <Tooltip title="Open in new tab">
          <IconButton
            size="small"
            onClick={handleOpenInNewTab}
            disabled={loading || !!error || (!htmlContent && !shareId)}
            aria-label="Open in new tab"
          >
            <OpenInNewIcon fontSize="small" />
          </IconButton>
        </Tooltip>

        {/* Fullscreen toggle */}
        <Tooltip title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}>
          <IconButton
            size="small"
            onClick={handleFullscreenToggle}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          >
            {isFullscreen ? (
              <FullscreenExitIcon fontSize="small" />
            ) : (
              <FullscreenIcon fontSize="small" />
            )}
          </IconButton>
        </Tooltip>

        {/* Close */}
        <Tooltip title="Close">
          <IconButton
            size="small"
            onClick={onClose}
            aria-label="Close report viewer"
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullScreen={isFullscreen}
      maxWidth="lg"
      fullWidth
      TransitionComponent={SlideTransition}
      aria-labelledby="html-report-viewer-title"
      aria-describedby="html-report-viewer-content"
      PaperProps={{
        sx: {
          height: isFullscreen ? '100%' : '80vh',
          maxHeight: isFullscreen ? '100%' : '90vh',
        },
      }}
    >
      {/* Dialog Title with Actions */}
      <DialogTitle
        id="html-report-viewer-title"
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          py: 1.5,
          px: 2,
          borderBottom: '1px solid',
          borderColor: 'divider',
          backgroundColor: 'background.paper',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, overflow: 'hidden' }}>
          <Typography
            variant="h6"
            component="span"
            noWrap
            sx={{ fontSize: '1rem', fontWeight: 500 }}
          >
            {displayName}
          </Typography>
          {loading && <CircularProgress size={16} sx={{ ml: 1 }} />}
        </Box>
        {renderToolbarActions()}
      </DialogTitle>

      {/* Dialog Content */}
      <DialogContent
        id="html-report-viewer-content"
        sx={{
          p: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {loading && renderLoading()}
        {error && renderError()}
        {!loading && !error && renderContent()}
      </DialogContent>

      {/* Dialog Actions - Only show when not fullscreen */}
      {!isFullscreen && (
        <DialogActions
          sx={{
            borderTop: '1px solid',
            borderColor: 'divider',
            px: 2,
            py: 1,
          }}
        >
          <Button onClick={onClose} color="inherit">
            Close
          </Button>
        </DialogActions>
      )}

      {/* Snackbar for notifications */}
      <Snackbar
        open={snackbarOpen}
        autoHideDuration={4000}
        onClose={() => setSnackbarOpen(false)}
        message={snackbarMessage}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        ContentProps={{
          sx: {
            backgroundColor:
              snackbarSeverity === 'success'
                ? 'success.main'
                : snackbarSeverity === 'error'
                ? 'error.main'
                : 'info.main',
          },
        }}
      />
    </Dialog>
  );
}

