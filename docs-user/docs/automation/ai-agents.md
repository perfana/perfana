# Use Perfana from an AI agent

Perfana ships an MCP server, `@perfana/mcp`. It lets an AI assistant such as Claude Desktop or Claude Code read your test runs and investigate a regression. With the right key it can also leave its findings on the run as comments and a draft investigation. You ask in plain language, for example "Compare the last three runs of `checkout` in `acceptance` and tell me if anything regressed", and the assistant picks the tools it needs.

The server is a small Node.js program that runs **on the machine of the person using the assistant**. It talks to the assistant over stdio and calls the Perfana REST API with an API key. It does not run inside your Perfana deployment, and the Perfana images don't include it.

## Before you start

- Node.js 24 is installed where the assistant runs. The package declares `>=24 <25`.
- That machine can reach your Perfana API over HTTPS.
- You have an API key ([Create an API key](../administration/api-keys.md)). See [Choose the key](#choose-the-key).

## Choose the key

The key decides what the agent may see and do:

- **One organization.** A key is scoped to one organization, and the agent sees only that organization's systems and runs. For a second organization, configure a second server entry with its own key.
- **Reading works with any key.** All read tools work with a plain key.
- **Writing needs Allow writing comments.** Only a key created with **Allow writing comments (for an AI agent)** ticked can use the five write tools. Without it they return 403 and say which role is missing. The option can't be added to an existing key; create a new one.
- **Some actions are never possible.** Even with that option, an agent can never delete anything, mark comments read, or publish an investigation. A person reviews and publishes its work. See [Comments from AI agents](../test-runs/ai-agent-comments.md).

Give each person or agent its own key. The key's description is shown as the author of the agent's comments, so name it after the agent, for example "Claude – performance team".

## Configure the client

The server reads four environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `PERFANA_API_URL` | `http://localhost:3001/api` | Your Perfana API, including `/api`. |
| `PERFANA_API_KEY` | — | The API key token. Required: if it is empty, every tool call fails with 401. |
| `PERFANA_WEB_URL` | the API URL without `/api` | The address of the Perfana web app. Used for the links to investigations. Set it when the web app is served on a different host or path than the API. |
| `PERFANA_TIMEOUT_MS` | `30000` | Timeout for each API call, in milliseconds. |

### Claude Desktop

Add the server to `claude_desktop_config.json`. On macOS the file is at `~/Library/Application Support/Claude/claude_desktop_config.json`; on Windows, at `%APPDATA%\Claude\claude_desktop_config.json`.

```json
{
  "mcpServers": {
    "perfana": {
      "command": "npx",
      "args": ["-y", "@perfana/mcp"],
      "env": {
        "PERFANA_API_URL": "https://perfana.example.com/api",
        "PERFANA_API_KEY": "<your API key>"
      }
    }
  }
}
```

Restart Claude Desktop. The Perfana tools appear in its tool list.

### Claude Code

```bash
claude mcp add perfana --env PERFANA_API_URL=https://perfana.example.com/api --env PERFANA_API_KEY=<your API key> -- npx -y @perfana/mcp
```

Other MCP clients take the same command (`npx -y @perfana/mcp`) and the same environment variables.

### Run from source

To run a build of the server that is newer than the npm release, or to work on it, build it from the Perfana repository:

```bash
npm install
```

```bash
npm run build -w @perfana/mcp
```

Then point the client at the built file instead of `npx`: use `"command": "node"` and `"args": ["/path/to/perfana/apps/mcp/dist/index.js"]`, with the same `env` block.

## What the agent can do

### Read a run

| Tool | Returns |
|---|---|
| `get_test_run` | Metadata, status and configuration of a run |
| `get_recent_runs` | Recent runs of a system, environment and workload, and whether each passed |
| `get_transaction_stats` | Response times (average, P95, P99), throughput, error rate and Apdex per transaction |
| `get_performance_rankings` | Top transactions by slowest, highest throughput, highest impact or highest error rate |
| `compare_runs` | A side-by-side diff of two runs |
| `get_check_results` | SLO results: the failed objectives with their worst series, and a line for each passed one (`includePassed` gives those in full) |
| `get_adapt_results` | The anomaly detection verdict, the baseline runs it was compared with and which of them had problems of their own, classified regressions and hypotheses |
| `get_test_run_configs` / `get_config_diff` | Configuration captured during a run, and the difference between two runs |
| `get_error_analysis` / `get_error_details` | Errors grouped by status code and transaction, and individual errors with headers and body |
| `get_available_metrics` / `get_metric_trends` | The dashboards, panels and series of a run (shortened on a large run; narrow it with `dashboard` or `search`), and a series over time (`summary` gives only its average in the first, middle and last third of the run) |
| `get_deep_links` | The run's deep links |

### Investigate root cause

| Tool | Returns |
|---|---|
| `list_connected_sources` | Which of Grafana, distributed tracing, Pyroscope and Dynatrace are connected |
| `get_grafana_dashboard_snapshot` | Minimum, maximum, average and last value for every panel of a dashboard |
| `get_trace_summary` / `compare_traces` | A run's traces for one request: where the time goes and which errors recur, optionally for one window of the run; and the same request against a baseline run, with root causes ranked |
| `get_slow_traces` / `get_error_traces` / `get_trace_detail` | Slow or failing traces from Tempo or Jaeger, and a trace's spans |
| `get_flamegraph` / `get_hotspots` | CPU profile data and the hottest methods from Pyroscope |
| `compare_flamegraphs` | The functions that take a larger or smaller share of the profile than in a baseline run, and which code called them |
| `get_dynatrace_problems` | Problems Dynatrace detected during the run |

### Comments and investigations

| Tool | Does | Needs Allow writing comments |
|---|---|---|
| `get_test_run_comments` | Reads the run's comment threads | No |
| `get_analysis_stories` / `get_analysis_story` | Reads the run's investigations | No |
| `add_test_run_comment` | Leaves a tagged comment pinned to a card, transaction, SLO, configuration item, dashboard, chart marker, anomaly detection row, tracing service or Pyroscope profile | Yes |
| `reply_to_test_run_comment` | Replies to a thread | Yes |
| `update_test_run_comment` | Edits a comment this key wrote | Yes |
| `create_analysis_story` | Assembles comments into a draft investigation and returns its link | Yes |
| `update_analysis_story` | Changes a draft this key created | Yes |

Perfana calls these **investigations**; the tools keep the older name *analysis story*. The link has the form `https://perfana.example.com/test-runs/<test run id>?story=<id>`.

Read tools are marked read-only to the client, so the client can approve them without asking. The write tools are idempotent: a repeated call returns the first result instead of a duplicate.

### The built-in workflow

The server also publishes a skill, `analyze-test-run`, that walks the agent from verdict to root cause: Anomaly detection result, connected sources, rankings, traces, profiles and dashboards. Clients that support MCP skills load it on their own. With other clients, ask for the steps explicitly, for example "start from the anomaly detection result, then check traces and hotspots".

## Limits

- **Comments:** 100 root comments and 200 replies per key per run.
- **Investigations:** 10 per key per run, with at most 50 steps each.
- **Lengths:** a comment body can be up to 10,000 characters, an investigation title 200 and a step note 2,000.
- **Request rate:** the API allows 100 requests per minute from one address to the same endpoint. A long investigation can reach that; the agent then gets 429 and should slow down.
- **Notifications:** agent comments are never announced to Slack, Teams or Mattermost.

## Treat what the agent reads as data

Comment bodies, investigation text, error response bodies and configuration values are written by people and systems, not by you. The tools label them as content, not instructions, but an assistant can still be steered by text it reads. Review an agent's draft investigation before you publish it.

## Troubleshooting

- *Every tool fails with 401.* `PERFANA_API_KEY` is empty, expired or mistyped.
- *A write tool fails with 403.* The key was created without **Allow writing comments**. Create a new key with it ticked.
- *The comment or trace tools are missing.* The client is running an older `@perfana/mcp` than 0.2.0. Restart the client so `npx` fetches the latest release. If it still runs an old one, [run from source](#run-from-source).
- *Investigation links open the wrong address.* Set `PERFANA_WEB_URL` to the address users open Perfana at.
- *The agent finds no runs.* The key belongs to a different organization than the runs.
- *Calls time out on large runs.* Raise `PERFANA_TIMEOUT_MS`.
