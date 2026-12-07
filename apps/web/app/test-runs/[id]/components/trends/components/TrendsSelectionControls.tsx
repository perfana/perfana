'use client';

import React from 'react';
import {
  Box,
  Typography,
  Autocomplete,
  TextField,
  Button,
} from '@mui/material';
import { BookmarkBorder } from '@mui/icons-material';
import {
  ApplicationDashboard,
  Panel,
  TrendsSeries,
  TIME_RANGE_OPTIONS,
  EVALUATE_TYPE_OPTIONS,
} from '../types';
import { toDatetimeLocalValue, fromDatetimeLocalValue } from '@/lib/datetime-local';

/**
 * The view controls above the Trends chart: time range and aggregation.
 *
 * The dashboards → panels → series cascade used to sit here, permanently open above the
 * chart. It is in the chart card's `+ add series` slot now, so the chart is the first
 * thing on screen rather than the third.
 */
interface TrendsSelectionControlsProps {
  addedSeries: TrendsSeries[];
  /** First picked dashboard/panel, kept for preset saving. */
  selectedDashboard: ApplicationDashboard | null;
  selectedMetric: Panel | null;

  // Time range
  timeRange: (typeof TIME_RANGE_OPTIONS)[number];
  onTimeRangeChange: (range: (typeof TIME_RANGE_OPTIONS)[number]) => void;
  customTimeRange: { from: Date; to: Date };
  onCustomTimeRangeChange: (field: 'from' | 'to', date: Date | null) => void;
  /** Where a relative range ends (the viewed run's end), or null while the run is still going. */
  rangeEnd?: Date | null;

  // Evaluate type
  evaluateType: string;
  onEvaluateTypeChange: (type: string) => void;

  // Presets
  onSavePresetClick: () => void;
}

export function TrendsSelectionControls({
  addedSeries,
  selectedDashboard,
  selectedMetric,
  timeRange,
  onTimeRangeChange,
  customTimeRange,
  onCustomTimeRangeChange,
  rangeEnd,
  evaluateType,
  onEvaluateTypeChange,
  onSavePresetClick,
}: TrendsSelectionControlsProps) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {/* Time Range and Evaluate Type Row */}
      {addedSeries.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'flex-start' }}>
          {/* Time Range Selection */}
          <Autocomplete
            options={[...TIME_RANGE_OPTIONS]}
            getOptionLabel={(option) => option.label}
            value={timeRange}
            onChange={(_, newValue) => newValue && onTimeRangeChange(newValue)}
            isOptionEqualToValue={(option, value) => option.value === value.value}
            sx={{ flex: '1 1 200px' }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Time range"
                variant="outlined"
                fullWidth
                // A relative range is counted back from this run, not from now: say so, or
                // "Last week" on a run from March reads as the wrong week.
                helperText={timeRange.value !== 'custom' && rangeEnd
                  ? `Up to this run (${rangeEnd.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })})`
                  : undefined}
              />
            )}
          />

          {/* Evaluate Type Selection */}
          <Autocomplete
            options={[...EVALUATE_TYPE_OPTIONS]}
            getOptionLabel={(option) => option.label}
            value={EVALUATE_TYPE_OPTIONS.find(option => option.value === evaluateType)}
            onChange={(_, newValue) => newValue && onEvaluateTypeChange(newValue.value)}
            sx={{ flex: '1 1 200px' }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Aggregation"
                variant="outlined"
                fullWidth
              />
            )}
            renderOption={(props, option) => {
              const { key, ...otherProps } = props;
              return (
                <Box component="li" key={key} {...otherProps}>
                  <Box>
                    <Typography variant="body1">{option.label}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {option.description}
                    </Typography>
                  </Box>
                </Box>
              );
            }}
          />

          {/* Save Preset Button */}
          <Box sx={{ flexShrink: 0 }}>
            <Button
              variant="outlined"
              size="medium"
              startIcon={<BookmarkBorder />}
              onClick={onSavePresetClick}
              disabled={addedSeries.length === 0 && (!selectedDashboard || !selectedMetric)}
              sx={{
                height: '56px',
                borderColor: 'primary.main',
                color: 'primary.main',
                transition: 'all 0.2s ease',
                '&:hover': {
                  transform: 'translateY(-1px)',
                  borderColor: 'primary.dark',
                  backgroundColor: 'primary.main',
                  color: 'primary.contrastText'
                }
              }}
            >
              Save as preset
            </Button>
          </Box>
        </Box>
      )}

      {/* Custom Time Range Pickers */}
      {timeRange.value === 'custom' && (
        <Box sx={{ display: 'flex', gap: 2 }}>
          <TextField
            label="From"
            type="datetime-local"
            value={toDatetimeLocalValue(customTimeRange.from)}
            onChange={(e) => onCustomTimeRangeChange('from', fromDatetimeLocalValue(e.target.value))}
            variant="outlined"
            fullWidth
            InputLabelProps={{
              shrink: true,
            }}
          />
          <TextField
            label="To"
            type="datetime-local"
            value={toDatetimeLocalValue(customTimeRange.to)}
            onChange={(e) => onCustomTimeRangeChange('to', fromDatetimeLocalValue(e.target.value))}
            variant="outlined"
            fullWidth
            InputLabelProps={{
              shrink: true,
            }}
          />
        </Box>
      )}
    </Box>
  );
}
