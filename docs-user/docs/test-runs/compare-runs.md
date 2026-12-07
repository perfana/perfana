# Compare test runs

This lets you see how one run stacks up against another, and how a metric moves across many runs over time. Use it to confirm a change improved (or hurt) performance, or to spot a slow drift before it becomes a regression.

**Before you start**
- At least two test runs that share the same **system**, **environment**, and **workload**. Runs are only comparable when these three coordinates match — see [Key concepts](../concepts.md).
- Open the run you want to start from at `/test-runs/[id]` and go to the **Reporting** tab.

## Compare two runs

1. On the **Reporting** tab, find the **Compare** card.
   The card shows the comparison entry point for the current run.
   ![The Reporting tab with the Reports, Trends, and Compare cards](../assets/run-reporting.png)
   *Figure: the Reporting tab - use the Compare card for two runs, Trends across many.*

2. **Pick the run to compare against.**
   Perfana lines up the two runs side by side, showing the metric differences between them.

3. Read the differences to see what changed between the two runs.
   You can tell whether response times, throughput, or errors moved, and in which direction.

### How the colours are chosen

Each cell shows the change in percent, and its colour says how far it moved against the warning and regression thresholds under **Columns & thresholds**.

- Where the metric has a direction in its ADAPT settings (lower is better for response times and errors, higher is better for throughput and Apdex), a change in the good direction is green however large, and only a change in the bad direction turns amber or red. A drop in throughput is a regression, not an improvement.
- Where the metric has no direction, the colour shows the size of the change only, in either direction. The panel counts these as **large changes** and **notable changes** rather than regressions and warnings.
- Set a metric's direction in the Anomaly Detection card's settings for that panel.

### Compare against the control group instead

The first option in the run picker, when it is there, is **Control group**. It compares the current run against the earlier runs anomaly detection judges it against, using their pooled figures. Those are the same "control" values the Anomaly Detection card shows, and they move less than any single run does.

- Once you choose it, the caption under the picker names the runs in the group.
- Opening a metric's graph shows the group's average as a flat dashed line, because a pooled group has no timeline of its own.
- URL panels, and the "All aggregated" entry on a scenario's panels, have no control-group figures, so they show the current value only.
- The first runs of a workload, and a run whose analysis has not finished, have no control group yet, so the option is not offered.

## See a metric trend across many runs

1. On the **Reporting** tab, find the **Trends** card.
   The card shows how a metric has changed across a series of runs.

2. **Choose the metric** you want to follow.
   The trend line plots that metric run over run, so a gradual climb or drop stands out.

- A preset range such as **Last week** is counted back from the end of the run you are viewing, not from today, so an older run always appears on its own trend. The caption under the range says where it ends. While a run is still going, the range ends now.
- The run you are viewing is marked on the chart with a ringed point and a thin vertical line.
- **Custom** starts from the range the chart was showing. The From and To fields are in your local time.
- **Clear all** removes every series after a second click, as on the Graphs card.
- You can delete only the presets you saved yourself. A preset someone else shared can be applied but not deleted.

## Open the same series in another card

The **Graphs**, **Compare** and **Trends** cards each have an **Open in…** button once they show at least one series. It offers the other two cards; choosing one opens that card and adds every series you had, so you only pick your metrics once.

- The series are added to what the other card already shows. Series it already has are not added twice.
- On **Compare**, the button appears after you pick the run to compare against.
- Series handed to **Compare** this way can be saved as a preset straight away; you do not need to pick them again in the series picker first.

**Result**
You can compare two specific runs in detail, and watch a single metric trend across the whole history of comparable runs.

**Troubleshooting**
- *No runs available to compare* — the other run uses a different system, environment, or workload. Only runs sharing all three are comparable. See [Key concepts](../concepts.md).

**Related**
- [Investigate root cause](root-cause-analysis.md)
- [Generate and share a report](generate-report.md)
- [Key concepts](../concepts.md)
