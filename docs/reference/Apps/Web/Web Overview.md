---
aliases:
  - Frontend
  - Web App
tags:
  - app/web
---

# Web Overview

The Next.js frontend provides the user interface for Perfana — a performance analysis dashboard with real-time updates, multi-organization support, and deep integrations.

> [!info] Location
> `apps/web/` — Runs on port **3000** (dev: 4001) — Next.js 15 with App Router

## Architecture

- **Framework**: Next.js 15.5 (App Router)
- **UI Library**: Material-UI (MUI) 7.3 + Tailwind CSS
- **State Management**: React Context + React Query + WebSocket
- **Forms**: React Hook Form + Zod validation
- **Charts**: Recharts + Plotly.js
- **Auth**: Keycloak.js (OpenID Connect)

## Layout Hierarchy

```
RootLayout
├── MUIThemeProvider
├── Providers (React Query)
├── AuthProvider (Keycloak)
├── OrganizationProvider
├── SidebarProvider
└── AuthLayout (sidebar + header)
    └── {page content}
```

## Routes

### Core Pages

| Route | Description |
|---|---|
| `/` | Dashboard — KPIs, recent failures |
| `/signin` | Keycloak sign-in page |
| `/test-runs` | Test runs list with filters, batch ops, real-time status |
| `/test-runs/[id]` | Test run detail — 3-tab layout (see below) |

### Test Run Detail Tabs

**Results Tab**:
- Test run details and configuration
- Dashboard metrics and SLOs
- Anomaly detection results
- Performance analysis
- Deep links to external tools
- Events

**Root Cause Analysis Tab**:
- Dynatrace service/host analysis
- Distributed tracing
- Pyroscope profiling
- AWR reports

**Reporting Tab**:
- Report generation and download
- Trend analysis
- Test run comparison
- Graph visualizations

**Deep link into a card** (v0.2.96.5): `/test-runs/[id]?card=graphs|compare|trends&dashboard=<label>&panel=<id>&metric=<name>` opens the Reporting tab with that card expanded and the named series **already plotted** — since v0.2.97.1 the link adds outright rather than preselecting a draft the user still had to confirm, because Graphs and Trends open their picker from a `+ add series` button and a staged pick behind a closed panel could not be committed. The row context menus' **Open in Graphs / Compare / Trends** items build these links (`components/shared/metric-card-links.tsx`), and since v0.2.97.41 a built link also carries the page's own `system`, `environment`, `workload` and `organizationId` params. Since the same version a plain click on one of those items does not navigate: it hands the series to the card on the same page (`OpenCardLinkContext` / `CardLinkRequestContext`, provided by `page.tsx`), switching tab and expanding the card with no reload and no URL change, and every click adds, including a series removed a moment earlier. The item stays a real `<a href>`, so its trailing icon, the platform's new-tab modifier (Cmd on Apple platforms, Ctrl elsewhere), Shift, a middle click or Copy link still open the URL form in a new tab or window. The shared `MetricSeriesCascade` walks either form once per link: the walked link keys live in a set the page owns, so removing a landed series is not undone by collapsing and re-expanding the card, while a fresh page (reload, Back, prev/next) walks a URL link again. Omit `panel` and `metric` and the link is a wildcard over the whole dashboard, capped at 50 series with a toast. The card's add-series panel therefore stays **mounted while closed** — the walk lives in the cascade's effects; see "The add-series cascade is app-typed, and the chart inside it is not" in [apps/web/CLAUDE.md](../../../../apps/web/CLAUDE.md).

**Out of a card** (v0.2.97.2): clicking a point on the Trends chart opens that run at `/test-runs/<id>` in a new tab, and hovering one names the run, its application release and its annotations in the card header. The Analyst chart standard draws no floating tooltip — `hoverinfo: 'none'` plus a crosshair — so that header readout is the only place a hover answers "which run"; it is capped at 55% of the header width and ellipsized, with the full string on the element's `title`, because an annotation is unbounded free text.

### Settings

| Route | Description |
|---|---|
| `/settings` | API keys, general settings |
| `/settings/organizations` | Organization management |
| `/settings/organizations/[id]` | Org details and members |
| `/settings/teams` | Team management |
| `/settings/teams/[id]` | Team details and members |
| `/settings/profiles` | Performance profiles (benchmarks, dashboards) |
| `/settings/profiles/[id]` | Profile editor |

### Other Pages

| Route | Description |
|---|---|
| `/systems` | Systems under test: search, pins, and a card per system with latest results, unreviewed failures and unread comments |
| `/systems/[id]/config` | System configuration |
| `/integrations` | Grafana, Dynatrace, Pyroscope, Tracing |
| `/reports/share/[shareId]` | Shared report viewer |

## Key Components

### Dashboard
- `StatisticsCards` — KPI cards (total tests, pass/fail, SLO compliance)
- `RecentFailuresTable` — Failed test runs table
- `TimePeriodSelector` — Time range filter

### Systems under test
- `SystemCard` — One system: pass rate of the latest runs, which also colours the card, what the user has not looked at
- `WorkloadLanes` — The last 8 runs of each environment and workload in a `SystemCard`; hover or click a run for its details (`RunDetails`)

### Test Runs
- `TestRunsTable` — Main data table (running/completed variants)
- `TestRunsFilters` — System/environment/workload filters
- `BatchActionsToolbar` — Bulk operations toolbar
- `TestRunStatusChip` — Status badge component

### Reports
- `GenerateReportDialog` (with `AddSectionMenu`) — Report and template builder: add sections from the Add section menu, reorder by drag, configure one at a time (see [[Templates]])
- `MarkdownField` — Text block editor: formatting toolbar over a live preview (see [[Templates]])

### Layout
- `AuthLayout` — Main layout with sidebar + header
- `Sidebar` — Navigation with org selector
- `Header` — Top navigation bar

### Integration Dialogs
- `GrafanaFormDialog` — Grafana instance config
- `DynatraceFormDialog` — Dynatrace config
- `PyroscopeFormDialog` — Pyroscope config
- `TracingFormDialog` — Distributed tracing config

## State Management

See [[Web State Management]] for details on the hybrid Context + React Query approach.

## Related

- [[Web State Management]] — State management details
- [[Architecture Overview]]
- [[API Overview]] — Backend API
