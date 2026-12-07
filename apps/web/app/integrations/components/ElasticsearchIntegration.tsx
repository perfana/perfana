'use client';

// Elasticsearch connection management for the Integrations page: one hook and its dialogs, ported
// from EsIntegration. An Elasticsearch connection is an Elasticsearch datasource on a Grafana
// instance Perfana already has; it holds no credentials of its own, so the form is: which Grafana,
// which datasource, and which fields carry a document's level, application, message and time.
// ponytail: plain useState form like EsIntegration; the API validates and its 400 is shown verbatim.

import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  MenuItem, TextField, Typography,
} from '@mui/material';
import {
  EsConfig, EsConnectionTest, EsDatasource, createEsConfig, deleteEsConfig, fetchEsConfigs, fetchEsDatasources,
  testEsConnection, testSavedEsConnection, updateEsConfig,
} from '@/lib/elasticsearch';
import type { GrafanaInstance } from '@/lib/grafana-instances';
import type { SnackbarState } from '../types';
import { getErrorMessage } from '@/lib/errors';

export interface EsFormState {
  label: string;
  grafanaInstanceId: string;
  datasourceUid: string;
  datasourceName: string;
  levelField: string;
  serviceField: string;
  messageField: string;
  timeField: string;
  maxConcurrentQueries: number;
}

const EMPTY: EsFormState = {
  label: '', grafanaInstanceId: '', datasourceUid: '', datasourceName: '', levelField: 'level', serviceField: 'service', messageField: 'message', timeField: '@timestamp', maxConcurrentQueries: 2,
};

function formFrom(c: EsConfig): EsFormState {
  return {
    label: c.label,
    grafanaInstanceId: c.grafanaInstanceId,
    datasourceUid: c.datasourceUid,
    datasourceName: c.datasourceName ?? '',
    levelField: c.levelField,
    serviceField: c.serviceField ?? 'service',
    messageField: c.messageField ?? 'message',
    timeField: c.timeField ?? '@timestamp',
    maxConcurrentQueries: c.maxConcurrentQueries,
  };
}

