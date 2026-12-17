'use client';

import React, { useRef } from 'react';
import {
  Box,
  Alert,
  Tabs,
  Tab,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Timeline,
  CompareArrows,
} from '@mui/icons-material';

import { DistributedTracingCardProps, ServiceNameItem } from '../types';
import { TracingService, generateTempoExploreUrl } from '@/lib/distributed-tracing';
import { RequestFilteringSection } from './RequestFilteringSection';
import { VisualiseTab } from './VisualiseTab';
import { TraceSummaryPanel } from './TraceSummaryPanel';
import type { TimeWindow, TraceSample } from './TraceDurationChart';

// Tempo's API warns that a restricted start/end can miss a trace, so the Explore link opens an hour either side of it.
const TRACE_EXPLORE_PADDING_MS = 60 * 60 * 1000;
import TracesDiffTab, { type DiffTabReport } from '../TracesDiffTab';
import type { CommentItemCounts } from '@/lib/test-run-comments';
import ItemCommentHeader, { TabCommentMark } from '../../comments/ItemCommentHeader';
import { useDiffCommentView } from '../../comments/useDiffCommentView';
import { summarizeTraceAnalysis } from '../trace-analysis/utils/trace-formatters';
import {
  parseTracingItemKey,
  tracingItemKey,
  tracingItemLabel,
  type TracingCommentFilters,
} from '@perfana/shared/constants/comment-cards';

// Comment anchors live in shared so the API can build the same keys for an agent.
export type TracingFilters = TracingCommentFilters;
export { tracingItemKey, parseTracingItemKey };

const isServiceKey = (s: ServiceNameItem) => (key: string) => {
  const p = parseTracingItemKey(key);
  return !!p && p.serviceId === s.tracingServiceId && p.serviceName === s.serviceName;
};

interface DistributedTracingExpandedContentProps {
  testRun: DistributedTracingCardProps['testRun'];
  commentCounts: CommentItemCounts;
  // Service name tabs
  allServiceNames: ServiceNameItem[];
  activeServiceNameTab: number;
  onServiceNameTabChange: (event: React.SyntheticEvent, newValue: number) => void;
  currentServiceNameItem: ServiceNameItem | null;
  currentService: TracingService | null;
  // Error state
  error: string | null;
  // Filter controls
  scenarios: string[];
  transactions: string[];
  samplers: string[];
  selectedScenario: string | null;
  selectedTransaction: string | null;
  selectedSampler: string | null;
  minDuration: string;
  maxDuration: string;
  onScenarioChange: (scenario: string | null) => void;
  onTransactionChange: (transaction: string | null) => void;
  onSamplerChange: (sampler: string | null) => void;
  onMinDurationChange: (value: string) => void;
  onMaxDurationChange: (value: string) => void;
  // View mode
  viewModeTab: number;
  onViewModeTabChange: (event: React.SyntheticEvent, newValue: number) => void;
  isTracesDiffEnabled: boolean;
  /** False for Jaeger and Elastic APM: Traces Diff queries Tempo's API. */
  isTracesDiffSupported?: boolean;
  // Visualise tab
  tracingUrl: string | null;
  loading: boolean;
  iframeLoading: boolean;
  onOpenExternal: () => void;
  onIframeLoad: () => void;
  onIframeError: () => void;
  // The slider window, owned by the data hook so Open in Tempo and the iframe follow it. Omitted means the summary keeps its own.
  timeWindow?: TimeWindow | null;
  onTimeWindowChange?: (window: TimeWindow | null) => void;
}

