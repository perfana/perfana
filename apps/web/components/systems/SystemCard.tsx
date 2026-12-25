'use client';

import { useState } from 'react';
import NextLink from 'next/link';
import { alpha, Box, Button, Chip, IconButton, Link, Paper, Tooltip, Typography } from '@mui/material';
import {
  CancelOutlined,
  ChatBubble,
  CheckCircleOutlined,
  RemoveCircleOutline,
  RocketLaunch,
  Settings as SettingsIcon,
  Star,
  StarBorder,
  WarningAmber,
} from '@mui/icons-material';
import { formatDistanceToNow } from 'date-fns';
import type { SystemRunRef, SystemSummary } from '@/lib/api';
import { type Attention, describeHighlight, summarizeHealth } from './system-summary';
import { WorkloadLanes } from './WorkloadLanes';

const HEALTH_STYLE = {
  good: { text: 'readable.success', card: 'success', Icon: CheckCircleOutlined },
  warning: { text: 'readable.warning', card: 'warning', Icon: WarningAmber },
  bad: { text: 'readable.error', card: 'error', Icon: CancelOutlined },
  none: { text: 'text.secondary', card: null, Icon: RemoveCircleOutline },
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

  const health = summarizeHealth(system.workloads);
  const { text: healthColor, card: cardColor, Icon: HealthIcon } = HEALTH_STYLE[health.state];
  const { unreviewedFailures, unreadComments } = system;
  const [picked, setPicked] = useState<Attention | null>(null);
  const total = picked === 'unread' ? unreadComments.count : unreviewedFailures.count;
  // A refresh can empty the count while its badge is picked, and the badge goes with it.
  const highlight = total > 0 ? picked : null;
  const badgeProps = (kind: Attention) => ({
    onClick: () => setPicked(highlight === kind ? null : kind),
    'aria-pressed': highlight === kind,
    sx: highlight === kind ? { outline: 2, outlineColor: 'text.primary', outlineOffset: 2 } : undefined,
  });

  return (
    <Paper
      variant="outlined"
      component="article"
      aria-label={system.name}
      sx={(theme) => ({
        p: 2.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5,
        minWidth: 0,
        borderTop: `4px solid ${cardColor ? theme.palette[cardColor].main : theme.palette.divider}`,
        // An image, so the tint lies over the card's own background colour.
        ...(cardColor && {
          backgroundImage: `linear-gradient(${alpha(theme.palette[cardColor].main, 0.1)}, transparent 96px)`,
        }),
      })}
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

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, color: healthColor }}>
        <HealthIcon sx={{ fontSize: 18 }} />
        <Typography variant="body2" fontWeight={600}>
          {health.text}
        </Typography>
        {system.runningCount > 0 && (
          <Chip size="small" color="info" variant="outlined" label={`${system.runningCount} running`} sx={{ ml: 'auto' }} />
        )}
      </Box>

      {system.workloads.length > 0 && (
        <WorkloadLanes
          workloads={system.workloads}
          versions={system.versions}
          runHref={runHref}
          laneHref={({ environment, workload }) => `${testRunsHref}&${new URLSearchParams({ environment, workload })}`}
          highlight={highlight}
        />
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

      {(unreviewedFailures.count > 0 || unreadComments.count > 0) && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, '& .MuiChip-root': { fontWeight: 700, fontSize: 14 } }}>
          {unreviewedFailures.count > 0 && (
            <Tooltip describeChild placement="top" title="Failed test runs of the last 30 days that you have not opened. Click to highlight them.">
              <Chip {...badgeProps('unreviewed')} color="error" icon={<CancelOutlined />} label={`${plural(unreviewedFailures.count, 'failed run')} to review`} />
            </Tooltip>
          )}
          {unreadComments.count > 0 && (
            <Tooltip describeChild placement="top" title="Comments by others in the last 30 days that you have not read. Click to highlight their test runs.">
              <Chip {...badgeProps('unread')} color="primary" icon={<ChatBubble />} label={plural(unreadComments.count, 'unread comment')} />
            </Tooltip>
          )}
          {/* Stays in the page while empty, or its first message is not announced; the margin undoes the row gap. */}
          <Typography role="status" variant="caption" color="text.secondary" sx={{ width: '100%', '&:empty': { mt: -1 } }}>
            {highlight && describeHighlight(system.workloads, highlight, total)}
          </Typography>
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
