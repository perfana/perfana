import React from 'react';
import { Box, Typography, IconButton, Tooltip, Divider, Breadcrumbs, Link as MuiLink } from '@mui/material';
import { NavigateBefore, NavigateNext } from '@mui/icons-material';
import { useRouter } from 'next/navigation';
import NextLink from 'next/link';
import { TestRun } from '@/types/test-runs';
import TestRunActionsMenu from './TestRunActionsMenu';
import { JiraIssueChips } from '../jira/JiraIssuesContext';
import { AbortTestRunButton } from '../../../components/AbortTestRunButton';

interface RelatedTestRun {
  test_run_id: string;
  created_at: string;
}

interface TestRunHeaderProps {
  testRun: TestRun | null;
  /** Href for the "Test Runs" breadcrumb (list URL incl. filter params) */
  backHref: string;
  previousTestRun?: RelatedTestRun;
  nextTestRun?: RelatedTestRun;
  onSuccess?: (message: string) => void;
  onError?: (message: string) => void;
  onRefresh?: () => void;
  /** Called when a job is triggered from this view (Re-evaluate, Refresh) */
  onJobTriggered?: () => void;
}

export default function TestRunHeader({
  testRun,
  backHref,
  previousTestRun,
  nextTestRun,
  onSuccess,
  onError,
  onRefresh,
  onJobTriggered,
}: TestRunHeaderProps) {
  const router = useRouter();

  const navigateToTestRun = (testRunId: string) => {
    if (!testRun) return;

    // Use system name for query parameters (backend still supports this for backward compatibility)
    const systemName = testRun.systems_under_test?.name;
    const environment = testRun.test_environment;
    const workload = testRun.workload;

    // Only include query parameters if we have all the required values
    if (systemName && environment && workload) {
      const queryParams = new URLSearchParams({
        system: systemName,
        environment: environment,
        workload: workload
      });
      router.push(`/test-runs/${testRunId}?${queryParams.toString()}`);
    } else {
      // Fallback to UUID-only approach if we don't have complete context
      router.push(`/test-runs/${testRunId}`);
    }
  };

  return (
    <Box sx={{ 
      backgroundColor: 'background.paper',
      borderBottom: '1px solid',
      borderColor: 'divider',
      mb: 3,
      py: 2,
      px: 0
    }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          <Breadcrumbs sx={{ '& .MuiBreadcrumbs-separator': { fontSize: '0.95rem' } }}>
            <MuiLink
              component={NextLink}
              href={backHref}
              underline="hover"
              color="inherit"
              sx={{ fontWeight: 600, fontSize: '0.95rem' }}
            >
              Test Runs
            </MuiLink>
            <Typography color="text.primary" component="h1" aria-current="page" sx={{ fontWeight: 600, fontSize: '0.95rem' }}>
              {testRun?.test_run_id ?? 'Test Run Details'}
            </Typography>
          </Breadcrumbs>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <JiraIssueChips />
          </Box>
        </Box>

        {/* Right side: navigation and chips */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          {/* Previous/Next Test Run Navigation */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <Tooltip title={previousTestRun ? `Previous test run: ${previousTestRun.test_run_id}` : 'No previous test run'}>
              <span>
                <IconButton
                  onClick={() => previousTestRun && navigateToTestRun(previousTestRun.test_run_id)}
                  disabled={!previousTestRun}
                  size="small"
                  sx={{
                    color: previousTestRun ? 'text.secondary' : 'text.disabled',
                    '&:hover': previousTestRun ? {
                      backgroundColor: 'action.hover',
                      color: 'primary.main'
                    } : {},
                    '&.Mui-disabled': {
                      color: 'text.disabled'
                    }
                  }}
                >
                  <NavigateBefore />
                </IconButton>
              </span>
            </Tooltip>

            <Tooltip title={nextTestRun ? `Next test run: ${nextTestRun.test_run_id}` : 'No next test run'}>
              <span>
                <IconButton
                  onClick={() => nextTestRun && navigateToTestRun(nextTestRun.test_run_id)}
                  disabled={!nextTestRun}
                  size="small"
                  sx={{
                    color: nextTestRun ? 'text.secondary' : 'text.disabled',
                    '&:hover': nextTestRun ? {
                      backgroundColor: 'action.hover',
                      color: 'primary.main'
                    } : {},
                    '&.Mui-disabled': {
                      color: 'text.disabled'
                    }
                  }}
                >
                  <NavigateNext />
                </IconButton>
              </span>
            </Tooltip>
          </Box>

          {/* Actions Menu */}
          {testRun && (
            <>
              <Divider orientation="vertical" flexItem sx={{ mx: 1 }} />
              <AbortTestRunButton
                testRun={testRun}
                onAborted={onRefresh}
                showToast={onSuccess}
                variant="button"
              />
              <TestRunActionsMenu
                testRun={testRun}
                onSuccess={onSuccess}
                onError={onError}
                onRefresh={onRefresh}
                onDeleted={() => router.push('/test-runs')}
                onJobTriggered={onJobTriggered}
              />
            </>
          )}
        </Box>
      </Box>
    </Box>
  );
}