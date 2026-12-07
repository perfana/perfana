# Perfana

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE) [![TypeScript](https://img.shields.io/badge/TypeScript-5.3-blue.svg)](https://www.typescriptlang.org/) [![Node](https://img.shields.io/badge/node-24-green.svg)](https://nodejs.org/)

Open-source performance analysis platform. Ingest load test results, collect metrics from Grafana/Dynatrace/Prometheus, detect regressions with the ADAPT algorithm, and track SLO compliance — all in one place.

## Features

- **Automated regression detection** — ADAPT algorithm detects anomalies in metrics across test runs from different sources
- **Apdex scoring** — Application performance index for transaction-level performance scoring
- **SLO compliance** — Define and track service level objectives with configurable thresholds
- **Run comparison** — Time series comparison between test runs
- **Multi-source metrics** — Grafana, Dynatrace, InfluxDB, Prometheus, and more
- **Load test support** — JMeter and k6, through listeners that write to Perfana's database
- **Distributed tracing** — Tempo and Jaeger integration
- **Profiling** — Pyroscope integration for continuous profiling
- **Automated report generation** — Generate performance reports automatically
- **CI quality gate** — Integrate with CI pipelines to gate releases on performance
- **Dashboard library** — 21 pre-built Grafana dashboards for common scenarios
- **Automated dashboard configuration** — Configure Grafana dashboards from profiles and metric discovery
- **MCP server** — Query test runs, metrics, and analysis results from AI agents
- **Multi-tenant** — Organizations and teams with role-based access

## Quick Start

```bash
git clone https://github.com/perfana/perfana.git
cd perfana
./scripts/setup.sh    # installs deps, starts Postgres + Redis + Keycloak
npm run dev
```

| Service  | URL |
|----------|-----|
| Web UI   | http://localhost:4001 |
| API Docs | http://localhost:3001/api/docs |
| Keycloak | http://localhost:8080 (admin / admin) |

Login: `perfana@example.com` / `perfana`

> 💡 Want the full stack with a sample application under test? See the [**perfana-demo**](https://github.com/perfana/perfana-demo) repository.

### Prerequisites

- Node.js 24 — pinned in `.nvmrc`; `engine-strict=true` in `.npmrc` means another major fails `npm install`
- Docker & Docker Compose

### Manual Setup

```bash
npm install
docker compose -f docker-compose.infra.yml up -d
# Wait for Postgres + Keycloak to be healthy, then:
npm run seed   # load demo test run + metrics (setup.sh runs this automatically)
npm run dev
```

## Architecture

```
┌─────────────┐  ┌──────────────┐  ┌────────────────┐  ┌──────────┐
│  Next.js    │  │  NestJS API  │  │  Grafana Sync  │  │  Worker  │
│  Frontend   │──│  REST API    │  │  Background    │  │  BullMQ  │
│  :4001      │  │  :3001       │  │  :3002         │  │          │
└─────────────┘  └──────┬───────┘  └───────┬────────┘  └────┬─────┘
                        │                  │               │
                 ┌──────┴──────────────────┴───────────────┴──┐
                 │            PostgreSQL + TimescaleDB         │
                 │            Redis · Keycloak                 │
                 └────────────────────────────────────────────┘
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for detailed system diagrams and data flow.

| App | Path | Description |
|-----|------|-------------|
| API | `apps/api/` | NestJS REST API with 36+ modules |
| Web | `apps/web/` | Next.js frontend (App Router, MUI + Tailwind) |
| Worker | `apps/worker/` | BullMQ pipelines, ADAPT algorithm |
| Grafana Sync | `apps/grafana-sync/` | Dashboard synchronization service |
| Shared | `packages/shared/` | TypeORM entities, types, utilities |

## Development

```bash
npm run dev           # Start all services
npm run dev:api       # API only (port 3001)
npm run dev:web       # Frontend only (port 4000)
npm run test          # Run all tests
npm run type-check    # TypeScript checking
npm run lint          # Linting
npm run preflight     # Pre-push gate (runs automatically on git push)
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development workflow, branch naming, and PR guidelines.

AI agents: read [CLAUDE.md](CLAUDE.md) first — it holds what is true across the repo, and each app carries its own `CLAUDE.md` (`apps/api/`, `apps/web/`, `apps/worker/`) with that app's gotchas, loaded when you touch files in that directory. Issues labeled `good-first-issue-for-ai` include file paths and acceptance criteria.

## Documentation

- [CLAUDE.md](CLAUDE.md) — Repo-wide guide (quick start, project index, auth, env vars, symptom index)
- [apps/api/CLAUDE.md](apps/api/CLAUDE.md) — API gotchas: RBAC, row-level security, SUT export
- [apps/web/CLAUDE.md](apps/web/CLAUDE.md) — Frontend gotchas: authenticated fetch, Plotly, time-series routes
- [apps/worker/CLAUDE.md](apps/worker/CLAUDE.md) — Worker gotchas: ADAPT, pipelines, `ds_metrics`, SLO evaluation
- [ARCHITECTURE.md](ARCHITECTURE.md) — System diagrams and data flow
- [CONVENTIONS.md](CONVENTIONS.md) — Code patterns and naming rules
- [docs/reference/](docs/reference/index.md) — Deep reference: ADAPT, RBAC, schema, features, CI/CD recipes
- [docs/reference/tutorials.md](docs/reference/tutorials.md) — How-to tutorials: new metrics source, new pipeline, migrations, testing
- [apps/api/CODING_RULES.md](apps/api/CODING_RULES.md) — Backend standards
- [apps/web/CODING_RULES.md](apps/web/CODING_RULES.md) — Frontend standards
- [CHANGELOG.md](CHANGELOG.md) — What shipped in each release
- [TODOS.md](TODOS.md) — Cross-PR backlog, with the context to pick an item up
- [SECURITY.md](SECURITY.md) — Reporting a vulnerability

## License

[Apache License 2.0](LICENSE)
