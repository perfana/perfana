'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, FormGroup, Link, MenuItem, TextField, Typography,
} from '@mui/material';
import {
  createJiraIssue, draftJiraIssue, fetchJiraConfigs, fetchJiraCreateMeta, safeJiraHref,
  type JiraConfig, type JiraCreateMeta, type JiraIssueSection, type LinkedJiraIssue,
} from '@/lib/jira';
import { getErrorMessage } from '@/lib/errors';

const SECTIONS: Array<{ key: JiraIssueSection; label: string }> = [
  { key: 'slos', label: 'Failed SLOs' },
  { key: 'regressions', label: 'Regressions' },
  { key: 'errors', label: 'Errors' },
  { key: 'comments', label: 'Comments' },
];

/**
 * Creates a Jira issue from a test run. The API writes the first version of the text; what is in
 * the fields when the user presses Create is what goes to Jira.
 */
export function CreateJiraIssueDialog({
  runId,
  organizationId,
  story,
  existing,
  onClose,
  onCreated,
}: {
  runId: string;
  organizationId?: string;
  story?: { id: string; title: string };
  existing: LinkedJiraIssue[];
  onClose: () => void;
  onCreated: (issue: LinkedJiraIssue) => void;
}) {
  const [configs, setConfigs] = useState<JiraConfig[] | null>(null);
  const [configId, setConfigId] = useState('');
  const [projectKey, setProjectKey] = useState('');
  const [meta, setMeta] = useState<JiraCreateMeta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string | string[]>>({});
  // An investigation already tells which comments matter, so the rest start left out.
  const [include, setInclude] = useState<JiraIssueSection[]>(story ? ['slos', 'regressions', 'errors'] : ['slos', 'regressions', 'errors', 'comments']);
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [drafting, setDrafting] = useState(true);
  const [edited, setEdited] = useState(false);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<LinkedJiraIssue | null>(null);
  const [existingAtOpen] = useState(existing);
  const draftSeq = useRef(0);
  const metaSeq = useRef(0);

  const loadDraft = async (sections: JiraIssueSection[]) => {
    const seq = ++draftSeq.current;
    setDrafting(true);
    setStale(false);
    try {
      const draft = await draftJiraIssue(runId, sections, story?.id);
      if (seq !== draftSeq.current) return;
      setSummary(draft.summary);
      setDescription(draft.description);
      setEdited(false);
    } catch (err) {
      if (seq === draftSeq.current) setError(getErrorMessage(err));
    } finally {
      if (seq === draftSeq.current) setDrafting(false);
    }
  };

  const loadMeta = async (config: string, project: string, issueTypeId?: string) => {
    const seq = ++metaSeq.current;
    setMeta(null);
    setMetaError(null);
    setFields({});
    try {
      const m = await fetchJiraCreateMeta(config, project, issueTypeId);
      if (seq === metaSeq.current) setMeta(m);
    } catch (err) {
      if (seq === metaSeq.current) setMetaError(getErrorMessage(err));
    }
  };

  const pickConfig = (config: JiraConfig) => {
    setConfigId(config.id);
    setProjectKey(config.projectKey);
    void loadMeta(config.id, config.projectKey);
  };

  useEffect(() => {
    let live = true;
    fetchJiraConfigs(organizationId)
      .then((list) => {
        if (!live) return;
        setConfigs(list);
        if (!list[0]) return;
        pickConfig(list[0]);
        void loadDraft(include);
      })
      .catch((err) => { if (live) { setConfigs([]); setError(getErrorMessage(err)); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening; the dialog unmounts on close
  }, []);

  const toggle = (key: JiraIssueSection) => {
    const next = include.includes(key) ? include.filter((k) => k !== key) : [...include, key];
    setInclude(next);
    if (edited) setStale(true); // never overwrite what the user typed
    else void loadDraft(next);
  };

  const unsupported = meta?.fields.filter((f) => f.kind === 'unsupported') ?? [];
  const missing = meta?.fields.some((f) => f.kind !== 'unsupported' && !(fields[f.key]?.length)) ?? true;
  const projectChanged = !!meta && projectKey.trim().toUpperCase() !== meta.projectKey;
  const canCreate = !!meta?.issueTypeId && !projectChanged && !missing && unsupported.length === 0 && !!summary.trim() && !drafting && !busy;

  const create = async () => {
    if (!meta?.issueTypeId) return;
    setBusy(true);
    setError(null);
    try {
      const issue = await createJiraIssue(runId, {
        configId, projectKey: meta.projectKey, issueTypeId: meta.issueTypeId, summary: summary.trim(), description,
        ...(story ? { storyId: story.id } : {}), fields,
      });
      setCreated(issue);
      onCreated(issue);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reloadProject = () => {
    if (projectChanged || metaError) void loadMeta(configId, projectKey.trim().toUpperCase());
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="jira-issue-title">
      <DialogTitle id="jira-issue-title">{story ? `Create Jira issue from "${story.title}"` : 'Create Jira issue'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {configs === null && <Box sx={{ py: 3, textAlign: 'center' }}><CircularProgress size={24} aria-label="Loading" /></Box>}
        {configs?.length === 0 && !error && (
          <Alert severity="info">
            No Jira connection is set up. An organization admin can add one under <Link href="/integrations">Integrations</Link>.
          </Alert>
        )}
        {created && (
          <Alert severity="success">
            Created {created.key}.{' '}
            {safeJiraHref(created.url) && <Link href={safeJiraHref(created.url)} target="_blank" rel="noopener noreferrer">Open it in Jira</Link>}
          </Alert>
        )}
        {configs && configs.length > 0 && !created && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
            {existingAtOpen.length > 0 && (
              <Alert severity="info">
                This test run already has {existingAtOpen.map((i, n) => (
                  <React.Fragment key={i.id}>{n > 0 && ', '}<Link href={safeJiraHref(i.url)} target="_blank" rel="noopener noreferrer">{i.key}</Link></React.Fragment>
                ))}.
              </Alert>
            )}
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', '& > *': { flex: '1 1 180px' } }}>
              <TextField
                select label="Connection" value={configId} disabled={busy}
                onChange={(e) => { const c = configs.find((x) => x.id === e.target.value); if (c) pickConfig(c); }}
              >
                {configs.map((c) => <MenuItem key={c.id} value={c.id}>{c.label}</MenuItem>)}
              </TextField>
              <TextField
                label="Project key" value={projectKey} disabled={busy}
                onChange={(e) => setProjectKey(e.target.value)}
                onBlur={reloadProject}
                onKeyDown={(e) => { if (e.key === 'Enter') reloadProject(); }}
              />
              <TextField
                select label="Issue type" value={meta?.issueTypeId ?? ''} disabled={busy || !meta}
                onChange={(e) => void loadMeta(configId, meta!.projectKey, e.target.value)}
                helperText={!meta && !metaError ? 'Loading from Jira…' : undefined}
              >
                {(meta?.issueTypes ?? []).map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
              </TextField>
            </Box>
            {metaError && <Alert severity="error">{metaError}</Alert>}
            {meta && meta.issueTypes.length === 0 && <Alert severity="error">The Jira account may not create issues in {meta.projectKey}.</Alert>}
            {unsupported.length > 0 && (
              <Alert severity="error">
                Jira requires {unsupported.map((f) => `"${f.name}"`).join(', ')} for this issue type, which Perfana cannot fill in.
                Pick another issue type, or make the field optional in Jira.
              </Alert>
            )}
            {meta?.fields.filter((f) => f.kind !== 'unsupported').map((f) => {
              const multi = f.kind === 'multiselect';
              return (
                <TextField
                  key={f.key}
                  required
                  label={f.name}
                  disabled={busy}
                  select={!!f.options}
                  type={f.kind === 'number' ? 'number' : f.kind === 'date' ? 'date' : 'text'}
                  slotProps={{ ...(multi ? { select: { multiple: true } } : {}), ...(f.kind === 'date' ? { inputLabel: { shrink: true } } : {}) }}
                  value={fields[f.key] ?? (multi ? [] : '')}
                  onChange={(e) => setFields((v) => ({ ...v, [f.key]: e.target.value as string | string[] }))}
                  helperText="Required by this Jira project"
                >
                  {f.options?.map((o) => <MenuItem key={o.id} value={o.id}>{o.label}</MenuItem>)}
                </TextField>
              );
            })}
            <Box>
              <Typography variant="subtitle2" id="jira-include">Include</Typography>
              <FormGroup row aria-labelledby="jira-include">
                {SECTIONS.map((s) => (
                  <FormControlLabel key={s.key} label={s.label} control={<Checkbox size="small" checked={include.includes(s.key)} onChange={() => toggle(s.key)} disabled={busy} />} />
                ))}
              </FormGroup>
            </Box>
            {stale && (
              <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => void loadDraft(include)}>Rebuild</Button>}>
                Your edits are kept. Rebuild the text to apply the new selection; that replaces your edits.
              </Alert>
            )}
            <TextField
              label="Summary" value={summary} disabled={busy || drafting} required
              onChange={(e) => { setSummary(e.target.value); setEdited(true); }}
              slotProps={{ htmlInput: { maxLength: 255 } }}
            />
            <TextField
              label="Description" value={description} disabled={busy || drafting} multiline minRows={10} maxRows={20}
              onChange={(e) => { setDescription(e.target.value); setEdited(true); }}
              helperText={drafting ? 'Collecting the data of this run…' : 'Jira text formatting. Your name is added at the end.'}
              slotProps={{ input: { sx: { fontFamily: 'monospace', fontSize: 13 } } }}
            />
            <Typography variant="body2" color="text.secondary">
              Everyone who can see the Jira project can read this. Check comments and error details for sensitive data first.
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{created ? 'Close' : 'Cancel'}</Button>
        {!created && (configs?.length ?? 0) > 0 && (
          <Button variant="contained" onClick={create} disabled={!canCreate} startIcon={busy ? <CircularProgress size={14} color="inherit" /> : undefined}>
            Create issue
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
