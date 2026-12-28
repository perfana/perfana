'use client';

import {
  Box,
  Typography,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Alert,
  Switch,
  FormControlLabel,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Checkbox,
} from '@mui/material';
import { UseFormReturn } from 'react-hook-form';
import { TracingInstance } from '@/lib/distributed-tracing';
import { CreateTracingInstanceFormData } from '@/lib/validations';

interface TracingFormDialogProps {
  open: boolean;
  isEdit: boolean;
  form: UseFormReturn<CreateTracingInstanceFormData>;
  testingConnection: boolean;
  proxyConfigured: boolean;
  /** Edit only: the instance being edited has an API key stored. */
  hasStoredApiKey?: boolean;
  /** Edit only: the instance being edited has a password stored. */
  hasStoredPassword?: boolean;
  onClose: () => void;
  onSubmit: (data: CreateTracingInstanceFormData) => void;
  onTestConnection: (data: CreateTracingInstanceFormData) => void;
}

export function TracingFormDialog({
  open,
  isEdit,
  form,
  testingConnection,
  proxyConfigured,
  hasStoredApiKey = false,
  hasStoredPassword = false,
  onClose,
  onSubmit,
  onTestConnection,
}: TracingFormDialogProps) {
  const isElastic = form.watch('tracingUi') === 'elastic';
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <DialogTitle>
          {isEdit ? 'Edit Tracing Instance' : 'Add Tracing Instance'}
        </DialogTitle>
        <DialogContent>
          {form.formState.errors.root && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {form.formState.errors.root.message}
            </Alert>
          )}
          <Box sx={{ mt: 1 }}>
            <TextField
              autoFocus
              label="Label"
              placeholder="e.g., Production Tempo"
              fullWidth
              variant="outlined"
              sx={{ mb: 2 }}
              {...form.register('label')}
              error={!!form.formState.errors.label}
              helperText={form.formState.errors.label?.message}
            />
            <TextField
              label="Tracing URL"
              placeholder={isElastic ? 'https://kibana.example.com/app/apm/traces/explorer/waterfall' : 'https://tempo.example.com'}
              fullWidth
              variant="outlined"
              sx={{ mb: 2 }}
              {...form.register('tracingUrl')}
              error={!!form.formState.errors.tracingUrl}
              helperText={form.formState.errors.tracingUrl?.message || (isElastic
                ? "Kibana's APM trace explorer. With /app/apm in it, a trace in the Summary or Traces Diff graph links to its own page."
                : 'URL to your tracing instance')}
            />
            <FormControl fullWidth sx={{ mb: 2 }}>
              <InputLabel>Tracing UI Type</InputLabel>
              <Select
                value={form.watch('tracingUi')}
                label="Tracing UI Type"
                onChange={(e) => form.setValue('tracingUi', e.target.value as 'tempo' | 'jaeger' | 'elastic')}
              >
                <MenuItem value="tempo">Grafana Tempo</MenuItem>
                <MenuItem value="jaeger">Jaeger</MenuItem>
                <MenuItem value="elastic">Elastic APM</MenuItem>
              </Select>
            </FormControl>
            {form.watch('tracingUi') !== 'jaeger' && (
              <TextField
                label="Backend API URL (Optional)"
                placeholder={isElastic ? 'https://elasticsearch.internal:9200' : 'http://tempo-api.internal:3200'}
                fullWidth
                variant="outlined"
                sx={{ mb: 2 }}
                {...form.register('tracingApiUrl')}
                error={!!form.formState.errors.tracingApiUrl}
                helperText={form.formState.errors.tracingApiUrl?.message || (isElastic
                  ? 'The Elasticsearch that holds the APM data (not Kibana, not APM Server), called by the Perfana server. Needed for the trace summary, Traces Diff and the report section.'
                  : "Tempo's HTTP API (usually port 3200), called by the Perfana server. Needed for Traces Diff; the Tracing URL above is not used for it. Through Grafana: https://<grafana>/api/datasources/proxy/uid/<tempo-uid>, with a Grafana API key below.")}
              />
            )}
            {form.watch('tracingUi') === 'tempo' && (
              <TextField
                label="Tempo datasource UID (Optional)"
                placeholder="bcm-tempo"
                fullWidth
                variant="outlined"
                sx={{ mb: 2 }}
                {...form.register('tempoDatasourceUid')}
                error={!!form.formState.errors.tempoDatasourceUid}
                helperText={form.formState.errors.tempoDatasourceUid?.message || 'The UID of this Tempo data source in Grafana. Clicking a trace in the Summary or Traces Diff graph opens it in Grafana Explore; without it those points are not clickable, unless the Backend API URL goes through Grafana and already names the UID.'}
              />
            )}
            {form.watch('tracingUi') !== 'jaeger' && (
              <>
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                  Credentials for the Backend API URL. Leave empty when it needs none.
                </Typography>
                <Box sx={{ display: 'flex', gap: 2, mb: 2 }}>
                  <TextField
                    label="Username (Optional)"
                    fullWidth
                    variant="outlined"
                    autoComplete="off"
                    {...form.register('username')}
                    error={!!form.formState.errors.username}
                    helperText={form.formState.errors.username?.message || 'For basic authentication'}
                  />
                  <TextField
                    label="Password (Optional)"
                    type="password"
                    placeholder={isEdit ? 'Leave blank to keep existing' : undefined}
                    fullWidth
                    variant="outlined"
                    autoComplete="new-password"
                    disabled={form.watch('clearPassword') ?? false}
                    {...form.register('password')}
                    helperText={isEdit ? 'Leave blank to keep the existing password' : 'For basic authentication'}
                  />
                </Box>
                {isEdit && hasStoredPassword && (
                  <FormControlLabel
                    sx={{ mt: -1, mb: 1 }}
                    control={
                      <Checkbox
                        checked={form.watch('clearPassword') ?? false}
                        onChange={(e) => {
                          form.setValue('clearPassword', e.target.checked);
                          if (e.target.checked) form.setValue('password', '');
                        }}
                      />
                    }
                    label="Remove the stored password"
                  />
                )}
                {/* After username/password on purpose: a password manager fills the field that
                    follows the username, and a login password landing here would win over them. */}
                <TextField
                  label="API Key (Optional)"
                  placeholder={isEdit ? 'Leave blank to keep existing' : isElastic ? undefined : 'glsa_...'}
                  type="password"
                  fullWidth
                  variant="outlined"
                  autoComplete="new-password"
                  disabled={form.watch('clearApiKey') ?? false}
                  sx={{ mb: hasStoredApiKey && isEdit ? 0 : 2 }}
                  {...form.register('apiKey')}
                  helperText={isEdit
                    ? 'Leave blank to keep the existing API key. When set, it is used instead of username/password.'
                    : isElastic
                      ? 'The encoded Elasticsearch API key, with read access to traces-apm*. When set, it is used instead of username/password.'
                      : 'Grafana service account token when the API URL goes through Grafana. When set, it is used instead of username/password.'}
                />
                {isEdit && hasStoredApiKey && (
                  <FormControlLabel
                    sx={{ mb: 1 }}
                    control={
                      <Checkbox
                        checked={form.watch('clearApiKey') ?? false}
                        onChange={(e) => {
                          form.setValue('clearApiKey', e.target.checked);
                          if (e.target.checked) form.setValue('apiKey', '');
                        }}
                      />
                    }
                    label="Remove the stored API key"
                  />
                )}
              </>
            )}
            <FormControlLabel
              control={
                <Switch
                  checked={form.watch('tracingIframeAllowed')}
                  onChange={(e) => form.setValue('tracingIframeAllowed', e.target.checked)}
                />
              }
              label="Allow Iframe Embedding"
              sx={{ mb: 1 }}
            />
            <Typography variant="caption" color="text.secondary" display="block">
              Enable to embed the tracing UI directly in Perfana (requires CORS configuration on the tracing server)
            </Typography>
            <FormControlLabel
              sx={{ mt: 2 }}
              control={
                <Switch
                  checked={form.watch('useProxy') ?? false}
                  onChange={(e) => form.setValue('useProxy', e.target.checked)}
                  disabled={!proxyConfigured}
                />
              }
              label="Use proxy"
            />
            {!proxyConfigured && (
              <Typography variant="caption" color="text.secondary" display="block">
                Configure a proxy under Settings first
              </Typography>
            )}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            onClick={form.handleSubmit(onTestConnection)}
            variant="outlined"
            disabled={testingConnection}
          >
            {testingConnection ? 'Testing...' : 'Test Connection'}
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={form.formState.isSubmitting}
          >
            {form.formState.isSubmitting
              ? (isEdit ? 'Updating...' : 'Adding...')
              : `${isEdit ? 'Update' : 'Add'} Instance`
            }
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface TracingDeleteDialogProps {
  open: boolean;
  instance: TracingInstance | null;
  onClose: () => void;
  onConfirm: (instanceId: string) => void;
}

export function TracingDeleteDialog({
  open,
  instance,
  onClose,
  onConfirm,
}: TracingDeleteDialogProps) {
  return (
    <Dialog open={open} onClose={onClose}>
      <DialogTitle>Delete Tracing Instance</DialogTitle>
      <DialogContent>
        <Typography>
          {`Are you sure you want to delete the tracing instance "${instance?.label}"? This action cannot be undone.`}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          onClick={() => instance && onConfirm(instance.id)}
          color="error"
          variant="contained"
        >
          Delete
        </Button>
      </DialogActions>
    </Dialog>
  );
}
