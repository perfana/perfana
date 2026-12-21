'use client';

// The system config page's Elasticsearch tab: which documents belong to this system (field matchers,
// mapped at system / environment / workload level) and which log panels each workload collects.
// Ported from LokiSection; the ES differences are fields instead of labels and a Lucene query
// instead of a LogQL pipeline.

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControl, FormControlLabel, FormLabel, IconButton, InputLabel, MenuItem, Paper, Radio, RadioGroup,
  Select, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { Add as AddIcon, Delete as DeleteIcon, Edit as EditIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import {
  ES_MATCHER_OPS, EsConfig, EsMappingLevel, EsMatcher, EsMatcherOp, EsPreview, EsQuery, EsMapping,
  buildFilterQuery, createEsMapping, createEsQuery, createEsStarterQueries, deleteEsMapping, deleteEsQuery,
  fetchEsConfigs, fetchEsFieldValues, fetchEsFields, fetchEsMappings, fetchEsQueries, previewEsQuery,
  updateEsQuery, validateEsQuery, validateMatchers,
} from '@/lib/elasticsearch';
import { getErrorMessage } from '@/lib/errors';

const MONO = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 };

const LEVEL_LABEL: Record<EsMappingLevel, string> = {
  sut: 'System',
  environment: 'Environment',
  workload: 'Workload',
};

interface ElasticsearchSectionProps {
  systemId: string;
  systemName: string;
  /** The system's organization: only its Elasticsearch connections may be used (the API refuses others). */
  organizationId?: string;
  selectedEnvironment?: string | null;
  selectedWorkload?: string | null;
}

