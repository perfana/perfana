# Compare test runs

The **Compare** card on a test run's **Reporting** tab sets the run's figures next to those of another run of the same workload, or of its anomaly detection control group, series by series. Use it to see exactly what changed.

To follow a metric across many runs, use [Trends](trends.md) instead.

**Before you start**

- Have at least two runs of the same system, environment and workload, or one run with an anomaly detection control group.

## Open a saved comparison

Expanding the card shows your **Saved presets**. Each one shows how much its series changed from the baseline the preset was saved with, largest change first. A bar to the left of the middle line is lower than the baseline, a bar to the right is higher. The colours are those of [the table](#read-the-table).

- Click a preset to open its table above the others. Click it again to close it, or use **close all**.
- Open more than one to see them side by side, each with its own baseline. The arrows button on an open comparison gives it the full width of the card.
- **Compare with** on an open comparison picks another baseline. A preset locked to its baseline does not offer it, unless that run is no longer available.
- **edit** opens the comparison in the editor, where you change its series and baseline. **Done** closes the editor.
- **⋮** holds **Open in…** and **Delete preset**.

A small preset that says *Its baseline is not available* was saved against a run that is deleted, or that is not in the list of runs you can compare with. Open it and choose another.

## Compare with another run

1. Open the run, go to the **Reporting** tab, expand **Compare** and select **New comparison**. Without saved presets, an empty comparison is already there.
2. In **Select Test Run for Comparison**, choose the baseline:
    - **Control group**, under *Anomaly detection baseline*: the pooled figures of the runs anomaly detection compared this run with. These are the control values on the Anomaly Detection card. They vary less than a single run. Offered once anomaly detection has analysed the run and found a control group.
    - A run under *Test runs*: one of the 50 most recently created runs of the workload. The list can include newer runs and runs still going.

    The caption under the field names the baseline: its run id, date, release and annotations, or the runs in the control group.

3. In the picker below, choose **Dashboards**, **Panels** and tick the **Series** to compare. Each ticked series is added at once; unticking removes it.

The percentile response-time panels are combined as **Transaction RT** and **Request RT**, and the URL panels are available too.

## Read the table

**Metrics Comparison** groups the series by dashboard and panel. For each series and statistic (**AVG**, and by default **P95** and **P99**), a cell shows:

- the current value;
- *vs* the baseline value;
- the difference in percent, coloured against the bands below, with a bar.

The default bands:

| Band | Default |
|---|---|
| Within range | change up to 10% |
| Warning | 10% to 50% |
| Regression | more than 50% |

How the colours are chosen:

- Where the metric has a direction in its anomaly detection settings (lower is better for response times and errors, higher is better for throughput and Apdex), a change in the good direction is green however large, and only a change in the bad direction turns amber or red. A drop in throughput is a regression, not an improvement.
- Where the metric has no direction, the colour shows the size of the change only, in either direction. The panel counts these as **large changes** and **notable changes** rather than regressions and warnings.
- Set a metric's direction in the Anomaly Detection card's settings for that panel.

Set the bands, an absolute minimum change, and the P90/P95/P99 columns under **Columns & thresholds**. **Sort Δ by** sorts on the absolute or percentage change.

To narrow the table:

- **Search Series** filters by name. **.\*** switches to a regular expression.
- On a panel header, click **N regressions**, **N warnings** or **N within range**.

These bands belong to this card only. They do not change anomaly detection's verdict; see [Tune anomaly detection per metric](../configuration/tune-adapt.md).

Series with no control-group figures show the current value only. These are:

- URL panels;
- **All aggregated** series;
- series from a different metrics source than the control-group runs.

## Graph one series

**Show graph** on a row draws the series of both runs over each other.

- The x axis is the sample number, so two runs line up from their start, whatever the time of day.
- The baseline is dashed.
- Against the control group, the baseline is a flat line, *Control group mean (N runs)*, because a pooled group has no timeline.
- The shaded area is the current run's analysis window.
- The current run's [events](results-cards.md#events) are drawn as vertical lines. **events** above the graph hides or shows them on every row's graph. Events outside the current run's samples are not drawn.

**Copy chart to clipboard** and **Download chart as PNG** export the graph.

## Chart type

The strip above the graph chooses how the current and baseline series are drawn: line, step, area, bars, points or run mean, as on the [Graphs card](graphs.md#chart-type). Run mean draws each series' mean over the whole run as a bar, with the baseline's bar beside the current run's. The legend's figures cover the analysis window when it is on, so a bar and the mean in its legend can differ.

The chart type is saved with a preset. A preset saved before this option existed draws as a line.

## Presets

In the editor, **Save as preset** saves the series, search, columns, thresholds, baseline and chart type:

- **Generic Preset**: usable on any run of the workload. It opens with the baseline it was saved with, and you can choose another.
- **Save for This Test Run Only**: locked to the current baseline run.

To change one of your own, select **edit**, make the change and select **Save changes**. Only the preset's creator can change or delete it. To keep someone else's preset with your changes, select **Save as preset**.

## Open the same series elsewhere

**Open in…** sends the compared series to **Graphs** or **Trends**, where they are added in the editor. Series handed to Compare from another card can be saved as a preset straight away; you do not need to pick them again in the series picker first. Elsewhere, **Open in Compare** in a ⋮ menu opens this card with that series; see [Graphs](graphs.md#open-the-same-series-elsewhere).

A comment on the card records the series and the baseline. See [Mark a chart](chart-markers.md#restore-a-chart-view).

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| *No related test runs found for comparison* | No other run has the same system, environment and workload. Runs that differ in any of these three are never comparable. |
| **Control group** is not offered | Anomaly detection has not analysed the run yet, or the run is the first of its workload or a changepoint. |
| A cell shows only the current value | The series has no baseline figure. See the list above. |

**Related**

- [Graphs](graphs.md)
- [Trends](trends.md)
- [Understand anomaly detection verdicts](understand-adapt.md)
