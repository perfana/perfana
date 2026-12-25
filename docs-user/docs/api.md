# API reference

These are the Perfana endpoints your **load-test tool or CI pipeline** uses: to send
test runs, provision systems, upload results, read outcomes for a build gate, and generate
reports. For a
step-by-step walkthrough, start with [Send your first test run](test-runs/send-first-run.md);
this page is the reference for the individual calls.

The full, interactive schema for every endpoint is in **Swagger** at `/<your-host>/api/docs`.

## Authentication

Every endpoint here requires an **API key** sent as a Bearer token:

```
Authorization: Bearer <your-api-key>
```

- Create a key in the app (see [Create an API key](administration/api-keys.md)) or via
  `POST /api/api-keys`. The token is shown **once**, at creation.
- The key is scoped to an organization; keep it secret in your pipeline's secret store.

**Base URL** is your Perfana API host followed by `/api` — for a local install,
`http://localhost:3001/api`. Paths below are written relative to that (e.g. `POST /api/test`).

## Send a test run

### `POST /api/test`: create, keep alive, complete or abort a run

The main integration endpoint, called with an API key. Call it with `completed: false` when the test starts. Call it again with `completed: false` at least once a minute while the test runs. Call it with `completed: true` when the test ends. [perfana-cli](automation/perfana-cli.md) makes these calls for you.

A run is identified by `testRunId` together with `systemUnderTest`, `testEnvironment` and `workload`; the same id under another workload is a different run. The system, environment and workload are created if they don't exist yet. The run belongs to the API key's organization.

