'use client';

import {
  Box,
  Typography,
  IconButton,
  Collapse,
  TextField,
  Button,
  CircularProgress,
  Alert,
  Tooltip,
} from '@mui/material';
import {
  ExpandMore,
  ExpandLess,
  Close,
  OpenInNew,
} from '@mui/icons-material';
import { FlamegraphAnalysis, FlamegraphDiff } from '../types';
import { directCaller, formatPerSecond } from '../utils/pyroscope-formatters';

interface PyroscopeAnalysisProps {
  analysis: FlamegraphAnalysis | null;
  loading: boolean;
  showAnalysis: boolean;
  onToggleAnalysis: () => void;
  symbolFilter: string;
  onSymbolFilterChange: (value: string) => void;
  showAllRegressions: boolean;
  onToggleAllRegressions: () => void;
  showAllImprovements: boolean;
  onToggleAllImprovements: () => void;
  compareViewUrl: string | null;
  isLoading: boolean;
  hasBaseline: boolean;
  onOpenExternal: () => void;
}

function FunctionChangeItem({
  change,
  unit,
  isRegression,
}: {
  change: FlamegraphDiff;
  unit: string;
  isRegression: boolean;
}) {
  const color = isRegression ? 'error' : 'success';
  const _bgColor = isRegression ? 'rgba(211, 47, 47, 0.05)' : 'rgba(76, 175, 80, 0.05)';
  const hoverBgColor = isRegression ? 'rgba(211, 47, 47, 0.08)' : 'rgba(76, 175, 80, 0.08)';
  const badgeType = isRegression ? 'NEW' : 'REMOVED';
  const showBadge = isRegression ? change.changeType === 'new' : change.changeType === 'removed';

  return (
    <Box
      sx={{
        p: 1.5,
        '&:hover': {
          backgroundColor: hoverBgColor,
        },
      }}
    >
      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexGrow: 1 }}>
          {showBadge && (
            <Typography
              variant="caption"
              sx={{
                fontWeight: 600,
                px: 0.75,
                py: 0.25,
                borderRadius: 1,
                backgroundColor: `${color}.main`,
                color: 'white',
                fontSize: '0.65rem',
              }}
            >
              {badgeType}
            </Typography>
          )}
          <Tooltip title={change.function}>
            <Typography
              variant="body2"
              sx={{
                fontFamily: 'monospace',
                fontSize: '0.75rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                flexGrow: 1,
              }}
            >
              {change.function}
            </Typography>
          </Tooltip>
        </Box>
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2 }}>
        <Typography variant="caption">
          Share: {change.baselinePercent.toFixed(1)}% → {change.currentPercent.toFixed(1)}%{' '}
          <Box component="span" sx={{ color: `${color}.main`, fontWeight: 600 }}>
            ({change.deltaPoints > 0 ? '+' : ''}{change.deltaPoints.toFixed(1)} points)
          </Box>
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {formatPerSecond(change.baselinePerSecond, unit)} → {formatPerSecond(change.currentPerSecond, unit)}
        </Typography>
      </Box>
      {change.calledFrom.map((caller) => (
        <Tooltip key={caller.path} title={caller.path}>
          <Typography
            variant="caption"
            color="text.secondary"
            noWrap
            sx={{ display: 'block' }}
          >
            Called from{' '}
            <Box component="span" sx={{ fontFamily: 'monospace' }}>
              {directCaller(caller.path)}
            </Box>{' '}
            ({caller.percentage}%)
          </Typography>
        </Tooltip>
      ))}
    </Box>
  );
}

function FunctionChangeList({
  changes,
  unit,
  isRegression,
  showAll,
  onToggleShowAll,
}: {
  changes: FlamegraphDiff[];
  unit: string;
  isRegression: boolean;
  showAll: boolean;
  onToggleShowAll: () => void;
}) {
  const color = isRegression ? 'error' : 'success';
  const displayedChanges = showAll ? changes : changes.slice(0, 5);

  return (
    <Box>
      <Typography
        variant="subtitle2"
        sx={{
          mb: 1,
          fontWeight: 600,
          color: `${color}.main`,
          display: 'flex',
          alignItems: 'center',
          gap: 1,
        }}
      >
        {isRegression ? 'Top Increases' : 'Top Decreases'}
      </Typography>
      <Box
        sx={{
          border: '1px solid',
          borderColor: `${color}.light`,
          borderRadius: 2,
          backgroundColor: isRegression ? 'rgba(211, 47, 47, 0.05)' : 'rgba(76, 175, 80, 0.05)',
        }}
      >
        {displayedChanges.map((change, idx) => (
          <Box
            key={idx}
            sx={{
              borderBottom:
                idx < displayedChanges.length - 1 ? '1px solid' : 'none',
              borderColor: `${color}.light`,
            }}
          >
            <FunctionChangeItem change={change} unit={unit} isRegression={isRegression} />
          </Box>
        ))}
        {changes.length > 5 && (
          <Box
            sx={{
              p: 1.5,
              textAlign: 'center',
              borderTop: '1px solid',
              borderColor: `${color}.light`,
            }}
          >
            <Button
              size="small"
              onClick={onToggleShowAll}
              sx={{
                color: `${color}.main`,
                fontSize: '0.75rem',
                textTransform: 'none',
              }}
            >
              {showAll ? 'Show less' : `Show ${changes.length - 5} more...`}
            </Button>
          </Box>
        )}
      </Box>
    </Box>
  );
}

