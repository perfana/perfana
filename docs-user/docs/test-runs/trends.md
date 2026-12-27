# Trends

The **Trends** card on a test run's **Reporting** tab follows a metric across many runs of the same workload: one point per run. Use it to spot a slow drift that no single comparison shows.

## Open a saved trend

Expanding the card shows your **Saved presets**, each as a small trend over the card's **Time range**. They work as on the Graphs card: click one to open it, open several to see them side by side, and select **edit** to change one. See [Open a saved graph](graphs.md#open-a-saved-graph).

- **Time range** applies to every trend on the card.
- **⋮** on an open trend holds **line** or **bars**, the aggregation, **Open in…** and **Delete preset**.

## Draw a trend

1. Open a run, go to the **Reporting** tab and expand **Trends**.
2. Select **New trend**, then **+ add series**. Without saved presets, an empty trend is already there. Pick a dashboard, a panel and the series, and select **Add N series**. The picker works as on [Graphs](graphs.md#add-series).
3. Set:
    - **Time range**: **Last day** up to **Last 3 months**, or **Custom** with **From** and **To**. The default is **Last week**.
    - **Aggregation**, above the chart: which statistic of each run to plot. **Average** (the default), **Maximum**, **Minimum**, **Last Value**, or the 50th, 90th, 95th or 99th percentile.

- A preset range such as **Last week** is counted back from the end of the run you are viewing, not from today, so an older run always appears on its own trend. The caption under the range says where it ends. While a run is still going, the range ends now.
- **Custom** starts from the range the chart was showing. The **From** and **To** fields are in your local time.

## Which runs are shown

The chart has one point per run of the same system, environment and workload that started in the time range, in your organizations.

- Every run in the range is included, whatever its result, including failed and invalid runs.
- Each point is the run's statistic over its [analysis window](analysis-window.md).
- **All aggregated** series always plot their panel's own statistic, ignore **Aggregation**, and cover at most the 50 most recent runs.

## Read the chart

- Runs are spaced evenly in date order, not on a time scale. The date is on the axis, with the time when two runs share a day.
- A run whose SLOs failed has a **red cross**.
- A changepoint is drawn as a dotted vertical line. See [Configure anomaly detection](../configuration/adapt-settings.md#mark-a-changepoint).
- Hovering shows the run's id, version and annotations.
- **Click a point to open that run** in a new tab.
- The run you are viewing is marked with a ringed point and a thin vertical line.
- With more than two kinds of unit, the chart is split into lanes, one per unit.
- The strip above the chart draws the trend as a **line** (the default) or as **bars**, one per run. The choice is saved with the preset.

The series table below the chart is the legend. Its min, mean and max are over the runs shown. As on Graphs, you can hide a series with its swatch and, in the editor, change its unit or remove it. **Clear all** removes every series after a second click, as on the Graphs card.

## Presets

**Save as preset** saves the series as a preset:

- **Generic**: usable on any run.
- **Test Run Specific**: for this run only.

To change one of your own, select **edit**, make the change and select **Save changes**. You can change and delete only the presets you saved yourself. To keep a shared preset with your changes, select **Save as preset**.

## Export and links

- **Copy chart to clipboard** and **Download chart as PNG** export the chart with its title and legend.
- **Open in…** sends the series to **Graphs** or **Compare**, where they are added in the editor.
- Elsewhere, **Open in Trends** in a ⋮ menu opens this card with that series. See [Graphs](graphs.md#open-the-same-series-elsewhere).
- A comment on the card records the series, the time range (as dates) and the aggregation. See [Mark a chart](chart-markers.md#restore-a-chart-view).

**Related**

- [Graphs](graphs.md)
- [Compare test runs](compare-runs.md)