export function DistributedTracingExpandedContent({
  testRun,
  commentCounts,
  allServiceNames,
  activeServiceNameTab,
  onServiceNameTabChange,
  currentServiceNameItem,
  currentService,
  error,
  scenarios,
  transactions,
  samplers,
  selectedScenario,
  selectedTransaction,
  selectedSampler,
  minDuration,
  maxDuration,
  onScenarioChange,
  onTransactionChange,
  onSamplerChange,
  onMinDurationChange,
  onMaxDurationChange,
  viewModeTab,
  onViewModeTabChange,
  isTracesDiffEnabled,
  isTracesDiffSupported = true,
  tracingUrl,
  loading,
  iframeLoading,
  onOpenExternal,
  onIframeLoad,
  onIframeError,
  timeWindow,
  onTimeWindowChange,
}: DistributedTracingExpandedContentProps) {
  const filters: TracingFilters = { scenario: selectedScenario, transaction: selectedTransaction, sampler: selectedSampler };
  // A clicked trace point opens that trace in Grafana Explore. Null when the instance has no Tempo datasource UID.
  const tracingInstance = currentService?.tracingInstance;
  // Offered only when a link can actually be built, so a point is never described as clickable when it is not.
  const explorable = Boolean(tracingInstance?.tempoDatasourceUid?.trim()) && tracingInstance?.tracingUi === 'tempo';
  const traceLink = tracingInstance && explorable
    ? (trace: TraceSample) => generateTempoExploreUrl({
        tracingInstance,
        traceId: trace.traceId,
        startMs: trace.startMs - TRACE_EXPLORE_PADDING_MS,
        endMs: trace.startMs + trace.durationMs + TRACE_EXPLORE_PADDING_MS,
      })
    : undefined;
  const diffState = useRef<DiffTabReport | null>(null);
  useDiffCommentView('distributed-tracing', () => ({
    open: viewModeTab === 1,
    baselineTestRunId: diffState.current?.baselineTestRunId,
    windows: diffState.current?.windows,
    resultSummary: diffState.current?.result ? summarizeTraceAnalysis(diffState.current.result, diffState.current.resultFor) : null,
  }));
  return (
    <Box>
      {/* Service name tabs (if multiple service names) */}
      {allServiceNames.length > 1 && (
        <Tabs
          value={activeServiceNameTab}
          onChange={onServiceNameTabChange}
          variant="scrollable"
          scrollButtons="auto"
          sx={{ mb: 3, borderBottom: 1, borderColor: 'divider' }}
        >
          {allServiceNames.map((item) => (
            <Tab
              key={`${item.tracingServiceId}-${item.serviceName}`}
              label={<span>{`${item.serviceName} (${item.tracingUi.toUpperCase()})`}<TabCommentMark counts={commentCounts} itemKey={isServiceKey(item)} /></span>}
              sx={{ fontSize: '0.875rem', minWidth: 140 }}
            />
          ))}
        </Tabs>
      )}

      {currentServiceNameItem && (
        <ItemCommentHeader
          card="distributed-tracing"
          itemKey={tracingItemKey(currentServiceNameItem, filters)}
          itemLabel={tracingItemLabel(currentServiceNameItem, filters)}
          title={currentServiceNameItem.serviceName}
          counts={commentCounts}
        >
          {(filters.scenario || filters.transaction) && (
            <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {[filters.scenario, filters.transaction, filters.sampler].filter(Boolean).join(' / ')}
            </Typography>
          )}
          <TabCommentMark counts={commentCounts} itemKey={(k) => isServiceKey(currentServiceNameItem)(k) && k !== tracingItemKey(currentServiceNameItem, filters)} />
        </ItemCommentHeader>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {/* Request Filtering Section */}
      <RequestFilteringSection
        scenarios={scenarios}
        transactions={transactions}
        samplers={samplers}
        selectedScenario={selectedScenario}
        selectedTransaction={selectedTransaction}
        selectedSampler={selectedSampler}
        minDuration={minDuration}
        maxDuration={maxDuration}
        onScenarioChange={onScenarioChange}
        onTransactionChange={onTransactionChange}
        onSamplerChange={onSamplerChange}
        onMinDurationChange={onMinDurationChange}
        onMaxDurationChange={onMaxDurationChange}
      />

      {/* View Mode Tabs (Summary / Traces Diff) */}
      <Tabs
        value={viewModeTab}
        onChange={onViewModeTabChange}
        sx={{ mb: 3, borderBottom: 1, borderColor: 'divider' }}
      >
        <Tab label="Summary" icon={<Timeline sx={{ fontSize: 18 }} />} iconPosition="start" />
        {isTracesDiffSupported && (
          <Tab
            label={
              <Tooltip
                title={
                  isTracesDiffEnabled
                    ? 'Compare traces with a baseline test run'
                    : 'Select a Scenario and Transaction to enable trace comparison'
                }
                placement="top"
              >
                <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <CompareArrows sx={{ fontSize: 18 }} />
                  Traces Diff
                </Box>
              </Tooltip>
            }
            disabled={!isTracesDiffEnabled}
          />
        )}
      </Tabs>
      {!isTracesDiffSupported && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: -2, mb: 2 }}>
          Traces Diff is available for Grafana Tempo only.
        </Typography>
      )}
      {/* The tab's tooltip never shows: a disabled Tab takes no pointer events, so say it here. */}
      {isTracesDiffSupported && !isTracesDiffEnabled && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: -2, mb: 2 }}>
          Select a scenario and a transaction to enable Traces Diff.
        </Typography>
      )}

      {/* Summary Tab Content: current run only, above the trace viewer */}
      {viewModeTab === 0 && isTracesDiffSupported && currentServiceNameItem && currentService?.tracingInstance && (
        <TraceSummaryPanel
          testRunId={testRun.test_run_id}
          tracingInstanceId={currentService.tracingInstance.id}
          serviceName={currentServiceNameItem.serviceName}
          scenario={selectedScenario}
          transaction={selectedTransaction}
          sampler={selectedSampler}
          startTime={testRun.start_time}
          endTime={testRun.end_time}
          sampleSize={currentService.sampleSize ?? undefined}
          fetchConcurrency={currentService.fetchConcurrency ?? undefined}
          window={timeWindow}
          onWindowChange={onTimeWindowChange}
          traceLink={traceLink}
        />
      )}
      {viewModeTab === 0 && (
        <VisualiseTab
          tracingUrl={tracingUrl}
          loading={loading}
          iframeLoading={iframeLoading}
          iframeAllowed={currentService?.tracingInstance?.tracingIframeAllowed ?? false}
          tracingUi={currentService?.tracingInstance?.tracingUi}
          onOpenExternal={onOpenExternal}
          onIframeLoad={onIframeLoad}
          onIframeError={onIframeError}
        />
      )}

      {/* Traces Diff Tab Content */}
      {viewModeTab === 1 && isTracesDiffSupported && currentServiceNameItem && currentService?.tracingInstance && (
        <TracesDiffTab
          testRun={testRun}
          tracingInstanceId={currentService.tracingInstance.id}
          serviceName={currentServiceNameItem.serviceName}
          scenario={selectedScenario!}
          transaction={selectedTransaction!}
          sampler={selectedSampler}
          onSamplerChange={onSamplerChange}
          sampleSize={currentService.sampleSize ?? undefined}
          fetchConcurrency={currentService.fetchConcurrency ?? undefined}
          onDiffStateChange={(st) => { diffState.current = st; }}
          traceLink={traceLink}
        />
      )}
    </Box>
  );
}
