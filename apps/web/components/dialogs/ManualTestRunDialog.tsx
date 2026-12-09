'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  TextField,
  Typography,
} from '@mui/material';
import { Close } from '@mui/icons-material';
import { authenticatedFetch } from '@/lib/api';

/** Mirrors ManualTestRunDto: one week at most. */
const MAX_MINUTES = 7 * 24 * 60;

interface ManualTestRunDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called after the run is created; the caller refreshes its list. */
  onCreated: () => void;
  organizationId: string | null | undefined;
  /** The list's current filters, so the dialog starts on the combination being looked at. */
  initial: { system: string; environment: string; workload: string };
}

interface Options {
  systems: string[];
  environments: string[];
  workloads: string[];
}

const EMPTY_OPTIONS: Options = { systems: [], environments: [], workloads: [] };

/** Class-validator messages arrive as an array; anything else is a plain string. */
function errorText(body: unknown): string {
  const message = (body as { message?: unknown } | null)?.message;
  if (Array.isArray(message)) return message.join('; ');
  if (typeof message === 'string') return message;
  return 'Failed to create the test run';
}

export function ManualTestRunDialog({ open, onClose, onCreated, organizationId, initial }: ManualTestRunDialogProps) {
  const [system, setSystem] = useState('');
  const [environment, setEnvironment] = useState('');
  const [workload, setWorkload] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [minutes, setMinutes] = useState('60');
  // Local date-times from the browser's inputs; empty means the run starts now.
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [version, setVersion] = useState('');
  const [options, setOptions] = useState<Options>(EMPTY_OPTIONS);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Start from the list's filters each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setSystem(initial.system);
    setEnvironment(initial.environment);
    setWorkload(initial.workload);
    setTags([]);
    setMinutes('60');
    setStartAt('');
    setEndAt('');
    setVersion('');
    setError(null);
    // `initial` is read once per opening; re-running on its identity would reset typed input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Cascading options, as on the list page: each dropdown lists the values that exist together
  // with the other two selections. A typed value that exists nowhere yet is still accepted (freeSolo).
  useEffect(() => {
    if (!open) return;
    let stale = false;
    const params = new URLSearchParams();
    if (organizationId) params.set('organizationId', organizationId);
    if (system) params.set('system', system);
    if (environment) params.set('environment', environment);
    if (workload) params.set('workload', workload);
    const query = params.toString();
    authenticatedFetch(`/test-runs/filter-options${query ? `?${query}` : ''}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (stale || !data) return;
        setOptions({
          systems: data.systems ?? [],
          environments: data.environments ?? [],
          workloads: data.workloads ?? [],
        });
      })
      .catch(() => {
        // Options are a convenience; the typed value is still submitted.
      });
    return () => {
      stale = true;
    };
  }, [open, organizationId, system, environment, workload]);

  const minutesValue = Number(minutes);
  const minutesValid = Number.isInteger(minutesValue) && minutesValue >= 1 && minutesValue <= MAX_MINUTES;
  const hasWindow = startAt !== '' || endAt !== '';
  // A window needs both ends and an end after the start; the API checks the rest.
  const windowValid = startAt !== '' && endAt !== '' && new Date(endAt).getTime() > new Date(startAt).getTime();
  const valid =
    system.trim() !== '' &&
    environment.trim() !== '' &&
    workload.trim() !== '' &&
    tags.length > 0 &&
    (hasWindow ? windowValid : minutesValid);

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    // With a window the API takes the duration from it, so the minutes field is not sent.
    const timing = hasWindow
      ? { startTime: new Date(startAt).toISOString(), endTime: new Date(endAt).toISOString() }
      : { plannedDuration: minutesValue * 60 };
    try {
      const res = await authenticatedFetch('/test-runs/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemUnderTest: system.trim(),
          testEnvironment: environment.trim(),
          workload: workload.trim(),
          tags,
          ...timing,
          version: version.trim() || undefined,
          organizationId: organizationId || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(errorText(body));
      }
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create the test run');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        New Test Run
        <IconButton onClick={onClose} disabled={submitting} size="small">
          <Close />
        </IconButton>
      </DialogTitle>

      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          For a test started without perfana-cli. The run starts now unless you give a start and end. Auto-config applies dashboards
          and SLOs for its tags within about two minutes, and the run is analysed once it goes quiet.
        </DialogContentText>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        <Box display="flex" flexDirection="column" gap={2}>
          <Autocomplete
            freeSolo
            options={options.systems}
            value={system}
            onInputChange={(_, val) => setSystem(val)}
            disabled={submitting}
            renderInput={(params) => (
              <TextField {...params} label="System Under Test" required size="small" />
            )}
          />

          <Autocomplete
            freeSolo
            options={options.environments}
            value={environment}
            onInputChange={(_, val) => setEnvironment(val)}
            disabled={submitting}
            renderInput={(params) => (
              <TextField {...params} label="Test Environment" required size="small" />
            )}
          />

          <Autocomplete
            freeSolo
            options={options.workloads}
            value={workload}
            onInputChange={(_, val) => setWorkload(val)}
            disabled={submitting}
            renderInput={(params) => (
              <TextField {...params} label="Workload" required size="small" />
            )}
          />

          <Autocomplete
            multiple
            freeSolo
            options={[]}
            value={tags}
            onChange={(_, val) => setTags(val.map((v) => v.trim()).filter(Boolean))}
            disabled={submitting}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Tags"
                required={tags.length === 0}
                size="small"
                helperText="Choose the profiles auto-config applies. At least one is required."
              />
            )}
          />

          <TextField
            label="Start time"
            type="datetime-local"
            size="small"
            value={startAt}
            onChange={(e) => setStartAt(e.target.value)}
            disabled={submitting}
            slotProps={{ inputLabel: { shrink: true } }}
            helperText="Optional. Give both times to record a test that already ran."
          />

          <TextField
            label="End time"
            type="datetime-local"
            size="small"
            value={endAt}
            onChange={(e) => setEndAt(e.target.value)}
            disabled={submitting}
            slotProps={{ inputLabel: { shrink: true } }}
          />

          <TextField
            label="Planned duration (minutes)"
            type="number"
            size="small"
            required={!hasWindow}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            disabled={submitting || hasWindow}
            slotProps={{ htmlInput: { min: 1, max: MAX_MINUTES } }}
            helperText={hasWindow ? 'Taken from the start and end times' : undefined}
          />

          <TextField
            label="Application version"
            size="small"
            value={version}
            onChange={(e) => setVersion(e.target.value)}
            disabled={submitting}
            helperText="Optional"
          />
        </Box>

        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
          Systems, environments and workloads that do not exist yet are created.
        </Typography>
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button variant="contained" onClick={handleSubmit} disabled={!valid || submitting}>
          {submitting ? 'Creating…' : 'Create test run'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
