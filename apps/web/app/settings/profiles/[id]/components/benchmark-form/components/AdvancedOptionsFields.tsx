'use client';

import React from 'react';
import {
  Grid,
  TextField,
  FormControlLabel,
  Checkbox,
  FormHelperText,
  InputAdornment,
  Chip,
} from '@mui/material';
import { getUnit } from '@/lib/units';
import { GrafanaPanel } from '../types';
import { parseValueWithUnit } from '../utils';

interface AdvancedOptionsFieldsProps {
  excludeRampUpTime: boolean;
  averageAll: boolean;
  matchPattern: string;
  validateWithDefaultIfNoData: boolean;
  validateWithDefaultIfNoDataValue: string;
  selectedPanel: GrafanaPanel | null;
  validationErrors: Record<string, string>;
  onExcludeRampUpTimeChange: (value: boolean) => void;
  onAverageAllChange: (value: boolean) => void;
  onMatchPatternChange: (value: string) => void;
  onValidateWithDefaultChange: (value: boolean) => void;
  onDefaultValueChange: (value: string) => void;
}

export function AdvancedOptionsFields({
  excludeRampUpTime,
  averageAll,
  matchPattern,
  validateWithDefaultIfNoData,
  validateWithDefaultIfNoDataValue,
  selectedPanel,
  validationErrors,
  onExcludeRampUpTimeChange,
  onAverageAllChange,
  onMatchPatternChange,
  onValidateWithDefaultChange,
  onDefaultValueChange,
}: AdvancedOptionsFieldsProps) {
  // Get unit display for default value
  const parsedDefaultValue = parseValueWithUnit(validateWithDefaultIfNoDataValue);
  const panelUnit = selectedPanel?.yAxesFormat ? getUnit(selectedPanel.yAxesFormat) : null;

  return (
    <>
      {/* Apply to analysis timerange only */}
      <Grid size={{ xs: 12, md: 6 }}>
        <FormControlLabel
          control={
            <Checkbox
              checked={excludeRampUpTime}
              onChange={(e) => onExcludeRampUpTimeChange(e.target.checked)}
              color="primary"
            />
          }
          label="Apply to analysis timerange only"
        />
        <FormHelperText sx={{ ml: 0, mt: 0.5 }}>
          Only data within the configured analysis timerange is used for SLO evaluation
        </FormHelperText>
      </Grid>

      {/* Average All Values */}
      <Grid size={{ xs: 12, md: 6 }}>
        <FormControlLabel
          control={
            <Checkbox
              checked={averageAll}
              onChange={(e) => onAverageAllChange(e.target.checked)}
              color="primary"
            />
          }
          label="Average All Values"
        />
        <FormHelperText sx={{ ml: 0, mt: 0.5 }}>
          Also fail the SLO when the average across all matching series misses the threshold. Each series is
          still judged on its own, and any failing series fails the SLO
        </FormHelperText>
      </Grid>

      {/* Match Pattern */}
      <Grid size={{ xs: 12, md: 6 }}>
        <TextField
          fullWidth
          label="Match Pattern"
          value={matchPattern}
          onChange={(e) => onMatchPatternChange(e.target.value)}
          placeholder="e.g. transaction_*, /api/v1/*"
          helperText="Optional regex pattern to match specific metrics"
        />
      </Grid>

      {/* Use Default If No Data */}
      <Grid size={{ xs: 12, md: 6 }}>
        <FormControlLabel
          control={
            <Checkbox
              checked={validateWithDefaultIfNoData}
              onChange={(e) => onValidateWithDefaultChange(e.target.checked)}
              color="primary"
            />
          }
          label="Use Default If No Data"
        />
        <FormHelperText sx={{ ml: 0, mt: 0.5 }}>
          Use default value when no metric data is available
        </FormHelperText>
      </Grid>

      {/* Default Value If No Data */}
      {validateWithDefaultIfNoData && (
        <Grid size={{ xs: 12, md: 6 }}>
          <TextField
            fullWidth
            label="Default Value If No Data"
            type="text"
            value={validateWithDefaultIfNoDataValue}
            onChange={(e) => onDefaultValueChange(e.target.value)}
            placeholder="e.g. 0, 100ms, 0.99"
            error={!!validationErrors.validateWithDefaultIfNoDataValue}
            helperText={validationErrors.validateWithDefaultIfNoDataValue || 'Default value to use when no data is available'}
            InputProps={{
              endAdornment: (parsedDefaultValue.unit || panelUnit?.format) ? (
                <InputAdornment position="end">
                  <Chip
                    label={parsedDefaultValue.unit || panelUnit?.format || ''}
                    size="small"
                    color={parsedDefaultValue.unit ? 'primary' : 'default'}
                    variant="outlined"
                  />
                </InputAdornment>
              ) : null,
            }}
          />
        </Grid>
      )}
    </>
  );
}
