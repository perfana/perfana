# Mark a chart

A marker is a comment pinned to one moment of a **Graphs** chart. Any comment on the **Graphs**, **Trends** or **Compare** card also records what the card was showing, so a reader can bring that chart back.

**Before you start**

- Open a test run and build a chart on its **Graphs** card. See [Graphs](graphs.md).
- Commenting works as described in [Comment on a test run](comments.md).

## Pin a marker

A marker is a numbered pin at one moment of a chart, with a thread attached. Use it to point at the spike, the drop or the step change you want to talk about.

1. On the **Graphs** card, build the chart you want to discuss.
2. Click **+ add marker** above the chart. It appears once the chart shows data.
    The label changes to **placing marker…** and the cursor becomes a crosshair.
3. Click the point on the chart where something happens.
    The pin snaps to the nearest data point, and the Graphs comments panel opens with **New marker at** and the time, as clock time and time since the start of the run, for example `14:32:05 (+12:34)`.
4. To move the pin, click the chart again. If it is one step off, use the arrow buttons next to the time to move it one data point earlier or later. You can do this without a mouse.
5. Describe what happens there and click **Place marker**. Press <kbd>Esc</kbd> or click **Cancel** to drop the pin instead.

**Result**
The chart shows a numbered pin, and the thread in the panel carries the same number. Click a pin to open its thread. A pin outside the plotted time range is hidden until you zoom out to include it.

A marker records at most 50 series of the chart. Placing ends after one marker; click **+ add marker** again for the next.

Markers are numbered per run, starting at 1. A number is never reused: when marker ② is deleted, ③ stays ③ and the next new marker is ④.

## Restore a chart view

When you start a thread on the **Graphs**, **Trends** or **Compare** card, Perfana records what the card was showing, so readers can see the chart you were looking at:

- **Graphs**: the series, the zoomed time range, the chart title and the axis mode.
- **Trends**: the series, the time range and the aggregation. A relative range such as "Last week" is stored as the dates it covered when you wrote the comment.
- **Compare**: the series and the baseline.

An expanded thread with a recorded view shows one line describing it, for example *Placed on 3 series · …*, and a **Restore view** button.

1. Click **Restore view**.
    The card replaces what it is showing with the recorded view, and a message confirms it, for example *Showing marker 2's view*.
2. To go back to what you had before, click **Undo** in that message.

A few things to know:

- The recorded view decides what is shown. If a graph preset was used, later changes to that preset do not change the view.
- If some series have no data any more (a dashboard was removed, or a grouping rule changed), Perfana draws the ones that still resolve. On Graphs the message says how many are missing.
- On Compare, a baseline that is no longer offered is left as it is, and the message says so.
- A card that was empty when you commented records no view.

## Related

- [Comment on a test run](comments.md)
- [Write an investigation](investigations.md)
- [Graphs](graphs.md)
