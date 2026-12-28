'use client';

import { type ReactNode, useState } from 'react';
import NextLink from 'next/link';
import { Alert, Box, Button, Chip, IconButton, Link, Paper, Skeleton, Tooltip, Typography } from '@mui/material';
import { AlternateEmail, Check, CheckCircleOutlined } from '@mui/icons-material';
import { formatDistanceToNow } from 'date-fns';
import { COMMENT_CARD_LABELS, type CommentCardKey } from '@perfana/shared/constants/comment-cards';
import { markReviewed, type AttentionComment, type AttentionRun } from '@/lib/api';
import { useAttention } from '@/hooks/useAttention';
import { useOrganizationContext } from '@/lib/contexts/organization-context';

/** Rows shown before "Show more". */
const FOLDED_ROWS = 5;

const ago = (iso: string) => formatDistanceToNow(new Date(iso), { addSuffix: true });

function AttentionList<T>({ title, count, badge, items, empty, row, busy, onReviewAll }: {
  title: string;
  count: number;
  badge?: ReactNode;
  items: T[];
  empty: string;
  row: (item: T) => ReactNode;
  busy: boolean;
  onReviewAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Paper variant="outlined" component="section" aria-label={title} sx={{ minWidth: 0 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, px: 2, py: 1.5 }}>
        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>{title}</Typography>
        {count > 0 && <Chip size="small" label={count} />}
        {badge}
        {items.length > 0 && (
          <Button size="small" startIcon={<Check />} disabled={busy} onClick={onReviewAll} sx={{ ml: 'auto', flexShrink: 0 }}>
            {/* Only what is listed: never something the user could not have seen. */}
            {count > items.length ? `Mark newest ${items.length} as reviewed` : 'Mark all as reviewed'}
          </Button>
        )}
      </Box>
      {items.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ px: 2, pb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
          <CheckCircleOutlined fontSize="small" sx={{ color: 'readable.success' }} />
          {empty}
        </Typography>
      ) : (
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {(open ? items : items.slice(0, FOLDED_ROWS)).map(row)}
        </Box>
      )}
      {items.length > FOLDED_ROWS && (
        <Box sx={{ px: 1, py: 0.5, borderTop: 1, borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1 }}>
          <Button size="small" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Show less' : `Show ${items.length - FOLDED_ROWS} more`}
          </Button>
          {open && count > items.length && (
            <Typography variant="caption" color="text.secondary">The newest {items.length} of {count}</Typography>
          )}
        </Box>
      )}
    </Paper>
  );
}

function Row({ href, title, where, when, chips, children, busy, onReview }: {
  href: string;
  title: string;
  where: string;
  when: string;
  chips?: ReactNode;
  children?: ReactNode;
  busy: boolean;
  onReview: () => void;
}) {
  return (
    <Box
      component="li"
      sx={{ position: 'relative', px: 2, py: 1.25, borderTop: 1, borderColor: 'divider', '&:hover': { bgcolor: 'action.hover' } }}
    >
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1, rowGap: 0.5 }}>
        {/* The link covers the whole row. */}
        <Link
          component={NextLink}
          href={href}
          underline="hover"
          variant="body2"
          sx={{ fontWeight: 600, color: 'readable.primary', minWidth: 0, overflowWrap: 'anywhere', '&::after': { content: '""', position: 'absolute', inset: 0 } }}
        >
          {title}
        </Link>
        {chips}
        <Tooltip title="Mark as reviewed">
          {/* The span keeps the tooltip on a disabled button; the z-index lifts it above the row's link. */}
          <Box component="span" sx={{ ml: 'auto', position: 'relative', zIndex: 1 }}>
            <IconButton size="small" aria-label={`Mark as reviewed: ${title}`} disabled={busy} onClick={onReview}>
              <Check fontSize="small" />
            </IconButton>
          </Box>
        </Tooltip>
      </Box>
      {children}
      <Typography variant="caption" color="text.secondary" component="div" sx={{ display: 'flex', gap: 2, justifyContent: 'space-between' }}>
        <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{where}</Box>
        <Box component="span" sx={{ flexShrink: 0 }}>{ago(when)}</Box>
      </Typography>
    </Box>
  );
}

