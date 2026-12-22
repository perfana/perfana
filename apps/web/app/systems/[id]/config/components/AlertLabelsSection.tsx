'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { Save as SaveIcon } from '@mui/icons-material';
import { DEFAULT_ALERT_LABELS } from '@perfana/shared/types';
import type { SystemUnderTest } from '@/types/test-runs';
import { updateSystemUnderTest } from '@/lib/systems';

interface AlertLabelsSectionProps {
  systemUnderTest: SystemUnderTest;
  onUpdate: (system: SystemUnderTest) => void;
}

const parse = (value: string): string[] => [...new Set(value.split(/[\s,]+/).filter(Boolean))];
const format = (labels?: string[] | null): string => (labels ?? []).join(', ');

/**
 * Alert labels, beside the defaults, that may name the system under test and test environment of
 * this system's runs, or of what they monitor through `additionalSutMonitoring`.
 */
export default function AlertLabelsSection({ systemUnderTest, onUpdate }: AlertLabelsSectionProps) {
  const storedSystem = format(systemUnderTest.alert_system_labels);
  const storedEnvironment = format(systemUnderTest.alert_environment_labels);
  const [system, setSystem] = useState(storedSystem);
  const [environment, setEnvironment] = useState(storedEnvironment);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => setSystem(storedSystem), [storedSystem]);
  useEffect(() => setEnvironment(storedEnvironment), [storedEnvironment]);

  const dirty = format(parse(system)) !== storedSystem || format(parse(environment)) !== storedEnvironment;

  const save = async () => {
    if (!systemUnderTest.id) return;
    setSaving(true);
    setResult(null);
    try {
      const labels = { alert_system_labels: parse(system), alert_environment_labels: parse(environment) };
      await updateSystemUnderTest(systemUnderTest.id, labels);
      // The PATCH answers with the entity, not the summary the page holds: merge only these fields.
      onUpdate({ ...systemUnderTest, ...labels });
      setResult({ ok: true, message: 'Saved' });
    } catch (err) {
      setResult({ ok: false, message: err instanceof Error ? err.message : 'Failed to save alert labels' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Paper sx={{ p: 3 }}>
      <Typography variant="h6" gutterBottom>Alert labels</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        Grafana and Alertmanager alerts are added to a running test when their labels name its system under test and
        test environment, or those of an <code>additionalSutMonitoring</code> entry. Enter the other labels that may
        hold these values, separated by commas. The values must match exactly.
      </Typography>
      <Stack spacing={2.5}>
        <TextField
          label="Labels for system under test"
          value={system}
          onChange={(e) => setSystem(e.target.value)}
          placeholder="job, app"
          helperText={`Always used: ${DEFAULT_ALERT_LABELS.system.join(', ')}`}
          size="small"
          fullWidth
        />
        <TextField
          label="Labels for test environment"
          value={environment}
          onChange={(e) => setEnvironment(e.target.value)}
          placeholder="namespace"
          helperText={`Always used: ${DEFAULT_ALERT_LABELS.environment.join(', ')}`}
          size="small"
          fullWidth
        />
        {result && <Alert severity={result.ok ? 'success' : 'error'} role="status">{result.message}</Alert>}
        <Box>
          <Button variant="contained" startIcon={<SaveIcon />} onClick={save} disabled={!dirty || saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </Box>
      </Stack>
    </Paper>
  );
}
