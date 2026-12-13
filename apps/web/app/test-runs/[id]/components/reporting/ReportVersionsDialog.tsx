'use client';

/**
 * Every version of one report: who made each, when, and what changed from the version before it.
 * A version is a regenerate from the builder on the report; its diff is the configuration change,
 * not a diff of the rendered HTML. Styling is left out of the view on purpose.
 */

import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import {
  compareReportVersions,
  getReportStatusColor,
  getReportStatusLabel,
  listReportVersions,
  type ReportFieldChange,
  type ReportVersion,
  type ReportVersionDiff,
} from '@/lib/api/reports';
import { fieldDiffLines } from '@/lib/text-line-diff';

/**
 * One changed field, as git diff prints it: its path, then the changed lines with a little context.
 * Colours come from the theme in both modes: `readable.*` text flips shade with the mode, and the
 * added and removed tints are translucent over whatever surface the dialog sits on.
 */
function FieldDiff({ change }: { change: ReportFieldChange }) {
  const lines = fieldDiffLines(change.from, change.to);
  return (
    <Box
      component="pre"
      sx={{
        m: 0,
        mt: 0.5,
        p: 1,
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        bgcolor: 'action.hover',
        color: 'readable.primary',
        fontFamily: 'monospace',
        fontSize: 12,
        lineHeight: 1.5,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        overflowX: 'auto',
      }}
    >
      <Box component="span" sx={{ display: 'block', color: 'readable.secondary', fontWeight: 600 }}>{change.path}</Box>
      {lines.map((line, i) => {
        if (line.kind === 'gap') {
          return (
            <Box key={i} component="span" sx={{ display: 'block', color: 'readable.secondary' }}>@@ unchanged lines skipped @@</Box>
          );
        }
        if (line.kind === 'same') {
          return (
            <Box key={i} component="span" sx={{ display: 'block', color: 'readable.secondary' }}>{` ${line.text}`}</Box>
          );
        }
        const added = line.kind === 'add';
        return (
          <Box
            key={i}
            component="span"
            sx={(theme) => ({
              display: 'block',
              color: added ? 'readable.success' : 'readable.error',
              bgcolor: alpha(added ? theme.palette.success.main : theme.palette.error.main, 0.16),
            })}
          >
            {`${added ? '+' : '-'}${line.text}`}
          </Box>
        );
      })}
    </Box>
  );
}

function DiffView({ diff }: { diff: ReportVersionDiff }) {
  const nothing = !diff.language && diff.sections.length === 0;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {diff.language && (
        <FieldDiff change={{ path: 'language', from: diff.language.from, to: diff.language.to }} />
      )}
      {diff.sections.map((s, i) => (
        <Box key={`${s.type}-${s.title ?? ''}-${i}`}>
          <Typography variant="body2">
            <Chip size="small" label={s.change} sx={{ mr: 1 }} />
            {s.title ?? s.type} <Typography component="span" variant="caption" color="text.secondary">({s.type})</Typography>
          </Typography>
          {s.fields.map((field) => <FieldDiff key={field.path} change={field} />)}
        </Box>
      ))}
      {nothing && (
        <Typography variant="body2" color="text.secondary">
          No change to the sections or language. {diff.unchanged} section{diff.unchanged === 1 ? '' : 's'} unchanged.
        </Typography>
      )}
    </Box>
  );
}

interface ReportVersionsDialogProps {
  open: boolean;
  onClose: () => void;
  reportId: string;
  reportName: string;
}

export function ReportVersionsDialog({ open, onClose, reportId, reportName }: ReportVersionsDialogProps) {
  const [versions, setVersions] = useState<ReportVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Version id -> its diff from the version before it, or the reason there is none.
  const [diffs, setDiffs] = useState<Record<string, ReportVersionDiff | string>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setVersions(null);
    setError(null);
    setDiffs({});
    setOpenId(null);
    listReportVersions(reportId)
      .then((list) => { if (!cancelled) setVersions(list); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load versions'); });
    return () => { cancelled = true; };
  }, [open, reportId]);

  const showChanges = async (version: ReportVersion, previous: ReportVersion) => {
    if (openId === version.id) {
      setOpenId(null);
      return;
    }
    setOpenId(version.id);
    if (diffs[version.id]) return;
    setLoadingId(version.id);
    try {
      const diff = await compareReportVersions(version.id, previous.id);
      setDiffs((d) => ({ ...d, [version.id]: diff }));
    } catch (err) {
      setDiffs((d) => ({ ...d, [version.id]: err instanceof Error ? err.message : 'Failed to compare versions' }));
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Versions of {reportName}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {!versions && !error && <CircularProgress size={24} />}
        {versions && (
          <Box role="list" sx={{ display: 'flex', flexDirection: 'column' }}>
            {versions.map((v, i) => {
              const previous = i > 0 ? versions[i - 1] : null;
              const diff = diffs[v.id];
              return (
                <Box key={v.id} role="listitem" sx={{ borderBottom: 1, borderColor: 'divider', py: 1 }}>
                  <Box sx={{ display: 'grid', gridTemplateColumns: '5rem 1fr 1fr auto auto', alignItems: 'center', gap: 1.5 }}>
                    <Typography variant="body2" fontWeight={600}>v{v.version_number}</Typography>
                    <Typography variant="body2">{new Date(v.created_at).toLocaleString()}</Typography>
                    <Typography variant="body2" noWrap title={v.generated_by}>{v.generated_by}</Typography>
                    <Chip size="small" label={getReportStatusLabel(v.status)} color={getReportStatusColor(v.status)} />
                    {previous ? (
                      <Button size="small" onClick={() => showChanges(v, previous)} aria-expanded={openId === v.id}>
                        {openId === v.id ? 'Hide changes' : `Changes from v${previous.version_number}`}
                      </Button>
                    ) : (
                      <Typography variant="caption" color="text.secondary">First version</Typography>
                    )}
                  </Box>
                  {openId === v.id && (
                    <Box sx={{ mt: 1, px: 1.5, py: 1, bgcolor: 'action.hover', borderRadius: 1 }}>
                      {loadingId === v.id && <CircularProgress size={20} />}
                      {typeof diff === 'string' && <Alert severity="info">{diff}</Alert>}
                      {diff && typeof diff !== 'string' && <DiffView diff={diff} />}
                    </Box>
                  )}
                </Box>
              );
            })}
          </Box>
        )}
      </DialogContent>
    </Dialog>
  );
}
