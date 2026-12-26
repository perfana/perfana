'use client';

import React, { useState } from 'react';
import {
  Box,
  Typography,
  IconButton,
  Chip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Button,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
} from '@mui/material';
import {
  Delete as DeleteIcon,
  Edit as EditIcon,
  KeyboardArrowDown,
  KeyboardArrowUp,
  NotificationsActive as AlertIcon,
  Visibility as ViewIcon,
} from '@mui/icons-material';
import { PerfanaEvent, EventSource, deleteEvent } from '@/lib/events';
import type { TestRun } from '@/types/test-runs';
import { calculateEndTime } from '../../dashboards/utils/grafana-url-utils';

const SOURCE_CONFIG: Record<EventSource, { label: string; color: 'default' | 'warning' | 'error'; variant: 'outlined' | 'filled' }> = {
  manual: { label: 'Manual', color: 'default', variant: 'outlined' },
  grafana: { label: 'Grafana', color: 'warning', variant: 'filled' },
  alertmanager: { label: 'Alertmanager', color: 'error', variant: 'filled' },
};

interface EventsListProps {
  events: PerfanaEvent[];
  /** The run the card belongs to: an alert's dashboard link opens on its time range. */
  testRun?: TestRun;
  onRefetch: () => void;
  showToast: (message: string) => void;
  /** The event whose row the pointer or keyboard focus is on, or null. */
  onHighlight?: (id: string | null) => void;
}

/**
 * The Grafana page an alert event links to, or null. Legacy Grafana alerts carry a panel or
 * rule URL; Grafana unified alerting posts in the Alertmanager format, so those events have
 * source `alertmanager` and carry `panelUrl` / `dashboardUrl`. A plain Prometheus
 * Alertmanager alert carries only `generatorUrl` (a Prometheus expression page), which is not
 * a Grafana link and is not offered.
 *
 * A dashboard link gets the alert's labels as `var-<label>` parameters. Grafana builds
 * `panelURL` from the rule's dashboard and panel alone, so without them the dashboard opens on
 * its variables' defaults: whichever system, environment and service sort first, not the ones
 * that fired. A Perfana dashboard's variables are named after the labels its query keeps
 * (`system_under_test`, `test_environment`, `service`), and Grafana ignores a `var-` that
 * names no variable, so every label can be passed. A `var-` already in the URL wins.
 *
 * Given the run, the link also opens on the run's time range, as the Dashboards card's links do
 * (`from` = start, `to` = end, or `now` while it runs), instead of Grafana's hour ending at the
 * moment the rule was evaluated.
 */
