import type { ReactNode } from 'react';
import NextLink from 'next/link';
import { Box, Button, Chip, IconButton, Link, Typography } from '@mui/material';
import { ChatBubble, Close, Launch } from '@mui/icons-material';
import { format, formatDistanceToNow } from 'date-fns';
import type { SystemRunDetail } from '@/lib/api';
import { formatDurationCompact } from '@/lib/format-units';
import { RESULT_STYLE } from './run-result-style';

const time = (iso: string | null) => (iso ? format(new Date(iso), 'd MMM yyyy, HH:mm') : '–');

/** The URL comes from whoever started the run, so only a web address becomes a link. */
const isWebUrl = (url: string) => /^https?:\/\//i.test(url);

function verdict(value: boolean | null, running: boolean) {
  if (running) return { text: 'Pending', color: 'text.secondary' };
  if (value === null) return { text: 'No result', color: 'text.secondary' };
  return value ? { text: 'Pass', color: 'readable.success' } : { text: 'Fail', color: 'readable.error' };
}

function Property({ label, color, children }: { label: string; color?: string; children: ReactNode }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography component="dt" variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.5 }}>
        {label}
      </Typography>
      <Typography component="dd" sx={{ m: 0, fontSize: 13, fontWeight: 500, lineHeight: 1.5, overflowWrap: 'anywhere', color }}>
        {children}
      </Typography>
    </Box>
  );
}

interface RunDetailsProps {
  run: SystemRunDetail;
  versionSummary: string;
  href: string;
  /** Opens the run at its first unread comment. */
  commentsHref: string;
  /** Kept open by a click: shows the close button instead of how to keep it open. */
  kept: boolean;
  onClose: () => void;
}

export function RunDetails({ run, versionSummary, href, commentsHref, kept, onClose }: RunDetailsProps) {
  const running = run.result === 'running';
  const { label, color } = RESULT_STYLE[run.result];
  const slo = verdict(run.slo, running);
  const anomalies = verdict(run.anomalyDetection, running);
  const elapsed = running && run.startTime ? Math.round((Date.now() - new Date(run.startTime).getTime()) / 1000) : run.duration;
  const expectedEnd =
    running && run.startTime && run.plannedDuration
      ? new Date(new Date(run.startTime).getTime() + run.plannedDuration * 1000).toISOString()
      : null;

  return (
    <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 28 }}>
          <Box component="span" sx={{ px: 1, borderRadius: 0.5, bgcolor: color, color: 'common.white', fontSize: 12, fontWeight: 600, lineHeight: '20px', whiteSpace: 'nowrap' }}>
            {run.aborted ? 'Aborted' : label}
          </Box>
          <Typography variant="body2" fontWeight={600} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {run.environment} / {run.workload}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto', textAlign: 'right' }}>
            {formatDistanceToNow(new Date(run.createdAt), { addSuffix: true })}
          </Typography>
          {kept && (
            <IconButton size="small" aria-label="Close test run details" onClick={onClose} sx={{ mr: -0.75 }}>
              <Close sx={{ fontSize: 18 }} />
            </IconButton>
          )}
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1.5 }}>
          <Typography variant="caption" color="text.secondary" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {run.testRunId}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
            {versionSummary}
          </Typography>
        </Box>
      </Box>

      {(run.unreviewed || run.unreadComments > 0) && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 13, fontWeight: 500 }}>
          {run.unreviewed && (
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
              <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main' }} />
              Not reviewed: you have not opened this run
            </Box>
          )}
          {run.unreadComments > 0 && (
            <Link component={NextLink} href={commentsHref} underline="hover" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
              <ChatBubble sx={{ fontSize: 14 }} />
              {run.unreadComments} unread comment{run.unreadComments === 1 ? '' : 's'}
            </Link>
          )}
        </Box>
      )}

      {run.aborted && run.abortMessage && (
        <Typography sx={{ fontSize: 13, color: 'readable.error', overflowWrap: 'anywhere' }}>Aborted: {run.abortMessage}</Typography>
      )}
      {run.result === 'invalid' && run.reasonsNotValid.length > 0 && (
        <Typography sx={{ fontSize: 13, color: 'readable.warning', overflowWrap: 'anywhere' }}>
          Not valid: {run.reasonsNotValid.join('; ')}
        </Typography>
      )}

      <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '8px 12px' }}>
        <Property label="Version">{run.version ?? 'No version'}</Property>
        <Property label="SLOs" color={slo.color}>{slo.text}</Property>
        <Property label="Anomaly detection" color={anomalies.color}>{anomalies.text}</Property>
        <Property label="Started">{time(run.startTime)}</Property>
        <Property label={running ? 'Expected end' : 'Ended'}>{time(running ? expectedEnd : run.endTime)}</Property>
        <Property label="Duration">
          {formatDurationCompact(elapsed)}
          {run.plannedDuration ? ` of ${formatDurationCompact(run.plannedDuration)}` : ''}
        </Property>
      </Box>

      {run.annotations.length > 0 ? (
        <Box sx={{ display: 'flex', gap: 1, p: 1.25, borderRadius: 1, bgcolor: 'action.hover' }}>
          <ChatBubble sx={{ fontSize: 16, color: 'readable.warning' }} />
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 600, lineHeight: '16px', color: 'readable.warning' }}>Annotations</Typography>
            <Box component="ul" sx={{ m: 0, mt: 0.25, p: 0, listStyle: 'none' }}>
              {run.annotations.map((text, i) => (
                <Typography component="li" key={i} sx={{ fontSize: 13, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
                  {text}
                </Typography>
              ))}
            </Box>
          </Box>
        </Box>
      ) : (
        <Typography variant="caption" color="text.secondary">
          No annotations
        </Typography>
      )}

      {run.tags.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
          {[...new Set(run.tags)].map((tag) => (
            <Chip key={tag} size="small" variant="outlined" label={tag} />
          ))}
        </Box>
      )}

      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px', pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
        <Button size="small" variant="contained" component={NextLink} href={href}>
          Open test run
        </Button>
        {run.ciBuildResultsUrl && isWebUrl(run.ciBuildResultsUrl) && (
          <Link href={run.ciBuildResultsUrl} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontSize: 13, fontWeight: 500 }}>
            CI build <Launch sx={{ fontSize: 14 }} />
          </Link>
        )}
        {!kept && (
          <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
            Click the run to keep this open
          </Typography>
        )}
      </Box>
    </Box>
  );
}
