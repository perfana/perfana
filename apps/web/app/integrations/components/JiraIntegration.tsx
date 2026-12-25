'use client';

// Jira connection management for the Integrations page: one hook and its dialogs.
// ponytail: plain useState form like SplunkIntegration; the API validates every field and its
// 400 message is shown verbatim.

import { useCallback, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, MenuItem, Switch, TextField, Typography,
} from '@mui/material';
import {
  JIRA_MASK, JiraConfig, JiraConfigInput, JiraDeployment, createJiraConfig,
  deleteJiraConfig, fetchJiraConfigs, testJiraConnection, testSavedJiraConnection,
  updateJiraConfig,
} from '@/lib/jira';
import type { SnackbarState } from '../types';
import { getErrorMessage } from '@/lib/errors';

interface FormState {
  label: string;
  deployment: JiraDeployment;
  baseUrl: string;
  cloudId: string;
  username: string;
  apiToken: string;
  projectKey: string;
  issueType: string;
  useProxy: boolean;
}

const EMPTY: FormState = {
  label: '', deployment: 'datacenter', baseUrl: '', cloudId: '', username: '', apiToken: '', projectKey: '', issueType: 'Bug', useProxy: false,
};

function formFrom(c: JiraConfig): FormState {
  return {
    label: c.label,
    deployment: c.deployment,
    baseUrl: c.baseUrl,
    cloudId: c.cloudId ?? '',
    username: c.username ?? '',
    apiToken: c.apiToken,
    projectKey: c.projectKey,
    issueType: c.issueType,
    useProxy: c.useProxy,
  };
}

/** What goes over the wire. A masked token is sent back as the mask, which the API reads as "unchanged". */
export function toJiraInput(form: FormState, organizationId?: string | null): JiraConfigInput {
  return {
    label: form.label.trim(),
    deployment: form.deployment,
    baseUrl: form.baseUrl.trim(),
    cloudId: form.deployment === 'cloud' ? form.cloudId.trim() || null : null,
    username: form.deployment === 'cloud' ? form.username.trim() || null : null,
    apiToken: form.apiToken.trim(),
    projectKey: form.projectKey.trim().toUpperCase(),
    issueType: form.issueType.trim(),
    useProxy: form.useProxy,
    ...(organizationId ? { organizationId } : {}),
  };
}

export function useJiraIntegration({
  onSnackbar,
  organizationId,
}: {
  onSnackbar: (s: SnackbarState) => void;
  organizationId?: string | null;
}) {
  const [configs, setConfigs] = useState<JiraConfig[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<JiraConfig | null>(null);
  const [deleting, setDeleting] = useState<JiraConfig | null>(null);

  const loadConfigs = useCallback(async () => {
    try {
      setConfigs(await fetchJiraConfigs(organizationId));
    } catch {
      // An API that predates the Jira integration answers 404; that is "none", not an error.
      setConfigs([]);
    }
  }, [organizationId]);

  const save = async (form: FormState) => {
    const input = toJiraInput(form, editing ? null : organizationId);
    if (editing) await updateJiraConfig(editing.id, input);
    else await createJiraConfig(input);
    onSnackbar({ open: true, message: `Jira connection ${editing ? 'updated' : 'added'}`, severity: 'success' });
    setDialogOpen(false);
    setEditing(null);
    await loadConfigs();
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteJiraConfig(deleting.id);
      onSnackbar({ open: true, message: 'Jira connection deleted', severity: 'success' });
      await loadConfigs();
    } catch (err) {
      onSnackbar({ open: true, message: getErrorMessage(err), severity: 'error' });
    } finally {
      setDeleting(null);
    }
  };

  return {
    configs,
    loadConfigs,
    dialogOpen,
    editing,
    deleting,
    openCreate: () => { setEditing(null); setDialogOpen(true); },
    openEdit: (c: JiraConfig) => { setEditing(c); setDialogOpen(true); },
    closeDialog: () => { setDialogOpen(false); setEditing(null); },
    save,
    openDelete: setDeleting,
    closeDelete: () => setDeleting(null),
    confirmDelete,
  };
}

