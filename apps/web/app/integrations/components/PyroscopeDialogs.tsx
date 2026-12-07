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
} from '@mui/material';
import { UseFormReturn } from 'react-hook-form';
import { PyroscopeInstance } from '@/lib/pyroscope';
import { CreatePyroscopeInstanceFormData } from '@/lib/validations';

interface PyroscopeFormDialogProps {
  open: boolean;
  isEdit: boolean;
  form: UseFormReturn<CreatePyroscopeInstanceFormData>;
  testingConnection: boolean;
  proxyConfigured: boolean;
  /** Editing an instance that has a stored password: a blank password field keeps it. */
  hasStoredPassword?: boolean;
  onClose: () => void;
  onSubmit: (data: CreatePyroscopeInstanceFormData) => void;
  onTestConnection: (data: CreatePyroscopeInstanceFormData) => void;
}

export function PyroscopeFormDialog({
  open,
  isEdit,
  form,
  testingConnection,
  proxyConfigured,
  hasStoredPassword = false,
  onClose,
  onSubmit,
  onTestConnection,
}: PyroscopeFormDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <DialogTitle>
          {isEdit ? 'Edit Pyroscope Instance' : 'Add Pyroscope Instance'}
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
              placeholder="e.g., Production Pyroscope"
              fullWidth
              variant="outlined"
              sx={{ mb: 2 }}
              {...form.register('label')}
              error={!!form.formState.errors.label}
              helperText={form.formState.errors.label?.message}
            />
            <TextField
              label="Pyroscope URL"
              placeholder="https://pyroscope.example.com"
              fullWidth
              variant="outlined"
              sx={{ mb: 2 }}
              {...form.register('pyroscopeUrl')}
              error={!!form.formState.errors.pyroscopeUrl}
              helperText={form.formState.errors.pyroscopeUrl?.message || "URL to your Pyroscope instance"}
            />
            <TextField
              label="Backend API URL (Optional)"
              placeholder="http://localhost:4040"
              fullWidth
              variant="outlined"
              sx={{ mb: 2 }}
              {...form.register('backendUrl')}
              error={!!form.formState.errors.backendUrl}
              helperText={form.formState.errors.backendUrl?.message || "URL the Perfana server calls for the flame graph analysis, if it differs from the one above (e.g., an internal address). Leave empty to use the Pyroscope URL."}
            />
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
              Login (Optional)
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
              Basic auth for the calls Perfana makes from the server: the flame graph analysis and
              Test Connection. For Grafana Cloud Pyroscope, use the stack&apos;s user ID and an access
              policy token. The flame graph itself opens in your browser, so you still need to be able
              to log in to Pyroscope yourself.
            </Typography>
            <TextField
              label="Username"
              fullWidth
              variant="outlined"
              autoComplete="off"
              sx={{ mb: 2 }}
              {...form.register('username')}
              error={!!form.formState.errors.username}
              helperText={form.formState.errors.username?.message
                || (isEdit ? 'Clear the username to stop sending a login' : undefined)}
            />
            <TextField
              label="Password"
              type="password"
              fullWidth
              variant="outlined"
              autoComplete="new-password"
              placeholder={isEdit && hasStoredPassword ? 'Leave blank to keep the stored password' : undefined}
              sx={{ mb: 2 }}
              {...form.register('password')}
              error={!!form.formState.errors.password}
              helperText={form.formState.errors.password?.message
                || (isEdit && hasStoredPassword
                  ? 'A password is stored. Changing the URL needs it entered again.'
                  : 'Stored encrypted. Perfana never shows it again.')}
            />
            <FormControlLabel
              control={
                <Switch
                  checked={form.watch('pyroscopeStandAlone')}
                  onChange={(e) => form.setValue('pyroscopeStandAlone', e.target.checked)}
                />
              }
              label="Standalone Mode"
              sx={{ mb: 1 }}
            />
            <Typography variant="caption" color="text.secondary" display="block">
              Enable if Pyroscope is running in standalone mode (not integrated with Grafana)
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

interface PyroscopeDeleteDialogProps {
  open: boolean;
  instance: PyroscopeInstance | null;
  onClose: () => void;
  onConfirm: (instanceId: string) => void;
}

export function PyroscopeDeleteDialog({
  open,
  instance,
  onClose,
  onConfirm,
}: PyroscopeDeleteDialogProps) {
  return (
    <Dialog open={open} onClose={onClose}>
      <DialogTitle>Delete Pyroscope Instance</DialogTitle>
      <DialogContent>
        <Typography>
          {`Are you sure you want to delete the Pyroscope instance "${instance?.label}"? This action cannot be undone.`}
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
