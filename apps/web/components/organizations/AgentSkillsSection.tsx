'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Add, Delete, Edit } from '@mui/icons-material';
import { authenticatedFetch } from '@/lib/api';

/**
 * The skills behind Ask Perfana for one organization: its version of the built-in skill, and extra
 * skills the agent loads when their description fits (organization admins; the API answers 403 otherwise).
 */

interface CustomSkill {
  id: string;
  name: string;
  description: string;
  content: string;
  enabled: boolean;
}

interface AgentSkills {
  builtin: { name: string; content: string; defaultContent: string; customized: boolean; defaultChanged: boolean };
  skills: CustomSkill[];
}

/** Mirrors the API's limits (agent-skills.controller.ts and agent-skills.service.ts). */
const MAX_CONTENT = 40_000;
const MAX_SKILLS = 20;

const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

async function request(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown): Promise<void> {
  const r = await authenticatedFetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (r.ok) return;
  const data = await r.json().catch(() => null);
  const message = Array.isArray(data?.message) ? data.message.join(', ') : data?.message;
  throw new Error(message || `The request failed (${r.status})`);
}

/** What the editor has open: the built-in skill, a stored one, or a new one. */
type Editing = { kind: 'builtin' } | { kind: 'custom'; skill: CustomSkill } | { kind: 'new' };

export function AgentSkillsSection({ organizationId }: { organizationId: string }) {
  const [data, setData] = useState<AgentSkills | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<CustomSkill | null>(null);
  const [busy, setBusy] = useState(false);
  const org = `organizationId=${encodeURIComponent(organizationId)}`;

  const load = useCallback(async () => {
    try {
      const r = await authenticatedFetch(`/agent/skills?${org}`);
      if (r.ok) setData(await r.json());
      else if (r.status === 403) setForbidden(true);
      else setError(`Could not load the skills (${r.status}).`);
    } catch {
      setError('Could not load the skills.');
    }
  }, [org]);

  useEffect(() => {
    void load();
  }, [load]);

  // The model settings above already say that only an organization admin can see this.
  if (forbidden) return null;

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(messageOf(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 800, mt: 4 }}>
      <Box>
        <Typography variant="subtitle1" fontWeight={600}>
          Skills
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Instructions that Ask Perfana follows in this organization. Edit how it analyses a run, or add a skill for something your
          team does its own way. A skill cannot give the agent more access than the person who is chatting has.
        </Typography>
      </Box>
      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {data && (
        <>
          {data.builtin.defaultChanged && (
            <Alert severity="info" variant="outlined">
              Perfana&apos;s own version of the {data.builtin.name} skill has changed since you saved yours. Yours is still used. Open it
              to load the new version, or save it again to keep yours and hide this message.
            </Alert>
          )}
          <Stack component="ul" sx={{ m: 0, p: 0, listStyle: 'none', border: 1, borderColor: 'divider', borderRadius: 1 }}>
            <SkillRow
              name={data.builtin.name}
              description="Built in. Used in every chat."
              chip={data.builtin.customized ? 'Edited' : 'Default'}
              onEdit={() => setEditing({ kind: 'builtin' })}
            />
            {data.skills.map((s) => (
              <SkillRow
                key={s.id}
                name={s.name}
                description={s.description}
                onEdit={() => setEditing({ kind: 'custom', skill: s })}
                onDelete={() => setDeleting(s)}
                enabled={s.enabled}
                disabled={busy}
                onToggle={(enabled) => run(() => request(`/agent/skills/${s.id}`, 'PUT', { enabled }), 'Changing the skill failed')}
              />
            ))}
          </Stack>
          <Box>
            <Button
              variant="outlined"
              startIcon={<Add />}
              onClick={() => setEditing({ kind: 'new' })}
              disabled={data.skills.length >= MAX_SKILLS}
              sx={{ textTransform: 'none' }}
            >
              Add skill
            </Button>
            {data.skills.length >= MAX_SKILLS && (
              <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                An organization can have at most {MAX_SKILLS} skills.
              </Typography>
            )}
          </Box>
        </>
      )}
      {data && editing && (
        <SkillDialog
          editing={editing}
          builtin={data.builtin}
          onClose={() => setEditing(null)}
          onSave={async (values) => {
            if (editing.kind === 'builtin') await request(`/agent/skills/builtin?${org}`, 'PUT', { content: values.content });
            else if (editing.kind === 'custom') await request(`/agent/skills/${editing.skill.id}`, 'PUT', values);
            else await request(`/agent/skills?${org}`, 'POST', values);
            setEditing(null);
            await load();
          }}
        />
      )}
      <Dialog open={!!deleting} onClose={() => setDeleting(null)}>
        <DialogTitle>Delete skill?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Delete &ldquo;{deleting?.name}&rdquo;? Ask Perfana stops using it. To keep the text, switch the skill off instead.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              const { id } = deleting!;
              setDeleting(null);
              void run(() => request(`/agent/skills/${id}`, 'DELETE'), 'Deleting the skill failed');
            }}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

