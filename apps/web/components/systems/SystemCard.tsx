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
import type { SystemRunRef, SystemSummary } from '@/lib/api';
import { summarizeWorkloads } from './system-summary';
import { WorkloadLanes } from './WorkloadLanes';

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

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, color: headlineColor }}>
        <HeadlineIcon sx={{ fontSize: 18 }} />
        <Typography variant="body2" fontWeight={600}>
          {headline.text}
        </Typography>
        {system.runningCount > 0 && (
          <Chip size="small" color="info" variant="outlined" label={`${system.runningCount} running`} sx={{ ml: 'auto' }} />
        )}
      </Box>

      {system.workloads.length > 0 && (
        <WorkloadLanes workloads={system.workloads} versions={system.versions} runHref={runHref} />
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
