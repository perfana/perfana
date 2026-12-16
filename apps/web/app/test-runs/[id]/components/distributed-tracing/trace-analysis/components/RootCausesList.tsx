'use client';

import React from 'react';
import { Box, Typography, Chip, Tooltip } from '@mui/material';
import { Warning } from '@mui/icons-material';
import type { RootCauseAnalysis } from '@/lib/trace-analysis-api';
import type { RootCausesListProps } from '../types';
import { getConfidenceColor, getRootCauseBackgroundColor, calculateMaxWidth } from '../utils/trace-formatters';

/**
 * Share of a span's slowdown that is its own processing rather than time in the child spans it calls.
 * The API splits at 50% for its explanation; this reads the same numbers, so the wording agrees with them.
 */
export function ownShareOfIncrease(
  cause: Pick<RootCauseAnalysis, 'durationIncrease' | 'selfDurationIncrease'>
): number {
  if (cause.durationIncrease <= 0) return 0;
  return cause.selfDurationIncrease / cause.durationIncrease;
}

/** One plain sentence on where the span's slowdown sits. */
export function describeWhereTimeWent(
  cause: Pick<RootCauseAnalysis, 'durationIncrease' | 'selfDurationIncrease'>
): string {
  if (cause.selfDurationIncrease <= 0) {
    return 'Its own time did not grow. Its slowdown comes from the child spans it calls.';
  }
  if (ownShareOfIncrease(cause) > 0.5) {
    return 'Most of its slowdown is in its own processing.';
  }
  return 'Most of its slowdown is in the child spans it calls.';
}

/** A signed delta: "+2.27" or "-2.27". Negative values carry their own sign, so no hard-coded "+". */
export function formatDelta(value: number, digits: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;
}

// Mirrors RootCauseAnalyzer.calculateConfidence in the API. Keep the two in step.
const CONFIDENCE_RULES =
  "Confidence is high when its own time grew by more than 50%, its average duration accounts for more than 30% of the " +
  "trace's slowdown and it ran at least 5 times. It is medium when its own time grew by more than 20% or its " +
  "average duration accounts for more than 15% of the trace's slowdown.";

/** Indent a child under its parent with one connector; the row's left padding does the rest. */
function getTreePrefix(depth: number): React.ReactNode {
  if (depth === 0) return null;
  return (
    <Box component="span" sx={{ color: 'text.disabled', fontFamily: 'monospace', fontSize: '0.75rem', mr: 0.5 }}>
      └
    </Box>
  );
}

/**
 * Root causes list with hierarchy visualization
 */
export function RootCausesList({ rootCauses }: RootCausesListProps) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      {rootCauses.map((cause, idx) => (
        <Box
          key={idx}
          sx={{
            p: 2,
            pl: 2 + cause.depth * 1.5, // Increase left padding based on depth
            border: '1px solid',
            borderColor: cause.isLikelyRootCause ? 'error.light' : 'divider',
            borderRadius: 2,
            backgroundColor: getRootCauseBackgroundColor(cause.isLikelyRootCause, cause.depth),
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1, mb: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
              {/* Depth visualization */}
              {getTreePrefix(cause.depth)}
              {cause.isLikelyRootCause && <Warning sx={{ color: 'error.main', fontSize: 18 }} />}
              <Tooltip
                title={
                  <Box>
                    <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>
                      {cause.serviceName}::{cause.spanName}
                    </Typography>
                    {cause.parentSpanName && (
                      <Typography
                        variant="caption"
                        display="block"
                        sx={{ mt: 0.5, color: 'grey.400' }}
                      >
                        Parent: {cause.parentSpanName}
                      </Typography>
                    )}
                    <Typography variant="caption" display="block" sx={{ color: 'grey.400' }}>
                      Depth: {cause.depth}
                    </Typography>
                  </Box>
                }
              >
                <Typography
                  variant="body2"
                  sx={{
                    fontFamily: 'monospace',
                    fontWeight: cause.depth === 0 ? 700 : 600,
                    maxWidth: calculateMaxWidth(400, cause.depth, 12),
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {cause.spanName}
                </Typography>
              </Tooltip>
            </Box>
            {/* One verdict per row: whether this span is a likely cause, and how sure we are. */}
            <Tooltip
              title={
                cause.isLikelyRootCause
                  ? `Its own time grew by more than 10%, so it is treated as a likely cause. ${CONFIDENCE_RULES}`
                  : 'Its own time grew by 10% or less, so it is not treated as a cause. Its time shows up here because the spans it calls got slower.'
              }
            >
              <Chip
                label={cause.isLikelyRootCause ? `Likely cause · ${cause.confidence} confidence` : 'Not a likely cause'}
                size="small"
                variant={cause.isLikelyRootCause ? 'filled' : 'outlined'}
                color={cause.isLikelyRootCause ? getConfidenceColor(cause.confidence) : 'default'}
                sx={{ fontSize: '0.65rem', height: 20, flexShrink: 0 }}
              />
            </Tooltip>
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1, fontSize: '0.8rem' }}>
            {describeWhereTimeWent(cause)}
          </Typography>
          <Box sx={{ display: 'flex', gap: 3, fontSize: '0.75rem', flexWrap: 'wrap' }}>
            <Typography variant="caption">
              Avg duration: <strong>{formatDelta(cause.durationIncrease, 2)}ms</strong> (
              {formatDelta(cause.percentIncrease, 1)}%)
            </Typography>
            <Typography variant="caption">
              Avg own time: <strong>{formatDelta(cause.selfDurationIncrease, 2)}ms</strong> (
              {formatDelta(cause.selfPercentIncrease, 1)}%)
            </Typography>
            <Tooltip title="The slowed spans' own-time growth, split between them. The shares of all slowed spans add up to 100%; this list shows the 10 largest, so it may not reach 100% on its own. Shares are rounded to one decimal.">
              <Typography variant="caption">
                Share of slowdown: <strong>{cause.contributionToTotalIncrease.toFixed(1)}%</strong>
              </Typography>
            </Tooltip>
          </Box>
        </Box>
      ))}
    </Box>
  );
}
