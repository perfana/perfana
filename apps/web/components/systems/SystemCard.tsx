'use client';

import NextLink from 'next/link';
import { Box, Button, Chip, IconButton, Link, Paper, Tooltip, Typography } from '@mui/material';
import {
  CancelOutlined,
  ChatBubble,
  CheckCircleOutlined,
  RemoveCircleOutline,
  RocketLaunch,
  Settings as SettingsIcon,
  Star,
  StarBorder,
} from '@mui/icons-material';
import { formatDistanceToNow } from 'date-fns';
import type { SystemRunRef, SystemRunResult, SystemSummary } from '@/lib/api';
import { summarizeRecentRuns, summarizeWorkloads } from './system-summary';

const MAX_FAILING_WORKLOADS = 3;

const RESULT_STYLE: Record<SystemRunResult, { label: string; color: string; mark: string }> = {
  passed: { label: 'Passed', color: 'success.main', mark: '' },
  failed: { label: 'Failed', color: 'error.main', mark: '✕' },
  invalid: { label: 'Invalid', color: 'warning.main', mark: '!' },
  none: { label: 'No result', color: 'text.disabled', mark: '' },
  running: { label: 'Running', color: 'info.main', mark: '' },
};

const HEADLINE_STYLE = {
  failed: { color: 'readable.error', Icon: CancelOutlined },
  passed: { color: 'readable.success', Icon: CheckCircleOutlined },
  none: { color: 'text.secondary', Icon: RemoveCircleOutline },
} as const;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface SystemCardProps {
  system: SystemSummary;
  organizationId?: string | null;
  isPinned: boolean;
  onTogglePin: (systemId: string) => void;
}