| Field | Type | Required | Notes |
|---|---|---|---|
| `systemUnderTest` | string | yes | Name of the system, 1–255 characters of `a-z A-Z 0-9 . _ -`. Created if new. |
| `testEnvironment` | string | yes | Same rule, for example `acceptance` |
| `workload` | string | yes | Same rule, for example `checkout-load` |
| `testRunId` | string | yes | Same characters, at most 255. Must not contain `--` or the words `select`, `insert`, `update`, `delete`, `drop`, `union` or `exec`, in any case and even inside a longer word. |
| `completed` | boolean | yes | `false` while running, `true` to finish |
| `version` | string | no | Version under test, at most 100 characters |
| `start` / `end` | string | no | UTC time as `YYYY-MM-DDTHH:mm:ssZ`, optionally with 3-digit milliseconds. Offsets like `+02:00` are refused. `start` is used on the first call only (default: now); each later call sets the end to `end`, or to now. |
| `duration` | integer (seconds) | no | The **planned** length of the test, 0–604800, used for the progress shown while it runs. The actual length comes from `start` and `end`. |
| `analysisStartOffset` / `analysisEndOffset` | integer (seconds) | no | Ramp-up and ramp-down left out of the analysis, 0–86400. See [Set the analysis window](test-runs/analysis-window.md) |
| `CIBuildResultsUrl` | string (URL) | no | Link back to your pipeline build; `buildResultsUrl` is accepted too |
| `annotations` | string | no | Free-text note, at most 5000 characters |
| `tags` | string[] | no | Labels for the run, at most 50; a comma-separated string works too. Tags select the [profiles](configuration/create-profile.md) applied to the run. |
| `variables` | array | no | Up to 50 `{placeholder, value}` pairs |
| `additionalSutMonitoring` | array | no | Other systems to monitor during this run. See [below](#monitor-other-systems-during-a-run). |
| `abort` | boolean | no | `true` aborts the run. It is then closed and analysed. |
| `adaptMode` | `DEFAULT` \| `BASELINE` | no | Anomaly detection mode for this run, on the first call only. The first run of a workload is always Baseline. |

!!! warning "Send every field on every call"
    When a later call leaves out `annotations`, `CIBuildResultsUrl` or `variables`, the stored value is cleared. Tags, offsets, version and `additionalSutMonitoring` keep their stored value when left out. The simplest rule is to send the same body each time, changing only `completed`.

`abortMessage` and `deepLinks` are accepted but not stored. Other fields are ignored without an error. Configure links on the system instead: see [Configure deep links](configuration/deep-links.md).

Start a run:

```bash
curl -X POST https://perfana.example.com/api/test \
  -H "Authorization: Bearer <your-api-key>" \
  -H "Content-Type: application/json" \
  -d '{
    "systemUnderTest": "checkout-service",
    "testEnvironment": "acceptance",
    "workload": "checkout-load",
    "testRunId": "checkout-load-2026-06-30-001",
    "completed": false,
    "duration": 1800,
    "analysisStartOffset": 300
  }'
```

Repeat the same call during the test, then send it once more with `"completed": true` when the test ends.

**Responses:**

- `201`: the run, in snake_case, including its UUID in `id`. Keep the `id` for the report and abort endpoints.
- `400`: a validation error, or a key without an organization. Signing in as a user is not enough here; use an API key.
- `409`: the run is already completed. This happens on a repeated completion call, or after the run was aborted or closed as Stale.

**Stale runs.** When Perfana hears nothing about a running run for 2 minutes (`STALE_TIMEOUT_MINUTES`), it marks the run **Stale**, closes it at the time of the last call and analyses it. A completion call after that gets 409.

### `POST /api/init`: get a generated run id

Send `systemUnderTest`, `testEnvironment` and `workload`. Perfana creates the system if needed and returns `{ "testRunId": "<system>-<environment>-<workload>-00042" }`, a counter per workload. Pass that id to `POST /api/test` and to your listener. perfana-cli uses this call. Because the id contains the workload name, a workload named for example `update-profile` produces an id that `POST /api/test` refuses.

### `PATCH /api/test-runs/{id}/abort`: abort a running run

Aborts the run identified by its **UUID**, not the `testRunId` string. No body. Answers 400 if the run is already completed. This is an alternative to sending `abort: true` on `POST /api/test`.

### Monitor other systems during a run

`additionalSutMonitoring` asks Perfana to collect another system's dashboards and SLOs during this run as well. For example, a shared database or message broker that the system under test depends on:

```json
"additionalSutMonitoring": [
  { "systemUnderTest": "payment-db", "testEnvironment": "acceptance", "tags": ["postgres"] }
]
```

- **Limits:** at most 20 entries. `systemUnderTest` and `testEnvironment` are 1–100 characters of `a-z A-Z 0-9 . _ -`.
- **`tags`:** optional. If present, 1–50 tags that choose the [profiles](configuration/create-profile.md) to apply. An empty list is refused; leave the key out instead.

For each entry, Perfana finds the profiles that match its tags, or the run's own tags when the entry has none. It adds those profiles' dashboards, SLOs and series grouping rules to **this run's** system and environment, set up for the other system and environment. The added dashboards are labelled `<dashboard> - <system> <environment>`. No system is created for the entry. The dashboards stay on the system, and are collected on later runs too, until someone removes them.

This happens while the run is going and up to about five minutes after it ends. Only runs that have tags, or entries with their own tags, are processed. An entry whose tags match no profile is skipped.

### `PUT /api/test-runs/{id}/time-range`: correct a completed run's start or end time

For a run whose recorded window is wrong, for example because the load generator's clock was
off or the completion call came late. Takes the run's **UUID** and a body with `startTime`,
`endTime` or both, as ISO 8601 date-times; an omitted field keeps its stored value. The run
must be completed, the start must be before the end, and the end may not be in the future.
While an analysis is running for the same workload the request is refused with `409 Conflict`;
try again when it has finished.

Perfana then re-collects every metric source for the new window and re-runs statistics, SLO
checks and anomaly detection, as a force re-fetch would. In the UI this is **Change start /
end time** in the expanded test run details, under Timing Information.

## Attach configuration (optional)

Record the configuration a run used, so Perfana can diff it against previous runs. All
take the run's identity fields (`systemUnderTest`, `testEnvironment`, `testRunId`, and
`workload`, which is required for `/config/json`) and a **required** `tags` array, which may be
empty. Configuration sent before the run exists is attached when the run is created.

| Endpoint | Purpose |
|---|---|
| `POST /api/config/key` | Add one `key` / `value` pair |
| `POST /api/config/keys` | Add many pairs (`configItems: [{key, value}]`) |
| `POST /api/config/json` | Add config from a JSON blob, filtered by `includes` / `excludes` (both required; keys containing the given text, not regular expressions; an empty `includes` stores nothing) |
| `GET /api/config/systems` | List systems with their environments and workloads |