export function getAlertLink(event: PerfanaEvent, testRun?: TestRun): string | null {
  const meta = event.alertMetadata;
  if (!meta) return null;
  const pick = (...urls: Array<string | undefined>) =>
    urls.find((u) => typeof u === 'string' && /^https?:\/\//i.test(u)) ?? null;
  let link: string | null = null;
  if (event.source === 'grafana') link = pick(meta.panelUrl, meta.ruleUrl);
  if (event.source === 'alertmanager') link = pick(meta.panelUrl, meta.dashboardUrl);
  return link ? withRunTimeRange(withAlertLabelVariables(link, event.tags), testRun) : null;
}

function withRunTimeRange(link: string, testRun: TestRun | undefined): string {
  if (!testRun?.start_time) return link;
  const start = new Date(testRun.start_time).getTime();
  if (Number.isNaN(start)) return link;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link;
  }
  if (!/\/d\//.test(url.pathname)) return link;
  url.searchParams.set('from', String(start));
  url.searchParams.set('to', String(calculateEndTime(testRun)));
  return url.toString();
}

/** Labels Grafana or Perfana add to every alert, never a dashboard variable. */
const NON_VARIABLE_LABELS = new Set(['alertname', 'grafana_folder']);

function withAlertLabelVariables(link: string, tags: string[] | undefined): string {
  if (!tags?.length) return link;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link;
  }
  // Only a dashboard page takes variables; a rule or alerting page is left as it is.
  if (!/\/d\//.test(url.pathname)) return link;
  for (const tag of tags) {
    const at = tag.indexOf('=');
    if (at <= 0) continue;
    const key = tag.slice(0, at);
    const value = tag.slice(at + 1);
    if (!value || key.startsWith('__') || NON_VARIABLE_LABELS.has(key)) continue;
    if (url.searchParams.has(`var-${key}`)) continue;
    url.searchParams.set(`var-${key}`, value);
  }
  return url.toString();
}

export default function EventsList({ events, testRun, onRefetch, showToast, onHighlight }: EventsListProps) {
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [eventToDelete, setEventToDelete] = useState<PerfanaEvent | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const handleDeleteClick = (event: PerfanaEvent) => {
    setEventToDelete(event);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!eventToDelete) return;
    setDeleting(true);
    try {
      await deleteEvent(eventToDelete.id);
      showToast('Event deleted');
      onRefetch();
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as Error).message
        : 'Failed to delete event';
      showToast(msg);
    } finally {
      setDeleting(false);
      setDeleteDialogOpen(false);
      setEventToDelete(null);
    }
  };


  if (events.length === 0) {
    return (
      <Box sx={{ textAlign: 'center', py: 4 }}>
        <Typography color="text.secondary">No events found for this test run.</Typography>
      </Box>
    );
  }

  return (
    <>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: 40, pr: 0 }} />
              <TableCell sx={{ fontWeight: 600, width: 110 }}>Source</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>Title</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>Description</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>Timestamp</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>Tags</TableCell>
              <TableCell sx={{ fontWeight: 600, width: 80 }} align="center">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {events.map((event) => {
              const source = (event.source || 'manual') as EventSource;
              const config = SOURCE_CONFIG[source] || SOURCE_CONFIG.manual;
              const alertLink = getAlertLink(event, testRun);
              const expandable = Boolean(event.description?.trim());
              const isExpanded = expandable && expandedIds.has(event.id);
              const detailId = `event-description-${event.id}`;

              return (
                <React.Fragment key={event.id}>
                  <TableRow
                    hover
                    onMouseEnter={() => onHighlight?.(event.id)}
                    onMouseLeave={() => onHighlight?.(null)}
                    onFocus={() => onHighlight?.(event.id)}
                    onBlur={() => onHighlight?.(null)}
                    onClick={expandable ? () => toggleExpanded(event.id) : undefined}
                    sx={{
                      cursor: expandable ? 'pointer' : 'default',
                      ...(isExpanded && { '& > td': { borderBottom: 'none' } }),
                    }}
                  >
                    <TableCell sx={{ pr: 0 }}>
                      {expandable && (
                        <IconButton
                          size="small"
                          aria-label={`${isExpanded ? 'Hide' : 'Show'} full description of ${event.title}`}
                          aria-expanded={isExpanded}
                          aria-controls={isExpanded ? detailId : undefined}
                          onClick={(e) => { e.stopPropagation(); toggleExpanded(event.id); }}
                        >
                          {isExpanded ? <KeyboardArrowUp fontSize="small" /> : <KeyboardArrowDown fontSize="small" />}
                        </IconButton>
                      )}
                    </TableCell>
                    <TableCell>
                      <Chip
                        icon={source === 'manual' ? <EditIcon sx={{ fontSize: 14 }} /> : <AlertIcon sx={{ fontSize: 14 }} />}
                        label={config.label}
                        size="small"
                        color={config.color}
                        variant={config.variant}
                        sx={{ fontSize: '0.7rem', height: 24 }}
                      />
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 500 }}>
                        {event.title}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {event.description || '-'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                        {new Date(event.timestamp).toLocaleString()}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                        {event.tags?.map((tag) => (
                          <Chip key={tag} label={tag} size="small" variant="outlined" sx={{ fontSize: '0.7rem', height: 22 }} />
                        ))}
                      </Box>
                    </TableCell>
                    <TableCell align="center" onClick={(e) => e.stopPropagation()}>
                      <Box sx={{ display: 'flex', gap: 0.25, justifyContent: 'center' }}>
                        {alertLink && (
                          <Tooltip title="View in Grafana">
                            <IconButton
                              size="small"
                              component="a"
                              href={alertLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              sx={{ color: 'info.main' }}
                            >
                              <ViewIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                        <IconButton
                          size="small"
                          onClick={() => handleDeleteClick(event)}
                          sx={{ color: 'error.main', '&:hover': { backgroundColor: 'error.light', color: 'error.contrastText' } }}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    </TableCell>
                  </TableRow>
                  {isExpanded && (
                    <TableRow id={detailId}>
                      <TableCell />
                      <TableCell colSpan={6} sx={{ pt: 0, pb: 2 }}>
                        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                          {event.description}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </React.Fragment>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>

      {/* Delete confirmation dialog */}
      <Dialog open={deleteDialogOpen} onClose={() => setDeleteDialogOpen(false)}>
        <DialogTitle>Delete Event</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Are you sure you want to delete the event &quot;{eventToDelete?.title}&quot;? This will also remove any associated Grafana annotations.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialogOpen(false)} disabled={deleting}>Cancel</Button>
          <Button onClick={handleDeleteConfirm} color="error" variant="contained" disabled={deleting}>
            {deleting ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
