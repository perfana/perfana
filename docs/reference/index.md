---
title: Perfana Documentation
aliases:
  - Home
  - Dashboard
tags:
  - home
  - navigation
---

# Perfana Documentation

Modern performance analysis and observability platform built with TypeScript, NestJS, Next.js, and PostgreSQL.

## TL;DR — What is Perfana?

Perfana collects metrics from performance tests and compares them against historical baselines. It pulls data from observability tools (Grafana, Dynatrace, Jaeger), runs statistical analysis via the ADAPT algorithm, and flags regressions or improvements automatically. Teams use the results to decide whether a release meets performance expectations.

## Quick Navigation

### How-To
- [How-To Tutorials](tutorials.md) — add a metrics source, add a pipeline, add an endpoint/page/migration, testing patterns
- [Checking the UI with Vibium](Operations/Vibium.md) — install, sign in, read chart values, check exported images

### Architecture
- [[Architecture Overview]] — System architecture and design principles
- [[Tech Stack]] — Technologies, frameworks, and libraries
- [[Data Flow]] — How data moves through the system
- [[Capabilities and RBAC]] — Capability model, role mapping, and where RLS does and does not backstop it

### Applications
- [[API Overview]] — NestJS backend API (port 3001)
- [[Web Overview]] — Next.js frontend (port 3000)
- [[Worker Overview]] — Background job processing (BullMQ)
- [[Grafana Sync Overview]] — Dashboard synchronization service (port 3002)
- [[Perfana Report Overview]] — PDF report generation (port 3003)

### Database
- [[Schema Overview]] — Core entities and relationships
- [[TimescaleDB]] — Time-series data storage
- [[Migrations]] — Database migration workflow

### Features
- [[ADAPT Algorithm]] — Automated regression detection
- [[Compare Config Templates]] — ADAPT settings per panel, provisioned from YAML and kept in step
- [[Series Grouping]] — Comparing Kubernetes pod series across deployments
- [[Real-time Monitoring]] — Live test run monitoring via WebSocket
- [[RBAC]] — Role-based access control (Keycloak)
- [[Multi-tenancy]] — Organizations and teams
- [[Integrations]] — Grafana, Dynatrace, Splunk, Loki, Elasticsearch, Pyroscope, Tempo
- [[Splunk Log Metrics (spec)]] - Splunk log events as per-run metrics in `ds_metrics`
- [[Loki Log Metrics (spec)]] - Loki logs through a Grafana Loki datasource: per-run metrics, patterns and error lines
- [[Elasticsearch Log Metrics (spec)]] - Elasticsearch logs through a Grafana Elasticsearch datasource: the Loki model with Lucene filters
- [[Templates]] — Standardized checks, reports, and dashboards
- [[AWR Reports]] — Oracle AWR report analysis
- [[Reports in CI-CD]] — Generating and downloading HTML reports from a pipeline
- [[Confluence Publishing]] — Publishing a generated report as a Confluence page
- [[Jira Issues]] — Creating a Jira issue from a test run or investigation
- [[Trace Analysis]] — Distributed trace analysis

### Operations
- [[Getting Started]] — Development setup guide
- [[Docker]] — Container builds and deployment
- [[CI-CD]] — Continuous integration and deployment
- [[Environment Variables]] — Configuration reference

### Packages
- [[Shared Package]] — Shared types, entities, and utilities
- [[Config Package]] — retired; where the shared TypeScript config lives now

## Repository

> [!info] Source Code
> Monorepo at `perfana-next-gen` managed with **Turborepo** and **npm workspaces**.
>
> ```
> perfana-next-gen/
> ├── apps/
> │   ├── api/              # NestJS backend
> │   ├── web/              # Next.js frontend
> │   ├── worker/           # BullMQ job processor
> │   ├── grafana-sync/     # Dashboard sync service
> │   ├── mcp/              # MCP tool server for AI agents
> │   └── perfana-report/   # PDF report generator
> ├── packages/
> │   └── shared/           # Shared entities, types, utils (the only package)
> ├── tsconfig.base.json    # Shared TS settings every app extends
> └── database/             # Migration scripts
> ```

## Key Commands

| Command | Description |
|---|---|
| `npm run dev` | Start API + Web dev servers |
| `npm run dev:all` | Start all services including grafana-sync and report |
| `npm run build` | Build all applications |
| `npm run test` | Run all tests |
| `npm run lint` | Run linting |
| `npm run type-check` | TypeScript checks |
| `npm run preflight` | The pre-push gate: lint + type-check, `check:entity-migrations`, `check:workspace-exports`, `check:grouped-sql`, API RLS suite, chart-tokens drift spec |
| `npm run check:workspace-exports` | Refuse an import naming an undeclared `@perfana/shared/...` subpath ([[Shared Package]]) |
| `npm run check:grouped-sql` | Ask Postgres to `PREPARE` every statement the worker's two statistics SQL modules emit, so a column that does not resolve fails here instead of inside an analysis transaction |