export function useEsIntegration({
  onSnackbar,
  organizationId,
}: {
  onSnackbar: (s: SnackbarState) => void;
  organizationId?: string | null;
}) {
  const [configs, setConfigs] = useState<EsConfig[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<EsConfig | null>(null);
  const [deleting, setDeleting] = useState<EsConfig | null>(null);

  const loadConfigs = useCallback(async () => {
    try {
      const all = await fetchEsConfigs();
      setConfigs(organizationId ? all.filter((c) => c.organizationId === organizationId) : all);
    } catch {
      // A deploy whose API predates Elasticsearch answers 404; that is "none", not an error to show.
      setConfigs([]);
    }
  }, [organizationId]);

  const save = async (form: EsFormState) => {
    const input = {
      label: form.label.trim(),
      datasourceUid: form.datasourceUid.trim(),
      datasourceName: form.datasourceName.trim() || null,
      levelField: form.levelField.trim() || 'level',
      serviceField: form.serviceField.trim() || 'service',
      messageField: form.messageField.trim() || 'message',
      timeField: form.timeField.trim() || '@timestamp',
      maxConcurrentQueries: form.maxConcurrentQueries,
    };
    if (editing) await updateEsConfig(editing.id, input);
    else await createEsConfig({ ...input, grafanaInstanceId: form.grafanaInstanceId });
    onSnackbar({ open: true, message: `Elasticsearch connection ${editing ? 'updated' : 'added'}`, severity: 'success' });
    setDialogOpen(false);
    setEditing(null);
    await loadConfigs();
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteEsConfig(deleting.id);
      onSnackbar({ open: true, message: 'Elasticsearch connection deleted', severity: 'success' });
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
    openEdit: (c: EsConfig) => { setEditing(c); setDialogOpen(true); },
    closeDialog: () => { setDialogOpen(false); setEditing(null); },
    save,
    openDelete: setDeleting,
    closeDelete: () => setDeleting(null),
    confirmDelete,
  };
}

export function EsFormDialog({
  open,
  editing,
  grafanaInstances,
  onClose,
  onSave,
}: {
  open: boolean;
  editing: EsConfig | null;
  /** The organization's Grafana instances; Elasticsearch is queried through one of them. */
  grafanaInstances: GrafanaInstance[];
  onClose: () => void;
  onSave: (form: EsFormState) => Promise<void>;
}) {
  const [form, setForm] = useState<EsFormState>(EMPTY);
  const [openedFor, setOpenedFor] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<EsConnectionTest | null>(null);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [datasources, setDatasources] = useState<EsDatasource[] | null>(null);
  const [datasourceError, setDatasourceError] = useState<string | null>(null);

  // Reset on every open, during render: an effect would show the previous connection for a frame.
  const key = open ? editing?.id ?? 'new' : undefined;
  if (key !== openedFor) {
    setOpenedFor(key);
    setForm(editing ? formFrom(editing) : { ...EMPTY, grafanaInstanceId: grafanaInstances.length === 1 ? grafanaInstances[0]!.id : '' });
    setError(null);
    setTest(null);
    setDatasources(null);
    setDatasourceError(null);
  }

  // The Elasticsearch datasources on the chosen Grafana. A Viewer service account can list them through
  // /api/frontend/settings; when Grafana refuses, the uid can still be typed.
  useEffect(() => {
    if (!open || !form.grafanaInstanceId) return;
    let cancelled = false;
    setDatasources(null);
    setDatasourceError(null);
    fetchEsDatasources(form.grafanaInstanceId)
      .then((list) => {
        if (cancelled) return;
        setDatasources(list);
        if (!editing && list.length > 0) {
          const pick = list.find((d) => d.isDefault) ?? list[0]!;
          setForm((f) => (f.datasourceUid ? f : {
            ...f,
            datasourceUid: pick.uid,
            datasourceName: pick.name,
            label: f.label || pick.name,
            timeField: pick.timeField || f.timeField,
          }));
        }
      })
      .catch((err) => { if (!cancelled) { setDatasources([]); setDatasourceError(getErrorMessage(err)); } });
    return () => { cancelled = true; };
  }, [open, form.grafanaInstanceId, editing]);

  const set = <K extends keyof EsFormState>(k: K, v: EsFormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const canSave = !!form.label.trim() && !!form.grafanaInstanceId && !!form.datasourceUid.trim() && busy === null;

  const runTest = async () => {
    setBusy('test');
    setTest(null);
    try {
      // The saved test checks the SAVED field settings, so it only stands in while the form still matches them.
      const levelField = form.levelField.trim() || 'level';
      const serviceField = form.serviceField.trim() || 'service';
      const messageField = form.messageField.trim() || 'message';
      const timeField = form.timeField.trim() || '@timestamp';
      const unchanged = editing && editing.datasourceUid === form.datasourceUid.trim() && editing.levelField === levelField
        && (editing.serviceField ?? 'service') === serviceField && (editing.messageField ?? 'message') === messageField
        && (editing.timeField ?? '@timestamp') === timeField;
      setTest(unchanged
        ? await testSavedEsConnection(editing.id)
        : await testEsConnection({
          grafanaInstanceId: form.grafanaInstanceId, datasourceUid: form.datasourceUid.trim(), levelField, serviceField, messageField, timeField,
        }));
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

  const listed = (datasources?.length ?? 0) > 0;

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{editing ? 'Edit Elasticsearch connection' : 'Add Elasticsearch connection'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {grafanaInstances.length === 0 && !editing ? (
          <Alert severity="info" sx={{ mt: 1 }}>
            Perfana queries Elasticsearch through Grafana. Add the Grafana instance that has your Elasticsearch datasource first.
          </Alert>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
            <TextField
              select
              label="Grafana instance"
              value={form.grafanaInstanceId}
              disabled={!!editing}
              onChange={(e) => setForm((f) => ({ ...f, grafanaInstanceId: e.target.value, datasourceUid: '', datasourceName: '' }))}
              helperText={editing ? 'Fixed once saved: panels are stored under this instance.' : 'Queries run with this instance\'s credentials. A Viewer service account is enough.'}
            >
              {(editing && !grafanaInstances.some((g) => g.id === editing.grafanaInstanceId)
                ? [{ id: editing.grafanaInstanceId, label: editing.grafanaInstanceLabel ?? editing.grafanaInstanceId }]
                : grafanaInstances
              ).map((g) => <MenuItem key={g.id} value={g.id}>{g.label}</MenuItem>)}
            </TextField>
            {form.grafanaInstanceId && datasources === null && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <CircularProgress size={14} />
                <Typography variant="caption" color="text.secondary">Looking up Elasticsearch datasources…</Typography>
              </Box>
            )}
            {listed ? (
              <TextField
                select
                label="Elasticsearch datasource"
                value={form.datasourceUid}
                onChange={(e) => {
                  const d = datasources!.find((x) => x.uid === e.target.value);
                  setForm((f) => ({ ...f, datasourceUid: e.target.value, datasourceName: d?.name ?? '', timeField: d?.timeField || f.timeField }));
                }}
              >
                {datasources!.map((d) => <MenuItem key={d.uid} value={d.uid}>{d.name}{d.isDefault ? ' (default)' : ''} · {d.uid}</MenuItem>)}
                {form.datasourceUid && !datasources!.some((d) => d.uid === form.datasourceUid) && (
                  <MenuItem value={form.datasourceUid}>{form.datasourceName || form.datasourceUid}</MenuItem>
                )}
              </TextField>
            ) : (
              <TextField
                label="Elasticsearch datasource uid"
                value={form.datasourceUid}
                onChange={(e) => set('datasourceUid', e.target.value)}
                disabled={!form.grafanaInstanceId}
                helperText={datasourceError
                  ? `Grafana did not list its datasources (${datasourceError}). Type the uid: Grafana → Connections → Data sources → Elasticsearch, the last part of the URL.`
                  : datasources?.length === 0 ? 'This Grafana lists no Elasticsearch datasource the service account may query. Type the uid if you know it.' : ' '}
              />
            )}
            <TextField label="Label" value={form.label} onChange={(e) => set('label', e.target.value)} placeholder="e.g., Elasticsearch production" />
            <Box sx={{ display: 'flex', gap: 2 }}>
              <TextField
                label="Level field"
                fullWidth
                value={form.levelField}
                onChange={(e) => set('levelField', e.target.value)}
                helperText="A keyword field holding a document's level: level, log.level…"
              />
              <TextField
                label="Application field"
                fullWidth
                value={form.serviceField}
                onChange={(e) => set('serviceField', e.target.value)}
                helperText="A keyword field naming the application: service, service.name, app…"
              />
            </Box>
            <Box sx={{ display: 'flex', gap: 2 }}>
              <TextField
                label="Message field"
                fullWidth
                value={form.messageField}
                onChange={(e) => set('messageField', e.target.value)}
                helperText="The field holding the log line"
              />
              <TextField
                label="Time field"
                fullWidth
                value={form.timeField}
                onChange={(e) => set('timeField', e.target.value)}
                helperText="Normally the datasource's own time field"
              />
            </Box>
            <Box sx={{ display: 'flex', gap: 2 }}>
              <TextField
                label="Concurrent queries"
                type="number"
                fullWidth
                value={form.maxConcurrentQueries}
                onChange={(e) => set('maxConcurrentQueries', Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                helperText="Per collection, to spare the Elasticsearch cluster"
                slotProps={{ htmlInput: { min: 1, max: 20 } }}
              />
            </Box>
            <Typography variant="caption" color="text.secondary">
              Grouping and filtering use terms aggregations, so the level and application fields must be keyword fields.
              Log patterns are found by grouping sampled error and warning lines.
            </Typography>
            {test && (
              <Alert
                severity={!test.success ? 'error' : test.levelSource === null ? 'warning' : 'success'}
                action={test.levelSource && test.levelSource.field !== (form.levelField.trim() || 'level') ? (
                  <Button
                    color="inherit"
                    size="small"
                    onClick={() => setForm((f) => ({ ...f, levelField: test.levelSource!.field }))}
                  >
                    Use it
                  </Button>
                ) : undefined}
              >
                {test.message}
              </Alert>
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={runTest} disabled={!form.grafanaInstanceId || !form.datasourceUid.trim() || busy !== null} startIcon={busy === 'test' ? <CircularProgress size={14} /> : undefined}>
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

export function EsDeleteDialog({ config, onClose, onConfirm }: { config: EsConfig | null; onClose: () => void; onConfirm: () => void }) {
  return (
    <Dialog open={!!config} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Delete Elasticsearch connection?</DialogTitle>
      <DialogContent>
        <Typography variant="body2">
          Deleting <strong>{config?.label}</strong> also removes every mapping and Elasticsearch panel that uses it.
          Log metrics, patterns and error lines already collected for past test runs are kept.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button color="error" variant="contained" onClick={onConfirm}>Delete</Button>
      </DialogActions>
    </Dialog>
  );
}

export function EsExpandedContent({ config }: { config: EsConfig }) {
  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>Connection details</Typography>
      <Typography variant="caption" color="text.secondary">Through Grafana</Typography>
      <Typography variant="body2" sx={{ wordBreak: 'break-all', mb: 1 }}>
        {config.grafanaInstanceLabel ?? config.grafanaInstanceId}{config.grafanaClientUrl ? ` (${config.grafanaClientUrl})` : ''}
      </Typography>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Chip size="small" variant="outlined" label={`Datasource: ${config.datasourceName ?? config.datasourceUid}`} />
        <Chip size="small" variant="outlined" label={`Level field: ${config.levelField}`} />
        <Chip size="small" variant="outlined" label={`Application field: ${config.serviceField ?? 'service'}`} />
        <Chip size="small" variant="outlined" label={`Message field: ${config.messageField ?? 'message'}`} />
        <Chip size="small" variant="outlined" label={`${config.maxConcurrentQueries} concurrent queries`} />
      </Box>
    </Box>
  );
}
