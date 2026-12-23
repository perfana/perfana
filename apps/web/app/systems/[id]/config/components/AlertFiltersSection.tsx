'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Add as AddIcon, Delete as DeleteIcon } from '@mui/icons-material';
import type { SystemUnderTest } from '@/types/test-runs';
import {
  AlertTagFilter,
  createAlertTagFilter,
  deleteAlertTagFilter,
  fetchAlertTagFilters,
} from '@/lib/alert-tag-filters';
import DeleteConfirmationDialog from './DeleteConfirmationDialog';

interface AlertFiltersSectionProps {
  filterType: AlertTagFilter['filterType'];
  systemUnderTest: SystemUnderTest & {
    environments?: Array<{ environment: string; workloads: string[] }>;
  };
}

/** Both kinds are stored as alert tag filters, but do unrelated things: each has its own section. */
const TEXT = {
  omit: {
    title: 'Omit tags from alerts',
    description: "Removes a tag from this system's alerts before they are saved as events. The alerts still show on the run.",
    rule: 'omit rule',
    empty: 'No tags are omitted.',
    tagKeyPlaceholder: 'pod',
    tagValuePlaceholder: '',
  },
  abort: {
    title: 'Abort test runs on alerts',
    description: "Aborts this system's running tests when an alert with a certain tag fires.",
    rule: 'abort rule',
    empty: 'No alerts abort the test runs of this system.',
    tagKeyPlaceholder: 'severity',
    tagValuePlaceholder: 'critical',
  },
} as const;
const SOURCES = { grafana: 'Grafana', alertmanager: 'Alertmanager' } as const;

const EMPTY_FORM = {
  alertSource: 'alertmanager' as AlertTagFilter['alertSource'],
  scope: 'system' as 'system' | 'all',
  testEnvironment: '',
  workload: '',
  tagKey: '',
  tagValue: '',
};

const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/**
 * The omit or the abort rules that act on this system's alerts: its own, and those of its organization
 * that name no system. The second kind is listed on every system, so its scope is spelled out.
 */
