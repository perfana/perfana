'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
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
  systemUnderTest: SystemUnderTest & {
    environments?: Array<{ environment: string; workloads: string[] }>;
  };
}

const ACTIONS = { omit: 'Omit tag', abort: 'Abort run' } as const;
const SOURCES = { grafana: 'Grafana', alertmanager: 'Alertmanager' } as const;

const EMPTY_FORM = {
  filterType: 'omit' as AlertTagFilter['filterType'],
  alertSource: 'alertmanager' as AlertTagFilter['alertSource'],
  scope: 'system' as 'system' | 'all',
  testEnvironment: '',
  workload: '',
  tagKey: '',
  tagValue: '',
};

const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/**
 * The omit and abort filters that act on this system's alerts: its own, and those of its organization
 * that name no system. The second kind is listed on every system, so its scope is spelled out.
 */
export default function AlertFiltersSection({ systemUnderTest }: AlertFiltersSectionProps) {
  const { id: systemId, name, organization_id: organizationId, environments = [] } = systemUnderTest;
  const [filters, setFilters] = useState<AlertTagFilter[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<typeof EMPTY_FORM | null>(null);
  const [toDelete, setToDelete] = useState<AlertTagFilter | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await fetchAlertTagFilters();
      setFilters(all.filter((f) =>
        f.systemUnderTestId ? f.systemUnderTestId === systemId : f.organizationId === organizationId));
      setLoadError(null);
    } catch (err) {
      setLoadError(messageOf(err, 'Failed to load alert filters'));
    }
  }, [systemId, organizationId]);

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
      filterType: form.filterType,
      alertSource: form.alertSource,
      tagKey: form.tagKey.trim(),
      tagValue: form.tagValue.trim() || undefined,
      systemUnderTestId: forSystem ? systemId : undefined,
      organizationId: organizationId ?? undefined,
      testEnvironment: (forSystem && form.testEnvironment) || undefined,
      workload: (forSystem && form.workload) || undefined,
    }), 'Failed to create the filter');
  };

  const change = (patch: Partial<typeof EMPTY_FORM>) => setForm((f) => f && { ...f, ...patch });
  const workloads = environments.find((e) => e.environment === form?.testEnvironment)?.workloads ?? [];

  return (
    <Paper sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, mb: 2 }}>
        <Box>
          <Typography variant="h6" gutterBottom>Alert filters</Typography>
          <Typography variant="body2" color="text.secondary">
            Remove a tag from this system&apos;s alerts before they are saved as events, or abort its running tests when
            an alert carries a tag. Filters for all systems in the organization are listed here too.
          </Typography>
        </Box>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={() => setForm(EMPTY_FORM)}
          sx={{ flexShrink: 0 }}
        >
          Add filter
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
        <Typography variant="body2" color="text.secondary">No alert filters act on this system.</Typography>
      )}
      {filters && filters.length > 0 && (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Action</TableCell>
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
                  <TableCell>
                    <Chip
                      label={ACTIONS[filter.filterType]}
                      size="small"
                      variant="outlined"
                      color={filter.filterType === 'abort' ? 'error' : 'default'}
                    />
                  </TableCell>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{filter.tagKey}</TableCell>
                  <TableCell sx={{ fontFamily: filter.tagValue ? 'monospace' : undefined }}>
                    {filter.tagValue || 'Any'}
                  </TableCell>
                  <TableCell>{SOURCES[filter.alertSource]}</TableCell>
                  <TableCell>{filter.systemUnderTestId ? 'This system' : 'All systems'}</TableCell>
                  <TableCell>{filter.testEnvironment || 'All'}</TableCell>
                  <TableCell>{filter.workload || 'All'}</TableCell>
                  <TableCell align="right">
                    <Tooltip title="Delete filter">
                      <IconButton
                        size="small"
                        color="error"
                        onClick={() => setToDelete(filter)}
                        aria-label={`Delete filter for ${filter.tagKey}`}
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
          <DialogTitle>Add alert filter</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                select
                id="alert-filter-action"
                label="Action"
                value={form.filterType}
                onChange={(e) => change({ filterType: e.target.value as AlertTagFilter['filterType'] })}
                helperText={form.filterType === 'omit'
                  ? 'Removes the tag from the alert. The alert still shows on the run.'
                  : 'Aborts the running tests the alert belongs to.'}
                size="small"
              >
                {Object.entries(ACTIONS).map(([value, label]) => (
                  <MenuItem key={value} value={value}>{label}</MenuItem>
                ))}
              </TextField>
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
                placeholder="severity"
                size="small"
              />
              <TextField
                label="Tag value"
                value={form.tagValue}
                onChange={(e) => change({ tagValue: e.target.value })}
                placeholder="critical"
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
          onConfirm={() => run(() => deleteAlertTagFilter(toDelete.id), 'Failed to delete the filter')}
          title="Delete alert filter"
          message={toDelete.systemUnderTestId
            ? 'Delete this alert filter?'
            : `Delete this alert filter? It applies to all systems in the organization, not only to ${name}.`}
          itemName={`${ACTIONS[toDelete.filterType]}: ${toDelete.tagKey}${toDelete.tagValue ? `=${toDelete.tagValue}` : ''}`}
          loading={busy}
          error={actionError}
        />
      )}
    </Paper>
  );
}
