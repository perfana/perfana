# Run Perfana from a CI pipeline

A performance gate in CI does four things: it announces the run, runs the load test, waits for Perfana's verdict, and fails the build when the run failed. Optionally it also generates a report and publishes it.

There are two ways to build it:

- **With [perfana-cli](perfana-cli.md):** recommended. It does all four steps, and its exit code is the gate.
- **With the API directly:** use this when you cannot run perfana-cli, or when the gate must not pass without a verdict. See [Gate on the verdict without perfana-cli](#gate-on-the-verdict-without-perfana-cli).

Either way, the load test writes its results through the [JMeter listener](jmeter-listener.md) or the [k6 extension](k6-extension.md), so the CI runner needs network access to Perfana's database as well as to its API.

## Before you start

- **An API key** for the pipeline, stored as a secret named `PERFANA_API_KEY` ([Create an API key](../administration/api-keys.md)). A CI key needs no roles; leave **Allow writing comments** unticked.
- **Database credentials** for the listener, stored as a secret (`PERFANA_DB_PASSWORD` below).
- **A `perfana.yaml`** in the repository that starts your load test ([Configure perfana.yaml](perfana-cli.md#configure-perfanayaml)).

!!! tip "Use Baseline mode for the first runs"
    A new workload starts in Baseline mode, in which anomaly detection reports differences but never fails a run. Let the pipeline run a few times, check the results, and only then switch the workload to Regression mode ([Configure anomaly detection](../configuration/adapt-settings.md)). Until then, only SLOs can fail the build.

## GitHub Actions

```yaml
name: Performance test
on:
  workflow_dispatch:
  schedule:
    - cron: "17 2 * * 1-5"

jobs:
  perfana:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      # Install JMeter or your k6 build here, so perfana.yaml can start it.
      - name: Run the test and gate on the verdict
        uses: perfana/perfana-cli@v0.11.0
        with:
          command: run start
          config: perfana.yaml
          args: >-
            --version ${{ github.sha }}
            --buildResultsUrl ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
        env:
          PERFANA_API_KEY: ${{ secrets.PERFANA_API_KEY }}
          PERFANA_DB_PASSWORD: ${{ secrets.PERFANA_DB_PASSWORD }}
```

The action downloads the Linux x86-64 release of perfana-cli, so it needs a Linux x86-64 runner. A self-hosted runner inside your network is usually needed anyway, to reach Perfana's database and the system under test.

## GitLab CI

```yaml
performance-test:
  stage: test
  image: perfana/perfana-cli:latest   # pin a version in production
  script:
    - perfana-cli validate --config perfana.yaml
    - >-
      perfana-cli run start --config perfana.yaml
      --version "$CI_COMMIT_SHORT_SHA"
      --buildResultsUrl "$CI_JOB_URL"
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule"
    - if: $CI_PIPELINE_SOURCE == "web"
```

Define `PERFANA_API_KEY` and `PERFANA_DB_PASSWORD` as masked CI/CD variables. The `perfana/perfana-cli` image contains perfana-cli only: to start JMeter or k6 from a command event, build your own image based on it that also contains the load tool, or run the load tool on a separate host and start it remotely from the command event.

## Jenkins

```groovy
pipeline {
    agent { label 'loadtest' }
    environment {
        PERFANA_API_KEY     = credentials('perfana-api-key')
        PERFANA_DB_PASSWORD = credentials('perfana-db-password')
    }
    stages {
        stage('Performance test') {
            steps {
                sh 'perfana-cli validate --config perfana.yaml'
                sh 'perfana-cli run start --config perfana.yaml --version "$GIT_COMMIT" --buildResultsUrl "$BUILD_URL"'
            }
        }
    }
}
```

Install perfana-cli and the load tool on the agent. A non-zero exit from `run start` fails the stage.

## What fails the build

perfana-cli exits with 1 when an SLO failed, or when anomaly detection reports a regression on a workload in Regression mode. It also fails on configuration and start-up errors, and when the run was aborted. See [The verdict and the exit code](perfana-cli.md#the-verdict-and-the-exit-code).

It **passes** the build when it cannot get a verdict in time: perfana-cli waits about six minutes in total. When Perfana is busy analysing other runs, analysis can take longer than that. If a missing verdict must fail the build, run the check below after perfana-cli.

## Gate on the verdict without perfana-cli

This script runs a test through the API, waits for the analysis and exits with:

- `0` when the run passed;
- `1` when it failed or was judged invalid;
- `2` when there was no verdict in time.

It needs `bash`, `curl` 7.76 or newer and `jq`. Save it as `perfana-gate.sh` and call it from any CI system.

```bash
#!/usr/bin/env bash
# Usage: perfana-gate.sh <command that runs the load test>
set -uo pipefail
: "${PERFANA_URL:?e.g. https://perfana.example.com}" "${PERFANA_API_KEY:?}"
: "${SUT:?}" "${ENVIRONMENT:?}" "${WORKLOAD:?}" "${RUN_ID:?}"
BUILD_URL="${BUILD_URL:-}"

api() {
  curl -sS --fail-with-body -H "Authorization: Bearer $PERFANA_API_KEY" \
       -H "Content-Type: application/json" "$@"
}

# Send every field on every call: fields left out of the completion
# call (annotations, CIBuildResultsUrl, variables) are cleared.
run_body() {
  jq -n --arg sut "$SUT" --arg env "$ENVIRONMENT" --arg wl "$WORKLOAD" \
        --arg id "$RUN_ID" --arg build "$BUILD_URL" --argjson done "$1" \
     '{systemUnderTest: $sut, testEnvironment: $env, workload: $wl,
       testRunId: $id, completed: $done, duration: 1200,
       analysisStartOffset: 300, analysisEndOffset: 60}
      + (if $build != "" then {CIBuildResultsUrl: $build} else {} end)'
}

# 1. Announce the run.
api -X POST "$PERFANA_URL/api/test" -d "$(run_body false)" > /dev/null || exit 2

# 2. Run the load test, and tell Perfana every 30 s that the run is alive.
#    Without this, Perfana closes the run as Stale after 2 minutes.
"$@" & load_pid=$!
while kill -0 "$load_pid" 2> /dev/null; do
  sleep 30
  api -X POST "$PERFANA_URL/api/test" -d "$(run_body false)" > /dev/null
done
wait "$load_pid"; load_status=$?

# 3. Complete the run. Perfana starts the analysis.
api -X POST "$PERFANA_URL/api/test" -d "$(run_body true)" > /dev/null || exit 2
[ "$load_status" -eq 0 ] || { echo "Load test failed ($load_status)"; exit 1; }

# 4. Wait for the SLO checks and anomaly detection, for at most 30 minutes.
q="system=$SUT&environment=$ENVIRONMENT&workload=$WORKLOAD"
deadline=$((SECONDS + 1800))
while :; do
  run=$(api "$PERFANA_URL/api/test-runs/$RUN_ID?$q") || run='{}'
  if jq -e '.completed == true
      and (.status.evaluatingChecks | IN("COMPLETED", "NOT_CONFIGURED", "ERROR"))
      and (.status.evaluatingAdapt  | IN("COMPLETED", "NO_BASELINES_FOUND", "FAILED"))' \
      <<< "$run" > /dev/null; then
    break
  fi
  [ "$SECONDS" -lt "$deadline" ] || { echo "No verdict within 30 minutes"; exit 2; }
  sleep 20
done
sleep 20   # the data sanity check finishes just after anomaly detection
run=$(api "$PERFANA_URL/api/test-runs/$RUN_ID?$q")

# 5. Decide.
jq '{valid, reasons_not_valid, status, consolidated_result}' <<< "$run"
if jq -e '.status.evaluatingChecks == "ERROR" or .status.evaluatingAdapt == "FAILED"' <<< "$run" > /dev/null; then
  echo "The analysis itself failed"; exit 2
fi
if jq -e '.valid == false' <<< "$run" > /dev/null; then
  echo "Run is invalid"; exit 1
fi
case "$(jq -r '.consolidated_result.overall | tostring' <<< "$run")" in
  true)  echo "Passed"; exit 0 ;;
  false) echo "Failed"; exit 1 ;;
  *)     echo "No verdict: no SLOs, and anomaly detection cannot fail this run or has no baseline yet"; exit 2 ;;
esac
```

Run it with the load test command as its arguments, for example:

```bash
RUN_ID="checkout-load-$(date +%Y%m%d%H%M)" ./perfana-gate.sh jmeter -n -t checkout.jmx -JrunId=... 
```

Pass the same `RUN_ID`, system and environment to the listener; see [The identifiers must match the run](jmeter-listener.md#the-identifiers-must-match-the-run). Adjust `duration` and the offsets in `run_body` to your test. Change the three decisions at the end to your own policy: some teams pass an invalid run with a warning, or pass when there is no verdict yet.

What the script relies on:

- **Status values.** `status.evaluatingChecks` ends as `COMPLETED`, `NOT_CONFIGURED` (no SLOs apply to the run) or `ERROR`. `status.evaluatingAdapt` ends as `COMPLETED`, `NO_BASELINES_FOUND` (nothing to compare with yet, such as on a workload's first run) or `FAILED`. Waiting for `COMPLETED` alone hangs on a run without SLOs.
- **The verdict.** `consolidated_result.overall` is `false` when an SLO failed or anomaly detection found a regression in Regression mode. It is missing or `null` when the run has no SLOs and anomaly detection could not judge it, because the workload is in Baseline mode, is set not to fail on a regression, or has no baseline yet. With [Fail the test run on a regression](../configuration/adapt-settings.md#report-regressions-without-failing-the-run) off, a regression does not make it `false`.
- **Validity.** `valid` turns `false` when the run had too little data to be judged, with the reasons in `reasons_not_valid`. It is set last, after anomaly detection, which is why the script waits one more poll.
- **The query.** Always add `system`, `environment` and `workload` to `GET /api/test-runs/{testRunId}`. A test run id is only unique within a workload, and without them Perfana may return a different run with the same id.
- **Polling.** Poll every 15–30 seconds. The API allows 100 requests a minute per client address, and CI runners behind one NAT address share that.
- **Timeout.** A timeout is required. Perfana analyses runs one at a time, so a run can wait in the queue while others are analysed.

## Generate and publish a report

A report is generated from a [reporting template](../configuration/reporting-templates.md). Generating one starts a background job; the pipeline then downloads the result when it is ready. Use the run's UUID, the `id` field in the response of `POST /api/test`:

```bash
RUN_UUID=$(api "$PERFANA_URL/api/test-runs/$RUN_ID?$q" | jq -r .id)

REPORT_ID=$(api -X POST "$PERFANA_URL/api/reports/generate" \
  -d "$(jq -n --arg run "$RUN_UUID" '{test_run_id: $run, template_name: "Nightly report"}')" \
  | jq -r .report_id)
```

Without `template_id` or `template_name`, the workload's default template is used. Generate the report after the gate has a verdict, or it shows the analysis half done.

**Download the HTML.** `GET /api/reports/{id}/html/download` answers 202 while the report is being generated, 200 with the file when it is ready, and 400 when generation failed:

```bash
until code=$(curl -sS -o report.html -w '%{http_code}' \
      -H "Authorization: Bearer $PERFANA_API_KEY" \
      "$PERFANA_URL/api/reports/$REPORT_ID/html/download"); [ "$code" = 200 ]; do
  [ "$code" = 202 ] || { echo "Report failed ($code)"; cat report.html; exit 1; }
  sleep 10
done
```

**Download a PDF.** Use the same loop with `/pdf/download` and `report.pdf`. The first call starts the PDF job and answers 202 until the PDF is ready.

**Share it.** New reports are private. To get a link that works without signing in:

```bash
api -X PUT "$PERFANA_URL/api/reports/$REPORT_ID/share" -d '{"share_enabled": true}' | jq -r .share_url
```

Add `"expires_at": "2027-01-31"` to make the link expire. The link's host comes from the API's `APP_URL` setting; if links point at `localhost`, see [Addresses Perfana needs to know](../operate/network.md#addresses-perfana-needs-to-know).

**Publish it to Confluence.** With a [Confluence connection](../integrations/connect-confluence.md):

```bash
api -X POST "$PERFANA_URL/api/confluence/reports/$REPORT_ID/publish" \
  -d '{"configId": "<connection id>", "title": "Checkout nightly"}' | jq -r .url
```

The connection id is listed by `GET /api/confluence/configs`. Publishing the same report again updates the same page.

## Troubleshooting

- *The run turns Stale and the completion call gets 409.* Nothing told Perfana the run was alive for 2 minutes. perfana-cli does this every 30 seconds; with the API, resend `POST /api/test` with `completed: false` during the test.
- *409 on the start call.* A run with this id, system, environment and workload already exists and is completed. Use a new test run id for every run.
- *400 on a test run id that looks fine.* Perfana refuses ids containing SQL keywords such as `update`, `select`, `delete`, `drop`, `exec`, `union` or `insert`, or containing `--`, even inside a longer word: `user-update-001` is refused. Rename the workload or the id.
- *400 on `start` or `end`.* Send UTC times ending in `Z`, such as `2026-06-30T09:00:00Z`. Offsets like `+02:00` are refused.
- *The annotation or build link disappeared.* The completion call left it out. Send every field on every call.
- *The report HTML download fails after a PDF attempt.* A failed PDF job marks the whole report failed. Generate the report again.
