# Define SLOs

Service Level Objectives (SLOs) are the checks Perfana evaluates against each test run. Define them so every run gets a clear pass/fail result instead of you reading raw graphs.

An SLO belongs to one **system, test environment and workload**. It applies to every later run with that combination. Perfana has three kinds:

| Kind | What it checks | Where you create it |
|---|---|---|
| **Metric SLO** | One panel of a dashboard: its series, aggregated the way you choose (average, a percentile, trend…) | The system's **Service Level Objectives** tab |
| **Aggregated SLO** | One number for the whole test: response time over all transactions or all requests, or the error percentage | The same tab (**Add Aggregated SLO**), or **Set SLO** on the Performance Analysis card |
| **Apdex SLO** | A minimum Apdex score that every transaction must reach | The Performance Analysis card on a test run |

Every option is explained in the [SLO types reference](slo-types.md).

**Before you start**

- You have a [system under test](create-system-under-test.md) with at least one run, so that its environments, workloads and dashboards are known.
- You know the metric and threshold you want to enforce, for example *95th percentile response time under 500 ms*.

## Add a metric SLO

1. Open **Systems Under Test**, find your system and click **Configuration**.
2. Open the **Service Level Objectives** tab, and pick the **test environment** and **workload** at the top of the page.
    You see the SLOs already defined for that combination.
    ![The Service Level Objectives tab in system configuration](../assets/sut-slo-config.png)
    *Figure: the Service Level Objectives tab for a system.*
3. Click **Add Metric SLO**. On an empty tab, the button is called **Add First SLO**.
4. Choose a **Dashboard**. The list is grouped into **Grafana Dashboards**, **Performance Test Metrics** and **Dynatrace Metrics**. Picking a dashboard also sets where the data comes from.
5. Choose a **Metric**, which is a panel of that dashboard.
6. Set how the panel is judged:
    - **Evaluation Type**: Average (the default), Maximum, Minimum, Last Value, Trend, or the 50th, 90th, 95th or 99th percentile.
    - **Requirement Operator**: less than (the default), less than or equal, greater than, greater than or equal, equal to, or not equal to.
    - **Requirement Value**: the threshold. You can type a unit, such as `500ms` or `0.5s`, and Perfana converts it to the panel's unit; the chip at the end of the field shows the unit the value is stored in.
7. Optionally:
    - Add **Tags**, to filter SLOs here and to see which tags failed on a run.
    - Type a **Match Pattern** to judge only the series whose names match it, for example `^checkout_`. Tick **Exclude matching series** to judge every series *except* those.
8. Click **Create SLO**.
    The SLO appears in the list and applies to the next runs.

**Options in the SLO dialog**
These apply to SLOs you add or edit on the system page, the same way as to SLOs a system inherits from a profile.

- **Match Pattern** and **Exclude matching series** – a regular expression that limits which series on the panel the SLO judges, or with the box ticked, which series it skips.
- **Average All Values** – also judges the average across every matching series against the threshold. Each series is still judged on its own as well, and any series that misses the threshold fails the SLO, even when the average passes.
- **Use Default If No Data** – when the panel has no data for a run, judges the value you enter instead of reporting the SLO as having nothing to evaluate. A value is required when the box is ticked.
- **Enabled** (Edit only) – a disabled SLO is kept but not evaluated, and produces no result on a run.

A metric SLO is always evaluated over the run's [analysis window](../test-runs/analysis-window.md) (ramp-up and ramp-down excluded), so neither this dialog nor a profile's SLO form has a setting for it. Aggregated and Apdex SLOs keep their own **Apply to analysis timerange only** switch.

An aggregated SLO opens its own dialog from the same table. Use **Disable SLO** / **Enable SLO**, or the **Enabled** switch before **Update SLO**, to switch it off and on again.

**About Apdex thresholds**
Some checks use an Apdex score, a single 0–1 rating of user satisfaction based on two thresholds you set: a target time (requests at or under it are "satisfied") and a tolerating limit (up to four times the target by convention). Requests slower than the tolerating limit count as "frustrated". A higher Apdex score means more requests felt fast to users.

