'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, Button, MenuItem, TextField, Typography } from '@mui/material';
import { Save } from '@mui/icons-material';
import { authenticatedFetch } from '@/lib/api';

/** Organization settings for the in-app AI agent (organization admins; the API answers 403 otherwise). */

type Provider = 'anthropic' | 'openai' | 'google' | 'openai-compatible' | 'claude-code';

interface AgentSettings {
  provider: Provider | null;
  model: string | null;
  baseUrl: string | null;
  hasApiKey: boolean;
  effective: { available: true; provider: string; model: string; source: string } | { available: false; reason: string };
}

const PROVIDERS: Array<{ value: Provider | ''; label: string; keyLabel?: string; model?: string }> = [
  { value: '', label: 'Deployment default' },
  { value: 'claude-code', label: 'Claude subscription (Claude Code)', keyLabel: 'OAuth token from `claude setup-token`', model: 'sonnet, opus or a model id' },
  { value: 'anthropic', label: 'Anthropic API', keyLabel: 'API key', model: 'claude-sonnet-5-5' },
  { value: 'openai', label: 'OpenAI API', keyLabel: 'API key', model: 'model id' },
  { value: 'google', label: 'Google Gemini API', keyLabel: 'API key', model: 'model id' },
  { value: 'openai-compatible', label: 'OpenAI-compatible (Ollama, LM Studio, vLLM)', keyLabel: 'API key (optional)', model: 'model id, e.g. llama3.1' },
];

const SOURCE_LABEL: Record<string, string> = {
  organization: 'this organization',
  deployment: 'the deployment (AGENT_* variables)',
  detected: 'a detected Claude login or ANTHROPIC_API_KEY on the server',
};

export function AgentSettingsSection({ organizationId }: { organizationId: string }) {
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [provider, setProvider] = useState<Provider | ''>('');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);

  const apply = (s: AgentSettings) => {
    setSettings(s);
    setProvider(s.provider ?? '');
    setModel(s.model ?? '');
    setBaseUrl(s.baseUrl ?? '');
    setApiKey('');
  };

  useEffect(() => {
    authenticatedFetch(`/agent/settings?organizationId=${encodeURIComponent(organizationId)}`)
      .then(async (r) => {
        if (r.ok) apply(await r.json());
        else setLoadError(r.status === 403 ? 'Only an organization admin can see the AI agent settings.' : `Could not load the AI agent settings (${r.status}).`);
      })
      .catch(() => setLoadError('Could not load the AI agent settings.'));
  }, [organizationId]);

  if (loadError) return <Alert severity="info">{loadError}</Alert>;
  if (!settings) return null;

  const meta = PROVIDERS.find((p) => p.value === provider)!;

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const body: Record<string, unknown> = { provider: provider || null, model: model || null, baseUrl: baseUrl || null };
      if (apiKey) body.apiKey = apiKey; // absent keeps the stored key
      const r = await authenticatedFetch(`/agent/settings?organizationId=${encodeURIComponent(organizationId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(Array.isArray(data.message) ? data.message.join(', ') : data.message);
      apply(data);
      setMessage({ severity: 'success', text: 'AI agent settings saved' });
    } catch (err) {
      setMessage({ severity: 'error', text: err instanceof Error ? err.message : 'Saving failed' });
    } finally {
      setSaving(false);
    }
  };

  const clearKey = async () => {
    setSaving(true);
    try {
      const r = await authenticatedFetch(`/agent/settings?organizationId=${encodeURIComponent(organizationId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: provider || null, model: model || null, baseUrl: baseUrl || null, apiKey: null }),
      });
      if (r.ok) apply(await r.json());
      else setMessage({ severity: 'error', text: `Removing the key failed (${r.status})` });
    } catch {
      setMessage({ severity: 'error', text: 'Removing the key failed' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 600 }}>
      <Typography variant="body2" color="text.secondary">
        The model behind Ask Perfana for this organization. Keys are stored encrypted and never shown again.
      </Typography>
      {settings.effective.available ? (
        <Alert severity="success" variant="outlined">
          Chats use <strong>{settings.effective.provider}/{settings.effective.model}</strong>, from {SOURCE_LABEL[settings.effective.source] ?? settings.effective.source}.
        </Alert>
      ) : (
        <Alert severity="warning" variant="outlined">{settings.effective.reason}</Alert>
      )}
      {message && <Alert severity={message.severity} onClose={() => setMessage(null)}>{message.text}</Alert>}
      <TextField select label="Provider" value={provider} onChange={(e) => setProvider(e.target.value as Provider | '')} fullWidth
        slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}>
        {PROVIDERS.map((p) => (
          <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>
        ))}
      </TextField>
      {provider && (
        <>
          <TextField label="Model" value={model} onChange={(e) => setModel(e.target.value)} placeholder={meta.model} fullWidth
            helperText={provider === 'openai-compatible' ? 'Pick a model with native tool calling, or the agent cannot use the Perfana tools.' : undefined} />
          {provider === 'openai-compatible' && (
            <TextField label="Base URL" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://ollama:11434/v1" fullWidth
              helperText="A private or internal address must be listed in AGENT_MODEL_ALLOWED_HOSTS on the API." />
          )}
          <TextField label={meta.keyLabel} type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" fullWidth
            placeholder={settings.hasApiKey ? 'Stored; leave empty to keep it' : ''} />
        </>
      )}
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button variant="contained" startIcon={<Save />} onClick={save} disabled={saving} sx={{ textTransform: 'none' }}>
          {saving ? 'Saving...' : 'Save AI agent settings'}
        </Button>
        {settings.hasApiKey && (
          <Button variant="text" color="error" onClick={clearKey} disabled={saving} sx={{ textTransform: 'none' }}>
            Remove stored key
          </Button>
        )}
      </Box>
    </Box>
  );
}
