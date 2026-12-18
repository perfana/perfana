import type { ReportSectionConfig, TestRun } from '@perfana/shared';
import type { TraceAnalysisResponseDto, TraceRunSummary } from '../../trace-analysis/dto/trace-analysis.dto';
import {
  DistributedTracingRenderer,
  distributedTracingSettings,
  renderSummaryBody,
} from './distributed-tracing-renderer';
import * as resolveTestRun from '../services/resolve-test-run';

jest.mock('../services/resolve-test-run', () => ({
  findTestRunByEitherId: jest.fn(),
}));
const findTestRunByEitherId = resolveTestRun.findTestRunByEitherId as jest.Mock;

const TRACING_ID = '3f1c2a4e-9b7d-4c1a-8e2f-5a6b7c8d9e0f';

const config = {
  tracingInstanceId: TRACING_ID,
  serviceName: 'checkout',
  scenario: 'Browse',
  transaction: 'Checkout',
};

const section = (cfg: Record<string, unknown> = config): ReportSectionConfig =>
  ({ type: 'distributed_tracing', order: 1, config: cfg }) as ReportSectionConfig;

const run = (id: string, start = '2026-12-01T10:00:00.000Z', end = '2026-12-01T11:00:00.000Z', organizationId = 'org-1') =>
  ({ id: `uuid-${id}`, testRunId: id, organizationId, systemUnderTestId: 'sut-1', testEnvironment: 'perf', startTime: new Date(start), endTime: new Date(end) }) as unknown as TestRun;

const summary = (overrides: Partial<TraceRunSummary> = {}): TraceRunSummary => ({
  totalCount: 120,
  analyzedCount: 20,
  durationMs: { min: 40, p50: 100, p90: 250, p95: 300, max: 900, avg: 130 },
  errorRate: 1.5,
  errorSpanCount: 3,
  topSpans: [
    { spanName: 'SELECT orders', serviceName: 'checkout', callCount: 40, avgSelfMs: 12.5, totalSelfMs: 500, errorCount: 0 },
  ],
  topErrors: [],
  samples: [],
  ...overrides,
});

const compareResult = (): TraceAnalysisResponseDto =>
  ({
    summary: {
      currentTraceCount: 20,
      baselineTraceCount: 18,
      avgDurationCurrent: 200,
      avgDurationBaseline: 100,
      avgDurationChange: 100,
      avgDurationChangePercent: 100,
      avgSpanCountCurrent: 5,
      avgSpanCountBaseline: 5,
      avgSpanCountChange: 0,
    },
    spanComposition: { newSpans: ['cache.miss'], missingSpans: [], commonSpans: [] },
    executionPatterns: undefined,
    spanComparison: [],
    rootCauses: [
      {
        spanName: 'SELECT orders',
        serviceName: 'checkout',
        durationIncrease: 80,
        percentIncrease: 80,
        selfDurationIncrease: 70,
        selfPercentIncrease: 70,
        isLikelyRootCause: true,
        confidence: 'high',
        explanation: '',
        contributionToTotalIncrease: 90,
        depth: 1,
      },
    ],
    contentionAnalysis: [],
    errorAnalysis: undefined,
  }) as unknown as TraceAnalysisResponseDto;

function build() {
  const traces = {
    summarizeTraces: jest.fn().mockResolvedValue(summary()),
    compareTraces: jest.fn().mockResolvedValue(compareResult()),
  };
  const tempo = {
    assertTracingInstanceAccess: jest.fn().mockResolvedValue(undefined),
    assertTracingInstanceInOrganization: jest.fn().mockResolvedValue(undefined),
  };
  const authz = { canAccessResource: jest.fn().mockResolvedValue({ allowed: true }) };
  const repo = {};
  const tracingServices = { find: jest.fn().mockResolvedValue([]) };
  const renderer = new DistributedTracingRenderer(
    traces as never, tempo as never, authz as never, repo as never, tracingServices as never,
  );
  return { renderer, traces, tempo, authz, tracingServices };
}

describe('distributedTracingSettings', () => {
  it('returns trimmed values when the required fields are set', () => {
    expect(distributedTracingSettings({ ...config, serviceName: '  checkout ' })).toMatchObject({
      tracingInstanceId: TRACING_ID,
      serviceName: 'checkout',
    });
  });

  it('refuses a missing field and a tracing instance that is not a uuid', () => {
    expect(distributedTracingSettings({ ...config, scenario: '' })).toBeNull();
    expect(distributedTracingSettings({ ...config, tracingInstanceId: 'not-a-uuid' })).toBeNull();
    expect(distributedTracingSettings(undefined)).toBeNull();
  });
});

describe('renderSummaryBody', () => {
  it('escapes span names from the trace data', () => {
    const html = renderSummaryBody(summary({
      topSpans: [{ spanName: '<img src=x onerror=alert(1)>', serviceName: 'svc', callCount: 1, avgSelfMs: 1, totalSelfMs: 1, errorCount: 0 }],
    }));
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });

  it('says so when no trace of the request was analysed', () => {
    const html = renderSummaryBody(summary({ analyzedCount: 0, durationMs: null, topSpans: [] }));
    expect(html).toContain('No traces of this request were found');
  });
});