const causes = (run: AttentionRun) => [
  ...(run.slo === false ? ['SLO failed'] : []),
  ...(run.anomalyDetection === false ? ['Regression'] : []),
];

/** What the user has not looked at: failed runs they have not opened, and comments they have not read. Either can be marked as reviewed here. */
export function AttentionSection() {
  const { currentOrganizationId } = useOrganizationContext();
  const { data, isError, refetch } = useAttention();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const review = async (items: Parameters<typeof markReviewed>[0]) => {
    setBusy(true);
    setFailed(false);
    try {
      await markReviewed(items, currentOrganizationId || undefined);
      await refetch(); // the sidebar's badge shares this query
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const href = (item: AttentionRun | AttentionComment, extra?: Record<string, string>) =>
    `/test-runs/${encodeURIComponent(item.testRunId)}?${new URLSearchParams({
      system: item.systemName,
      environment: item.environment,
      workload: item.workload,
      ...(currentOrganizationId ? { organizationId: currentOrganizationId } : {}),
      ...extra,
    })}`;
  const where = (item: AttentionRun | AttentionComment) => `${item.systemName} · ${item.environment} · ${item.workload}`;

  return (
    <Box component="section" aria-labelledby="attention-title" sx={{ mb: 5 }}>
      <Typography id="attention-title" variant="h6" component="h2" sx={{ mb: 2 }}>Needs your attention</Typography>
      {!data && isError && (
        <Alert severity="error" action={<Button size="small" color="inherit" onClick={() => refetch()}>Retry</Button>}>
          Could not load what needs your attention
        </Alert>
      )}
      {failed && (
        <Alert severity="error" onClose={() => setFailed(false)} sx={{ mb: 2 }}>Could not mark as reviewed. Try again.</Alert>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' }, gap: 2, alignItems: 'start' }}>
        {!data && !isError && [0, 1].map((i) => <Skeleton key={i} variant="rounded" height={160} />)}
        {data && (
          <>
            <AttentionList
              title="Failed test runs to review"
              count={data.unreviewedFailures.count}
              items={data.unreviewedFailures.runs}
              empty="You have reviewed every failed test run of the last 30 days"
              busy={busy}
              onReviewAll={() => review({ testRunIds: data.unreviewedFailures.runs.map((run) => run.id) })}
              row={(run) => (
                <Row
                  busy={busy}
                  onReview={() => review({ testRunIds: [run.id] })}
                  key={`${run.systemName}/${run.environment}/${run.workload}/${run.testRunId}`}
                  href={href(run)}
                  title={run.testRunId}
                  where={where(run)}
                  when={run.createdAt}
                  chips={causes(run).map((cause) => <Chip key={cause} size="small" variant="outlined" color="error" label={cause} />)}
                />
              )}
            />
            <AttentionList
              title="Unread comments"
              count={data.unreadComments.count}
              badge={data.unreadComments.mentions > 0 && (
                <Chip
                  size="small"
                  color="primary"
                  icon={<AlternateEmail />}
                  label={`${data.unreadComments.mentions} mention${data.unreadComments.mentions === 1 ? 's' : ''} you`}
                />
              )}
              items={data.unreadComments.comments}
              empty="You have read every comment of the last 30 days"
              busy={busy}
              onReviewAll={() => review({ commentIds: data.unreadComments.comments.map((c) => c.id) })}
              row={(c) => (
                <Row
                  busy={busy}
                  onReview={() => review({ commentIds: [c.id] })}
                  key={c.id}
                  href={href(c, { card: c.card, comment: c.id })}
                  title={`${c.authorName} on ${COMMENT_CARD_LABELS[c.card as CommentCardKey] ?? c.card}`}
                  where={`${c.testRunId} · ${where(c)}`}
                  when={c.createdAt}
                  chips={
                    <>
                      {c.authorKind === 'agent' && <Chip size="small" variant="outlined" label="AI" />}
                      {c.mentionsMe && <Chip size="small" color="primary" icon={<AlternateEmail />} label="Mentions you" />}
                    </>
                  }
                >
                  <Typography
                    variant="body2"
                    sx={{ my: 0.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}
                  >
                    {c.body}
                  </Typography>
                </Row>
              )}
            />
          </>
        )}
      </Box>
    </Box>
  );
}
