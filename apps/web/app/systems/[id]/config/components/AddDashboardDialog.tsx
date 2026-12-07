import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Typography,
  TextField,
  Autocomplete,
  CircularProgress,
  Alert
} from '@mui/material';
import { GrafanaDashboard, VariableValue } from './types';
import { authenticatedFetch } from '@/lib/api';
import { DashboardVariable, DashboardVariableOption } from '@/lib/types';
import VariableValuesField, { variableValuesError } from './VariableValuesField';

interface AddDashboardDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (dashboardId: string, label: string, variables: VariableValue[]) => Promise<void>;
  availableDashboards: GrafanaDashboard[];
  /** Why the picker is empty (no instance, a failed fetch, nothing synchronised). */
  availableDashboardsNotice?: string | null;
  /** The picker's list is being fetched. */
  availableDashboardsLoading?: boolean;
  systemName?: string;
  environment?: string;
  loading: boolean;
}

export default function AddDashboardDialog({
  open,
  onClose,
  onSubmit,
  availableDashboards,
  availableDashboardsNotice = null,
  availableDashboardsLoading = false,
  systemName,
  environment,
  loading
}: AddDashboardDialogProps) {
  const [selectedDashboard, setSelectedDashboard] = useState<GrafanaDashboard | null>(null);
  const [dashboardLabel, setDashboardLabel] = useState('');
  const [variableValues, setVariableValues] = useState<Record<string, string[]>>({});
  const [variableOptions, setVariableOptions] = useState<Record<string, DashboardVariableOption[]>>({});
  const [loadingVariables, setLoadingVariables] = useState<Record<string, boolean>>({});
  const [variableErrors, setVariableErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Reset form when dialog opens
  useEffect(() => {
    if (open) {
      setSubmitError(null);
      setSelectedDashboard(null);
      setDashboardLabel('');
      setVariableValues({});
      setVariableOptions({});
      setLoadingVariables({});
      setVariableErrors({});
    }
  }, [open]);

  const handleDashboardSelection = async (dashboard: GrafanaDashboard | null) => {
    setSelectedDashboard(dashboard);
    setDashboardLabel(dashboard ? `${dashboard.name} - ${environment}` : '');
    setVariableValues({});
    setVariableOptions({});
    setLoadingVariables({});
    setVariableErrors({});

    if (dashboard && dashboard.templating_variables) {
      // Initialize variable values and start fetching options
      const initialValues: Record<string, string[]> = {};
      const initialLoading: Record<string, boolean> = {};
      
      dashboard.templating_variables.forEach(variable => {
        initialValues[variable.name] = [];
        initialLoading[variable.name] = true;
      });
      
      setVariableValues(initialValues);
      setLoadingVariables(initialLoading);
      
      // Fetch variable options from Grafana
      for (const variable of dashboard.templating_variables) {
        await fetchVariableOptions(variable, dashboard);
      }
    }
  };

  const handleVariableChange = (variableName: string, values: string[]) => {
    setVariableValues(prev => ({
      ...prev,
      [variableName]: values
    }));
  };

  // Only the variable's name is used; callers pass either a stored
  // DashboardVariable or a Grafana templating variable, which lacks `values`.
  const fetchVariableOptions = async (variable: Pick<DashboardVariable, 'name'>, dashboard: GrafanaDashboard) => {
    try {
      const response = await authenticatedFetch(`/grafana/dashboards/variable-values`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          grafanaDashboardId: dashboard.id,
          variableName: variable.name,
          system: systemName,
          environment: environment,
          existingVariables: variableValues
        }),
      });

      if (response.ok) {
        const data = await response.json();
        setVariableOptions(prev => ({
          ...prev,
          [variable.name]: data
        }));
        
        // Pre-select values based on configuration scope
        preSelectVariableValue(variable.name, data);
      } else {
        const reason = await variableValuesError(response);
        console.error(`Failed to fetch values for variable ${variable.name}:`, reason);
        setVariableErrors(prev => ({ ...prev, [variable.name]: reason }));
        setVariableOptions(prev => ({
          ...prev,
          [variable.name]: []
        }));
        
        // Still attempt pre-selection even if no options are available
        preSelectVariableValue(variable.name, []);
      }
      
    } catch (error) {
      console.error(`Error fetching values for variable ${variable.name}:`, error);
      setVariableErrors(prev => ({
        ...prev,
        [variable.name]: error instanceof Error ? error.message : 'the request could not be sent',
      }));
      setVariableOptions(prev => ({
        ...prev,
        [variable.name]: []
      }));
      
      // Still attempt pre-selection even if there was an error
      preSelectVariableValue(variable.name, []);
    } finally {
      setLoadingVariables(prev => ({
        ...prev,
        [variable.name]: false
      }));
    }
  };

  const preSelectVariableValue = (variableName: string, options: DashboardVariableOption[]) => {
    // Check if this variable should be pre-selected based on configuration scope
    let preSelectedValue: string | null = null;
    
    // Priority 1: Pre-select system_under_test variable with systemName
    if (variableName === 'system_under_test' && systemName) {
      preSelectedValue = systemName;
    }
    
    // Priority 2: Pre-select test_environment variable with environment
    else if (variableName === 'test_environment' && environment) {
      preSelectedValue = environment;
    }
    
    // Priority 3: Auto-select if there's only one option available
    else if (options.length === 1) {
      const singleOption = options[0];
      preSelectedValue = typeof singleOption === 'string'
        ? singleOption
        : singleOption.value;
      
      console.info(`Auto-selected single option "${preSelectedValue}" for variable "${variableName}"`);
    }
    
    if (preSelectedValue) {
      // Check if the value exists in the options (for validation)
      const optionExists = options.some(option => {
        const optionValue = typeof option === 'string' ? option : (option.value || option.label || option);
        return optionValue === preSelectedValue;
      });
      
      // Pre-select the value regardless of whether it exists in options (freeSolo allows custom values)
      setVariableValues(prev => ({
        ...prev,
        [variableName]: [preSelectedValue as string]
      }));
      
      if (!optionExists && options.length > 0) {
        console.info(`Pre-selected value "${preSelectedValue}" for variable "${variableName}" not found in fetched options, but setting anyway due to freeSolo mode.`);
      }
    }
  };

  const handleSubmit = async () => {
    if (!selectedDashboard || !dashboardLabel.trim()) return;

    const variables: VariableValue[] = Object.entries(variableValues).map(([name, values]) => ({
      name,
      values
    }));

    setSubmitError(null);
    try {
      await onSubmit(selectedDashboard.id, dashboardLabel, variables);
    } catch (err) {
      // The dialog stays open with the form intact; say why the save was refused.
      setSubmitError(
        err && typeof err === 'object' && 'message' in err
          ? (err as Error).message
          : 'Failed to add dashboard configuration',
      );
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        Add Dashboard Configuration
        <Typography variant="body2" color="text.secondary">
          Configure a Grafana dashboard for {systemName} - {environment}
        </Typography>
      </DialogTitle>
      <DialogContent>
        <Box sx={{ pt: 2 }}>
          {availableDashboardsNotice && !availableDashboardsLoading && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {availableDashboardsNotice}
            </Alert>
          )}
          {/* Dashboard Selection */}
          <Autocomplete
            options={availableDashboards}
            getOptionLabel={(option) => option.name}
            value={selectedDashboard}
            onChange={(_, newValue) => handleDashboardSelection(newValue)}
            loading={loading || availableDashboardsLoading}
            loadingText="Loading Grafana dashboards…"
            noOptionsText={availableDashboardsNotice ?? 'No Grafana dashboards found'}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Select Grafana Dashboard"
                variant="outlined"
                fullWidth
                sx={{ mb: 3 }}
                InputProps={{
                  ...params.InputProps,
                  endAdornment: (
                    <>
                      {loading || availableDashboardsLoading ? <CircularProgress size={20} /> : null}
                      {params.InputProps.endAdornment}
                    </>
                  ),
                }}
              />
            )}
            renderOption={(props, option) => {
              const { key: _key, ...otherProps } = props;
              return (
                <Box component="li" key={option.id} {...otherProps}>
                  <Box>
                    <Typography variant="body1">{option.name}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {option.uri} • {option.datasource_type}
                    </Typography>
                  </Box>
                </Box>
              );
            }}
          />

          {/* Dashboard Label */}
          {selectedDashboard && (
            <TextField
              label="Dashboard Label"
              value={dashboardLabel}
              onChange={(e) => setDashboardLabel(e.target.value)}
              fullWidth
              sx={{ mb: 3 }}
              helperText="A descriptive label for this dashboard configuration"
            />
          )}

          {/* Templating Variables */}
          {selectedDashboard && selectedDashboard.templating_variables && selectedDashboard.templating_variables.length > 0 && (
            <Box>
              <Typography variant="h6" sx={{ mb: 2 }}>
                Configure Variables
              </Typography>
              {selectedDashboard.templating_variables.map((variable) => (
                <Box key={variable.name} sx={{ mb: 3 }}>
                  <Typography variant="subtitle1" sx={{ mb: 1 }}>
                    {variable.name}
                    <Typography variant="body2" color="text.secondary" component="span" sx={{ ml: 1 }}>
                      ({variable.type})
                    </Typography>
                  </Typography>
                  
                  {loadingVariables[variable.name] ? (
                    <Box sx={{ display: 'flex', alignItems: 'center', p: 2 }}>
                      <CircularProgress size={20} />
                      <Typography variant="body2" sx={{ ml: 1 }}>
                        Loading values...
                      </Typography>
                    </Box>
                  ) : (
                    <VariableValuesField
                      name={variable.name}
                      value={variableValues[variable.name] || []}
                      onChange={(values) => handleVariableChange(variable.name, values)}
                      options={variableOptions[variable.name] || []}
                      fetchError={variableErrors[variable.name]}
                      query={variable.query}
                    />
                  )}
                </Box>
              ))}
            </Box>
          )}

          {submitError && (
            <Alert severity="error" sx={{ mt: 2 }} onClose={() => setSubmitError(null)}>
              {submitError}
            </Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>
          Cancel
        </Button>
        <Button 
          onClick={handleSubmit} 
          variant="contained"
          disabled={!selectedDashboard || !dashboardLabel.trim() || loading}
          startIcon={loading ? <CircularProgress size={16} /> : null}
        >
          {loading ? 'Adding...' : 'Add Dashboard'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}