'use client';

import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, Stack, TextField, Typography } from '@mui/material';
import { Save as SaveIcon } from '@mui/icons-material';
import type { SystemUnderTest } from '@/types/test-runs';
import { fetchJiraConfigs, type JiraConfig } from '@/lib/jira';
import { updateSystemUnderTest } from '@/lib/systems';
import { usePermissions } from '@/hooks/usePermissions';

interface JiraSectionProps {
  systemUnderTest: SystemUnderTest;
  onUpdate: (system: SystemUnderTest) => void;
}

const normalize = (key: string | undefined): string => (key ?? '').trim().toUpperCase();

/** Per-system Jira project, for each connection of the system's organization. */
export default function JiraSection({ systemUnderTest, onUpdate }: JiraSectionProps) {
  const stored = useMemo(() => systemUnderTest.jira_project_keys ?? {}, [systemUnderTest.jira_project_keys]);
  const canEdit = usePermissions().can('integration:jira:update', { organizationId: systemUnderTest.organization_id ?? undefined });
  const [configs, setConfigs] = useState<JiraConfig[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [keys, setKeys] = useState<Record<string, string>>(stored);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => setKeys(stored), [stored]);

  useEffect(() => {
    let cancelled = false;
    // A test run can only use a connection of its own organization.
    fetchJiraConfigs(systemUnderTest.organization_id)
      .then((c) => { if (!cancelled) setConfigs(c); })
      .catch((err: unknown) => { if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Failed to load Jira connections'); });
    return () => { cancelled = true; };
  }, [systemUnderTest.organization_id]);

  const dirty = (configs ?? []).some((c) => normalize(keys[c.id]) !== (stored[c.id] ?? ''));

  const save = async () => {
    if (!systemUnderTest.id) return;
    setSaving(true);
    setResult(null);
    try {
      // Entries for connections not listed here are kept.
      const next: Record<string, string> = { ...stored };
      for (const c of configs ?? []) {
        const key = normalize(keys[c.id]);
        if (key) next[c.id] = key; else delete next[c.id];
      }
      const saved = await updateSystemUnderTest(systemUnderTest.id, { jira_project_keys: next });
      // The PATCH answers with the entity, not the summary the page holds: merge only this field.
      onUpdate({ ...systemUnderTest, jira_project_keys: saved.jira_project_keys ?? next });
      setResult({ ok: true, message: 'Saved' });
    } catch (err) {
      setResult({ ok: false, message: err instanceof Error ? err.message : 'Failed to save the Jira project' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Paper sx={{ p: 3 }}>
      <Typography variant="h6" gutterBottom>Jira project</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        New issues for this system start with this project, and its test runs and reports can only be added to existing
        issues in it. Everyone who can update a test run of this system can then see the titles of the issues in that project.
      </Typography>

      {loadError && <Alert severity="error">{loadError}</Alert>}
      {!loadError && configs === null && <CircularProgress size={24} />}
      {configs?.length === 0 && (
        <Alert severity="info">This system&apos;s organization has no Jira connection. Add one on the Integrations page.</Alert>
      )}

      {configs && configs.length > 0 && (
        <Stack spacing={2.5}>
          {configs.map((c) => (
            <TextField
              key={c.id}
              label={`Project key for ${c.label}`}
              value={keys[c.id] ?? ''}
              onChange={(e) => setKeys((prev) => ({ ...prev, [c.id]: e.target.value }))}
              placeholder={c.projectKey}
              helperText={canEdit ? `Empty: ${c.projectKey}, the connection's default project` : 'Only an organization administrator can change this'}
              disabled={!canEdit}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { maxLength: 255 } }}
              size="small"
              sx={{ maxWidth: 480 }}
            />
          ))}
          {result && <Alert severity={result.ok ? 'success' : 'error'} role="status">{result.message}</Alert>}
          <Box>
            <Button variant="contained" startIcon={<SaveIcon />} onClick={save} disabled={!canEdit || !dirty || saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </Box>
        </Stack>
      )}
    </Paper>
  );
}
