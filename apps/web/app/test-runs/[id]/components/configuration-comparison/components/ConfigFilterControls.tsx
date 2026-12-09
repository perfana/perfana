'use client';

import React from 'react';
import {
  Box,
  Typography,
  Chip,
  Autocomplete,
  TextField,
  IconButton,
  Button,
  Switch,
  FormControlLabel,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material';
import {
  ConfigComparison,
  DEFAULT_STATUS_VIEW,
  RelatedTestRun,
  STATUS_VIEW_OPTIONS,
  StatusView,
} from '../types';
import { getTestRunDisplayText, getTestRunSecondaryInfo, filterComparisons, isIgnoredComparison } from '../utils/comparison-formatters';

interface ConfigFilterControlsProps {
  relatedTestRuns: RelatedTestRun[];
  selectedRelatedTestRun: string;
  selectedConfigLoading: boolean;
  onRelatedTestRunChange: (testRunId: string) => void;
  allTags: string[];
  selectedTags: string[];
  onTagsChange: (tags: string[]) => void;
  keyFilter: string;
  onKeyFilterChange: (value: string) => void;
  statusView: StatusView;
  onStatusViewChange: (view: StatusView) => void;
  includeIgnored: boolean;
  onIncludeIgnoredChange: (include: boolean) => void;
  configComparisons: ConfigComparison[];
  filteredComparisons: ConfigComparison[];
  configLoading: boolean;
}

export function ConfigFilterControls({
  relatedTestRuns,
  selectedRelatedTestRun,
  selectedConfigLoading,
  onRelatedTestRunChange,
  allTags,
  selectedTags,
  onTagsChange,
  keyFilter,
  onKeyFilterChange,
  statusView,
  onStatusViewChange,
  includeIgnored,
  onIncludeIgnoredChange,
  configComparisons,
  filteredComparisons,
  configLoading,
}: ConfigFilterControlsProps) {
  // Counts follow the key and tag filters, so each number is what that view would show.
  const countFor = (view: StatusView) =>
    filterComparisons(configComparisons, view, includeIgnored, selectedTags, keyFilter).length;
  const ignoredCount = filterComparisons(configComparisons, 'all', true, selectedTags, keyFilter)
    .filter(isIgnoredComparison).length;
  const activeView = STATUS_VIEW_OPTIONS.find(option => option.value === statusView);
  const isDefaultStatus = statusView === DEFAULT_STATUS_VIEW && !includeIgnored;

  return (
    <>
      {/* Related Test Runs Dropdown */}
      {relatedTestRuns.length > 0 && (
        <Box sx={{ mb: 3 }}>
          <Autocomplete
            options={relatedTestRuns}
            getOptionLabel={getTestRunDisplayText}
            value={selectedRelatedTestRun
              ? relatedTestRuns.find(tr => tr.test_run_id === selectedRelatedTestRun) || null
              : null}
            onChange={(_, newValue) => onRelatedTestRunChange(newValue?.test_run_id || '')}
            renderInput={(params) => (
              <TextField
                {...params}
                variant="outlined"
                label="Select Test Run for Configuration Comparison"
                placeholder={selectedConfigLoading ? "Loading..." : "Select a test run to compare"}
                fullWidth
                helperText={
                  selectedRelatedTestRun
                    ? `Comparing with: ${selectedRelatedTestRun}`
                    : `Select from ${relatedTestRuns.length} available test runs`
                }
              />
            )}
            renderOption={(props, option) => {
              const { key, ...otherProps } = props;
              return (
                <Box component="li" key={key} {...otherProps}>
                  <Box sx={{ width: '100%' }}>
                    <Typography variant="body1" sx={{ fontWeight: 600 }}>
                      {option.test_run_id}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {new Date(option.start_time || option.created_at).toLocaleString('en-US', {
                        year: 'numeric', month: 'short', day: 'numeric',
                        hour: '2-digit', minute: '2-digit'
                      })}
                    </Typography>
                    {getTestRunSecondaryInfo(option) && (
                      <Typography variant="caption" color="text.secondary">
                        {getTestRunSecondaryInfo(option)}
                      </Typography>
                    )}
                  </Box>
                </Box>
              );
            }}
            loading={selectedConfigLoading}
          />
        </Box>
      )}

      {/* Key and Tag Filters */}
      {!configLoading && (
        <Box sx={{ mb: 3, display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <TextField
            variant="outlined"
            label="Filter by key"
            placeholder="Type to filter keys..."
            size="small"
            value={keyFilter}
            onChange={(e) => onKeyFilterChange(e.target.value)}
            sx={{ minWidth: 250, flex: '1 1 250px' }}
            InputProps={{
              endAdornment: keyFilter && (
                <IconButton size="small" onClick={() => onKeyFilterChange('')} sx={{ mr: -1 }}>
                  <Typography sx={{ fontSize: '1rem', color: 'text.secondary' }}>×</Typography>
                </IconButton>
              ),
            }}
          />
          {allTags.length > 0 && (
            <Autocomplete
              multiple
              options={allTags}
              value={selectedTags}
              onChange={(_, newValue) => onTagsChange(newValue)}
              renderTags={(value, getTagProps) =>
                value.map((option, index) => (
                  <Chip variant="filled" label={option} {...getTagProps({ index })} key={index} size="small" />
                ))
              }
              renderInput={(params) => (
                <TextField
                  {...params}
                  variant="outlined"
                  label="Filter by tags"
                  placeholder={selectedTags.length === 0 ? "Select tags..." : ""}
                  size="small"
                />
              )}
              sx={{ minWidth: 300, flex: '1 1 300px' }}
            />
          )}
        </Box>
      )}

      {/* Filter summary */}
      {(keyFilter || selectedTags.length > 0) && (
        <Typography variant="caption" color="text.secondary" sx={{ mb: 2, display: 'block' }}>
          {keyFilter && selectedTags.length > 0
            ? `Filtering by key "${keyFilter}" AND tags: ${selectedTags.join(', ')}`
            : keyFilter ? `Filtering by key "${keyFilter}"` : `Filtering by tags: ${selectedTags.join(', ')}`}
        </Typography>
      )}

      {/* Status view: one choice at a time, plus a separate toggle for ignored changes */}
      {configComparisons.length > 0 && (
        <Box sx={{ mb: 3 }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>Show</Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
            <ToggleButtonGroup
              exclusive
              size="small"
              aria-label="Status view"
              value={statusView}
              onChange={(_, view: StatusView | null) => {
                // An exclusive group reports null when the selected button is pressed again; keep the view.
                if (view) onStatusViewChange(view);
              }}
            >
              {STATUS_VIEW_OPTIONS.map(option => (
                <ToggleButton
                  key={option.value}
                  value={option.value}
                  title={option.tooltip}
                  sx={{ textTransform: 'none', fontWeight: 600, px: 1.5 }}
                >
                  {`${option.label} (${countFor(option.value)})`}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={includeIgnored}
                  disabled={ignoredCount === 0 && !includeIgnored}
                  onChange={(e) => onIncludeIgnoredChange(e.target.checked)}
                />
              }
              label={`Include ignored changes (${ignoredCount})`}
            />
            {!isDefaultStatus && (
              <Button
                size="small"
                onClick={() => {
                  onStatusViewChange(DEFAULT_STATUS_VIEW);
                  onIncludeIgnoredChange(false);
                }}
              >
                Reset view
              </Button>
            )}
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
            {`Showing ${filteredComparisons.length} of ${configComparisons.length} items · ${activeView?.label ?? ''}${includeIgnored ? ', ignored changes included' : ', ignored changes hidden'}`}
          </Typography>
        </Box>
      )}
    </>
  );
}
