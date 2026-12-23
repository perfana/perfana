# Compare test runs

The **Compare** card on a test run's **Reporting** tab sets the run's figures next to those of another run of the same workload, or of its anomaly detection control group, series by series. Use it to see exactly what changed.

To follow a metric across many runs, use [Trends](trends.md) instead.

**Before you start**

- Have at least two runs of the same system, environment and workload, or one run with an anomaly detection control group.

## Compare with another run

1. Open the run, go to the **Reporting** tab and expand **Compare**.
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

**Save Preset** saves the series, search, columns, thresholds, baseline and chart type:

- **Generic Preset**: usable on any run of the workload. When you apply it with no baseline selected, it fills in its stored baseline if that run is still in the list.
- **Save for This Test Run Only**: locked to the current baseline run.

**Apply Preset** in the preset list applies one. Only the preset's creator can delete it.

## Open the same series elsewhere

**Open in…** sends the compared series to **Graphs** or **Trends**. Series handed to Compare from another card can be saved as a preset straight away; you do not need to pick them again in the series picker first. Elsewhere, **Open in Compare** in a ⋮ menu opens this card with that series; see [Graphs](graphs.md#open-the-same-series-elsewhere).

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
