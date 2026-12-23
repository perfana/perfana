# Orchestrate runs with perfana-cli

[perfana-cli](https://github.com/perfana/perfana-cli) runs a test from start to verdict. It announces the run to Perfana, starts your load test, keeps the run alive while it executes, and marks it completed. It then waits for the SLO checks and anomaly detection and **exits non-zero when the run failed**. Most pipelines use it as their performance gate.

perfana-cli talks only to the Perfana API. The load-test results themselves are written by the [JMeter listener](jmeter-listener.md) or the [k6 extension](k6-extension.md) straight into Perfana's database.

This page describes perfana-cli v0.11.0.

## Install

Pick one:

- **Docker image:** `perfana/perfana-cli`. Its entrypoint is `perfana-cli`.
- **Release binary:** download it from the [releases page](https://github.com/perfana/perfana-cli/releases).
- **Go:** `go install github.com/perfana/perfana-cli@latest`.
- **GitHub Action:** `uses: perfana/perfana-cli@v0.11.0`. See [CI recipes](ci-recipes.md).

## Configure perfana.yaml

Run `perfana-cli init-project` to write an annotated `perfana.yaml` in the current directory. A complete example that starts JMeter:

```yaml
perfana:
  apiUrl: https://perfana.example.com     # without /api
  apiKey: "${PERFANA_API_KEY}"

test:
  systemUnderTest: checkout-service
  environment: acceptance
  workload: checkout-load
  version: "${BUILD_VERSION}"
  duration: PT20M
  analysisStartOffset: PT5M
  analysisEndOffset: PT1M
  tags: [nightly]
  annotations: "Nightly checkout load test"

scheduler:
  failOnError: true
  keepAliveIntervalSeconds: 30

events:
  - name: jmeter
    type: command
    continueOnKeepAliveParticipant: true
    commands:
      onStartTest: >-
        jmeter -n -t checkout.jmx
        -JrunId=__testRunId__
        -JsystemUnderTest=__systemUnderTest__
        -JtestEnvironment=__environment__
      onAbort: pkill -f ApacheJMeter
```

The sections:

- **`perfana`:** `apiUrl` is the Perfana address **without** `/api`; perfana-cli adds it. `apiKey` is an [API key](../administration/api-keys.md).
- **`test`:** identifies the run and sets its timing:
    - `systemUnderTest`, `environment` and `workload` identify the run. The system is created on the first run if it does not exist.
    - `duration` is the total test length.
    - `analysisStartOffset` and `analysisEndOffset` are excluded from analysis as ramp-up and ramp-down. See [Set the analysis window](../test-runs/analysis-window.md).
    - Durations use the ISO 8601 form `PT#H#M#S`, for example `PT1H30M`.
    - `tags` and `annotations` describe the run.
    - `deepLinks` is accepted, but Perfana does not store links sent with a run. Configure links on the system instead: see [Configure deep links](../configuration/deep-links.md).
    - `additionalSutMonitoring` asks Perfana to monitor other systems during the run (at most 20). See [The API](../api.md#monitor-other-systems-during-a-run).
- **`scheduler`:** controls the run loop:
    - `failOnError` stops the run when a start event fails.
    - `keepAliveIntervalSeconds` sets how often perfana-cli tells Perfana the run is still going (default 30).
    - `scheduleScript` posts timed events, one per line: `PT30S|scale-up(scale to 3)|replicas=3`.
- **`events`:** what perfana-cli runs. See [Events](#events).

`${NAME}` anywhere in the file is replaced by the environment variable `NAME`, so keep the API key in `PERFANA_API_KEY` rather than in the file.

!!! warning "Where perfana-cli looks for the file"
    `run start` uses `~/.perfana-cli/perfana.yaml` when that file exists, and `./perfana.yaml` only when it does not. `validate` checks `./perfana.yaml` first. Always pass `--config perfana.yaml` so both commands read the same file.

    Don't use `perfana-cli init` in v0.11.0: it writes a file that `run start` cannot read. Use `init-project` instead.

## Events

| Type | What it does |
|---|---|
| `command` | Runs shell commands at each phase: `onBeforeTest`, `onStartTest`, `onKeepAlive`, `onAbort`, `onAfterTest`. |
| `config-collector` | Runs a command before the test and stores its output as configuration on the run. With `output: key` the output is one value under `key`; with `keys` it is several key–value pairs; with `json` it is a JSON document, filtered with `includes` and `excludes` regexes. The values appear on the run's Configuration card. |
| `version-collector` | Runs a command whose output becomes the run's version. |

In a command, these placeholders are replaced before it runs: `__testRunId__`, `__systemUnderTest__`, `__environment__`, `__workload__` and `__version__`. A variable declared as `variables: [{placeholder: region, value: eu-west-1}]` (or with `--variable region=eu-west-1`) becomes `__region__`. Write the placeholder name without underscores; perfana-cli adds them.

### How the load test learns the run id

perfana-cli doesn't let you choose the test run id. It asks Perfana for one at the start, in the form `<system>-<environment>-<workload>-NNNNN`. Your listener must write its results under that same id, so pass it through the placeholders, as in the example above. For k6:

```yaml
onStartTest: >-
  k6 run script.js
  --out "perfana-timescaledb=runId=__testRunId__,systemUnderTest=__systemUnderTest__,testEnvironment=__environment__"
```

If the listener writes under a different id, the run shows no load-test results.

### How long the run lasts

- **Load test runs to its end:** set `continueOnKeepAliveParticipant: true` on the event that starts it. perfana-cli then runs `onStartTest` in the background and ends the run when that command exits. `duration` is ignored for the end, but still sent to Perfana as the planned length.
- **Fixed duration:** without such a participant, the run ends when `duration` elapses.
- **Stopped early:** Ctrl+C or SIGTERM aborts the run. perfana-cli runs `onAbort`, tells Perfana the run was aborted and exits with 1. Aborting the run from the Perfana UI also ends it.

## Run it

```bash
perfana-cli validate --config perfana.yaml
```

```bash
perfana-cli run start --config perfana.yaml
```

`run start` overrides parts of the file with flags: `--duration`, `--analysisStartOffset`, `--analysisEndOffset`, `--version`, `--tags`, `--annotation`, `--buildResultsUrl` (a link to the CI build, shown on the run) and `--variable name=value` (repeatable). `--overlay` merges a second YAML file over the first, for example one per environment.

## The verdict and the exit code

When the load test ends, perfana-cli marks the run completed and waits for the result. It:

1. waits up to a minute for Perfana to confirm the run completed;
2. waits up to about five minutes for the SLO checks and anomaly detection to finish;
3. prints the SLO results, the anomaly detection conclusion and a link to the run.

It exits with **1** when:

- an SLO check failed;
- anomaly detection concluded **REGRESSION** and the workload is in Regression mode. A workload in Baseline mode never fails the build. v0.11.0 does not know the setting **Fail the test run on a regression**, so it fails the build even when that is off;
- the configuration is invalid, or Perfana refused to start the run;
- a start event failed while `failOnError` is on;
- the run was aborted.

!!! warning "A missing verdict passes the build"
    perfana-cli exits with **0** when it cannot get a result in time: when the run is not confirmed completed within a minute, or when fetching the results fails. A run marked invalid also does not fail the build. If your gate must not pass without a verdict, check the run's result yourself after perfana-cli finishes. See [Gate on the verdict without perfana-cli](ci-recipes.md#gate-on-the-verdict-without-perfana-cli).

!!! note "SLOs that could not be judged"
    perfana-cli v0.11.0 counts an SLO result that Perfana could not judge, such as an Apdex SLO marked **Too few**, as a failure. Perfana itself counts it as a pass. If your build fails on such a result, see [Check SLO results](../test-runs/slo-check-results.md).

## Other commands

| Command | Does |
|---|---|
| `init-project [--force]` | Writes an annotated `perfana.yaml` |
| `validate [--overlay file]` | Checks the configuration; exits 1 on errors |
| `migrate --input pom.xml --output perfana.yaml` | Converts an events-maven-plugin configuration |
| `version` | Prints the version |

`run stop` and the `--deeplink` flag exist but do nothing in v0.11.0. Stop a run with Ctrl+C or SIGTERM.

## Mutual TLS

When Perfana sits behind a proxy that requires a client certificate, set:

```yaml
perfana:
  mtls:
    enabled: true
    clientCert: "${PERFANA_CLIENT_CERT}"
    clientKey: "${PERFANA_CLIENT_KEY}"
```

In v0.11.0, `clientCert` and `clientKey` take the PEM **contents**, not file paths, so put the PEM text in the environment variables. The `clientCertPath` and `clientKeyPath` keys shown in some examples are ignored.

## Troubleshooting

- *`apiUrl is required`.* The file has no `perfana:` section, typically because `perfana-cli init` wrote it, or `run start` read a different file than you expected. See the warning under [Configure perfana.yaml](#configure-perfanayaml).
- *The run shows no requests or transactions.* The listener wrote under another run id, system or environment. Pass `__testRunId__`, `__systemUnderTest__` and `__environment__` to it.
- *404 or HTML errors from every call.* `apiUrl` ends in `/api`; remove it.
- *The build passed, but the run failed later.* perfana-cli timed out waiting. See [A missing verdict passes the build](#the-verdict-and-the-exit-code).
