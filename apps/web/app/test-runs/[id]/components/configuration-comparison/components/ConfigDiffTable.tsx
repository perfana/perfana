'use client';

import React from 'react';
import {
  Box,
  Typography,
  Chip,
  IconButton,
} from '@mui/material';
import {
  Flag,
  FlagOutlined,
  GitHub,
  OpenInNew,
} from '@mui/icons-material';
import { ConfigDiffTableProps, ConfigComparison } from '../types';
import { getEffectiveTags } from '../utils/comparison-formatters';
import type { CommentItemCounts } from '@/lib/test-run-comments';
import RowCommentButton from '../../comments/RowCommentButton';
import { configCommentAnchor } from '../hooks/useConfigComments';
import { CopyButton } from '@/components/ui/copy-button';

/**
 * Get background color for a comparison row based on status
 */
const getRowBackgroundColor = (status: string, index: number): string => {
  switch (status) {
    case 'changed':
      return 'rgba(255, 193, 7, 0.1)';
    case 'expected':
      return 'rgba(33, 150, 243, 0.1)';
    case 'new':
      return 'rgba(76, 175, 80, 0.1)';
    case 'removed':
      return 'rgba(244, 67, 54, 0.1)';
    default:
      return index % 2 === 0 ? 'action.hover' : 'transparent';
  }
};

/**
 * Get hover background color for a comparison row based on status
 */
const getRowHoverColor = (status: string): string => {
  switch (status) {
    case 'changed':
      return 'rgba(255, 193, 7, 0.2)';
    case 'expected':
      return 'rgba(33, 150, 243, 0.2)';
    case 'new':
      return 'rgba(76, 175, 80, 0.2)';
    case 'removed':
      return 'rgba(244, 67, 54, 0.2)';
    default:
      return 'action.selected';
  }
};

/**
 * Get status chip background color
 */
const getStatusChipColor = (status: string): string => {
  switch (status) {
    case 'changed':
      return 'warning.main';
    case 'expected':
      return 'info.main';
    case 'new':
      return 'success.main';
    case 'removed':
      return 'error.main';
    default:
      return 'grey.500';
  }
};

/**
 * Get status chip label
 */
const getStatusLabel = (status: string): string => {
  switch (status) {
    case 'changed':
      return 'CHG';
    case 'expected':
      return 'IGN';
    case 'new':
      return 'NEW';
    case 'removed':
      return 'DEL';
    default:
      return 'SAME';
  }
};

type DiffProvider = 'github' | 'bitbucket';

/**
 * The repository host an item's diff link goes to, read from its tag. A `github` or `bitbucket`
 * tag means the item's key is the repository URL and its values are commits or tags.
 */
const diffProviderOf = (tags: string[] | undefined): DiffProvider | null => {
  const lower = (tags ?? []).map(tag => tag.toLowerCase());
  if (lower.includes('github')) return 'github';
  if (lower.includes('bitbucket')) return 'bitbucket';
  return null;
};

/** Only an http(s) key may become a link: a `javascript:` key would run script when clicked. */
const isWebUrl = (value: string): boolean => {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
};

/**
 * Diff page comparing two values of a repository. GitHub takes `previous...current`. Bitbucket Data
 * Center's compare page takes the current value as `sourceBranch` and the previous one as `targetBranch`.
 */
// ponytail: Bitbucket Cloud (bitbucket.org) uses a different compare URL; a tagged Cloud key gets the Data Center form and will not resolve. Add a Cloud branch when one is needed.
const repoDiffUrl = (provider: DiffProvider, repo: string, previous: string, current: string): string => {
  const base = repo.replace(/\/+$/, '');
  if (provider === 'github') {
    return `${base}/compare/${encodeURIComponent(previous)}...${encodeURIComponent(current)}`;
  }
  const query = new URLSearchParams({ sourceBranch: current, targetBranch: previous });
  return `${base}/compare/diff?${query}`;
};

