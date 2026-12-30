# Tempo Module

Reads distributed traces from Grafana Tempo (TraceQL over its HTTP API), or from Elasticsearch for an Elastic APM instance.

## Architecture

```
TempoModule
├── TempoController   — HTTP layer
└── TempoService      — TraceQL query building + Tempo API calls
    └── elastic-apm.ts   — Elasticsearch queries and document mapping for `tracingUi: 'elastic'`
```

## Entities (from `@perfana/db`)

| Entity | Table | Purpose |
|--------|-------|---------|
| `TracingInstance` | `tracing_instances` | Tempo instance URL and metadata |
| `TracingService` | `tracing_services` | Maps service names to systems under test |

## REST Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/tempo/search` | Search traces via TraceQL |
| `POST` | `/tempo/:traceId` | Fetch full trace details (all spans) |
| `POST` | `/tempo/health` | Test connectivity to a Tempo instance |

## TraceQL Query Construction

`searchTraces` builds a TraceQL expression from the DTO fields:

```
{
  resource.service.name="<serviceName>"
  && ."perfana-test-run-id" = "<testRunId>"
  && ."perfana-request-name" =~ "<scenario>[|]<transaction>[|].*"
}
```

The two attribute names are the defaults. `testRunIdAttribute` / `requestNameAttribute` on the request, from the run's tracing service, replace them. A header captured by the OpenTelemetry agent is a list; TraceQL's `=` and `=~` match it, and the span parser reads its first value.

When `sampler` is provided the request-name condition uses exact match instead of regex. `minDurationMs` / `maxDurationMs` add `traceDuration >= <n>ms` / `traceDuration <= <n>ms`.

## Span Parsing

`getTraceDetails` parses OTLP `resourceSpans` → `scopeSpans` → `spans` format and converts to the internal `OTelSpan` interface. Jaeger-format `batches` are also supported.

## Connection

All HTTP calls use native `fetch`. The health check uses `AbortSignal.timeout(5000)` for a 5-second limit.

The `tracingApiUrl` field on `TracingInstance` (e.g. `http://tempo:3200`) is required for all query operations.
