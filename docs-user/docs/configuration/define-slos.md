# Define SLOs

Service Level Objectives (SLOs) are the checks Perfana evaluates against each test run. Define them so every run gets a clear pass/fail result instead of you reading raw graphs.

**Before you start**
- You have a [system under test](create-system-under-test.md).
- You know the metric and threshold you want to enforce (for example, p95 response time under 500 ms).

**Steps**
1. Open the system from **Systems Under Test** (`/systems`) using its **Edit Config** button.
   You see the system's configuration page.

2. Open the **Service Level Objectives** tab.
   You see the SLOs already defined for this system.
   ![The Service Level Objectives tab in system configuration](../assets/sut-slo-config.png)
   *Figure: the Service Level Objectives tab for a system.*

3. Add a Service Level Objective and set the metric, the comparison, and the threshold (for example, **p95 < 500 ms**).
   The check appears in the list and applies to future runs.

4. Save the check.
   New runs of this system are now evaluated against it.

**Options in the SLO dialog**
These apply to SLOs you add or edit on the system page, the same way as to SLOs a system inherits from a profile.

- **Match Pattern** and **Exclude matching series** – a regular expression that limits which series on the panel the SLO judges, or with the box ticked, which series it skips.
- **Average All Values** – also judges the average across every matching series against the threshold. Each series is still judged on its own as well, and any series that misses the threshold fails the SLO, even when the average passes.
- **Use Default If No Data** – when the panel has no data for a run, judges the value you enter instead of reporting the SLO as having nothing to evaluate. A value is required when the box is ticked.
- **Enabled** (Edit only) – a disabled SLO is kept but not evaluated, and produces no result on a run.

A metric SLO is always evaluated over the run's analysis time range (ramp-up and ramp-down excluded), so neither this dialog nor a profile's SLO form has a setting for it. Aggregated and Apdex SLOs keep their own **Apply to analysis timerange only** switch.

An aggregated SLO opens its own dialog from the same table. Use **Disable SLO** / **Enable SLO**, or the **Enabled** switch before **Update SLO**, to switch it off and on again.

**About Apdex thresholds**
Some checks use an Apdex score, a single 0–1 rating of user satisfaction based on two thresholds you set: a target time (requests at or under it are "satisfied") and a tolerating limit (up to four times the target by convention). Requests slower than the tolerating limit count as "frustrated". A higher Apdex score means more requests felt fast to users.

A transaction that ran fewer times than the SLO's minimum number of samples (50 by default) is shown as **Too few** and neither passes nor fails the SLO. The count in its tooltip includes failed executions, because that is what the minimum is measured against.

**Result**
The system has one or more SLOs. After a run completes, each check shows as passed or failed in the run's results — see [SLO and check results](../test-runs/slo-check-results.md).

**Tip**
To reuse the same checks across many systems, define them in a [profile](create-profile.md) instead and let runs inherit them.

**Related**
- [SLO and check results](../test-runs/slo-check-results.md)
- [Create a profile](create-profile.md)
- [Concepts](../concepts.md)
