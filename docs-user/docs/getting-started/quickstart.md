# Quickstart: from sign-in to your first verdict

Go from an empty Perfana to a judged test run in about half an hour. You sign in, create an API key, run a load test that reports to Perfana, read the result, and add your first SLO.

**Before you start**

- A Perfana account. Your administrator gives you the address, for example `https://perfana.example.com`.
- A load test in **JMeter** or **k6** that you can run from your machine or from CI.
- From your administrator: the address of Perfana's database and a database user that may write test results. The load-test listener writes results straight into that database.

## 1. Sign in and pick your organization

1. Open Perfana in your browser and sign in.
2. If you belong to more than one organization, choose one with the **Organization** selector at the top of the sidebar. Everything you create below belongs to that organization.

See [Navigate Perfana](navigating.md) for a tour of the sidebar.

## 2. Create an API key

1. In the sidebar, open **Settings**.
2. On the **API Keys** card, click **Create API Key**, give the key a description and choose the organization.
3. Copy the token now. Perfana shows it only once.

See [Create an API key](../administration/api-keys.md) for details.

## 3. Report results from your load test

A run reaches Perfana in two parts: **perfana-cli** tells the Perfana API that a run starts and ends, and a **listener** in your load-test tool writes the requests, transactions and errors into Perfana's database. Both must name the run the same way.

1. **Install perfana-cli.** Download a binary from the [releases page](https://github.com/perfana/perfana-cli/releases), or run it with Docker (`docker run --rm perfana/perfana-cli version`).
2. **Describe your test** in a `perfana.yaml` file. `perfana-cli init-project` writes an annotated template. The parts you need now:

    ```yaml
    perfana:
      apiUrl: https://perfana.example.com
      apiKey: "${PERFANA_API_KEY}"
    test:
      systemUnderTest: checkout-service
      environment: acceptance
      workload: checkout-load
    ```

    `systemUnderTest` is the name of the application you test. It does not have to exist in Perfana yet: the first run creates it.

3. **Add the listener to your load test**, pointing it at Perfana's database:
    - **JMeter**: install the [perfana-jmeter-timescaledb](https://github.com/perfana/perfana-jmeter-timescaledb) backend listener and set its connection and test-identification parameters.
    - **k6**: build k6 with the [perfana-k6-timescaledb](https://github.com/perfana/perfana-k6-timescaledb) output extension and run with `--out perfana-timescaledb=...`.

    Point the listener at Perfana's database and leave its schema at the default, `public`. Set its `systemUnderTest` and `testEnvironment` to the same values as in `perfana.yaml`, and its `runId` to the run's test run id. perfana-cli generates that id when the run starts, so let perfana-cli start the load test and pass the id along; see [How the load test learns the run id](../automation/perfana-cli.md#how-the-load-test-learns-the-run-id).

4. **Start the run** with `perfana-cli run start --config perfana.yaml` (with `PERFANA_API_KEY` set to your token). perfana-cli starts the load test through a `command` event in `perfana.yaml` ([Events](../automation/perfana-cli.md#events)). The run ends when the load test ends or its duration elapses, or when you stop perfana-cli.

!!! tip "Just exploring?"
    You can announce a run with a single `curl` call instead of perfana-cli. See [Send your first test run](../test-runs/send-first-run.md).

## 4. Watch the run and read its verdict

1. Open **Test Runs** in the sidebar. Your run appears at the top while it is still running.
2. Click it. While the test runs, the **Performance Analysis** card shows live figures.
3. When the test ends, Perfana analyses the run. After a few minutes the run shows its result: SLO checks under **Service Level Objectives**, and regression verdicts under **Anomaly Detection**.

Your first run has no earlier runs to compare against, so **Anomaly Detection** has nothing to judge yet. From the next run of the same system, environment and workload on, anomaly detection compares each run with the ones before it.

A new workload starts in **Baseline** mode, in which anomaly detection shows its results but never fails a run. Once you have a few good runs, switch the workload to **Regression** on the system's **Anomaly detection** tab. See [Configure anomaly detection](../configuration/adapt-settings.md).

See [Read a test run](../test-runs/read-a-run.md) for a tour of the page.

## 5. Add your first SLO

1. Open **Systems Under Test**, find your system and click **Configuration**.
2. Open the **Service Level Objectives** tab and add an SLO, for example *95th percentile response time below 500 ms*.
3. Back on your run, use **Re-evaluate** in the run's actions menu to check the run against the new SLO, or simply start the next run.

See [Define SLOs](../configuration/define-slos.md).

## Next steps

- Connect your monitoring so each run also shows what the system did: [Connect Grafana](../integrations/connect-grafana.md) or [Connect Dynatrace](../integrations/connect-dynatrace.md).
- Set up every new system the same way with a [profile](../configuration/create-profile.md).
- Learn the vocabulary in [Concepts](../concepts.md).
- Something not working? See [Troubleshooting](../troubleshooting.md).