function SummaryStatBox({ label, value, change = 0 }: { label: string; value: string; change?: number }) {
  const color = change > 0 ? 'error.main' : change < 0 ? 'success.main' : 'text.primary';

  return (
    <Box
      sx={{
        p: 2,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 2,
        textAlign: 'center',
      }}
    >
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h6" sx={{ fontFamily: 'monospace', color }}>
        {value}
      </Typography>
    </Box>
  );
}

export function PyroscopeAnalysis({
  analysis,
  loading,
  showAnalysis,
  onToggleAnalysis,
  symbolFilter,
  onSymbolFilterChange,
  showAllRegressions,
  onToggleAllRegressions,
  showAllImprovements,
  onToggleAllImprovements,
  compareViewUrl,
  isLoading,
  hasBaseline,
  onOpenExternal,
}: PyroscopeAnalysisProps) {
  const summary = analysis?.summary;
  const perSecondDelta = summary ? summary.currentPerSecond - summary.baselinePerSecond : 0;

  return (
    <Box sx={{ mb: 3 }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          mb: 2,
        }}
      >
        <Typography variant="h6" sx={{ fontSize: '1rem', fontWeight: 600 }}>
          Flamegraph Analysis
        </Typography>
        <IconButton size="small" onClick={onToggleAnalysis} sx={{ ml: 1 }}>
          {showAnalysis ? <ExpandLess /> : <ExpandMore />}
        </IconButton>
      </Box>

      <Collapse in={showAnalysis}>
        {/* Symbol Filter and External Link Button */}
        <Box sx={{ mb: 3, display: 'flex', gap: 2, alignItems: 'flex-start' }}>
          <TextField
            size="small"
            label="Symbol Filter (Optional)"
            placeholder="Filter by symbol/function name (e.g., 'java.', 'com.example.')"
            value={symbolFilter}
            onChange={(e) => onSymbolFilterChange(e.target.value)}
            helperText="Matches the function and its callers"
            sx={{ flex: 1 }}
            InputProps={{
              endAdornment: symbolFilter && (
                <IconButton
                  size="small"
                  onClick={() => onSymbolFilterChange('')}
                  sx={{ mr: -1 }}
                >
                  <Close fontSize="small" />
                </IconButton>
              ),
            }}
          />
          <Button
            variant="outlined"
            startIcon={<OpenInNew />}
            onClick={onOpenExternal}
            disabled={!compareViewUrl || isLoading || !hasBaseline}
            sx={{ mt: 0.5, whiteSpace: 'nowrap' }}
          >
            Open in Pyroscope
          </Button>
        </Box>

        {loading ? (
          <Box textAlign="center" py={3}>
            <CircularProgress size={32} />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Analyzing flamegraphs...
            </Typography>
          </Box>
        ) : analysis?.error ? (
          <Alert severity="error" sx={{ mb: 2 }}>
            {analysis.error}
          </Alert>
        ) : analysis && summary ? (
          <Box>
            {/* Summary Statistics */}
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' },
                gap: 2,
                mb: 3,
              }}
            >
              <SummaryStatBox label="Baseline" value={formatPerSecond(summary.baselinePerSecond, summary.unit)} />
              <SummaryStatBox label="Current" value={formatPerSecond(summary.currentPerSecond, summary.unit)} />
              <SummaryStatBox
                label="Change"
                value={`${perSecondDelta > 0 ? '+' : ''}${formatPerSecond(perSecondDelta, summary.unit)}`}
                change={perSecondDelta}
              />
              <SummaryStatBox
                label="% Change"
                value={`${perSecondDelta > 0 ? '+' : ''}${summary.perSecondDeltaPercent.toFixed(1)}%`}
                change={perSecondDelta}
              />
            </Box>

            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Totals are per second of each run or range. Listed are functions with at least 1% of either
              profile whose share changed by one point or more, and that also use at least 10% more or less per second.
            </Typography>

            {(analysis.regressions && analysis.regressions.length > 0) ||
            (analysis.improvements && analysis.improvements.length > 0) ||
            analysis.topFunctionChanges.length > 0 ? (
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' },
                  gap: 3,
                }}
              >
                {/* Regressions */}
                {analysis.regressions && analysis.regressions.length > 0 && (
                  <FunctionChangeList
                    changes={analysis.regressions}
                    unit={analysis.summary.unit}
                    isRegression
                    showAll={showAllRegressions}
                    onToggleShowAll={onToggleAllRegressions}
                  />
                )}

                {/* Improvements */}
                {analysis.improvements && analysis.improvements.length > 0 && (
                  <FunctionChangeList
                    changes={analysis.improvements}
                    unit={analysis.summary.unit}
                    isRegression={false}
                    showAll={showAllImprovements}
                    onToggleShowAll={onToggleAllImprovements}
                  />
                )}
              </Box>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {summary.baselineTotal === 0 || summary.currentTotal === 0
                  ? 'Pyroscope has no samples for one of the two sides, so there is nothing to compare.'
                  : symbolFilter.trim()
                    ? 'No changed function matches the filter.'
                    : 'No single function changed its share of the profile.'}
              </Typography>
            )}
          </Box>
        ) : null}
      </Collapse>
    </Box>
  );
}