export default function AlertFiltersSection({ filterType, systemUnderTest }: AlertFiltersSectionProps) {
  const { id: systemId, name, organization_id: organizationId, environments = [] } = systemUnderTest;
  const text = TEXT[filterType];
  const [filters, setFilters] = useState<AlertTagFilter[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<typeof EMPTY_FORM | null>(null);
  const [toDelete, setToDelete] = useState<AlertTagFilter | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await fetchAlertTagFilters();
      setFilters(all.filter((f) => f.filterType === filterType
        && (f.systemUnderTestId ? f.systemUnderTestId === systemId : f.organizationId === organizationId)));
      setLoadError(null);
    } catch (err) {
      setLoadError(messageOf(err, `Failed to load the ${text.rule}s`));
    }
  }, [filterType, systemId, organizationId, text.rule]);

  useEffect(() => { load(); }, [load]);

  const close = () => {
    setForm(null);
    setToDelete(null);
    setActionError(null);
  };

  const run = async (action: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    setActionError(null);
    try {
      await action();
      close();
      await load();
    } catch (err) {
      setActionError(messageOf(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const create = () => {
    if (!form) return;
    const forSystem = form.scope === 'system';
    run(() => createAlertTagFilter({
      filterType,
      alertSource: form.alertSource,
      tagKey: form.tagKey.trim(),
      tagValue: form.tagValue.trim() || undefined,
      systemUnderTestId: forSystem ? systemId : undefined,
      organizationId: organizationId ?? undefined,
      testEnvironment: (forSystem && form.testEnvironment) || undefined,
      workload: (forSystem && form.workload) || undefined,
    }), `Failed to add the ${text.rule}`);
  };

  const change = (patch: Partial<typeof EMPTY_FORM>) => setForm((f) => f && { ...f, ...patch });
  const workloads = environments.find((e) => e.environment === form?.testEnvironment)?.workloads ?? [];

  return (
    <Paper sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, mb: 2 }}>
        <Box>
          <Typography variant="h6" gutterBottom>{text.title}</Typography>
          <Typography variant="body2" color="text.secondary">
            {text.description} Rules for all systems in the organization are listed here too.
          </Typography>
        </Box>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={() => setForm(EMPTY_FORM)}
          sx={{ flexShrink: 0 }}
        >
          Add {text.rule}
        </Button>
      </Box>

      {loadError && (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={load}>Retry</Button>}>
          {loadError}
        </Alert>
      )}
      {!filters && !loadError && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress size={28} /></Box>
      )}
      {filters?.length === 0 && (
        <Typography variant="body2" color="text.secondary">{text.empty}</Typography>
      )}
      {filters && filters.length > 0 && (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Tag key</TableCell>
                <TableCell>Tag value</TableCell>
                <TableCell>Alert source</TableCell>
                <TableCell>Applies to</TableCell>
                <TableCell>Environment</TableCell>
                <TableCell>Workload</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {filters.map((filter) => (
                <TableRow key={filter.id} hover>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{filter.tagKey}</TableCell>
                  <TableCell sx={{ fontFamily: filter.tagValue ? 'monospace' : undefined }}>
                    {filter.tagValue || 'Any'}
                  </TableCell>
                  <TableCell>{SOURCES[filter.alertSource]}</TableCell>
                  <TableCell>{filter.systemUnderTestId ? 'This system' : 'All systems'}</TableCell>
                  <TableCell>{filter.testEnvironment || 'All'}</TableCell>
                  <TableCell>{filter.workload || 'All'}</TableCell>
                  <TableCell align="right">
                    <Tooltip title={`Delete ${text.rule}`}>
                      <IconButton
                        size="small"
                        color="error"
                        onClick={() => setToDelete(filter)}
                        aria-label={`Delete ${text.rule} for ${filter.tagKey}`}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {form && (
        <Dialog open onClose={busy ? undefined : close} maxWidth="sm" fullWidth>
          <DialogTitle>Add {text.rule}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                select
                id="alert-filter-source"
                label="Alert source"
                value={form.alertSource}
                onChange={(e) => change({ alertSource: e.target.value as AlertTagFilter['alertSource'] })}
                helperText="Alerts from Grafana's unified alerting arrive as Alertmanager. Grafana is for its legacy alerts."
                size="small"
              >
                {Object.entries(SOURCES).map(([value, label]) => (
                  <MenuItem key={value} value={value}>{label}</MenuItem>
                ))}
              </TextField>
              <TextField
                required
                label="Tag key"
                value={form.tagKey}
                onChange={(e) => change({ tagKey: e.target.value })}
                placeholder={text.tagKeyPlaceholder}
                size="small"
              />
              <TextField
                label="Tag value"
                value={form.tagValue}
                onChange={(e) => change({ tagValue: e.target.value })}
                placeholder={text.tagValuePlaceholder}
                helperText="Leave empty to match any value"
                size="small"
              />
              <TextField
                select
                id="alert-filter-scope"
                label="Applies to"
                value={form.scope}
                onChange={(e) => change({
                  scope: e.target.value as typeof EMPTY_FORM.scope, testEnvironment: '', workload: '',
                })}
                size="small"
              >
                <MenuItem value="system">{name}</MenuItem>
                <MenuItem value="all">All systems in the organization</MenuItem>
              </TextField>
              {form.scope === 'system' && (
                <>
                  <TextField
                    select
                    id="alert-filter-environment"
                    label="Environment"
                    value={form.testEnvironment}
                    onChange={(e) => change({ testEnvironment: e.target.value, workload: '' })}
                    size="small"
                    slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                  >
                    <MenuItem value="">All environments</MenuItem>
                    {environments.map((e) => (
                      <MenuItem key={e.environment} value={e.environment}>{e.environment}</MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    select
                    id="alert-filter-workload"
                    label="Workload"
                    value={form.workload}
                    onChange={(e) => change({ workload: e.target.value })}
                    disabled={!form.testEnvironment}
                    helperText={form.testEnvironment ? undefined : 'Select an environment first'}
                    size="small"
                    slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                  >
                    <MenuItem value="">All workloads</MenuItem>
                    {workloads.map((w) => <MenuItem key={w} value={w}>{w}</MenuItem>)}
                  </TextField>
                </>
              )}
              {actionError && <Alert severity="error">{actionError}</Alert>}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={close} disabled={busy}>Cancel</Button>
            <Button variant="contained" onClick={create} disabled={busy || !form.tagKey.trim()}>
              {busy ? 'Adding…' : 'Add'}
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {toDelete && (
        <DeleteConfirmationDialog
          open
          onClose={close}
          onConfirm={() => run(() => deleteAlertTagFilter(toDelete.id), `Failed to delete the ${text.rule}`)}
          title={`Delete ${text.rule}`}
          message={toDelete.systemUnderTestId
            ? `Delete this ${text.rule}?`
            : `Delete this ${text.rule}? It applies to all systems in the organization, not only to ${name}.`}
          itemName={`${toDelete.tagKey}${toDelete.tagValue ? `=${toDelete.tagValue}` : ''}`}
          loading={busy}
          error={actionError}
        />
      )}
    </Paper>
  );
}