A transaction that ran fewer times than the SLO's minimum number of samples (50 by default) is shown as **Too few** and neither passes nor fails the SLO. The count in its tooltip includes failed executions, because that is what the minimum is measured against.

**Result**
After the next run is analysed, the SLO shows **Pass** or **Fail** on the run's **Service Level Objectives** card. See [Check SLO results](../test-runs/slo-check-results.md).

## Add an aggregated SLO

1. On the **Service Level Objectives** tab, open the arrow next to **Add Metric SLO** and choose **Add Aggregated SLO**.
    You can also open a test run and use **Set SLO** in the Performance Analysis card's Apdex menu.
2. Choose the **Metric**: *Aggregated transaction response times* (the default), *Aggregated request response times*, or *Aggregated error percentage*.
3. For response times, choose the **Statistic**: avg, p50, p90, p95 (the default), p99 or max.
4. Choose the operator and the **Threshold** (in milliseconds, or in percent for the error percentage).
5. Leave **Apply to analysis timerange only** on to ignore requests sent during ramp-up.
6. Click **Create SLO**.

You cannot change the metric of an aggregated SLO after creating it. Create a new one instead.

## Add an Apdex SLO

Apdex SLOs are set up from a test run, because that is where you see the Apdex scores to choose a sensible minimum.

1. Open a run of the system, environment and workload, and expand **Performance Analysis**.
2. Open the Apdex menu and choose **Set Apdex SLO**.
3. Turn on **Create Apdex SLO**.
4. Set the **Minimum Apdex Score Required**, from 0 to 1. The default is 0.85, which rates as Good.
5. Decide whether to **Include failed requests in calculation**. It is off by default, so only successful requests count.
6. Set **Minimum samples per transaction** (default 50). A transaction with fewer executions is shown, but it cannot fail the SLO.
7. Save.

The Apdex threshold itself (the response time *T* that counts as satisfying) is set with **Set Apdex Threshold** in the same menu. See [Apdex](slo-types.md#apdex-slos).

On the system's SLO tab, Apdex SLOs are listed with the text *Configure in SLO Results*: change them from a test run, not here.

## Change, duplicate or remove an SLO

Each row on the **Service Level Objectives** tab has these actions:

- **Edit SLO**: change the evaluation, operator, threshold, tags or match pattern. The dashboard and metric cannot be changed; duplicate the SLO for that. Untick **Enabled** to keep an SLO without evaluating it.
  When you save, choose what happens to runs that were already analysed:
    - **Without updating analysis** (the default): only later runs use the change. Earlier results stay as they were and are marked as outdated.
    - **Re-evaluate this test run**: only offered when you edit from a test run.
    - **Re-evaluate all test runs**: re-checks every run back to the latest changepoint.
- **Duplicate SLO**: makes a copy and opens it for editing, with the dashboard and metric unlocked. The copy starts **disabled**, so tick **Enabled** once you have changed it.
- **Delete SLO**: removes the SLO. Results already stored on earlier runs stay.

Select several rows to copy them to another environment or workload, or to delete them at once. **Copy all to...** copies every SLO on the tab. Copies that would duplicate an SLO already there are skipped and counted.

!!! note "One enabled SLO per panel, series selection and evaluation type"
    Two enabled SLOs cannot judge the same series of the same panel with the same evaluation type, even with different thresholds. Saving one gives: *An enabled SLO for this panel already evaluates the same series with the same aggregation. Change its match pattern, its aggregation, or disable the existing one.*

## Reuse SLOs across systems

To give many systems the same SLOs, define them in a [profile](create-profile.md). A profile SLO is copied onto each matching system when its runs start, and later edits to the profile SLO reach every copy nobody has edited by hand.

**Related**

- [SLO types reference](slo-types.md)
- [Check SLO results](../test-runs/slo-check-results.md)
- [Set the analysis window](../test-runs/analysis-window.md)
- [Create a profile](create-profile.md)
- [Concepts](../concepts.md)
