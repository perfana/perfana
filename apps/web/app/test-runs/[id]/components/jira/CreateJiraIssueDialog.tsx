'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, FormGroup, FormHelperText, Link, MenuItem, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import {
  createJiraIssue, draftJiraIssue, fetchJiraRunConfigs, fetchJiraCreateMeta, linkJiraIssue, safeJiraHref, searchJiraIssues,
  type FoundJiraIssue,
  type JiraConfig, type JiraCreateMeta, type JiraIssueSection, type LinkedJiraIssue,
} from '@/lib/jira';
import { isCompletedStatus, listReports } from '@/lib/api/reports';
import { getErrorMessage } from '@/lib/errors';
import { MarkdownField } from '@/components/reports/report-generation/MarkdownField';
import { JIRA_SYNTAX } from './JiraMarkup';

const SECTIONS: Array<{ key: JiraIssueSection; label: string }> = [
  { key: 'slos', label: 'Failed SLOs' },
  { key: 'regressions', label: 'Regressions' },
  { key: 'errors', label: 'Errors' },
  { key: 'comments', label: 'Comments' },
];

/**
 * Creates a Jira issue from a test run, or adds the run to an existing one as a comment. The API writes the first version of the text; what is in
 * the fields when the user confirms is what goes to Jira.
 */
