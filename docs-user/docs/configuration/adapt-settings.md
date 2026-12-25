# Configure anomaly detection

Anomaly detection is Perfana's automated regression detection. It compares each test run with a **control group**: earlier runs of the same system, environment and workload. This page covers what decides that comparison:

- the workload's **anomaly detection mode**;
- whether a regression **fails the test run**;
- which runs go into the control group;
- **changepoints**, which start a new baseline;
- the feedback you give on a run.

To change how one metric is judged (thresholds, direction, ignoring it), see [Tune anomaly detection per metric](tune-adapt.md). To read the results, see [Understand anomaly detection verdicts](../test-runs/understand-adapt.md).

## A new workload starts in Baseline mode

A workload's first test run has nothing to compare with. Perfana therefore:

- makes that run a **changepoint**, the start of the workload's baseline;
- sets the run's mode to **Baseline**, accepted as variability;
- sets the **workload's** anomaly detection mode to **Baseline** too.

So every later run of the workload is also in Baseline mode, and **anomaly detection does not fail any of them**, until you switch the workload to Regression. Anomaly detection still analyses those runs and shows per-metric results. The run just cannot turn red on anomaly detection. SLOs are checked as usual. A run without SLOs gets no overall result while the workload is in Baseline mode: the run list shows a gray dash.

When you have a few good runs, switch the workload to **Regression**.

## Set the anomaly detection mode

1. Open the system's configuration (**Systems Under Test** > **Configuration**).
2. Under **Configuration Scope**, choose the **Environment** and **Workload**.
3. Open the **Anomaly detection** tab and choose an **Anomaly detection mode**:
    - **Regression (compare against last 10 successful runs)**: Anomaly detection can fail a run when a metric regresses. Use this normally.
    - **Baseline (always accept into control group)**: every new run is accepted as variability, never fails on anomaly detection and always joins the control group, even when its SLOs failed. Use this while you build a new baseline, for example after an infrastructure change.
4. In Regression mode, choose whether a regression fails the run: see [Report regressions without failing the run](#report-regressions-without-failing-the-run).
5. Select **Save**.
    ![The Anomaly detection tab of a system's configuration with the Anomaly detection mode selector and Save button](../assets/sut-adapt-settings.png)
    *Figure: the Anomaly detection tab.*

The settings are copied onto each run when the run starts, so a change applies to **new** runs only. A pipeline can also set the mode of a single run when it creates the run, through the API's `adaptMode` field.

To change the mode of one existing run, use **Disable Baseline Mode** in the run's actions menu, or **Switch to Regression mode** on its Anomaly Detection banner. That changes only that run and does not re-evaluate it; select **Re-evaluate** afterwards.

## Report regressions without failing the run

Turn off **Fail the test run on a regression** when you want to see regressions but not have them fail runs, for example while you tune a new workload. The setting is on by default and only matters in Regression mode.

With the setting off:

- the Anomaly Detection card still shows every regression, asks for feedback, and carries the label **Does not fail the run**;
- the SLOs alone decide whether the run passes. A run without SLOs gets no overall result: the run list shows a gray dash;
- a run you confirm with **Mark as Regression** still fails.

It differs from Baseline mode, which accepts every run as variability. With this setting off, differences still wait for your feedback, and a run whose SLOs failed stays out of the control group.

!!! warning "perfana-cli still fails the build"
    perfana-cli v0.11.0 reads the anomaly detection conclusion itself and does not know this setting. It exits with 1 on a regression in Regression mode, also when the setting is off. See [The verdict and the exit code](../automation/perfana-cli.md#the-verdict-and-the-exit-code).

## Which runs form the control group

A run's control group is the **10 most recent** earlier runs, or fewer if there are fewer, that:

- belong to the same system, environment and workload;
- started on or after the latest changepoint, the changepoint run itself included;
- were not confirmed as a regression (**Mark as Regression**);
- met their SLOs, have no SLOs, or ran in Baseline mode.

Notes:

- Runs still waiting for feedback are included, even if anomaly detection found regressions in them.
- Runs with [data issues](../test-runs/data-issues.md) are not left out automatically.
- The same control group is used for every metric of a run.

To see which runs were in it, open the run's **Compare** card and pick **Control group** as the baseline. Its caption lists the runs.

## Give feedback on a run

When anomaly detection finds a regression on a run whose SLOs did not fail, the Anomaly Detection card shows a banner asking for feedback. The feedback is about the **whole run**:

| Action | What it means | Effect |
|---|---|---|
| **Mark as Variability** | The differences are normal noise or an accepted change | The run passes on anomaly detection and stays in later control groups |
| **Mark as Regression** | The run really is worse | The run fails and is left out of later control groups |
| **Mark as Changepoint** | Performance changed permanently on purpose | A new baseline starts at this run; see below |

Without feedback, the run joins later control groups as it is. Marking a run as regression or variability re-evaluates the **newer** runs of the workload, because their control groups change.

## Mark a changepoint

Mark a changepoint when performance changes on purpose and for good, for example after a release that makes a page heavier. Earlier runs then stop counting as the baseline.

You can mark a run as a changepoint:

- with **Mark as Changepoint** on the Anomaly Detection banner;
- from the run's actions menu;
- from its row menu on the **Test Runs** list;
- for several runs at once, from the batch toolbar.

Marking a changepoint:

- removes the run's anomaly detection results and feedback;
- re-evaluates the run and every later finished run of the workload;
- makes later control groups start at this run, which is part of them.

The changepoint run itself has no control group. Its card says *This test run is a changepoint — a new baseline was established*.

**Remove Changepoint** undoes it. If it was the latest changepoint, the later runs are re-evaluated from the previous one.

## When anomaly detection has no baseline

Instead of results, the card shows a message explaining why there is no usable baseline:

| Message starts with | What to do |
|---|---|
| *This test run is a changepoint* | Nothing: the next runs are compared with this one. |
| *This test run is too short to analyze* | Run a full-length test, or shorten the workload's [analysis window](../test-runs/analysis-window.md) offsets. |
| *Anomaly detection requires valid baseline data* | The control runs were too short or aborted. Run at least one full-length test. |
| *Anomaly detection found no comparable metrics* | This run and its baseline collected from different metrics sources. Check the system's dashboards and queries. |
| *Anomaly detection could not build a baseline* | The control runs have data, but combining it failed. Select **Recalculate baseline statistics (N runs)**. When it finishes, **Re-evaluate** this run. |

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| New runs never fail on anomaly detection, even when slower | The workload is in Baseline mode, which is the default for a new workload. Switch it to **Regression**. Or **Fail the test run on a regression** is off. |
| A slow run became part of the baseline | Nobody gave feedback, so it joined the control group. Use **Mark as Regression** on it. |
| A known, intended change keeps failing runs | Mark the first run after the change as a changepoint. |

**Related**

- [Tune anomaly detection per metric](tune-adapt.md)
- [Understand anomaly detection verdicts](../test-runs/understand-adapt.md)
- [Group series](series-grouping.md)