export function JiraFormDialog({
  open,
  editing,
  organizationId,
  proxyConfigured,
  onClose,
  onSave,
}: {
  open: boolean;
  editing: JiraConfig | null;
  organizationId?: string | null;
  proxyConfigured: boolean;
  onClose: () => void;
  onSave: (form: FormState) => Promise<void>;
}) {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [openedFor, setOpenedFor] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<{ success: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);

  // Reset on every open, during render: an effect would show the previous connection for a frame.
  const key = open ? editing?.id ?? 'new' : undefined;
  if (key !== openedFor) {
    setOpenedFor(key);
    setForm(editing ? formFrom(editing) : EMPTY);
    setError(null);
    setTest(null);
  }

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const cloud = form.deployment === 'cloud';
  // With a cloud id the requests go to Atlassian's gateway. The API refuses a stored token for either change.
  const gateway = (c: { deployment: JiraDeployment; cloudId?: string | null }) => (c.deployment === 'cloud' && c.cloudId?.trim()) || '';
  const urlChanged = !!editing && (form.baseUrl.trim() !== editing.baseUrl || gateway(form) !== gateway(editing));
  const masked = form.apiToken === JIRA_MASK;
  // Testing a masked token tests what is stored, so unsaved changes would be ignored silently.
  const untestable = !!editing && masked && JSON.stringify(toJiraInput(form)) !== JSON.stringify(toJiraInput(formFrom(editing)));
  const canSave =
    !!form.label.trim() && !!form.baseUrl.trim() && !!form.apiToken.trim() && !!form.projectKey.trim() && !!form.issueType.trim() &&
    (!cloud || !!form.username.trim() || !!form.cloudId.trim()) && !(urlChanged && masked) && busy === null;

  const runTest = async () => {
    setBusy('test');
    setTest(null);
    try {
      // A masked token cannot be sent, so the saved connection is tested as it is stored.
      if (editing && masked) setTest(await testSavedJiraConnection(editing.id));
      else {
        const { label: _label, ...input } = toJiraInput(form, organizationId);
        setTest(await testJiraConnection(input));
      }
    } catch (err) {
      setTest({ success: false, message: getErrorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    setBusy('save');
    setError(null);
    try {
      await onSave(form);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{editing ? 'Edit Jira connection' : 'Add Jira connection'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          <TextField label="Label" autoFocus value={form.label} onChange={(e) => set('label', e.target.value)} placeholder="e.g., Team Jira" />
          <TextField select label="Deployment" value={form.deployment} onChange={(e) => set('deployment', e.target.value as JiraDeployment)}>
            <MenuItem value="datacenter">Data Center / Server (self-hosted, 8.14 or later)</MenuItem>
            <MenuItem value="cloud">Cloud (atlassian.net)</MenuItem>
          </TextField>
          <TextField
            label="Jira URL"
            value={form.baseUrl}
            onChange={(e) => set('baseUrl', e.target.value)}
            placeholder={cloud ? 'https://your-site.atlassian.net' : 'https://jira.example.com'}
            helperText={cloud ? 'Your Atlassian site URL.' : 'The address you open Jira at, including any path such as /jira.'}
          />
          {cloud && (
            <>
              <TextField
                label="Atlassian account email"
                value={form.username}
                onChange={(e) => set('username', e.target.value)}
                helperText="The account the API token belongs to. Leave empty for a service account's token with scopes."
              />
              <TextField
                label="Cloud ID (only for a token with scopes)"
                value={form.cloudId}
                onChange={(e) => set('cloudId', e.target.value)}
                helperText="Open https://your-site.atlassian.net/_edge/tenant_info and copy the cloudId."
              />
            </>
          )}
          <TextField
            label={cloud ? 'API token' : 'Personal access token'}
            type="password"
            value={form.apiToken}
            onChange={(e) => set('apiToken', e.target.value)}
            // Clicking into a masked field clears it, so a half-edited mask is never sent as a token.
            onFocus={() => { if (masked) set('apiToken', ''); }}
            helperText={cloud
              ? 'Create one at id.atlassian.com → Security → API tokens. Every issue is reported by this account, so use a shared one.'
              : 'Create one in Jira: your avatar → Profile → Personal Access Tokens. Every issue is reported by this account, so use a shared one with permission to create issues in the project.'}
          />
          {urlChanged && masked && <Alert severity="info">Changing the URL or Cloud ID needs the token entered again.</Alert>}
          <Box sx={{ display: 'flex', gap: 2 }}>
            <TextField label="Default project key" fullWidth value={form.projectKey} onChange={(e) => set('projectKey', e.target.value)} placeholder="PERF" />
            <TextField
              label="Default issue type"
              fullWidth
              value={form.issueType}
              onChange={(e) => set('issueType', e.target.value)}
              helperText="As it is named in Jira"
            />
          </Box>
          <FormControlLabel
            control={<Switch checked={form.useProxy} onChange={(e) => set('useProxy', e.target.checked)} disabled={!proxyConfigured && !form.useProxy} />}
            label={proxyConfigured ? 'Connect through the organization proxy' : 'Connect through the organization proxy (no proxy configured)'}
          />
          {untestable && !urlChanged && <Alert severity="info">Save first, or enter the token again, to test these changes.</Alert>}
          {test && <Alert severity={test.success ? 'success' : 'error'}>{test.message}</Alert>}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button
          onClick={runTest}
          disabled={!form.baseUrl.trim() || !form.apiToken.trim() || !form.projectKey.trim() || !form.issueType.trim() || untestable || busy !== null}
          startIcon={busy === 'test' ? <CircularProgress size={14} /> : undefined}
        >
          Test connection
        </Button>
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={busy !== null}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={!canSave}>
          {editing ? 'Save' : 'Add'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function JiraDeleteDialog({ config, onClose, onConfirm }: { config: JiraConfig | null; onClose: () => void; onConfirm: () => void }) {
  return (
    <Dialog open={!!config} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Delete Jira connection?</DialogTitle>
      <DialogContent>
        <Typography variant="body2">
          Deleting <strong>{config?.label}</strong> stops creating issues with it. Issues already created stay in Jira and linked to their test runs, without their status.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button color="error" variant="contained" onClick={onConfirm}>Delete</Button>
      </DialogActions>
    </Dialog>
  );
}

export function JiraExpandedContent({ config }: { config: JiraConfig }) {
  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>Connection details</Typography>
      <Typography variant="caption" color="text.secondary">Jira URL</Typography>
      <Typography variant="body2" sx={{ wordBreak: 'break-all', mb: 1 }}>{config.baseUrl}</Typography>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Chip size="small" variant="outlined" label={config.deployment === 'cloud' ? 'Cloud' : 'Data Center'} />
        <Chip size="small" variant="outlined" label={`Project: ${config.projectKey}`} />
        <Chip size="small" variant="outlined" label={config.issueType} />
        {config.useProxy && <Chip size="small" variant="outlined" label="Via proxy" />}
      </Box>
    </Box>
  );
}