interface SkillRowProps {
  name: string;
  description: string;
  chip?: string;
  enabled?: boolean;
  disabled?: boolean;
  onEdit: () => void;
  onDelete?: () => void;
  onToggle?: (enabled: boolean) => void;
}

function SkillRow({ name, description, chip, enabled = true, disabled, onEdit, onDelete, onToggle }: SkillRowProps) {
  return (
    <Stack
      component="li"
      direction="row"
      alignItems="center"
      gap={1}
      sx={{ px: 2, py: 1, '&:not(:last-of-type)': { borderBottom: 1, borderColor: 'divider' } }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" alignItems="center" gap={1}>
          <Typography variant="body2" fontWeight={600} color={enabled ? 'text.primary' : 'text.secondary'} sx={{ overflowWrap: 'anywhere' }}>
            {name}
          </Typography>
          {chip && <Chip size="small" variant="outlined" label={chip} />}
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
          {description}
        </Typography>
      </Box>
      {onToggle && (
        <Tooltip title={enabled ? 'Used in chats. Click to switch it off.' : 'Not used. Click to switch it on.'}>
          <Switch
            size="small"
            checked={enabled}
            disabled={disabled}
            onChange={(e) => onToggle(e.target.checked)}
            slotProps={{ input: { 'aria-label': `Use ${name}` } }}
          />
        </Tooltip>
      )}
      <IconButton size="small" onClick={onEdit} aria-label={`Edit ${name}`}>
        <Edit fontSize="small" />
      </IconButton>
      {onDelete && (
        <IconButton size="small" onClick={onDelete} disabled={disabled} aria-label={`Delete ${name}`}>
          <Delete fontSize="small" />
        </IconButton>
      )}
    </Stack>
  );
}

interface SkillDialogProps {
  editing: Editing;
  builtin: AgentSkills['builtin'];
  onClose: () => void;
  onSave: (values: { name: string; description: string; content: string }) => Promise<void>;
}

function SkillDialog({ editing, builtin, onClose, onSave }: SkillDialogProps) {
  const isBuiltin = editing.kind === 'builtin';
  const [initial] = useState(() =>
    editing.kind === 'custom'
      ? { name: editing.skill.name, description: editing.skill.description, content: editing.skill.content }
      : { name: '', description: '', content: isBuiltin ? builtin.content : '' },
  );
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [content, setContent] = useState(initial.content);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = name !== initial.name || description !== initial.description || content !== initial.content;
  const complete = !!content.trim() && (isBuiltin || (!!name.trim() && !!description.trim()));
  // Saving an unchanged version again is how an admin keeps it after Perfana's own has changed.
  const canSave = complete && content.length <= MAX_CONTENT && (dirty || (isBuiltin && builtin.defaultChanged));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), description: description.trim(), content });
    } catch (err) {
      setError(messageOf(err, 'Saving failed'));
      setSaving(false);
    }
  };

  const title = isBuiltin ? `Edit ${builtin.name}` : editing.kind === 'new' ? 'Add skill' : 'Edit skill';
  return (
    // With unsaved text only Cancel closes it: a click beside the dialog would lose the text.
    <Dialog open onClose={() => !dirty && !saving && onClose()} fullWidth maxWidth="md" aria-labelledby="agent-skill-title">
      <DialogTitle id="agent-skill-title">{title}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {isBuiltin ? (
          <Typography variant="body2" color="text.secondary">
            These instructions replace Perfana&apos;s own in every chat of this organization, so later improvements to Perfana&apos;s
            version do not reach yours. To add to them instead, add a separate skill.
          </Typography>
        ) : (
          <>
            <TextField
              label="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              fullWidth
              margin="dense"
              inputProps={{ maxLength: 80 }}
              placeholder="Checkout runs"
            />
            <TextField
              label="When to use it"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
              fullWidth
              multiline
              inputProps={{ maxLength: 500 }}
              placeholder="When the run tests the checkout, or the user asks about payments"
              helperText="Ask Perfana reads this to decide whether the skill fits the question."
            />
          </>
        )}
        <TextField
          label="Instructions"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          required
          fullWidth
          multiline
          minRows={12}
          maxRows={24}
          error={content.length > MAX_CONTENT}
          helperText={`Markdown. ${content.length.toLocaleString('en')} of ${MAX_CONTENT.toLocaleString('en')} characters.`}
          InputProps={{ sx: { fontFamily: 'monospace', fontSize: 13 } }}
          sx={{ mt: isBuiltin ? 1 : 0 }}
        />
      </DialogContent>
      <DialogActions>
        {isBuiltin && (
          <Button onClick={() => setContent(builtin.defaultContent)} disabled={saving || content === builtin.defaultContent} sx={{ mr: 'auto' }}>
            Load Perfana&apos;s version
          </Button>
        )}
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || !canSave}>
          {saving ? 'Saving...' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