export function SystemCard({ system, organizationId, isPinned, onTogglePin }: SystemCardProps) {
  const testRunsHref = `/test-runs?${new URLSearchParams({ system: system.name })}`;
  const runHref = (run: SystemRunRef, extra?: Record<string, string>) =>
    `/test-runs/${encodeURIComponent(run.testRunId)}?${new URLSearchParams({
      system: system.name,
      environment: run.environment,
      workload: run.workload,
      ...(organizationId ? { organizationId } : {}),
      ...extra,
    })}`;

  const headline = summarizeWorkloads(system.workloads);
  const { color: headlineColor, Icon: HeadlineIcon } = HEADLINE_STYLE[headline.state];
  const failing = system.workloads.filter((w) => w.result === 'failed');
  const { unreviewedFailures, unreadComments } = system;

  return (
    <Paper
      variant="outlined"
      component="article"
      aria-label={system.name}
      sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.5, minWidth: 0 }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6" component="h3" sx={{ lineHeight: 1.3, overflowWrap: 'anywhere' }}>
            <Link component={NextLink} href={testRunsHref} color="inherit" underline="hover">
              {system.name}
            </Link>
          </Typography>
          {/* A system created by its first test run gets its own name as description. */}
          {system.description && system.description !== system.name && (
            <Typography variant="body2" color="text.secondary" noWrap title={system.description}>
              {system.description}
            </Typography>
          )}
        </Box>
        {system.deletionStatus && (
          <Chip
            size="small"
            variant="outlined"
            color={system.deletionStatus === 'failed' ? 'error' : 'default'}
            label={
              system.deletionStatus === 'failed'
                ? 'Deletion failed'
                : system.deletionStatus === 'deleting'
                  ? 'Deleting…'
                  : 'Queued for deletion'
            }
          />
        )}
        <Tooltip title={isPinned ? 'Unpin' : 'Pin to the top'}>
          <IconButton
            size="small"
            aria-label={`Pin ${system.name}`}
            aria-pressed={isPinned}
            onClick={() => onTogglePin(system.id)}
            sx={{ mt: -0.5, mr: -0.5, color: isPinned ? 'warning.main' : 'text.secondary' }}
          >
            {isPinned ? <Star fontSize="small" /> : <StarBorder fontSize="small" />}
          </IconButton>
        </Tooltip>
      </Box>

      <Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, color: headlineColor }}>
          <HeadlineIcon sx={{ fontSize: 18 }} />
          <Typography variant="body2" fontWeight={600}>
            {headline.text}
          </Typography>
          {system.runningCount > 0 && (
            <Chip size="small" color="info" variant="outlined" label={`${system.runningCount} running`} sx={{ ml: 'auto' }} />
          )}
        </Box>
        {failing.length > 0 && (
          <Box component="ul" aria-label="Failing workloads" sx={{ m: 0, mt: 0.5, p: 0, pl: 3, listStyle: 'none' }}>
            {failing.slice(0, MAX_FAILING_WORKLOADS).map((w) => (
              <Typography component="li" variant="body2" noWrap key={`${w.environment}/${w.workload}`}>
                <Link component={NextLink} href={runHref(w)} color="text.primary" underline="hover">
                  {w.environment} / {w.workload}
                </Link>{' '}
                <Typography component="span" variant="caption" color="text.secondary">
                  {formatDistanceToNow(new Date(w.createdAt), { addSuffix: true })}
                </Typography>
              </Typography>
            ))}
            {failing.length > MAX_FAILING_WORKLOADS && (
              <Typography component="li" variant="caption" color="text.secondary">
                and {failing.length - MAX_FAILING_WORKLOADS} more
              </Typography>
            )}
          </Box>
        )}
      </Box>

      {system.recentRuns.length > 0 && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          {/* Oldest first, so the latest run is on the right. */}
          <Box role="img" aria-label={summarizeRecentRuns(system.recentRuns)} sx={{ display: 'flex', gap: '3px' }}>
            {[...system.recentRuns].reverse().map((run) => {
              const style = RESULT_STYLE[run.result];
              return (
                <Tooltip
                  key={run.testRunId}
                  title={`${style.label}: ${run.testRunId}, ${formatDistanceToNow(new Date(run.createdAt), { addSuffix: true })}`}
                >
                  <Box
                    sx={{
                      width: 14,
                      height: 20,
                      borderRadius: '3px',
                      bgcolor: style.color,
                      color: 'common.white',
                      fontSize: 10,
                      fontWeight: 700,
                      lineHeight: '20px',
                      textAlign: 'center',
                    }}
                  >
                    {style.mark}
                  </Box>
                </Tooltip>
              );
            })}
          </Box>
          <Typography variant="caption" color="text.secondary" aria-hidden>
            {summarizeRecentRuns(system.recentRuns)}
          </Typography>
        </Box>
      )}

      {system.testRunCount > 0 && (
        <Typography variant="caption" color="text.secondary">
          {[
            plural(system.testRunCount, 'test run'),
            plural(system.environmentCount, 'environment'),
            plural(system.workloads.length, 'workload'),
            system.lastTestRun && `last run ${formatDistanceToNow(new Date(system.lastTestRun), { addSuffix: true })}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Typography>
      )}

      {(unreviewedFailures.latest || unreadComments.latest) && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {unreviewedFailures.latest && (
            <Tooltip describeChild title="Failed test runs of the last 30 days that you have not opened. Opens the newest one.">
              <Chip
                size="small"
                clickable
                component={NextLink}
                href={runHref(unreviewedFailures.latest)}
                color="error"
                variant="outlined"
                icon={<CancelOutlined />}
                label={`${plural(unreviewedFailures.count, 'failed run')} to review`}
              />
            </Tooltip>
          )}
          {unreadComments.latest && (
            <Tooltip describeChild title="Comments by others in the last 30 days that you have not read. Opens the run with the newest one.">
              <Chip
                size="small"
                clickable
                component={NextLink}
                href={runHref(unreadComments.latest, { comments: 'next' })}
                color="error"
                icon={<ChatBubble />}
                label={plural(unreadComments.count, 'unread comment')}
              />
            </Tooltip>
          )}
        </Box>
      )}

      <Box sx={{ display: 'flex', gap: 1, mt: 'auto', pt: 0.5 }}>
        <Button size="small" variant="outlined" component={NextLink} href={testRunsHref} startIcon={<RocketLaunch />}>
          Test runs
        </Button>
        <Button size="small" component={NextLink} href={`/systems/${system.id}/config`} startIcon={<SettingsIcon />}>
          Configuration
        </Button>
      </Box>
    </Paper>
  );
}