/** The commit page for one SHA. GitHub is `/commit/<sha>`; Bitbucket Data Center is `/commits/<sha>`. */
const repoCommitUrl = (provider: DiffProvider, repo: string, sha: string): string => {
  const base = repo.replace(/\/+$/, '');
  return provider === 'github'
    ? `${base}/commit/${encodeURIComponent(sha)}`
    : `${base}/commits/${encodeURIComponent(sha)}`;
};

const DIFF_PROVIDER_NAME: Record<DiffProvider, string> = { github: 'GitHub', bitbucket: 'Bitbucket' };

interface ValueTextProps {
  value: string;
  /** The commit page for this value, when the row is a tagged repository. */
  href: string | null;
  provider: DiffProvider | null;
  sx: { color: string; textDecoration?: string };
}

/** A config value in monospace. With a commit link, the SHA opens that commit in a new tab. */
function ValueText({ value, href, provider, sx }: ValueTextProps) {
  const textStyle = {
    fontFamily: 'monospace',
    fontSize: '0.875rem',
    wordBreak: 'break-all' as const,
    lineHeight: 1.4,
    whiteSpace: 'pre-wrap' as const,
    flex: 1,
    minWidth: 0,
    ...sx,
  };
  if (!href || !provider) {
    return (
      <Typography variant="body2" sx={textStyle}>
        {value}
      </Typography>
    );
  }
  return (
    <Typography
      variant="body2"
      component="a"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`Open commit in ${DIFF_PROVIDER_NAME[provider]}`}
      sx={{
        ...textStyle,
        color: 'primary.main',
        textDecoration: 'underline',
        '&:hover': { textDecoration: 'none' },
      }}
    >
      {value}
    </Typography>
  );
}

interface ConfigDiffRowProps {
  comparison: ConfigComparison;
  index: number;
  testRunConfigs: { key: string; tags?: string[] }[];
  expectedChangesLoading: boolean;
  onToggleExpectedChange: (configKey: string, isExpected: boolean) => void;
  commentCounts?: CommentItemCounts;
}

/**
 * Single row in the config diff table
 */
