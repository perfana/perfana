'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Chip, Tooltip } from '@mui/material';
import BugReportOutlinedIcon from '@mui/icons-material/BugReportOutlined';
import { usePermissions } from '@/hooks/usePermissions';
import { fetchJiraConfigs, fetchJiraIssues, safeJiraHref, type LinkedJiraIssue } from '@/lib/jira';
import { CreateJiraIssueDialog } from './CreateJiraIssueDialog';

interface JiraIssuesValue {
  issues: LinkedJiraIssue[];
  /** Whether the run's organization has a Jira connection; without one nothing offers to create an issue. */
  configured: boolean;
  /** Whether the user may create an issue for this run (test-run:update in its organization). */
  canCreate: boolean;
  /** Open the create dialog, for the run or for one of its published investigations. */
  openCreate: (story?: { id: string; title: string }) => void;
}

const JiraIssuesContext = createContext<JiraIssuesValue | null>(null);

/** Null outside a test run page, where nothing about Jira is shown. */
export const useJiraIssues = () => useContext(JiraIssuesContext);

/** The run's Jira issues and the one create dialog, shared by the header, the menu and the investigations. */
export function JiraIssuesProvider({ runId, organizationId, children }: { runId: string; organizationId?: string; children: React.ReactNode }) {
  const [issues, setIssues] = useState<LinkedJiraIssue[]>([]);
  const [configured, setConfigured] = useState(false);
  const [target, setTarget] = useState<{ story?: { id: string; title: string } } | null>(null);
  const { can } = usePermissions();
  const canCreate = can('test-run:update', { organizationId });

  useEffect(() => {
    let live = true;
    setIssues([]);
    // Extra information on the page: when it cannot be read, the run shows without it.
    fetchJiraIssues(runId).then((list) => { if (live && Array.isArray(list)) setIssues(list); }).catch(() => undefined);
    return () => { live = false; };
  }, [runId]);

  useEffect(() => {
    let live = true;
    setConfigured(false);
    fetchJiraConfigs(organizationId).then((list) => { if (live) setConfigured(Array.isArray(list) && list.length > 0); }).catch(() => undefined);
    return () => { live = false; };
  }, [organizationId]);

  const openCreate = useCallback((story?: { id: string; title: string }) => setTarget({ story }), []);
  const value = useMemo(() => ({ issues, configured, canCreate, openCreate }), [issues, configured, canCreate, openCreate]);

  return (
    <JiraIssuesContext.Provider value={value}>
      {children}
      {target && (
        <CreateJiraIssueDialog
          runId={runId}
          organizationId={organizationId}
          story={target.story}
          existing={issues}
          onClose={() => setTarget(null)}
          onCreated={(issue) => setIssues((list) => [issue, ...list])}
        />
      )}
    </JiraIssuesContext.Provider>
  );
}

const STATUS_COLOR: Record<string, 'default' | 'info' | 'success'> = { new: 'default', indeterminate: 'info', done: 'success' };

/** Linked issues as chips that open Jira. `storyId` narrows them to one investigation. */
export function JiraIssueChips({ storyId }: { storyId?: string }) {
  const issues = (useJiraIssues()?.issues ?? []).filter((i) => !storyId || i.storyId === storyId);
  return (
    <>
      {issues.map((issue) => (
        <Tooltip key={issue.id} describeChild title={`${issue.summary}. Created by ${issue.createdByName}${issue.status ? '' : '. Status not available'}`}>
          <Chip
            size="small"
            variant="outlined"
            icon={<BugReportOutlinedIcon />}
            color={STATUS_COLOR[issue.status?.category ?? 'new'] ?? 'default'}
            label={issue.status ? `${issue.key} · ${issue.status.name}` : issue.key}
            {...(safeJiraHref(issue.url)
              ? { component: 'a' as const, href: safeJiraHref(issue.url), target: '_blank', rel: 'noopener noreferrer', clickable: true }
              : {})}
          />
        </Tooltip>
      ))}
    </>
  );
}
