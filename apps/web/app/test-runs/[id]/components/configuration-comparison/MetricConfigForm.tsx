import React, { useState, useEffect } from 'react';
import {
  Box,
  Typography,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  TextField,
  Switch,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  FormControlLabel,
  RadioGroup,
  Radio,
  Button,
  Alert,
  CircularProgress,
  Paper,
  Grid
} from '@mui/material';
import {
  ADAPT_DEFAULT_CONFIG,
  AGGREGATION_OPTIONS,
  CLASSIFICATION_OPTIONS,
  DIRECTION_OPTIONS,
  directionOf,
  higherIsBetterOf,
  type Direction,
} from '@/lib/compare-config-options';
import type { ConfigScope } from '../anomaly-detection/types';
import { PromoteTemplateDialog } from './PromoteTemplateDialog';
import type { PromotedConfig } from './promote-template';

export interface MetricConfigData {
  rowKey: string;
  systemUnderTestId: string;
  testEnvironment: string;
  workload: string;
  applicationDashboardId: string;
  panelId: string;
  panelTitle: string;
  metricName: string | null;
  dashboardLabel: string;
  /** The row's dashboard uid (from its ADAPT result); without it a template can only match by panel title. */
  dashboardUid?: string | null;
  /** The run's organization and tags: they decide which profiles "Save as template" offers. */
  organizationId?: string | null;
  runTags?: string[];
  currentConfig?: {
    ignore?: boolean;
    metricClassification?: {
      classification: string;
      /** null: no direction, the series can only read increase/decrease. */
      higherIsBetter: boolean | null;
    };
    thresholds?: {
      aggregation: string;
      percentageThreshold: number | null;
      iqrThreshold: number | null;
      absoluteThreshold: number | null;
      /** Absent or null: the deployment's ADAPT_MIN_SAMPLE_COUNT. */
      minSampleCount?: number | null;
    };
    /** Absent or null: off, the series reads incomparable when the baseline has no row for it. */
    defaultValueIfControlGroupMissing?: number | null;
    configSource?: string;
  };
}

interface MetricConfigFormProps {
  configData: MetricConfigData;
  onSave: (
    rowKey: string,
    config: {
      ignore: boolean;
      metricClassification: {
        classification: string;
        higherIsBetter: boolean | null;
      };
      thresholds: {
        aggregation: string;
        /** Required: a stored null switches the percentage check off, and ADAPT needs it to fail a series. */
        percentageThreshold: number;
        iqrThreshold: number | null;
        absoluteThreshold: number | null;
        minSampleCount: number | null;
      };
      defaultValueIfControlGroupMissing: number | null;
    },
    scope: ConfigScope
  ) => Promise<unknown>;
  /**
   * Shows "Revert to template / defaults" when given: deletes the stored row at the chosen scope
   * ('metric' or 'panel'), which hands the series back to a template or to ADAPT's defaults.
   */
  onRevert?: (rowKey: string, scope: 'metric' | 'panel') => Promise<void>;
  onCancel: () => void;
  /** Shows "Save as template" when given; called with a confirmation once one is created. */
  onTemplateSaved?: (message: string) => void;
}

// Shared with the ADAPT template dialog (settings/profiles/adapt-templates), so both offer one list.
const classificationOptions = CLASSIFICATION_OPTIONS;
const aggregationOptions = AGGREGATION_OPTIONS;