export function CreateJiraIssueDialog({
  runId,
  story,
  report,
  startWithExisting = false,
  existing,
  onClose,
  onCreated,
}: {
  runId: string;
  story?: { id: string; title: string };
  /** The report to start with; the user can still pick another, or the run's key data. */
  report?: { id: string; name: string };
  startWithExisting?: boolean;
  existing: LinkedJiraIssue[];
  onClose: () => void;
  onCreated: (issue: LinkedJiraIssue) => void;
}) {
  /** Whether the run goes to an existing issue, as a comment, instead of into a new one. */
  const [toExisting, setToExisting] = useState(startWithExisting);
  /** What is typed in the issue field; `query` follows it, but not the text a chosen issue puts there. */
  const [issueText, setIssueText] = useState('');
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<FoundJiraIssue[]>([]);
  const [found, setFound] = useState<FoundJiraIssue | null>(null);
  const [findError, setFindError] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [configs, setConfigs] = useState<JiraConfig[] | null>(null);
  const [configId, setConfigId] = useState('');
  const [projectKey, setProjectKey] = useState('');
  const [meta, setMeta] = useState<JiraCreateMeta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string | string[]>>({});
  // An investigation already tells which comments matter, so the rest start left out.
  const [include, setInclude] = useState<JiraIssueSection[]>(story || startWithExisting ? ['slos', 'regressions', 'errors'] : ['slos', 'regressions', 'errors', 'comments']);
  const [reports, setReports] = useState<Array<{ id: string; name: string }>>(report ? [report] : []);
  // '' means the run's own key data.
  /** Why there is no report to choose. */
  const [reportsNote, setReportsNote] = useState<string | null>(null);
  const [reportId, setReportId] = useState(report?.id ?? '');
  const [draftOf, setDraftOf] = useState<string | null>(null);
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
  const sourceKey = (existingIssue: boolean, fromReport: string) => `${existingIssue}:${fromReport}`;

  const loadDraft = async (sections: JiraIssueSection[], fromReport: string, asComment = toExisting) => {
    const seq = ++draftSeq.current;
    setDrafting(true);
    setStale(false);
    setError(null);
    try {
      const draft = await draftJiraIssue(runId, sections, { ...(fromReport ? { reportId: fromReport } : { storyId: story?.id }), ...(asComment ? { asComment } : {}) });
      if (seq !== draftSeq.current) return;
      setSummary(draft.summary);
      setDescription(draft.description);
      setEdited(false);
      setDraftOf(sourceKey(asComment, fromReport));
    } catch (err) {
      if (seq !== draftSeq.current) return;
      setError(getErrorMessage(err));
      setStale(true);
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

  useEffect(() => {
    if (!toExisting || !configId) return undefined;
    let live = true;
    setFinding(true);
    setFindError(null);
    const timer = setTimeout(() => {
      searchJiraIssues(runId, configId, query)
        .then((list) => { if (live) setOptions(list); })
        .catch((err) => { if (live) { setOptions([]); setFindError(getErrorMessage(err)); } })
        .finally(() => { if (live) setFinding(false); });
    }, query ? 300 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [runId, toExisting, configId, query]);

  const pickConfig = (config: JiraConfig) => {
    setFound(null);
    setIssueText('');
    setQuery('');
    setOptions([]);
    setConfigId(config.id);
    setProjectKey(config.projectKey);
    void loadMeta(config.id, config.projectKey);
  };

  useEffect(() => {
    let live = true;
    fetchJiraRunConfigs(runId)
      .then((list) => {
        if (!live) return;
        setConfigs(list);
        if (!list[0]) return;
        pickConfig(list[0]);
        void loadDraft(include, reportId);
      })
      .catch((err) => { if (live) { setConfigs([]); setError(getErrorMessage(err)); } });
    if (!story) {
      // Without the list the run's key data is still there to use.
      listReports(runId, { limit: 50 })
        .then(({ items }) => {
          if (!live) return;
          const ready = items.filter((r) => isCompletedStatus(r.status)).map(({ id, name }) => ({ id, name }));
          if (ready.length === 0) setReportsNote('This test run has no finished report. Generate one on the Reporting tab to use it here.');
          setReports(report && !ready.some((r) => r.id === report.id) ? [report, ...ready] : ready);
        })
        .catch(() => { if (live) setReportsNote('The reports of this test run could not be loaded.'); });
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening; the dialog unmounts on close
  }, []);

  const toggle = (key: JiraIssueSection) => {
    const next = include.includes(key) ? include.filter((k) => k !== key) : [...include, key];
    setInclude(next);
    if (edited) setStale(true); // never overwrite what the user typed
    else void loadDraft(next, reportId);
  };

  const pickReport = (id: string) => {
    setReportId(id);
    if (!edited) void loadDraft(include, id);
  };

  const pickTarget = (existingIssue: boolean) => {
    setToExisting(existingIssue);
    setError(null);
    if (!edited) void loadDraft(include, reportId, existingIssue);
  };

  const unsupported = meta?.fields.filter((f) => f.kind === 'unsupported') ?? [];
  const missing = meta?.fields.some((f) => f.kind !== 'unsupported' && !(fields[f.key]?.length)) ?? true;
  const projectChanged = !!meta && projectKey.trim().toUpperCase() !== meta.projectKey;
  const linkedAlready = !!found && existingAtOpen.some((i) => i.key === found.key);
  const targetReady = toExisting
    ? !!found && (!linkedAlready || !!reportId) && !!description.trim()
    : !!meta?.issueTypeId && !projectChanged && !missing && unsupported.length === 0 && !!summary.trim();
  // The text of one source with the attachments of another would not belong together.
  const wrongSource = !drafting && draftOf !== sourceKey(toExisting, reportId);
  const canSend = targetReady && !drafting && !busy && !wrongSource;

  const textLabel = toExisting ? 'Comment' : 'Description';
  const draftingText = drafting ? (reportId ? 'Preparing the report and its charts…' : 'Collecting the data of this run…') : null;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const from = { ...(story ? { storyId: story.id } : {}), ...(reportId ? { reportId } : {}) };
      const issue = toExisting
        ? await linkJiraIssue(runId, { configId, issue: found!.key, comment: description, ...from })
        : await createJiraIssue(runId, { configId, projectKey: meta!.projectKey, issueTypeId: meta!.issueTypeId!, summary: summary.trim(), description, ...from, fields });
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
      <DialogTitle id="jira-issue-title">{toExisting ? 'Add to existing Jira issue' : 'Create Jira issue'}{story ? ` from "${story.title}"` : ''}</DialogTitle>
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
            {toExisting ? `Added this test run to ${created.key}.` : `Created ${created.key}.`}{' '}
            {safeJiraHref(created.url) && <Link href={safeJiraHref(created.url)} target="_blank" rel="noopener noreferrer">Open it in Jira</Link>}
          </Alert>
        )}
        {created?.warning && <Alert severity="warning" sx={{ mt: 2 }}>{created.warning}</Alert>}
        {configs && configs.length > 0 && !created && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
            <ToggleButtonGroup
              exclusive size="small" color="primary" value={toExisting} disabled={busy} aria-label="Where the test run goes"
              onChange={(_, v: boolean | null) => { if (v !== null) pickTarget(v); }}
            >
              <ToggleButton value={false}>New issue</ToggleButton>
              <ToggleButton value={true}>Existing issue</ToggleButton>
            </ToggleButtonGroup>
            {!story && (
              <TextField
                select label={toExisting ? 'Comment from' : 'Description from'} value={reportId} disabled={busy}
                onChange={(e) => pickReport(e.target.value)}
                slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                helperText={reportId
                  ? 'The whole report, with its charts. The PDF is attached when there is one.'
                  : reportsNote ?? 'Or choose a report of this test run'}
              >
                <MenuItem value="">Key data of this test run</MenuItem>
                {reports.map((r) => <MenuItem key={r.id} value={r.id}>Report: {r.name}</MenuItem>)}
              </TextField>
            )}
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
              {toExisting && (
                <Autocomplete
                  sx={{ flex: '2 1 320px !important' }}
                  options={options}
                  value={found}
                  inputValue={issueText}
                  loading={finding}
                  loadingText="Searching Jira…"
                  noOptionsText={findError ?? 'No issues found'}
                  disabled={busy}
                  openOnFocus
                  autoHighlight
                  // Jira did the filtering.
                  filterOptions={(list) => list}
                  getOptionLabel={(o) => `${o.key}: ${o.summary}`}
                  isOptionEqualToValue={(a, b) => a.key === b.key}
                  onChange={(_, issue) => setFound(issue)}
                  onInputChange={(_, text, reason) => {
                    if (reason === 'selectOption') setIssueText(text);
                    if (reason !== 'input' && reason !== 'clear') return;
                    // Whatever was chosen no longer is what the field says.
                    setFound(null);
                    setIssueText(text);
                    setQuery(text.trim());
                  }}
                  renderOption={({ key: _key, ...props }, o) => (
                    <li key={o.key} {...props}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2">{o.key}: {o.summary}</Typography>
                        {o.status && <Typography variant="caption" color="text.secondary">{o.status.name}</Typography>}
                      </Box>
                    </li>
                  )}
                  renderInput={(params) => (
                    <TextField
                      {...params} label="Issue" required autoFocus placeholder="Search by key or title, or paste an address"
                      error={!!findError}
                      helperText={findError ?? `Issues in project ${configs.find((c) => c.id === configId)?.projectKey}`}
                    />
                  )}
                />
              )}
              {!toExisting && <TextField
                label="Project key" value={projectKey} disabled={busy}
                onChange={(e) => setProjectKey(e.target.value)}
                onBlur={reloadProject}
                onKeyDown={(e) => { if (e.key === 'Enter') reloadProject(); }}
              />}
              {!toExisting && <TextField
                select label="Issue type" value={meta?.issueTypeId ?? ''} disabled={busy || !meta}
                onChange={(e) => void loadMeta(configId, meta!.projectKey, e.target.value)}
                helperText={!meta && !metaError ? 'Loading from Jira…' : undefined}
              >
                {(meta?.issueTypes ?? []).map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
              </TextField>}
            </Box>
            {toExisting && found && (
              <Alert severity={linkedAlready && !reportId ? 'warning' : 'success'} role="status">
                {found.key}: {found.summary}{found.status && ` (${found.status.name})`}
                {linkedAlready && (reportId ? '. This test run is linked to it already; the report is added as another comment.' : '. This test run is already linked to it. You can still add a report.')}
              </Alert>
            )}
            {!toExisting && <>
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
            </>}
            {!reportId && <Box>
              <Typography variant="subtitle2" id="jira-include">Include</Typography>
              <FormGroup row aria-labelledby="jira-include">
                {SECTIONS.map((s) => (
                  <FormControlLabel key={s.key} label={s.key === 'slos' && toExisting ? 'SLO results' : s.label} control={<Checkbox size="small" checked={include.includes(s.key)} onChange={() => toggle(s.key)} disabled={busy} />} />
                ))}
              </FormGroup>
            </Box>}
            {(stale || wrongSource) && (
              <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => void loadDraft(include, reportId)}>Rebuild</Button>}>
                {edited ? 'Your edits are kept. Rebuild the text to apply the new selection; that replaces your edits.' : 'The text does not match your selection yet. Rebuild it.'}{wrongSource && ' You need to do this before you can continue.'}
              </Alert>
            )}
            {!toExisting && <TextField
              label="Summary" value={summary} disabled={busy || drafting} required
              onChange={(e) => { setSummary(e.target.value); setEdited(true); }}
              slotProps={{ htmlInput: { maxLength: 255 } }}
            />}
            <Box>
              <MarkdownField
                label={textLabel} value={description} syntax={JIRA_SYNTAX} rows={16} disabled={busy || drafting}
                onChange={(text) => { setDescription(text); setEdited(true); }}
              />
              <FormHelperText sx={{ mx: 1.75 }}>{draftingText ?? 'Jira text formatting. Preview shows how Jira is expected to display it. Your name is added at the end.'}</FormHelperText>
            </Box>
            <Typography variant="body2" color="text.secondary">
              Everyone who can see the Jira project can read this. Check comments and error details for sensitive data first.
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{created ? 'Close' : 'Cancel'}</Button>
        {!created && (configs?.length ?? 0) > 0 && (
          <Button variant="contained" onClick={send} disabled={!canSend} startIcon={busy ? <CircularProgress size={14} color="inherit" /> : undefined}>
            {toExisting ? 'Add to issue' : 'Create issue'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
