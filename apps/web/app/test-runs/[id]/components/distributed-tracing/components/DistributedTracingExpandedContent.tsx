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
import { TracingService, generateElasticTraceUrl, generateTempoExploreUrl } from '@/lib/distributed-tracing';
import { RequestFilteringSection } from './RequestFilteringSection';
import { VisualiseTab } from './VisualiseTab';
import { TraceSummaryPanel } from './TraceSummaryPanel';
import type { TimeWindow, TraceSample } from './TraceDurationChart';

// Tempo's API warns that a restricted start/end can miss a trace, so the Explore link opens an hour either side of it.
const TRACE_EXPLORE_PADDING_MS = 60 * 60 * 1000;
import TracesDiffTab, { type DiffRestore, type DiffTabReport } from '../TracesDiffTab';
import type { CommentItemCounts } from '@/lib/test-run-comments';
import ItemCommentHeader, { TabCommentMark } from '../../comments/ItemCommentHeader';
import { useDiffCommentView } from '../../comments/useDiffCommentView';
import { summarizeTraceAnalysis } from '../trace-analysis/utils/trace-formatters';
import { durationFilter } from '../trace-analysis/utils/duration-filter';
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
  events?: DistributedTracingCardProps['events'];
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
  /** False for Jaeger, and for Elastic APM without a Backend API URL: Perfana reads the traces server-side. */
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
  // A comment's saved diff selection to apply; `key` changes per restore so the tab remounts with it.
  diffRestore?: { key: string; value: DiffRestore } | null;
}

export function DistributedTracingExpandedContent({
  testRun,
  events,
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
  diffRestore,
}: DistributedTracingExpandedContentProps) {
  const filters: TracingFilters = { scenario: selectedScenario, transaction: selectedTransaction, sampler: selectedSampler };
  // A clicked trace point opens that trace in Grafana Explore, or in Kibana for Elastic APM.
  const tracingInstance = currentService?.tracingInstance;
  // Offered only when a link can actually be built, so a point is never described as clickable when it is not.
  const buildTraceUrl = tracingInstance?.tracingUi === 'elastic' ? generateElasticTraceUrl : generateTempoExploreUrl;
  const explorable = tracingInstance && buildTraceUrl({ tracingInstance, traceId: '0', startMs: 0, endMs: 0 }) !== null;
  const traceLink = tracingInstance && explorable
    ? (trace: TraceSample) => buildTraceUrl({
        tracingInstance,
        traceId: trace.traceId,
        startMs: trace.startMs - TRACE_EXPLORE_PADDING_MS,
        endMs: trace.startMs + trace.durationMs + TRACE_EXPLORE_PADDING_MS,
      })
    : undefined;
  const durations = durationFilter(minDuration, maxDuration);
  const diffState = useRef<DiffTabReport | null>(null);
  // A recorded window or range is seconds from the run's start, as the diff view stores them.
  const startMs = Date.parse(testRun.start_time);
  const offsets = (w: TimeWindow | null | undefined): [number, number] | undefined => {
    if (!w) return undefined;
    const from = Math.max(0, Math.round((w[0] - startMs) / 1000));
    const to = Math.max(0, Math.round((w[1] - startMs) / 1000));
    return to > from ? [from, to] : undefined;
  };
  // Recorded on both tabs: the request filters and the slider window the summary is restricted to.
  // The diff-tab selection (baseline, windows, run ranges) comes from the tab's own report.
  useDiffCommentView('distributed-tracing', () => ({
    open: viewModeTab === 1,
    summaryTab: true,
    baselineTestRunId: diffState.current?.baselineTestRunId,
    windows: diffState.current?.windows,
    resultSummary: diffState.current?.result ? summarizeTraceAnalysis(diffState.current.result, diffState.current.resultFor) : null,
    extra: {
      scenario: selectedScenario ?? undefined,
      transaction: selectedTransaction ?? undefined,
      sampler: selectedSampler ?? undefined,
      minDuration: minDuration || undefined,
      maxDuration: maxDuration || undefined,
      timeWindowSeconds: offsets(timeWindow),
      currentRangeSeconds: offsets(diffState.current?.runRanges?.current),
      baselineRangeSeconds: offsets(diffState.current?.runRanges?.baseline),
    },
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
          {tracingInstance?.tracingUi === 'elastic'
            ? 'Set a Backend API URL on this tracing instance to use the summary and Traces Diff.'
            : 'Traces Diff is available for Grafana Tempo and Elastic APM only.'}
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
          {...durations}
          events={events}
          sampleSize={currentService.sampleSize ?? undefined}
          fetchConcurrency={currentService.fetchConcurrency ?? undefined}
          testRunIdAttribute={currentService.testRunIdAttribute ?? undefined}
          requestNameAttribute={currentService.requestNameAttribute ?? undefined}
          window={timeWindow}
          onWindowChange={onTimeWindowChange}
          traceLink={traceLink}
          noTraceLinkHint={tracingInstance?.tracingUi === 'elastic'
            ? "To open a trace from its dot, set the Tracing URL of this connection to Kibana's APM page (Integrations)."
            : 'To open a trace from its dot, set the Tempo datasource UID of this connection (Integrations).'}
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
        // The key remounts the tab for each restored comment, so the saved selection is applied on mount.
        <TracesDiffTab
          key={diffRestore?.key ?? 'live'}
          testRun={testRun}
          tracingInstanceId={currentService.tracingInstance.id}
          serviceName={currentServiceNameItem.serviceName}
          scenario={selectedScenario!}
          transaction={selectedTransaction!}
          sampler={selectedSampler}
          onSamplerChange={onSamplerChange}
          {...durations}
          events={events}
          sampleSize={currentService.sampleSize ?? undefined}
          fetchConcurrency={currentService.fetchConcurrency ?? undefined}
          testRunIdAttribute={currentService.testRunIdAttribute ?? undefined}
          requestNameAttribute={currentService.requestNameAttribute ?? undefined}
          onDiffStateChange={(st) => { diffState.current = st; }}
          restore={diffRestore?.value ?? null}
          traceLink={traceLink}
        />
      )}
    </Box>
  );
}