## Mark an event

`POST /api/events` records an event, such as a deployment, a failover or a scaling step. It appears on the Events card of every run of that system and environment that covers its time ([Events](test-runs/results-cards.md#events)). Required: `title`, `systemUnderTest` (name or id) and `testEnvironment`. Optional: `description`, `workload`, `timestamp` (default now) and `tags`. perfana-cli's `scheduleScript` posts these during a run.

## Provision a system under test

### `POST /api/systems-under-test` — create a system (idempotent)

Optional — a system is also created automatically by the first `POST /api/test`
(see [Create a system under test](configuration/create-system-under-test.md)). Use this
when you want to pre-create a system, optionally seeding its environments and workloads.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | System name |
| `organizationId` | string (UUID) | yes | Owning organization |
| `description` | string | no | |
| `teamId` | string (UUID) | no | |
| `environments` | array | no | Each `{ name, workloads: [{ name }] }` |

**Idempotent:** if a system with that name already exists in the organization, the call
returns **HTTP 409** with body `{ "message": "System under test already exists", "sut": {…} }`.
A pipeline can treat `409` as "already provisioned" and read the existing system from the
response, so it's safe to call on every build. On a 409 the `environments` in the request are
**not** added to the existing system.

Use only `a-z A-Z 0-9 . _ -` in the name. This endpoint accepts other characters, but
`POST /api/test` does not, so a system named with a space can never receive a run.

Reads: `GET /api/systems-under-test` (list) and `GET /api/systems-under-test/{id}` (one).

## Upload JMeter results

### `POST /api/test-runs/jtl-upload`

Upload JMeter `.jtl` results directly, as an alternative to streaming during the test.
`multipart/form-data`, max file 100 MB.

| Field | Type | Required | Notes |
|---|---|---|---|
| `file` | binary | yes | A **`.zip`** of JTL files (one folder per scenario → one run each) |
| `systemUnderTest` | string | yes | |
| `testEnvironment` | string | yes | |
| `workload` | string | yes | |
| `analysisStartOffset` | string (sec) | no | Default `0`. Trims a warm-up period off the front of the analysis window. If the start and end offsets together are longer than the run, Perfana analyses the whole run rather than discarding it. |
| `configs` | string | no | JSON array `[{key, value}]` |
| `includeSubTransactions` | `"true"`/`"false"` | no | Default `false` |

Response: `{ testRunId, scenarioCount, message }`.

A file Perfana cannot read comes back as **400** with a message naming the problem — not a zip,
a zip truncated in transit, or a zip with no `.jtl` files inside. Retry with a re-zipped archive;
a 400 here is never worth retrying unchanged.

## Read results for a build gate

| Endpoint | Returns |
|---|---|
| `GET /api/test-runs/{testRunId}?system=…&environment=…&workload=…` | The run, including `status`, `consolidated_result`, `valid` and `reasons_not_valid` |
| `GET /api/test-runs/{testRunId}/check-results` | The SLO results behind the verdict |
| `GET /api/test-runs/{testRunId}/anomaly-detection` | The anomaly detection results behind the verdict; `/anomaly-detection/summary` counts them by conclusion |

Always pass `system`, `environment` and `workload` when reading a run by its test run id: the id is unique only within a workload. Responses use snake_case field names.

| Field | Meaning |
|---|---|
| `status.evaluatingChecks` | `IN_PROGRESS`, then `COMPLETED`, `NOT_CONFIGURED` (no SLOs apply) or `ERROR` |
| `status.evaluatingAdapt` | `IN_PROGRESS`, then `COMPLETED`, `NO_BASELINES_FOUND` (nothing to compare with yet) or `FAILED` |
| `consolidated_result.overall` | **The gate:** `false` when an SLO failed or anomaly detection found a regression in Regression mode. Missing or `null` when nothing judged the run: it has no SLOs, and anomaly detection is in Baseline mode, is set not to fail runs, or has nothing to compare with. A regression does not make it `false` when the workload is set not to fail on one. |
| `consolidated_result.meetsRequirement` | All SLOs met. An SLO that could not be judged, such as **Too few** samples, counts as met. |
| `consolidated_result.adaptTestRunOK` | Anomaly detection found no regression, or the workload is in Baseline mode; set once anomaly detection has run |
| `consolidated_result.error` | Present when some SLOs could not be processed; `overall` is then `false` |
| `valid` / `reasons_not_valid` | Whether the run had enough data to be judged. Set last, just after anomaly detection. |

A gate waits until both statuses have left `IN_PROGRESS`, then decides on `valid` and `overall`. [Run Perfana from a CI pipeline](automation/ci-recipes.md#gate-on-the-verdict-without-perfana-cli) has a complete script.

## Generate reports

| Endpoint | Purpose |
|---|---|
| `POST /api/reports/generate` | Start a report: `test_run_id` (use the run's UUID), optional `template_id`, `template_name` and `name`. Without a template, the workload's default template is used. Returns `report_id`. |
| `GET /api/reports/{id}` | The report's `status`: `pending`, `processing`, `html_complete`, `pdf_processing`, `pdf_complete` or `failed` |
| `GET /api/reports/{id}/html/download` | The HTML: `200` when ready, `202` while generating, `400` when it failed |
| `GET /api/reports/{id}/pdf/download` | The PDF: starts the PDF job if needed and answers `202` until it is ready |
| `PUT /api/reports/{id}/share` | Turn the public link on or off: `{ "share_enabled": true, "expires_at": "2027-01-31" }`. Returns `share_url`. New reports are private. |
| `POST /api/confluence/reports/{id}/publish` | Publish to Confluence: `{ "configId": "<connection id>", "title": "…" }`. Returns the page `url`. |

These answer `409` for a run whose raw data was removed by [data retention](administration/data-retention.md). See [Generate and publish a report](automation/ci-recipes.md#generate-and-publish-a-report) for a worked example.

## Create a Jira issue

| Endpoint | Purpose |
|---|---|
| `GET /api/jira/configs` | Your organization's Jira connections |
| `GET /api/jira/configs/{id}/create-meta` | The project's issue types, and the fields Jira requires. Optional: `projectKey`, `issueTypeId`. |
| `POST /api/jira/test-runs/{id}/draft` | A proposed summary and description: `{ "include": ["slos", "regressions", "errors", "comments"] }`. Nothing is sent to Jira. |
| `POST /api/jira/test-runs/{id}/issues` | Create the issue: `{ "configId", "projectKey", "issueTypeId", "summary", "description" }`. Returns its `key` and `url`. |
| `GET /api/jira/test-runs/{id}/issues` | The run's issues and their status in Jira |

`{id}` of a test run is its UUID or its test run id. An API key can read the connections and a run's issues; the other calls need a signed-in user's token. See [Connect Jira](integrations/connect-jira.md).

## Manage API keys

| Endpoint | Purpose |
|---|---|
| `POST /api/api-keys` | Create a key: `description` (required, unique in the organization), `ttl` such as `30d`, `2w`, `6M` or `1y` (required), `roles`, `organizationId`. Returns `201` with the `token`, shown **once**. |
| `GET /api/api-keys` | List keys (no secrets) |
| `DELETE /api/api-keys/{id}` | Delete a key |
| `POST /api/api-keys/validate` | Check a token: body `{ token }` → `{ valid }`. The call itself needs authentication. |

Creating and deleting keys requires an organization admin. See
[Create an API key](administration/api-keys.md) for the in-app flow.

**A CI key needs no roles.** A key's access is its organization: it can send runs, abort them,
generate and share reports and publish them to Confluence. Never give a key the `perfana-admin`
or `admin` role: such a key is an administrator across every organization.

## Related

- [Run Perfana from a CI pipeline](automation/ci-recipes.md)
- [Orchestrate runs with perfana-cli](automation/perfana-cli.md)
- [Send your first test run](test-runs/send-first-run.md)
- [Create a system under test](configuration/create-system-under-test.md)
- [Create an API key](administration/api-keys.md)
