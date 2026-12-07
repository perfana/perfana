# Trends

The **Trends** card on a test run's **Reporting** tab follows a metric across many runs of the same workload: one point per run. Use it to spot a slow drift that no single comparison shows.

## Draw a trend

1. Open a run, go to the **Reporting** tab and expand **Trends**.
2. Select **+ add series**, pick a dashboard, a panel and the series, and select **Add N series**. The picker works as on [Graphs](graphs.md#add-series).
3. Set:
    - **Time range**: **Last day** up to **Last 3 months**, or **Custom** with **From** and **To**. The default is **Last week**.
    - **Aggregation**: which statistic of each run to plot. **Average** (the default), **Maximum**, **Minimum**, **Last Value**, or the 50th, 90th, 95th or 99th percentile.

The time range is counted back from **now**, not from the run you opened. To see the trend around an older run, choose **Custom**.

## Which runs are shown

The chart has one point per run of the same system, environment and workload that started in the time range, in your organizations.

- Every run in the range is included, whatever its result, including failed and invalid runs.
- Each point is the run's statistic over its [analysis window](analysis-window.md).
- **All aggregated** series always plot their panel's own statistic, ignore **Aggregation**, and cover at most the 50 most recent runs.

## Read the chart

- Runs are spaced evenly in date order, not on a time scale. The date is on the axis, with the time when two runs share a day.
- A run whose SLOs failed has a **red cross**.
- A changepoint is drawn as a dotted vertical line. See [Configure ADAPT](../configuration/adapt-settings.md#mark-a-changepoint).
- Hovering shows the run's id, version and annotations.
- **Click a point to open that run** in a new tab.
- The run you opened the card from is not highlighted.
- With more than two kinds of unit, the chart is split into lanes, one per unit.

The series table below the chart is the legend. Its min, mean and max are over the runs shown. As on Graphs, you can hide a series with its swatch, change its unit, or remove it. **Remove all** clears the chart at once.

## Presets

**Save as preset** saves the series as a preset:

- **Generic**: usable on any run.
- **Test Run Specific**: for this run only.

Your presets and shared presets are listed in the card. Only the owner or an admin can delete one.

## Export and links

- **Copy chart to clipboard** and **Download chart as PNG** export the chart with its title and legend.
- **Open in…** sends the series to **Graphs** or **Compare**.
- Elsewhere, **Open in Trends** in a ⋮ menu opens this card with that series. See [Graphs](graphs.md#open-the-same-series-elsewhere).
- A comment on the card records the series, the time range (as dates) and the aggregation. See [Mark a chart](chart-markers.md#restore-a-chart-view).

**Related**
- [Graphs](graphs.md)
- [Compare test runs](compare-runs.md)
