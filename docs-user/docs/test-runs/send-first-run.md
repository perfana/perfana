# Send your first test run

A test run reaches Perfana in two parts. The **run itself** (system, environment, workload, start and end) is announced to the Perfana API, either by [perfana-cli](https://github.com/perfana/perfana-cli) or by calling `POST /api/test` yourself. The **load-test results** (requests, transactions, errors, virtual users) are written straight into Perfana's database by a listener in your load-test tool: the [JMeter backend listener](https://github.com/perfana/perfana-jmeter-timescaledb) or the [k6 output extension](https://github.com/perfana/perfana-k6-timescaledb). This page shows the API part with a plain `curl` call, so you can see what happens; in a pipeline, perfana-cli makes these calls for you. Do this once to wire up your pipeline; afterwards every test run shows up on its own.

!!! note "Use the same identifiers on both sides"
    The listener and the API call must name the run the same way: the same test run id, system under test and test environment. Otherwise Perfana cannot match the results to the run.

**Before you start**
- An **API key** to authenticate the call. See [Create an API key](../administration/api-keys.md).
- A **name** for your system under test (SUT) — for example `checkout-service`. The system does **not** need to exist beforehand: Perfana creates it automatically the first time it sees a new name.
- The values that identify a run: the **system name**, a **test environment**, a **workload**, and a **test run id**.

**Steps**

1. **Create an API key** in Perfana and copy the token.
   You now have a Bearer token your pipeline can send. See [Create an API key](../administration/api-keys.md) for the exact steps.

2. **Have your load-test tool call `POST /api/test`** at the start of the test, with the API key as a Bearer token and the run details in the JSON body. The `systemUnderTest` field is the **name** of your application — if no system with that name exists yet, Perfana creates it. A minimal example:

   ```bash
   curl -X POST http://localhost:3001/api/test \
     -H "Authorization: Bearer <your-api-key>" \
     -H "Content-Type: application/json" \
     -d '{
       "systemUnderTest": "checkout-service",
       "testEnvironment": "acceptance",
       "workload": "checkout-load",
       "testRunId": "checkout-load-2026-06-30-001",
       "completed": false
     }'
   ```

   Perfana creates the run, shown as **Running**, along with the system under test if this is a new name, and starts collecting metrics for the test window.

3. **Watch the run appear** on the Test Runs list at `/test-runs`.
   A new row shows up for your run, with its system, environment, and workload.
   ![The Test Runs list showing runs with System, Environment, and Workload columns](../assets/test-runs-list.png)
   *Figure: your run appears in the Test Runs list.*

4. **Let the test finish.** When your tool signals completion (call `POST /api/test` again with the same fields and `"completed": true`), Perfana runs analysis automatically, including ADAPT regression detection.
   The run reads **Completed**, Perfana analyses it, and its checks and ADAPT verdicts appear on the run detail page. See [How a test run is analysed](how-a-run-is-analysed.md).

**Result**
Your load-test tool now creates a Perfana run on every execution, with metrics collected and analysis run on completion. The first run also creates the system under test, which you can then configure — see [Create a system under test](../configuration/create-system-under-test.md). This call is the building block for a CI performance gate: your pipeline can fail the build when Perfana reports a regression.

**Tip — see a populated run fast**
If you want to explore a fully populated run before writing any integration code, clone the **perfana-demo** repository and run `npm run seed`. It loads example runs you can browse immediately.

**Troubleshooting**
- *401 Unauthorized* — the API key is missing, mistyped, or expired. Check the `Authorization: Bearer <key>` header and create a fresh key if needed.
- *A duplicate system appeared* — `systemUnderTest` is matched by exact name, so a typo creates a second, separate system. Send the same spelling on every run.
- *The run stays Running, or turns Stale* — your tool never signalled completion. Call `POST /api/test` again with `"completed": true` (perfana-cli does this when the test ends). A run that Perfana stops hearing from for a few minutes reads **Stale**, and Perfana then closes and analyses it on its own.

**Related**
- [Create a system under test](../configuration/create-system-under-test.md)
- [Create an API key](../administration/api-keys.md)
- [Upload a JMeter result file](upload-jtl.md)
- [Key concepts](../concepts.md)
