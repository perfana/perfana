# Automation

Perfana is built to run unattended: a pipeline starts a load test, Perfana analyses it, and the pipeline fails the build when the run regressed. These pages cover the pieces:

| Page | Use it to |
|---|---|
| [Run Perfana from a CI pipeline](ci-recipes.md) | Add a performance gate to GitHub Actions, GitLab CI or Jenkins, and publish a report |
| [Orchestrate runs with perfana-cli](perfana-cli.md) | Start, keep alive and complete a run, and get its verdict as an exit code |
| [Send JMeter results to Perfana](jmeter-listener.md) | Write JMeter results into Perfana's database with the backend listener |
| [Send k6 results to Perfana](k6-extension.md) | Write k6 results into Perfana's database with the output extension |
| [Use Perfana from an AI agent](ai-agents.md) | Let an AI assistant read runs and leave its analysis on them, through the MCP server |
| [API reference](../api.md) | Look up the individual endpoints |

## How the pieces fit

A run reaches Perfana along two paths that meet at the **test run id**:

1. **The run.** perfana-cli, or your own script, tells the Perfana API that a run started, keeps telling it the run is alive, and says when it ended. Perfana then analyses the run and stores the verdict.
2. **The results.** The JMeter listener or the k6 extension writes every request, transaction, error and virtual-user count straight into Perfana's TimescaleDB database, in the `public` schema, under the same test run id, system and environment.

Metrics from the system under test, such as CPU or response times on the server side, come from [Grafana, Dynatrace and the other integrations](../integrations/index.md). Perfana collects them itself for the run's time window.

Load tools other than JMeter and k6 have no Perfana listener. Gatling, which used to reach Perfana through x2i, is no longer supported. You can still announce their runs through the API and analyse the server-side metrics Perfana collects, but the Performance Analysis card stays empty. A JMeter result file can also be [uploaded by hand](../test-runs/upload-jtl.md).
