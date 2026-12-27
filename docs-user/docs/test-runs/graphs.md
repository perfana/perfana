# Graphs

The **Graphs** card on a test run's **Reporting** tab draws any collected series of the run over time, from any dashboard: load-test metrics, Grafana panels, Dynatrace and log metrics. Use it to put response times next to CPU, or errors next to a deployment event.

## Open a saved graph

Expanding the card shows your **Saved presets**, each as a small graph of this run. A small graph has no axes and scales each kind of unit on its own, so read its shape, not its values.

- Click a small graph to open it above the others. Click it again to close it, or use **close all**.
- Open more than one to see them side by side. The arrows button on an open graph gives it the full width of the card.
- **edit** opens the graph in the editor, where you change its series, units and title. **Done** closes the editor.
- **⋮** on an open graph holds its chart type, **split by unit**, **Add marker**, **Open in…** and **Delete preset**. What you change there is not saved until you select **edit** and then **Save changes**.
- **analysis range only**, **events** and zoom apply to every open graph.

With more than six presets, **Filter presets** finds one by name or description.

## Add series

1. Open the run, go to the **Reporting** tab and expand **Graphs**.
2. Select **New graph**, then **+ add series**. Without saved presets, an empty graph is already there. The picker has three columns: **Dashboards**, **Panels** and **Series**. Each has a filter box and **Select all** / **Clear**.
3. Pick a dashboard, then a panel, then tick the series. Series already on the chart are marked **added**.
4. Select **Add N series**.

You can pick from several dashboards and panels before adding. The footer counts what you selected.

- For grouped series (see [Group series](../configuration/series-grouping.md)), a group shows how many pods it has. **show pods** / **show groups** switches between the group and its pods.
- On the performance-test panels, **All aggregated** is the series for the whole run across all transactions.

## Read the chart

- Every series gets its own colour, and keeps it when others are removed.
- Events and alerts during the run are drawn as vertical lines: orange dotted for manual events, red for alerts. See [Events](results-cards.md#events).
- The y-axis starts at 0 when the whole run is shown.
- A series with only one point, such as **Error Count**, is drawn as a single marker.

Below the chart, the **series table** is the legend. It shows each series' unit, axis, **min**, **mean** and **max** over the [analysis window](analysis-window.md), and the value at the cursor.

- Click a series' colour swatch to hide or show its line.
- In the editor, click its unit to pick another unit, for example when a panel stores milliseconds without saying so.
- In the editor, click the remove button to take it off the chart.

### Units and axes

- Series of one kind of unit share the left axis. A second kind gets the right axis.
- With more than two kinds, the chart is split into **lanes**, one stacked chart per unit, and a note above the chart says so.
- **split by unit** draws lanes even for one or two kinds; **overlay** draws them on shared axes again.

### Zoom

- Drag across the chart to zoom in. Perfana fetches that window again at a finer resolution, and the y-axis follows the data.
- **reset zoom**, or double-clicking the chart, shows the whole run again.
- **analysis range only** draws only the run's [analysis window](analysis-window.md). It appears when the run has ramp-up or ramp-down offsets.
- **events** shows or hides the run's [events](results-cards.md#events) as vertical lines. It appears when the run has events, and starts on.

### Chart type

The strip above the chart, or the **⋮** menu of an open preset, chooses how the series are drawn: **line** (the default), **step** for a value that holds until the next change, **area** for volume, **bars** for one value per sample, **points** for sparse samples, and **run mean**.

**run mean** draws the mean of each series over the whole test, ramp-up included, as bars. The bars are grouped by transaction, with one bar per panel inside each group, so the percentiles of a transaction sit side by side. The events, the analysis-window shading and zoom are not available in this view. A zoomed window is reset when you switch to it, so the means always cover the whole test.

## Title, presets and clearing

- In the editor, click the title above the chart (**Untitled graph**) to name the chart. The name is used when you export it and when you save a preset.
- **Clear all** removes every series. Click it twice: the first click asks **Clear N?**.

A **preset** saves the chart's series, chart type, axis mode and title, to draw it again on another run.

1. Select **Save as preset**.
2. Enter a **Preset Name**, and optionally a **Description**.
3. Under **Preset Scope**, choose:
    - **All runs of this system**: available on every run of this system and environment.
    - **Test Run Specific**: available on this run only.
4. Select **Save Preset**.

**Saved presets** shows the presets you can use: your own, and the shared presets of your organizations for this system and environment.

- To change one of your own, select **edit**, make the change and select **Save changes**. It changes for everyone who uses the preset, and in reports generated from then on.
- To keep someone else's preset with your changes, select **Save as preset**.
- Closing a graph with unsaved changes shows a message with **Undo**.
- The **⋮** menu of a small graph shows its description and creation date. Only the preset's owner can delete it there. The **⋮** menu above the small graphs deletes all your own.

Saving with the name of one of your presets in the same scope overwrites it.

## Export

The two icons above the chart are:

- **Copy chart to clipboard**: copies an image. If the browser does not allow it, the image is downloaded instead.
- **Download chart as PNG**.

The image includes the chart title and a legend.

## Comment on a moment

**+ add marker**, or **Add marker** in the **⋮** menu of an open preset, pins a numbered comment to a point on the chart. See [Mark a chart](chart-markers.md).

## Open the same series elsewhere

**Open in…** sends the chart's series to **Compare** or **Trends**. They are added in that card's editor; the presets you have open there stay open.

Many other places offer **Open in Graphs** in a ⋮ menu, which opens this card with that series added:

- Performance Analysis rows and Top 10 lists;
- SLO rows;
- Anomaly Detection rows;
- the Dynatrace host details;
- Splunk, Loki and Elasticsearch panels.

The icon at the end of the menu item, or Ctrl/Cmd-click, opens it in a new tab.

Such a link has the form `/test-runs/<id>?card=graphs&dashboard=…&panel=…&metric=…`. A link without a series adds the first 50 series of the panel or dashboard.

**Related**

- [Trends](trends.md)
- [Compare test runs](compare-runs.md)
- [Mark a chart](chart-markers.md)
