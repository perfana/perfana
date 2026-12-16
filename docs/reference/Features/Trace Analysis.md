---
aliases:
  - Distributed Tracing
  - Traces
tags:
  - feature
---

# Trace Analysis

Perfana provides distributed trace analysis capabilities, integrating with Grafana Tempo for trace storage and querying.

## Architecture

```
Tempo (Trace Storage)
  │
  ▼
TraceQueryService ──▶ Fetch traces by service/operation/duration
  │
  ▼
TraceAnalyzerService ──▶ Analyze trace data
  │
  ├── HierarchyBuilderService ──▶ Build span tree
  └── SpanAggregationService ──▶ Aggregate span metrics
  │
  ▼
TraceAnalysisService (facade) ──▶ API endpoints
```

## Services

| Service | Responsibility |
|---|---|
| `TraceAnalysisService` | Main facade for trace operations |
| `TraceAnalyzerService` | Core analysis logic |
| `TraceQueryService` | Trace data retrieval from Tempo |
| `HierarchyBuilderService` | Constructs span parent-child hierarchy |
| `SpanAggregationService` | Aggregates metrics across spans |

## Capabilities

- **Trace search** — Find traces by service name, operation, duration range
- **Span hierarchy** — Visualize parent-child span relationships
- **Span aggregation** — Aggregate timing across multiple traces
- **Service topology** — Understand service dependencies
- **Latency analysis** — Identify slow spans and bottlenecks

## Root causes

`RootCauseAnalyzer` (`services/analyzers/root-cause.analyzer.ts`) ranks the spans whose average duration grew between the two sides. Three things about its numbers:

- `contributionToTotalIncrease` (**Share of slowdown** on the card) is the span's own-time growth divided by the own-time growth summed over all slowed spans, so the shares add up to 100% before the top-10 cut (v0.2.97.176). Duration cannot be the basis: a parent's duration includes its children's, so duration shares overlap and sum past 100%.
- `calculateConfidence` still scores on the duration share, `contributionToTotal`, so the verdicts did not change when the displayed share did. Do not feed it the displayed share.
- Both are per call (totals divided by `callCount`), so a span's weight does not depend on how often it runs.

Nothing is stored: the analysis is computed on each request from Tempo.

## Sampling

`TraceQueryService` splits each side's time window into `SEARCH_SLICES` (8) equal slices (`sliceWindow`) and runs one Tempo search per slice, each with `SLICE_SEARCH_LIMIT` (50) as its limit, so a side has at most 400 candidates. Tempo returns the first N matches it scans, so a single search over the whole window would only see the traces it reaches first. One search per slice spreads the candidates across the window. `searchTracesInSlices` combines the slices and drops a trace that two slices both return, since neighbouring slices share a boundary instant. It then sorts the candidates by `durationMs` (which the search result carries) and fetches 20 (`MAX_TRACES_TO_ANALYZE`) spread evenly across that order via `spreadSample`, always including the fastest and the slowest. Taking the slowest 20 would compare two tails and describe neither side's typical request. The comparison and the trace summary both sample this way. The sample covers the traces Tempo returned from each slice, not every trace in the window: a slice holding more than 50 matches contributes only the first 50 that Tempo returns.

## Frontend Integration

Trace analysis appears in the **Root Cause Analysis** tab alongside:
- Dynatrace service/host analysis
- Pyroscope profiling
- AWR reports
- Deep links to external tools

## Configuration

Tracing instances configured at `/integrations`:
- `TracingInstance` entity stores connection details
- Supports Tempo backend
- Service/span configuration via `TracingServices` module

## Related

- [[Integrations]] — All integration types
- [[API Modules]] — trace-analysis module