export default function ElasticsearchSection({ systemId, systemName, organizationId, selectedEnvironment, selectedWorkload }: ElasticsearchSectionProps) {
  const [configs, setConfigs] = useState<EsConfig[] | null>(null);
  const [configId, setConfigId] = useState<string>('');
  const [mappings, setMappings] = useState<EsMapping[]>([]);
  const [queries, setQueries] = useState<EsQuery[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [streamDialog, setStreamDialog] = useState(false);
  const [panelDialog, setPanelDialog] = useState<EsQuery | 'new' | null>(null);
  const [starterOpen, setStarterOpen] = useState(false);

  const env = selectedEnvironment ?? '';
  const workload = selectedWorkload ?? '';
  const scope = useMemo(() => ({ systemUnderTestId: systemId, testEnvironment: env, workload }), [systemId, env, workload]);

  useEffect(() => {
    fetchEsConfigs()
      .then((all) => {
        const usable = organizationId ? all.filter((c) => c.organizationId === organizationId) : all;
        setConfigs(usable);
        // Explicit choice when there are several; only a single connection is picked for the user.
        setConfigId((current) => current || (usable.length === 1 ? usable[0]!.id : ''));
      })
      .catch((err) => {
        setConfigs([]);
        setError(getErrorMessage(err));
      });
  }, [organizationId]);

  const reload = useCallback(async () => {
    if (!env || !workload) return;
    try {
      const [m, q] = await Promise.all([fetchEsMappings(systemId, env, workload), fetchEsQueries(scope)]);
      setMappings(m);
      setQueries(q);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }, [systemId, env, workload, scope]);

  useEffect(() => { void reload(); }, [reload]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null);
    try {
      await fn();
      if (done) setNotice(done);
      await reload();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  if (!env || !workload) {
    return (
      <Paper sx={{ p: 3, mb: 3, mx: 3 }}>
        <Typography variant="h6" gutterBottom>Elasticsearch</Typography>
        <Alert severity="info">Select an environment and a workload to configure Elasticsearch log metrics.</Alert>
      </Paper>
    );
  }

  if (configs === null) {
    return <Box sx={{ p: 4, display: 'flex', justifyContent: 'center' }}><CircularProgress size={24} /></Box>;
  }

  const config = configs.find((c) => c.id === configId);
  const configLabel = (id: string) => configs.find((c) => c.id === id)?.label ?? 'another connection';
  const scopedQueries = queries.filter((q) => !configId || q.elasticsearchConfigId === configId);
  const scopedMappings = mappings.filter((m) => !configId || m.elasticsearchConfigId === configId);

  return (
    <Paper sx={{ p: 3, mb: 3, mx: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, mb: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h6" gutterBottom>Elasticsearch log metrics</Typography>
          <Typography variant="body2" color="text.secondary">
            Log documents from the Elasticsearch filters mapped to {systemName}, counted per time bucket for each test run of {env} · {workload}.
            The run page also keeps the run&apos;s sampled log patterns and latest error lines.
          </Typography>
        </Box>
        {configs.length > 1 && (
          <FormControl size="small" sx={{ minWidth: 220 }}>
            <InputLabel id="es-config-label">Elasticsearch connection</InputLabel>
            <Select labelId="es-config-label" label="Elasticsearch connection" value={configId} onChange={(e) => setConfigId(e.target.value)}>
              {configs.map((c) => <MenuItem key={c.id} value={c.id}>{c.label}</MenuItem>)}
            </Select>
          </FormControl>
        )}
      </Box>

      {configs.length === 0 && !error && (
        <Alert severity="info">This organization has no Elasticsearch connection yet. Add one on the Integrations page.</Alert>
      )}
      {configs.length > 1 && !configId && <Alert severity="info">Choose the Elasticsearch connection to configure.</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice}</Alert>}

      {configId && config && (
        <>
          {/* --- documents ------------------------------------------------------- */}
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 2, mb: 1 }}>
            <Box>
              <Typography variant="subtitle1" fontWeight={600}>Documents</Typography>
              <Typography variant="caption" color="text.secondary">
                What <code>$entities</code> reads for a run of this workload: system-level filters, plus this environment&apos;s, plus this workload&apos;s.
              </Typography>
            </Box>
            <Button startIcon={<AddIcon />} variant="outlined" size="small" onClick={() => setStreamDialog(true)}>Add documents</Button>
          </Box>
          {scopedMappings.length === 0 ? (
            <Alert severity="warning" sx={{ mb: 2 }}>No Elasticsearch documents are mapped for this workload, so its panels collect nothing.</Alert>
          ) : (
            <Table size="small" sx={{ mb: 3 }}>
              <TableHead>
                <TableRow>
                  <TableCell>Filter</TableCell>
                  <TableCell>Applies to</TableCell>
                  <TableCell>Tags</TableCell>
                  <TableCell align="right" />
                </TableRow>
              </TableHead>
              <TableBody>
                {scopedMappings.map((m) => (
                  <TableRow key={m.id} hover>
                    <TableCell sx={{ ...MONO, wordBreak: 'break-word' }}>{m.filter}</TableCell>
                    <TableCell>
                      <Chip size="small" variant="outlined" label={LEVEL_LABEL[m.level]} />{' '}
                      <Typography variant="caption" color="text.secondary">
                        {m.level === 'sut' ? 'every environment' : m.level === 'environment' ? m.testEnvironment : `${m.testEnvironment} · ${m.workload}`}
                      </Typography>
                    </TableCell>
                    <TableCell>{m.labels.map((l) => <Chip key={l} size="small" label={l} sx={{ mr: 0.5 }} />)}</TableCell>
                    <TableCell align="right">
                      <Tooltip title="Remove this filter">
                        <IconButton size="small" aria-label={`Remove ${m.filter}`} onClick={() => run(() => deleteEsMapping(m.id), 'Filter removed')}>
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {/* --- panels -------------------------------------------------------- */}
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1, gap: 1, flexWrap: 'wrap' }}>
            <Box>
              <Typography variant="subtitle1" fontWeight={600}>Panels</Typography>
              <Typography variant="caption" color="text.secondary">
                Each panel is one Elasticsearch aggregation per run, per time bucket, stored like any other metric.
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button size="small" variant="outlined" onClick={() => setStarterOpen(true)}>Add starter panels</Button>
              <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setPanelDialog('new')}>Add panel</Button>
            </Box>
          </Box>
          {scopedQueries.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
              No panels yet. The starter panels count documents by level, error documents by service and log volume by service.
              Add the one split by <code>{config.levelField}</code> to get the error rate on the run page.
            </Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Panel</TableCell>
                  <TableCell>Query</TableCell>
                  <TableCell>Series</TableCell>
                  <TableCell>Collect</TableCell>
                  <TableCell align="right" />
                </TableRow>
              </TableHead>
              <TableBody>
                {scopedQueries.map((q) => (
                  <TableRow key={q.id} hover>
                    <TableCell>{q.panelTitle}</TableCell>
                    <TableCell sx={{ ...MONO, maxWidth: 360, wordBreak: 'break-word' }}>{q.query}</TableCell>
                    <TableCell sx={MONO}>{q.aggregation}{q.splitBy ? ` by ${q.splitBy}` : ''}</TableCell>
                    <TableCell>
                      <Switch
                        size="small"
                        checked={q.enabled}
                        slotProps={{ input: { 'aria-label': `Collect ${q.panelTitle}` } }}
                        onChange={(e) => run(() => updateEsQuery(q.id, { enabled: e.target.checked }))}
                      />
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <IconButton size="small" aria-label={`Edit ${q.panelTitle}`} onClick={() => setPanelDialog(q)}><EditIcon fontSize="small" /></IconButton>
                      <IconButton
                        size="small"
                        aria-label={`Delete ${q.panelTitle}`}
                        onClick={() => run(() => deleteEsQuery(q.id), `Deleted “${q.panelTitle}”. Metrics already collected are kept.`)}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {queries.length > scopedQueries.length && (
            <Typography variant="caption" color="text.secondary">
              {queries.length - scopedQueries.length} more panel(s) use {configLabel(queries.find((q) => q.elasticsearchConfigId !== configId)!.elasticsearchConfigId)}.
            </Typography>
          )}

          <AddStreamsDialog
            open={streamDialog}
            configId={configId}
            systemId={systemId}
            env={env}
            workload={workload}
            onClose={() => setStreamDialog(false)}
            onAdded={() => { setStreamDialog(false); void run(async () => undefined, 'Documents mapped'); }}
          />
          <StarterDialog
            open={starterOpen}
            levelField={config.levelField}
            serviceField={config.serviceField ?? 'service'}
            configId={configId}
            onClose={() => setStarterOpen(false)}
            onCreate={(serviceField) => run(async () => {
              const created = await createEsStarterQueries({ ...scope, elasticsearchConfigId: configId, serviceField });
              setStarterOpen(false);
              setNotice(created.length ? `Added ${created.length} starter panel(s)` : 'The starter panels already exist');
            })}
          />
          <PanelDialog
            target={panelDialog}
            configId={configId}
            levelField={config.levelField}
            scope={scope}
            onClose={() => setPanelDialog(null)}
            onSaved={() => { setPanelDialog(null); void run(async () => undefined, 'Panel saved'); }}
          />
        </>
      )}
    </Paper>
  );
}

// ---------------------------------------------------------------------------
// Add documents: build a Lucene filter from field matchers, with names and values from Elasticsearch
// ---------------------------------------------------------------------------

const emptyMatcher = (): EsMatcher => ({ field: '', op: '=', value: '' });

function AddStreamsDialog({ open, configId, systemId, env, workload, onClose, onAdded }: {
  open: boolean; configId: string; systemId: string; env: string; workload: string;
  onClose: () => void; onAdded: () => void;
}) {
  const [labelNames, setLabelNames] = useState<string[]>([]);
  const [values, setValues] = useState<Record<number, string[]>>({});
  const [matchers, setMatchers] = useState<EsMatcher[]>([emptyMatcher()]);
  // Environment by default: test environments usually log under their own index or tag.
  const [level, setLevel] = useState<EsMappingLevel>('environment');
  const [tags, setTags] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadLabels = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      setLabelNames(await fetchEsFields(configId, 24, refresh));
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [configId]);

  useEffect(() => {
    if (!open) return;
    setMatchers([emptyMatcher()]); setValues({}); setLevel('environment'); setTags(''); setError(null);
    void loadLabels();
  }, [open, loadLabels]);

  const complete = matchers.filter((m) => m.field.trim());
  const problem = complete.length === 0 ? null : validateMatchers(complete);
  const selector = complete.length > 0 && !problem ? buildFilterQuery(complete) : null;

  const update = (i: number, patch: Partial<EsMatcher>) =>
    setMatchers((ms) => ms.map((m, j) => (j === i ? { ...m, ...patch } : m)));

  // Values of a row's field, narrowed by the other complete rows, so each pick narrows the next.
  const loadValues = async (i: number) => {
    const m = matchers[i];
    if (!m?.field.trim()) return;
    const others = matchers.filter((x, j) => j !== i && x.field.trim() && x.value && !validateMatchers([x]));
    try {
      const v = await fetchEsFieldValues(configId, m.field.trim(), others);
      setValues((prev) => ({ ...prev, [i]: v }));
    } catch {
      setValues((prev) => ({ ...prev, [i]: [] }));
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await createEsMapping({
        elasticsearchConfigId: configId,
        systemUnderTestId: systemId,
        level,
        testEnvironment: level === 'sut' ? null : env,
        workload: level === 'workload' ? workload : null,
        matchers: complete.map((m) => ({ field: m.field.trim(), op: m.op, value: m.value })),
        labels: tags.split(',').map((l) => l.trim()).filter(Boolean),
      });
      onAdded();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>Add Elasticsearch documents</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
            Field names and values come from Elasticsearch over the last 24 hours. Matchers are AND-ed into one Lucene filter.
            Use a regex (<code>=~</code>) for pods, whose names change every deploy.
          </Typography>
          <Tooltip title="Ask Elasticsearch again (cached for 10 minutes)">
            <span><IconButton aria-label="Refresh the field list" onClick={() => loadLabels(true)} disabled={loading}><RefreshIcon /></IconButton></span>
          </Tooltip>
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 2 }}>
          {matchers.map((m, i) => (
            <Box key={i} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '2fr 90px 3fr auto' }, gap: 1, alignItems: 'center' }}>
              <Autocomplete
                freeSolo
                size="small"
                options={labelNames}
                value={m.field}
                onInputChange={(_e, v) => update(i, { field: v })}
                onBlur={() => void loadValues(i)}
                renderInput={(params) => <TextField {...params} label="Field" slotProps={{ htmlInput: { ...params.inputProps, style: MONO } }} />}
              />
              <TextField select size="small" label="Op" value={m.op} onChange={(e) => update(i, { op: e.target.value as EsMatcherOp })}>
                {ES_MATCHER_OPS.map((op) => <MenuItem key={op} value={op} sx={MONO}>{op}</MenuItem>)}
              </TextField>
              <Autocomplete
                freeSolo
                size="small"
                options={values[i] ?? []}
                value={m.value}
                onOpen={() => { if (!values[i]) void loadValues(i); }}
                onInputChange={(_e, v) => update(i, { value: v })}
                renderInput={(params) => <TextField {...params} label={m.op.includes('~') ? 'Regex' : 'Value'} slotProps={{ htmlInput: { ...params.inputProps, style: MONO } }} />}
              />
              <IconButton
                size="small"
                aria-label="Remove this matcher"
                disabled={matchers.length === 1}
                onClick={() => setMatchers((ms) => ms.filter((_x, j) => j !== i))}
              >
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Box>
          ))}
          <Box>
            <Button size="small" startIcon={<AddIcon />} onClick={() => setMatchers((ms) => [...ms, emptyMatcher()])}>Add matcher</Button>
          </Box>
        </Box>
        <Box sx={{ mt: 2, p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <Typography variant="caption" color="text.secondary">Lucene filter</Typography>
          <Typography sx={{ ...MONO, wordBreak: 'break-word' }}>{selector ?? '—'}</Typography>
          {problem && <Typography variant="caption" color="error">{problem}</Typography>}
        </Box>
        <FormControl sx={{ mt: 2 }}>
          <FormLabel id="es-level-label">Applies to</FormLabel>
          <RadioGroup row aria-labelledby="es-level-label" value={level} onChange={(e) => setLevel(e.target.value as EsMappingLevel)}>
            <FormControlLabel value="sut" control={<Radio size="small" />} label="Every environment of this system" />
            <FormControlLabel value="environment" control={<Radio size="small" />} label={`Environment ${env}`} />
            <FormControlLabel value="workload" control={<Radio size="small" />} label={`Workload ${workload} only`} />
          </RadioGroup>
        </FormControl>
        <TextField
          size="small"
          fullWidth
          sx={{ mt: 1 }}
          label="Tags (optional, comma separated)"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          helperText="A panel can read only tagged filters with $entities[backend]"
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={!selector || saving}>Add documents</Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Starter panels
// ---------------------------------------------------------------------------

function StarterDialog({ open, levelField, serviceField, configId, onClose, onCreate }: {
  open: boolean; levelField: string; serviceField: string; configId: string; onClose: () => void; onCreate: (serviceField: string) => void;
}) {
  const [field, setField] = useState(serviceField);
  const [labelNames, setLabelNames] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    setField(serviceField);
    fetchEsFields(configId).then(setLabelNames).catch(() => setLabelNames([]));
  }, [open, configId, serviceField]);
  // ponytail: same shape as the shared client's FIELD_NAME_RE (dotted and @-prefixed names); the API is the authority.
  const valid = /^@?[A-Za-z_][\w.@-]*$/.test(field);
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Add starter panels</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 2 }}>
          Adds <strong>Log documents by level</strong> (split by <code>{levelField}</code>, the connection&apos;s level field),
          {' '}<strong>Error documents by service</strong>, <strong>Log volume by service</strong> and <strong>Error rate by service</strong>
          {' '}(each application&apos;s error documents as a share of its documents). Every panel keeps its series per application. A panel with the same title is left alone.
        </Typography>
        <Autocomplete
          freeSolo
          options={labelNames}
          value={field}
          onInputChange={(_e, v) => setField(v)}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Field that names a service"
              error={!valid}
              helperText={valid ? 'Often service.name, service, kubernetes.container.name or app.' : 'An Elasticsearch field name'}
              slotProps={{ htmlInput: { ...params.inputProps, style: MONO } }}
            />
          )}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!valid} onClick={() => onCreate(field)}>Add panels</Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Add / edit a panel, with a preview over the last hour
// ---------------------------------------------------------------------------

const AGGREGATION_HELP = 'count (documents), error_rate (% error documents per application), or sum(f), avg(f), max(f), min(f), p95(f) of a numeric field';

function PanelDialog({ target, configId, levelField, scope, onClose, onSaved }: {
  target: EsQuery | 'new' | null;
  configId: string;
  levelField: string;
  scope: { systemUnderTestId: string; testEnvironment: string; workload: string };
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = target && target !== 'new' ? target : null;
  const [title, setTitle] = useState('');
  const [query, setQuery] = useState('$entities');
  const [splitBy, setSplitBy] = useState('');
  const [aggregation, setAggregation] = useState('count');
  const [unit, setUnit] = useState('short');
  const [maxSeries, setMaxSeries] = useState(20);
  const [preview, setPreview] = useState<EsPreview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setTitle(editing?.panelTitle ?? '');
    setQuery(editing?.query ?? '$entities');
    setSplitBy(editing?.splitBy ?? '');
    setAggregation(editing?.aggregation ?? 'count');
    setUnit(editing?.metricUnit ?? 'short');
    setMaxSeries(editing?.maxSeries ?? 20);
    setPreview(null);
    setError(null);
  }, [target, editing]);

  const queryProblem = query.trim() ? validateEsQuery(query) : null;

  const runPreview = async () => {
    setBusy('preview');
    setError(null);
    try {
      setPreview(await previewEsQuery({
        ...scope, elasticsearchConfigId: configId, query, splitBy: splitBy.trim() || null, aggregation: aggregation.trim(), maxSeries, minutes: 60,
      }));
    } catch (err) {
      setError(getErrorMessage(err));
      setPreview(null);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('save');
    setError(null);
    const fields = { panelTitle: title.trim(), query, splitBy: splitBy.trim() || null, aggregation: aggregation.trim() || 'count', metricUnit: unit.trim() || 'short', maxSeries };
    try {
      if (editing) await updateEsQuery(editing.id, fields);
      else await createEsQuery({ ...scope, elasticsearchConfigId: configId, ...fields });
      onSaved();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={!!target} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{editing ? `Edit “${editing.panelTitle}”` : 'Add an Elasticsearch panel'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          <TextField label="Panel title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g., Timeouts by service" />
          <TextField
            label="Lucene query"
            multiline
            minRows={2}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            error={!!queryProblem}
            helperText={queryProblem ?? `Start with $entities, the documents mapped above, then an optional Lucene query: $entities message:"timeout" AND ${levelField}:ERROR. Perfana adds the aggregation and the time range.`}
            slotProps={{ htmlInput: { style: MONO, spellCheck: false } }}
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '2fr 2fr 1fr 1fr' }, gap: 2 }}>
            <TextField label="Value" value={aggregation} onChange={(e) => setAggregation(e.target.value)} helperText={AGGREGATION_HELP} slotProps={{ htmlInput: { style: MONO } }} />
            <TextField label="One series per (optional)" value={splitBy} onChange={(e) => setSplitBy(e.target.value)} helperText={`A field, e.g. ${levelField} or service.name`} slotProps={{ htmlInput: { style: MONO } }} />
            <TextField label="Unit" value={unit} onChange={(e) => setUnit(e.target.value)} />
            <TextField
              label="Max series"
              type="number"
              value={maxSeries}
              onChange={(e) => setMaxSeries(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
              helperText="Counts beyond go to OTHER"
              slotProps={{ htmlInput: { min: 1, max: 100 } }}
            />
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Button variant="outlined" onClick={runPreview} disabled={!query.trim() || !!queryProblem || busy !== null} startIcon={busy === 'preview' ? <CircularProgress size={14} /> : undefined}>
              Preview last hour
            </Button>
            <Typography variant="caption" color="text.secondary">Runs the query once through Grafana; nothing is stored.</Typography>
          </Box>
          {preview && <PreviewResult preview={preview} onPickLabel={setSplitBy} />}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy !== null}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={!title.trim() || !query.trim() || !!queryProblem || busy !== null}>
          {editing ? 'Save' : 'Add panel'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PreviewResult({ preview, onPickLabel }: { preview: EsPreview; onPickLabel: (f: string) => void }) {
  if (preview.queries.length === 0) return <Alert severity="warning">{preview.message ?? 'Nothing to query.'}</Alert>;
  return (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2 }}>
      <Typography variant="caption" color="text.secondary">
        Lucene sent{preview.queries.length > 1 ? ` (one per mapped filter, ${preview.queries.length})` : ''}
      </Typography>
      {preview.queries.map((e) => <Typography key={e} sx={{ ...MONO, mb: 0.5, wordBreak: 'break-word' }}>{e}</Typography>)}
      {preview.message || preview.series.length === 0 ? (
        <Alert severity="warning" sx={{ mt: 1 }}>{preview.message ?? 'No documents in the last hour.'}</Alert>
      ) : (
        <>
          <Typography variant="caption" color="text.secondary">
            Series over the last hour ({preview.bucketSeconds}s buckets{preview.seriesBeforeCap && preview.seriesBeforeCap > preview.series.length ? `, ${preview.seriesBeforeCap} before the cap` : ''})
          </Typography>
          <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.5, mb: 1.5 }}>
            {preview.series.map((s) => <Chip key={s.name} size="small" label={`${s.name}: ${Math.round(s.total).toLocaleString()}`} />)}
          </Box>
        </>
      )}
      {preview.fields.length > 0 && (
        <>
          <Typography variant="caption" color="text.secondary">Fields Elasticsearch has (click to split by one)</Typography>
          <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.5 }}>
            {preview.fields.map((l) => <Chip key={l} size="small" variant="outlined" label={l} onClick={() => onPickLabel(l)} />)}
          </Box>
        </>
      )}
    </Box>
  );
}