function ConfigDiffRow({
  comparison,
  index,
  testRunConfigs,
  expectedChangesLoading,
  onToggleExpectedChange,
  commentCounts,
}: ConfigDiffRowProps) {
  // One thread per config key: rows that share a key (different tags) share the control.
  const anchor = commentCounts ? configCommentAnchor(comparison.key) : null;
  const effectiveTags = getEffectiveTags(comparison);
  const config = testRunConfigs.find(c => c.key === comparison.key);
  const hasValuesDiff = comparison.currentValue !== comparison.previousValue && comparison.previousValue !== null;
  const diffProvider = diffProviderOf(config?.tags);
  // A key that is not http(s) gets no links at all: the commit links and the diff link share the repo URL.
  const linkProvider = isWebUrl(comparison.key) ? diffProvider : null;
  const diffUrl = linkProvider && hasValuesDiff && comparison.previousValue !== null && comparison.currentValue !== null
    ? repoDiffUrl(linkProvider, comparison.key, comparison.previousValue, comparison.currentValue)
    : null;
  const commitUrl = (sha: string): string | null => (linkProvider ? repoCommitUrl(linkProvider, comparison.key, sha) : null);
  const previousCommitUrl = comparison.previousValue !== null ? commitUrl(comparison.previousValue) : null;
  const currentCommitUrl = comparison.currentValue !== null ? commitUrl(comparison.currentValue) : null;

  return (
    <Box
      sx={{
        display: 'contents',
        '& > *': {
          backgroundColor: getRowBackgroundColor(comparison.status, index),
          borderTop: '1px solid',
          borderColor: 'divider',
          '&:hover': {
            backgroundColor: getRowHoverColor(comparison.status),
          },
        },
        // The row is display:contents, but :hover and :focus-within still match it through its cells.
        '&:hover .row-comment-button, &:focus-within .row-comment-button': { opacity: 1 },
      }}
    >
      {/* Key Column. It carries the comment anchor: a display:contents row has no box to scroll to or flash. */}
      <Box
        sx={{ p: 2, borderRight: '1px solid', borderColor: 'divider' }}
        data-comment-item={anchor?.itemKey}
        data-testid="config-row-key"
      >
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5, mb: 1 }}>
          <Typography
            variant="body2"
            sx={{
              fontWeight: 500,
              color: 'text.primary',
              wordBreak: 'break-word',
              lineHeight: 1.4,
              flex: 1,
              minWidth: 0,
            }}
          >
            {comparison.key}
          </Typography>
          {anchor && commentCounts && (
            <Box sx={{ mt: -0.5, mr: -1, flexShrink: 0 }}>
              <RowCommentButton card="config" itemKey={anchor.itemKey} itemLabel={anchor.itemLabel} counts={commentCounts} />
            </Box>
          )}
        </Box>
        {effectiveTags.length > 0 && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
            {effectiveTags.map((tag, tagIndex) => (
              <Chip
                key={tagIndex}
                label={tag}
                sx={{
                  height: '20px',
                  fontWeight: 600,
                  backdropFilter: 'blur(8px)',
                  transition: 'all 0.2s ease',
                  background: 'linear-gradient(135deg, rgba(25, 118, 210, 0.08) 0%, rgba(30, 136, 229, 0.12) 100%)',
                  border: '1px solid rgba(25, 118, 210, 0.3)',
                  color: 'primary.main',
                  '&:hover': {
                    transform: 'translateY(-1px)',
                    boxShadow: '0 4px 12px rgba(25, 118, 210, 0.2)',
                    border: '1px solid rgba(25, 118, 210, 0.5)',
                  },
                  '& .MuiChip-label': {
                    px: 0.75,
                    py: 0,
                    fontSize: '0.7rem',
                  },
                }}
              />
            ))}
          </Box>
        )}
      </Box>

      {/* Baseline Value Column */}
      <Box sx={{ p: 2, borderRight: '1px solid', borderColor: 'divider' }}>
        {comparison.previousValue !== null ? (
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
            <ValueText
              value={comparison.previousValue}
              href={previousCommitUrl}
              provider={linkProvider}
              sx={{
                color: comparison.status === 'removed' ? 'text.disabled' : 'text.secondary',
                textDecoration: comparison.status === 'removed' ? 'line-through' : 'none',
              }}
            />
            <CopyButton text={comparison.previousValue} title="Copy baseline value" fontSize={14} />
          </Box>
        ) : (
          <Typography
            variant="body2"
            sx={{
              color: 'text.disabled',
              fontStyle: 'italic',
            }}
          >
            (not present)
          </Typography>
        )}
      </Box>

      {/* Current Value Column */}
      <Box sx={{ p: 2, borderRight: '1px solid', borderColor: 'divider' }}>
        {comparison.currentValue !== null ? (
          <Box>
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
              <ValueText
                value={comparison.currentValue}
                href={currentCommitUrl}
                provider={linkProvider}
                sx={{ color: 'text.primary' }}
              />
              <CopyButton text={comparison.currentValue} title="Copy current value" fontSize={14} />
            </Box>
            {diffUrl && diffProvider && (
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.5,
                  mt: 0.5,
                }}
              >
                <IconButton
                  size="small"
                  sx={{
                    padding: '2px',
                    '&:hover': {
                      backgroundColor: 'action.hover',
                    },
                  }}
                  href={diffUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  component="a"
                  title={`View diff in ${DIFF_PROVIDER_NAME[diffProvider]}`}
                >
                  {diffProvider === 'github' ? <GitHub sx={{ fontSize: '14px' }} /> : <OpenInNew sx={{ fontSize: '14px' }} />}
                </IconButton>
                <Typography
                  component="a"
                  href={diffUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  sx={{
                    fontSize: '0.75rem',
                    color: 'primary.main',
                    textDecoration: 'none',
                    '&:hover': {
                      textDecoration: 'underline',
                    },
                  }}
                >
                  {`View diff on ${DIFF_PROVIDER_NAME[diffProvider]}`}
                </Typography>
              </Box>
            )}
          </Box>
        ) : (
          <Typography
            variant="body2"
            sx={{
              color: 'text.disabled',
              fontStyle: 'italic',
            }}
          >
            (not present)
          </Typography>
        )}
      </Box>

      {/* Status Column */}
      <Box sx={{ p: 1, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
        <Chip
          label={getStatusLabel(comparison.status)}
          size="small"
          sx={{
            height: '20px',
            fontSize: '0.65rem',
            minWidth: '50px',
            backgroundColor: getStatusChipColor(comparison.status),
            color: 'white',
            fontWeight: 600,
            '& .MuiChip-label': {
              px: 1,
            },
          }}
        />
      </Box>

      {/* Flag Column */}
      <Box sx={{ p: 1, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
        <IconButton
          size="small"
          onClick={() => onToggleExpectedChange(comparison.key, comparison.isExpected || false)}
          disabled={expectedChangesLoading}
          sx={{
            padding: '4px',
            color: comparison.isExpected ? 'info.main' : 'text.disabled',
            '&:hover': {
              backgroundColor: 'action.hover',
            },
          }}
        >
          {comparison.isExpected ? <Flag fontSize="small" /> : <FlagOutlined fontSize="small" />}
        </IconButton>
      </Box>
    </Box>
  );
}

/**
 * Table displaying configuration comparisons between test runs
 */
export function ConfigDiffTable({
  comparisons,
  selectedRelatedTestRun,
  testRunConfigs,
  expectedChangesLoading,
  onToggleExpectedChange,
  commentCounts,
}: ConfigDiffTableProps) {
  return (
    <Box
      sx={{
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        display: 'grid',
        gridTemplateColumns: 'minmax(150px, 1fr) minmax(100px, 1fr) minmax(100px, 1fr) 80px 60px',
        width: '100%',
      }}
    >
      {/* Header Row */}
      <Box
        sx={{
          display: 'contents',
          fontWeight: 600,
          borderBottom: '2px solid',
          borderColor: 'divider',
        }}
      >
        <Typography
          variant="subtitle2"
          sx={{ p: 2, fontWeight: 600, borderBottom: '2px solid', borderColor: 'divider' }}
        >
          Configuration Key
        </Typography>
        <Typography
          variant="subtitle2"
          sx={{ p: 2, fontWeight: 600, borderBottom: '2px solid', borderColor: 'divider' }}
        >
          {selectedRelatedTestRun ? `Baseline Value (${selectedRelatedTestRun})` : 'Baseline Value'}
        </Typography>
        <Typography
          variant="subtitle2"
          sx={{ p: 2, fontWeight: 600, borderBottom: '2px solid', borderColor: 'divider' }}
        >
          Current Value
        </Typography>
        <Typography
          variant="subtitle2"
          sx={{
            p: 2,
            fontWeight: 600,
            borderBottom: '2px solid',
            borderColor: 'divider',
            textAlign: 'center',
          }}
        >
          Status
        </Typography>
        <Typography
          variant="subtitle2"
          sx={{
            p: 2,
            fontWeight: 600,
            borderBottom: '2px solid',
            borderColor: 'divider',
            textAlign: 'center',
          }}
        >
          Ignore
        </Typography>
      </Box>

      {/* Data Rows */}
      {comparisons.map((comparison, index) => (
        <ConfigDiffRow
          key={`${comparison.key}-${getEffectiveTags(comparison).join(',')}-${index}`}
          comparison={comparison}
          index={index}
          testRunConfigs={testRunConfigs}
          expectedChangesLoading={expectedChangesLoading}
          onToggleExpectedChange={onToggleExpectedChange}
          commentCounts={commentCounts}
        />
      ))}
    </Box>
  );
}