describe('DistributedTracingRenderer', () => {
  it('summarises the run window for the configured request', async () => {
    const { renderer, traces, tempo } = build();
    const html = await renderer.renderDistributedTracingSection(section(), run('run-1'), 'user-1', ['org-member']);

    expect(tempo.assertTracingInstanceInOrganization).toHaveBeenCalledWith(TRACING_ID, 'org-1');
    expect(tempo.assertTracingInstanceAccess).toHaveBeenCalledWith(TRACING_ID, 'user-1', ['org-member']);
    expect(traces.summarizeTraces).toHaveBeenCalledWith(expect.objectContaining({
      testRunId: 'run-1',
      serviceName: 'checkout',
      startTime: '2026-12-01T10:00:00.000Z',
      endTime: '2026-12-01T11:00:00.000Z',
    }));
    expect(traces.compareTraces).not.toHaveBeenCalled();
    expect(html).toContain('SELECT orders');
  });

  it('refuses the section when the caller may not use the tracing instance, without reading traces', async () => {
    const { renderer, traces, tempo } = build();
    tempo.assertTracingInstanceAccess.mockRejectedValue(new Error('not found'));
    const html = await renderer.renderDistributedTracingSection(section(), run('run-1'), 'user-1', []);

    expect(traces.summarizeTraces).not.toHaveBeenCalled();
    expect(html).toContain('Trace data could not be loaded.');
  });

  it('refuses an instance from another organization in a system render, without reading traces', async () => {
    const { renderer, traces, tempo } = build();
    tempo.assertTracingInstanceInOrganization.mockRejectedValue(new Error('not found'));
    const html = await renderer.renderDistributedTracingSection(section(), run('run-1'));

    expect(tempo.assertTracingInstanceAccess).not.toHaveBeenCalled();
    expect(traces.summarizeTraces).not.toHaveBeenCalled();
    expect(html).toContain('Trace data could not be loaded.');
  });

  it('does not compare with a baseline from another organization in a system render', async () => {
    const { renderer, traces } = build();
    findTestRunByEitherId.mockResolvedValue(run('baseline-1', '2026-11-01T10:00:00.000Z', '2026-11-01T11:00:00.000Z', 'org-2'));
    const html = await renderer.renderDistributedTracingSection(
      section({ ...config, baselineTestRunId: 'baseline-1' }),
      run('run-1'),
    );

    expect(traces.compareTraces).not.toHaveBeenCalled();
    expect(html).toContain('The baseline run is not available to you');
  });

  it('uses the instance the run\'s system holds for the service when the section names none', async () => {
    const { renderer, traces, tempo, tracingServices } = build();
    tracingServices.find.mockResolvedValue([
      { tracingInstanceId: 'other-instance', serviceNames: ['payments'], testEnvironment: null },
      { tracingInstanceId: TRACING_ID, serviceNames: ['checkout'], testEnvironment: 'perf' },
    ]);
    const { tracingInstanceId: _omit, ...withoutInstance } = config;
    const html = await renderer.renderDistributedTracingSection(section(withoutInstance), run('run-1'), 'user-1', []);

    expect(tracingServices.find).toHaveBeenCalledWith({ where: { systemUnderTestId: 'sut-1' } });
    expect(tempo.assertTracingInstanceInOrganization).toHaveBeenCalledWith(TRACING_ID, 'org-1');
    expect(traces.summarizeTraces).toHaveBeenCalledWith(expect.objectContaining({ tracingInstanceId: TRACING_ID }));
    expect(html).toContain('SELECT orders');
  });

  it('says so when the system has no tracing service for the run\'s environment, without reading traces', async () => {
    const { renderer, traces, tracingServices } = build();
    tracingServices.find.mockResolvedValue([{ tracingInstanceId: TRACING_ID, serviceNames: ['checkout'], testEnvironment: 'staging' }]);
    const { tracingInstanceId: _omit, ...withoutInstance } = config;
    const html = await renderer.renderDistributedTracingSection(section(withoutInstance), run('run-1'), 'user-1', []);

    expect(traces.summarizeTraces).not.toHaveBeenCalled();
    expect(html).toContain('No tracing service is set up for this run');
  });

  it('skips the baseline when the caller cannot read it, and does not compare', async () => {
    const { renderer, traces, authz } = build();
    findTestRunByEitherId.mockResolvedValue(run('baseline-1'));
    authz.canAccessResource.mockResolvedValue({ allowed: false });
    const html = await renderer.renderDistributedTracingSection(
      section({ ...config, baselineTestRunId: 'baseline-1' }),
      run('run-1'),
      'user-1',
      [],
    );

    expect(traces.compareTraces).not.toHaveBeenCalled();
    expect(html).toContain('The baseline run is not available to you');
  });

  it('compares against a readable baseline run', async () => {
    const { renderer, traces } = build();
    findTestRunByEitherId.mockResolvedValue(run('baseline-1', '2026-11-01T10:00:00.000Z', '2026-11-01T11:00:00.000Z'));
    const html = await renderer.renderDistributedTracingSection(
      section({ ...config, baselineTestRunId: 'baseline-1' }),
      run('run-1'),
      'user-1',
      [],
    );

    expect(traces.compareTraces).toHaveBeenCalledWith(expect.objectContaining({
      currentTestRunId: 'run-1',
      baselineTestRunId: 'baseline-1',
      baselineStartTime: '2026-11-01T10:00:00.000Z',
    }));
    expect(html).toContain('Spans behind the slowdown');
    expect(html).toContain('cache.miss');
  });

  it('says the run has no window yet instead of querying Tempo for an open-ended range', async () => {
    const { renderer, traces } = build();
    const open = { ...run('run-1'), endTime: undefined } as unknown as TestRun;
    const html = await renderer.renderDistributedTracingSection(section(), open, 'user-1', []);

    expect(traces.summarizeTraces).not.toHaveBeenCalled();
    expect(html).toContain('has not finished');
  });
});
