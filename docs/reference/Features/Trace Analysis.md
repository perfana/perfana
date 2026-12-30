---
aliases:
  - Distributed Tracing
  - Traces
tags:
  - feature
---

# Trace Analysis

Perfana provides distributed trace analysis capabilities, reading traces from Grafana Tempo or from the Elasticsearch behind Elastic APM.

## Architecture

```
Tempo, or Elasticsearch (Elastic APM)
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
| `TraceQueryService` | Trace data retrieval through `TempoService` |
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

Nothing is stored: the analysis is computed on each request from the backend.

## Sampling

`TraceQueryService` splits each side's time window into `SEARCH_SLICES` (8) equal slices (`sliceWindow`) and runs one Tempo search per slice, each with `SLICE_SEARCH_LIMIT` (50) as its limit, so a side has at most 400 candidates. Tempo returns the first N matches it scans, so a single search over the whole window would only see the traces it reaches first. One search per slice spreads the candidates across the window. `searchTracesInSlices` combines the slices and drops a trace that two slices both return, since neighbouring slices share a boundary instant. It then sorts the candidates by `durationMs` (which the search result carries) and fetches 20 (`MAX_TRACES_TO_ANALYZE`) spread evenly across that order via `spreadSample`, always including the fastest and the slowest. Taking the slowest 20 would compare two tails and describe neither side's typical request. The comparison and the trace summary both sample this way. The sample covers the traces Tempo returned from each slice, not every trace in the window: a slice holding more than 50 matches contributes only the first 50 that Tempo returns.

### Span attribute names

`tracing_services.test_run_id_attribute` / `request_name_attribute` (migration 1869, NULL = default) name the span attributes a run and a request are found by, because a header captured by the OpenTelemetry agent is called `http.request.header.<name>` or `messaging.header.<name>` (Java agent 2.x writes a message header's hyphens as underscores there, 3.0 keeps them). They travel with every search as `testRunIdAttribute` / `requestNameAttribute` (`TraceAttributeNamesDto`): the web sends them from the tracing service, and the run routes, MCP and the report section read them from the run's most specific service (`traceAttributesOf`). `TRACE_ATTRIBUTE_NAME` in `packages/shared/src/entities/tracing-service.entity.ts` validates them, since a name is placed inside the TraceQL query; the web form repeats the pattern. On Elastic APM the name is turned into the label APM Server stores (`elasticLabelOf`).

### Duration filter

`minDurationMs` / `maxDurationMs` (`TraceDurationRangeDto`) on `/trace-analysis/compare`, the summary route and `/tempo/search` filter in the backend's search, so the 50-per-slice limit is spent on matching traces. Tempo gets `traceDuration`, Elastic `transaction.duration.us`: in both cases the value the search reports as `durationMs`. The run-wide hint of an empty summary takes the same filter. The run routes, MCP and the report section have no duration setting.

## Elastic APM

`TempoService` is the one reader for both backends. For an instance with `tracing_ui = 'elastic'` it queries `tracing_api_url`, an Elasticsearch, through `apps/api/src/modules/tempo/elastic-apm.ts`, which holds the queries and the mapping to the same trace shapes. Everything above works unchanged. Points to know:

- An APM transaction is the OpenTelemetry entry span. `event.outcome: failure` becomes status code 2, which is what the error analysis reads.
- Runs and requests are matched on `labels.http_request_header_perfana-test-run-id` and `…-request-name`, the labels APM Server makes of captured request headers, unless the tracing service names other attributes. The Kibana link (`generateElasticUrl` in the web app) uses the same two.
- A search returns the newest matches of a slice, where Tempo returns the first it finds. A service called several times in one trace is described by its longest matching transaction. It reports no span count for traces from OpenTelemetry agents.
- The API key is sent as `ApiKey`, not `Bearer`.
- Without a Backend API URL an Elastic instance keeps only its Kibana link, as before.

`perfana-demo` runs the whole chain with `--elastic-apm`.

## Frontend Integration

Trace analysis appears in the **Root Cause Analysis** tab alongside:
- Dynatrace service/host analysis
- Pyroscope profiling
- AWR reports
- Deep links to external tools

## Configuration

Tracing instances configured at `/integrations`:
- `TracingInstance` entity stores connection details
- Supports Tempo and Elastic APM (Jaeger: links only)
- Service/span configuration via `TracingServices` module

## Related

- [[Integrations]] — All integration types
- [[API Modules]] — trace-analysis module