export default function MetricConfigForm({
  configData,
  onSave,
  onCancel,
  onTemplateSaved,
  onRevert,
}: MetricConfigFormProps) {
  // Form state - determine scope based on existing config source or metricName availability
  const [scope, setScope] = useState<ConfigScope>(() => {
    // If we have existing config, use its source to determine scope
    // The stored values are 'metric' or 'panel' directly
    const configSource = configData?.currentConfig?.configSource;
    if (configSource === 'metric') {
      return 'metric';
    } else if (configSource === 'panel') {
      return 'panel';
    }
    // Otherwise, default based on whether we can configure at metric level
    return configData?.metricName && configData.metricName !== null ? 'metric' : 'panel';
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The form values "Save as template" was opened with; null while its dialog is closed.
  const [promoting, setPromoting] = useState<PromotedConfig | null>(null);
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [reverting, setReverting] = useState(false);

  // Ignore toggle state
  const [ignore, setIgnore] = useState<boolean>(false);

  // Metric Classification state
  const [classification, setClassification] = useState<string>('unclassified');
  const [direction, setDirection] = useState<Direction>('none');

  // Thresholds state
  const [aggregation, setAggregation] = useState<string>(ADAPT_DEFAULT_CONFIG.aggregation);
  const [percentageThreshold, setPercentageThreshold] = useState<string>('');
  const [iqrThreshold, setIqrThreshold] = useState<string>('');
  const [absoluteThreshold, setAbsoluteThreshold] = useState<string>('');
  // Empty: the deployment's ADAPT_MIN_SAMPLE_COUNT.
  const [minSampleCount, setMinSampleCount] = useState<string>('');
  // Text, so an empty field means "off" and a typed 0 means "compare against 0".
  const [defaultValue, setDefaultValue] = useState<string>('');

  // Initialize form state from current config
  useEffect(() => {
    if (configData) {
      // No config at all: what ADAPT applies to a series without a row, so an untouched save
      // stores the statistic and thresholds the worker already used.
      const config = configData.currentConfig || {
        metricClassification: {
          classification: ADAPT_DEFAULT_CONFIG.classification,
          higherIsBetter: ADAPT_DEFAULT_CONFIG.higherIsBetter
        },
        thresholds: {
          aggregation: ADAPT_DEFAULT_CONFIG.aggregation,
          percentageThreshold: ADAPT_DEFAULT_CONFIG.percentageThreshold,
          iqrThreshold: ADAPT_DEFAULT_CONFIG.iqrThreshold,
          absoluteThreshold: ADAPT_DEFAULT_CONFIG.absoluteThreshold,
          minSampleCount: null
        },
        ignore: false
      };

      // Reset and initialize ignore state from existing config
      setIgnore(configData.currentConfig?.ignore || false);

      // Reset and initialize metric classification
      setClassification(config.metricClassification?.classification || 'unclassified');
      // null and absent are both "no direction", which is ADAPT's default.
      setDirection(directionOf(config.metricClassification?.higherIsBetter));

      // Reset and initialize thresholds
      setAggregation(config.thresholds?.aggregation || ADAPT_DEFAULT_CONFIG.aggregation);
      setPercentageThreshold(config.thresholds?.percentageThreshold?.toString() || '');
      setIqrThreshold(config.thresholds?.iqrThreshold?.toString() || '');
      setAbsoluteThreshold(config.thresholds?.absoluteThreshold?.toString() || '');
      const storedMin = config.thresholds?.minSampleCount;
      setMinSampleCount(typeof storedMin === 'number' ? String(storedMin) : '');
      const storedDefault = configData.currentConfig?.defaultValueIfControlGroupMissing;
      setDefaultValue(typeof storedDefault === 'number' ? String(storedDefault) : '');


      // Determine scope based on existing config source or metric availability
      // The stored values are 'metric' or 'panel' directly
      if (config.configSource === 'metric') {
        setScope('metric');
      } else if (config.configSource === 'panel') {
        setScope('panel');
      } else {
        // Default based on whether we can configure at metric level
        setScope(configData?.metricName && configData.metricName !== null ? 'metric' : 'panel');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configData?.rowKey]);

  /** The form's values, or null (with the error shown) when a field does not hold a valid value. */
  const readValues = (): (PromotedConfig & { percentageThreshold: number }) | null => {
    // Required: a stored null switches the percentage check off, and ADAPT needs that check to
    // call any series a regression, so an empty field would silently make the metric unable to fail.
    const parsedPct = percentageThreshold.trim() === '' ? NaN : Number(percentageThreshold);
    if (!Number.isFinite(parsedPct) || parsedPct < 0) {
      setError('Enter a percentage threshold of 0 or more. Anomaly detection needs it to report a regression; the default is 15.');
      return null;
    }
    const trimmedMin = minSampleCount.trim();
    const parsedMin = trimmedMin === '' ? null : Number(trimmedMin);
    if (parsedMin !== null && (!Number.isInteger(parsedMin) || parsedMin < 1)) {
      setError('Minimum samples must be a whole number of at least 1, or empty for the deployment default.');
      return null;
    }
    const trimmedDefault = defaultValue.trim();
    const parsedDefault = trimmedDefault === '' ? null : Number(trimmedDefault);
    if (parsedDefault !== null && !Number.isFinite(parsedDefault)) {
      setError('The value to compare against without a baseline must be a number, or empty to leave it off.');
      return null;
    }
    return {
      ignore,
      classification,
      higherIsBetter: higherIsBetterOf(direction),
      aggregation,
      percentageThreshold: parsedPct,
      iqrThreshold: iqrThreshold ? parseFloat(iqrThreshold) : null,
      absoluteThreshold: absoluteThreshold ? parseFloat(absoluteThreshold) : null,
      minSampleCount: parsedMin,
      defaultValueIfControlGroupMissing: parsedDefault,
    };
  };

  const handlePromote = () => {
    const values = readValues();
    if (!values) return;
    setError(null);
    setPromoting(values);
  };

  const handleSave = async () => {
    const values = readValues();
    if (!values) return;

    setSaving(true);
    setError(null);

    try {
      const config = {
        ignore: values.ignore,
        metricClassification: {
          classification: values.classification,
          higherIsBetter: values.higherIsBetter,
        },
        thresholds: {
          aggregation: values.aggregation,
          percentageThreshold: values.percentageThreshold,
          iqrThreshold: values.iqrThreshold,
          absoluteThreshold: values.absoluteThreshold,
          minSampleCount: values.minSampleCount ?? null,
        },
        defaultValueIfControlGroupMissing: values.defaultValueIfControlGroupMissing,
      };

      await onSave(configData?.rowKey || '', config, scope);
    } catch (err) {
      setError(err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to save configuration');
    } finally {
      setSaving(false);
    }
  };

  const revertScope: 'metric' | 'panel' | null = scope === 'all-dashboards' ? null : scope;

  const handleRevert = async () => {
    if (!onRevert || !revertScope) return;
    setReverting(true);
    setError(null);
    try {
      await onRevert(configData?.rowKey || '', revertScope);
      setConfirmRevert(false);
    } catch (err) {
      setConfirmRevert(false);
      setError(err && typeof err === 'object' && 'message' in err ? (err as Error).message : 'Failed to revert the configuration');
    } finally {
      setReverting(false);
    }
  };

  // If no configData, return early
  if (!configData) {
    return <Typography>No data available</Typography>;
  }


  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {/* Error Alert */}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {/* Scope Selection */}
      <Paper sx={{ p: 2 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1.5 }}>
          Configuration Scope
        </Typography>
        <FormControl component="fieldset">
          <RadioGroup
            value={scope}
            onChange={(e) => setScope(e.target.value as ConfigScope)}
          >
            <FormControlLabel
              value="metric"
              control={<Radio size="small" />}
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    Single Metric
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Apply to: {configData?.metricName || 'N/A'}
                  </Typography>
                </Box>
              }
              disabled={!configData?.metricName}
            />
            <FormControlLabel
              value="panel"
              control={<Radio size="small" />}
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    Entire Panel
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Apply to all metrics in: {configData?.panelTitle}
                  </Typography>
                </Box>
              }
            />
            <FormControlLabel
              value="all-dashboards"
              control={<Radio size="small" />}
              label={
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    This Panel On All Dashboards
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Apply to all metrics in: {configData?.panelTitle}, on every dashboard of this workload
                  </Typography>
                </Box>
              }
            />
          </RadioGroup>
        </FormControl>
      </Paper>

      {/* Ignore Metric Toggle */}
      <Paper sx={{ p: 2 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1.5 }}>
          Metric Control
        </Typography>
        <FormControlLabel
          control={
            <Switch
              checked={ignore}
              onChange={(e) => setIgnore(e.target.checked)}
              color="warning"
            />
          }
          label={
            <Box>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                Ignore Metric
              </Typography>
              <Typography variant="caption" color="text.secondary">
                When enabled, this metric will be excluded from anomaly detection analysis
              </Typography>
            </Box>
          }
        />
      </Paper>

      {/* Metric Classification Section */}
      <Paper sx={{ p: 2 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1.5 }}>
          Metric Classification
        </Typography>
        <Grid container spacing={2}>
          <Grid size={{ xs: 12, md: 8 }}>
            <FormControl fullWidth>
              <InputLabel>Classification Category</InputLabel>
              <Select
                value={classification}
                onChange={(e) => setClassification(e.target.value)}
                label="Classification Category"
                size="small"
              >
                {classificationOptions.map((option) => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <FormControl fullWidth>
              <InputLabel id="adapt-direction-label">Direction</InputLabel>
              <Select
                labelId="adapt-direction-label"
                value={direction}
                onChange={(e) => setDirection(e.target.value as Direction)}
                label="Direction"
                size="small"
              >
                {DIRECTION_OPTIONS.map((option) => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Grid>
        </Grid>
      </Paper>

      {/* Thresholds Configuration Section */}
      <Paper sx={{ p: 2 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1.5 }}>
          Anomaly Detection Thresholds
        </Typography>

        {/* Aggregation Method */}
        <FormControl fullWidth sx={{ mb: 2 }}>
          <InputLabel>Aggregation Method</InputLabel>
          <Select
            value={aggregation}
            onChange={(e) => setAggregation(e.target.value)}
            label="Aggregation Method"
            size="small"
          >
            {aggregationOptions.map((option) => (
              <MenuItem key={option.value} value={option.value}>
                {option.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        {/* Threshold Values */}
        <Grid container spacing={1.5}>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField
              fullWidth
              label="Percentage Threshold (%)"
              type="number"
              size="small"
              required
              value={percentageThreshold}
              onChange={(e) => setPercentageThreshold(e.target.value)}
              placeholder="e.g., 15"
              helperText="Required. Change needed to count, default 15"
            />
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField
              fullWidth
              label="IQR Threshold"
              type="number"
              size="small"
              value={iqrThreshold}
              onChange={(e) => setIqrThreshold(e.target.value)}
              placeholder="e.g., 1.5"
              helperText="Interquartile range multiplier"
            />
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField
              fullWidth
              label="Absolute Threshold"
              type="number"
              size="small"
              value={absoluteThreshold}
              onChange={(e) => setAbsoluteThreshold(e.target.value)}
              placeholder="e.g., 100"
              helperText="Absolute value threshold"
            />
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField
              fullWidth
              label="Minimum samples"
              type="number"
              size="small"
              value={minSampleCount}
              onChange={(e) => setMinSampleCount(e.target.value)}
              placeholder="Default"
              slotProps={{ htmlInput: { min: 1, step: 1 } }}
              helperText="Fewer read as incomparable; empty for the default"
            />
          </Grid>
        </Grid>
      </Paper>

      {/* No baseline */}
      <Paper sx={{ p: 2 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 1 }}>
          When the baseline has no data
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          A series with no data in any baseline run is reported as incomparable. Enter a value to compare it
          against instead, for example 0 for an error count that should stay at zero. The thresholds above
          apply, except the IQR threshold, which needs a baseline. A baseline with too few samples is still
          reported as incomparable.
        </Typography>
        <TextField
          label="Compare against"
          type="number"
          size="small"
          value={defaultValue}
          onChange={(e) => setDefaultValue(e.target.value)}
          placeholder="Off"
          helperText="Leave empty to report incomparable"
          sx={{ maxWidth: 260 }}
        />
      </Paper>

      {/* Action Buttons */}
      <Box sx={{ display: 'flex', gap: 2, justifyContent: 'flex-end', pt: 1, flexWrap: 'wrap' }}>
        {onRevert && (
          <Button
            variant="text"
            color="warning"
            onClick={() => setConfirmRevert(true)}
            disabled={saving || reverting || !revertScope}
            sx={onTemplateSaved ? undefined : { mr: 'auto' }}
            title={revertScope
              ? 'Delete the setting saved at this scope, so a template or the anomaly detection defaults apply again'
              : 'Pick Single Metric or Entire Panel to revert'}
          >
            Revert to template / defaults
          </Button>
        )}
        {onTemplateSaved && (
          <Button
            variant="text"
            onClick={handlePromote}
            disabled={saving}
            sx={{ mr: 'auto' }}
            title="Make these settings a template for other workloads; this row is not changed"
          >
            Save as template
          </Button>
        )}
        <Button
          variant="outlined"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={handleSave}
          disabled={saving}
          startIcon={saving ? <CircularProgress size={16} /> : null}
        >
          {saving ? 'Saving...' : 'Save Configuration'}
        </Button>
      </Box>

      {onRevert && (
        <Dialog open={confirmRevert} onClose={() => !reverting && setConfirmRevert(false)} maxWidth="xs">
          <DialogTitle>Revert to template / defaults?</DialogTitle>
          <DialogContent>
            <DialogContentText>
              {revertScope === 'panel'
                ? `This deletes the setting saved for the whole panel "${configData.panelTitle}". Every series on it without a setting of its own goes back to a panel template, if one matches, or to the anomaly detection defaults.`
                : `This deletes the setting saved for ${configData.metricName ?? 'this series'}. It goes back to the panel's setting, a template, or the anomaly detection defaults.`}
              {' '}A template is applied again when the next test run of this workload completes. Results already
              computed with the deleted setting are marked outdated until you re-evaluate.
            </DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirmRevert(false)} disabled={reverting} color="inherit">Cancel</Button>
            <Button onClick={handleRevert} disabled={reverting} color="warning" variant="contained">
              {reverting ? 'Reverting...' : 'Revert'}
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {onTemplateSaved && promoting && (
        <PromoteTemplateDialog
          open
          source={{
            dashboardUid: configData.dashboardUid,
            dashboardLabel: configData.dashboardLabel,
            panelId: configData.panelId,
            panelTitle: configData.panelTitle,
            metricName: configData.metricName,
          }}
          config={promoting}
          formScope={scope}
          run={{ organizationId: configData.organizationId, tags: configData.runTags }}
          onClose={() => setPromoting(null)}
          onSaved={(label) => {
            setPromoting(null);
            onTemplateSaved(`Saved as an anomaly detection template in ${label}. It applies from the next completed run.`);
          }}
        />
      )}
    </Box>
  );
}