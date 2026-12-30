'use client';

import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  FormHelperText,
  TextField,
  Chip,
} from '@mui/material';
import { Save as SaveIcon } from '@mui/icons-material';
import { Autocomplete } from '@mui/material';
import {
  TracingInstance,
  TracingServiceFormData,
  ConfigLevel,
  TRACE_SAMPLE_SIZE,
  TRACE_FETCH_CONCURRENCY,
  parseSampleSize,
  parseFetchConcurrency,
  traceAttributeError,
} from '../types';

interface TracingServiceDialogProps {
  open: boolean;
  isEdit: boolean;
  formData: TracingServiceFormData;
  saving: boolean;
  tracingInstances: TracingInstance[];
  availableEnvironments: string[];
  availableWorkloads: string[];
  onFormChange: (field: keyof TracingServiceFormData, value: unknown) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export function TracingServiceDialog({
  open,
  isEdit,
  formData,
  saving,
  tracingInstances,
  availableEnvironments,
  availableWorkloads,
  onFormChange,
  onClose,
  onSubmit,
}: TracingServiceDialogProps) {
  const sample = parseSampleSize(formData.sample_size);
  const sampleSizeError = sample.ok ? null : sample.error;
  const concurrency = parseFetchConcurrency(formData.fetch_concurrency);
  const fetchConcurrencyError = concurrency.ok ? null : concurrency.error;
  const runAttributeError = traceAttributeError(formData.test_run_id_attribute);
  const requestAttributeError = traceAttributeError(formData.request_name_attribute);
  // Elastic APM finds the headers under the names the OpenTelemetry agent gives them; Tempo and Jaeger under the plain ones.
  const attributePrefix =
    tracingInstances.find((i) => i.id === formData.tracing_instance_id)?.tracing_ui === 'elastic'
      ? 'http.request.header.'
      : '';

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        {isEdit ? 'Edit Tracing Service' : 'Add Tracing Service'}
      </DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3, mt: 2 }}>
          {/* Level Selector */}
          <FormControl fullWidth>
            <InputLabel>Configuration Level</InputLabel>
            <Select
              value={formData.level}
              label="Configuration Level"
              onChange={(e) => onFormChange('level', e.target.value as ConfigLevel)}
              disabled={saving}
            >
              <MenuItem value="system">System</MenuItem>
              <MenuItem value="environment">Environment</MenuItem>
              <MenuItem value="workload">Workload</MenuItem>
            </Select>
            <FormHelperText>
              System applies to all environments, Environment to all workloads,
              Workload is specific
            </FormHelperText>
          </FormControl>

          {/* Environment Selector */}
          {formData.level !== 'system' && (
            <FormControl fullWidth>
              <InputLabel>Environment</InputLabel>
              <Select
                value={formData.environment}
                label="Environment"
                onChange={(e) => onFormChange('environment', e.target.value)}
                disabled={saving}
              >
                {availableEnvironments.map((env) => (
                  <MenuItem key={env} value={env}>
                    {env}
                  </MenuItem>
                ))}
              </Select>
              <FormHelperText>Select the test environment</FormHelperText>
            </FormControl>
          )}

          {/* Workload Selector */}
          {formData.level === 'workload' && (
            <FormControl fullWidth>
              <InputLabel>Workload</InputLabel>
              <Select
                value={formData.workload}
                label="Workload"
                onChange={(e) => onFormChange('workload', e.target.value)}
                disabled={saving}
              >
                {availableWorkloads.map((workload) => (
                  <MenuItem key={workload} value={workload}>
                    {workload}
                  </MenuItem>
                ))}
              </Select>
              <FormHelperText>Select the workload</FormHelperText>
            </FormControl>
          )}

          {/* Tracing Instance Selector */}
          <FormControl fullWidth>
            <InputLabel>Tracing Instance</InputLabel>
            <Select
              value={formData.tracing_instance_id}
              label="Tracing Instance"
              onChange={(e) => onFormChange('tracing_instance_id', e.target.value)}
              disabled={saving}
            >
              {tracingInstances.length === 0 ? (
                <MenuItem disabled value="">
                  No tracing instances available - configure in Settings
                </MenuItem>
              ) : (
                tracingInstances.map((instance) => (
                  <MenuItem key={instance.id} value={instance.id}>
                    {instance.label} ({instance.tracing_ui.toUpperCase()})
                  </MenuItem>
                ))
              )}
            </Select>
            <FormHelperText>
              Select a tracing instance configured in Settings → Integrations
            </FormHelperText>
          </FormControl>

          {/* Service Names Input */}
          <Autocomplete
            multiple
            freeSolo
            options={[]}
            value={formData.service_names}
            onChange={(_, newValue) => {
              onFormChange('service_names', newValue);
            }}
            disabled={saving}
            renderTags={(value, getTagProps) =>
              value.map((option, index) => (
                <Chip
                  variant="outlined"
                  label={option}
                  {...getTagProps({ index })}
                  key={index}
                />
              ))
            }
            renderInput={(params) => (
              <TextField
                {...params}
                label="Service Names"
                placeholder="Type a service name and press Enter"
                helperText="Add service names to trace (e.g., user-service, order-service). Press Enter after each name."
              />
            )}
          />

          {/* Sample size: how many traces the summary and comparison read in full */}
          <TextField
            label="Traces to analyse"
            type="number"
            value={formData.sample_size}
            onChange={(e) => onFormChange('sample_size', e.target.value)}
            disabled={saving}
            error={sampleSizeError !== null}
            slotProps={{
              htmlInput: {
                min: TRACE_SAMPLE_SIZE.MIN,
                max: TRACE_SAMPLE_SIZE.MAX,
                step: 1,
              },
            }}
            placeholder={String(TRACE_SAMPLE_SIZE.DEFAULT)}
            helperText={
              sampleSizeError ??
              `How many traces the summary and comparison analyse, ${TRACE_SAMPLE_SIZE.MIN}-${TRACE_SAMPLE_SIZE.MAX}. ` +
                `Leave blank for ${TRACE_SAMPLE_SIZE.DEFAULT}. A larger sample is slower to load, since each trace is fetched in full.`
            }
          />

          {/* Fetches at once: how many trace bodies go to Tempo in parallel */}
          <TextField
            label="Fetches at once"
            type="number"
            value={formData.fetch_concurrency}
            onChange={(e) => onFormChange('fetch_concurrency', e.target.value)}
            disabled={saving}
            error={fetchConcurrencyError !== null}
            slotProps={{
              htmlInput: {
                min: TRACE_FETCH_CONCURRENCY.MIN,
                max: TRACE_FETCH_CONCURRENCY.MAX,
                step: 1,
              },
            }}
            placeholder={String(TRACE_FETCH_CONCURRENCY.DEFAULT)}
            helperText={
              fetchConcurrencyError ??
              `How many trace bodies are requested from the tracing backend at once, ${TRACE_FETCH_CONCURRENCY.MIN}-${TRACE_FETCH_CONCURRENCY.MAX}. ` +
                `Leave blank for ${TRACE_FETCH_CONCURRENCY.DEFAULT}. Lower it if the backend rate-limits the fetch (HTTP 429).`
            }
          />

          {/* Which span attributes carry the Perfana headers: they differ per protocol and agent */}
          <TextField
            label="Test run ID attribute"
            value={formData.test_run_id_attribute}
            onChange={(e) => onFormChange('test_run_id_attribute', e.target.value)}
            disabled={saving}
            error={runAttributeError !== null}
            placeholder={`${attributePrefix}perfana-test-run-id`}
            helperText={
              runAttributeError ??
              `The span attribute that holds the test run ID. Leave blank for ${attributePrefix}perfana-test-run-id. ` +
                'For example, messaging.header.perfana_test_run_id for an IBM MQ load test.'
            }
          />
          <TextField
            label="Request name attribute"
            value={formData.request_name_attribute}
            onChange={(e) => onFormChange('request_name_attribute', e.target.value)}
            disabled={saving}
            error={requestAttributeError !== null}
            placeholder={`${attributePrefix}perfana-request-name`}
            helperText={
              requestAttributeError ??
              `The span attribute that holds scenario|transaction|sampler. Leave blank for ${attributePrefix}perfana-request-name.`
            }
          />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          onClick={onSubmit}
          variant="contained"
          startIcon={<SaveIcon />}
          disabled={
            saving ||
            sampleSizeError !== null ||
            fetchConcurrencyError !== null ||
            runAttributeError !== null ||
            requestAttributeError !== null
          }
        >
          {saving ? 'Saving...' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
