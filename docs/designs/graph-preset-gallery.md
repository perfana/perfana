# Design: Preset gallery for the Graphs and Trends cards

Date: 2026-12-27
Status: PROPOSED
Mockup: https://claude.ai/artifact/6XcyKda7cYmKF7u1YgKvmG (private; sample data)

## Goal

Today each card draws one chart, and saved presets are rows in a table: you cannot see what a preset
shows before loading it, and loading one replaces what you had. The cards become a gallery:

- every saved preset is a miniature chart;
- clicking one opens it larger, and several can be open at once;
- open charts are laid out as a **Grid** or **Stacked** on one shared time axis;
- **Edit** opens today's full chart, with every control it has now, one at a time.

Graphs and Trends stay two separate cards.

## Decisions

1. **The existing single chart becomes the editor.** `GraphsCard` keeps its one `useGraphsData`
   instance, and Edit loads the preset into it. Comment markers, "Open in Graphs", Ask Perfana,
   "Restore view" and `?card=graphs&preset=` all act on that instance, so they keep working. Open
   charts that are not being edited are new, read-only components.
2. **Trends time range applies to the whole card** (agreed). Stacked trends need the same runs.
3. **"Save changes" is a visible button** (agreed). It updates the preset being edited. Graphs can
   already do this in a hidden way: saving under the same name and scope overwrites your own preset.
   Trends cannot; it always creates another one.
4. **Zoom, events and "analysis range only" apply to all open graphs.**

| Control | Where it lives |
|---|---|
| Grid / Stacked, analysis range only, events, reset zoom, Close all | Card toolbar (Graphs) |
| Grid / Stacked, time range, Close all | Card toolbar (Trends) |
| Edit, size, copy, download, close, show/hide series | Each open chart |
| Chart type, overlay / split, marker, Open in…, delete; aggregation on Trends | ⋯ on each open chart |
| Title, add series, units, remove series, clear all, save as preset, save changes | Editor |
| Filter, delete all my presets (Graphs only, as today) | Above the miniatures |

## Behaviour the mockup does not settle

- **Changes from ⋯ are temporary** until saved in the editor. They are lost when the chart closes.
- **Add marker** from ⋯ opens the editor in marker mode. A marker records the chart it was placed
  on, and that recording reads the editor.
- **Existing marker pins** show on every open graph, as they show on any chart today.
- **Editing a second preset with unsaved changes** switches and offers Undo in the toast, as
  "Restore view" does now (`loadView` with the previous view).
- **"Open in Graphs" and `?preset=` links** open the editor. A link that adds series adds them to
  the graph being edited, or starts a new one.
- **A plain comment** (not a marker) records the editor's view, or the most recently opened graph
  when the editor is closed. Without that fallback, comments would stop recording a view for
  anyone who only opens presets.
- **Save changes** shows only on presets the user owns. On someone else's, only Save as preset.
- **Reports follow the change.** A report's Custom Graphs section stores preset ids and reads them
  when the report is generated, so Save changes alters every later report that uses the preset.
  The button's confirmation says so. Reports already generated keep their content.
- **Ask Perfana** sees the editor today. Add the names and series of the other open graphs, so
  "this graph" is not answered from an empty editor.
- **A Trends preset's stored time range** is applied when it is opened from a link, so links from
  Ask Perfana still show what they promise. Clicking a miniature keeps the card's range. Save as
  preset stores the card's range, as today; Save changes leaves the stored one alone.
- **Run mean** charts have no time axis. They take no part in the shared zoom or cursor.
- **Failed and empty are different**: a miniature says "No data for this run" or "Could not load",
  with a retry on the second.
- The open set is not remembered between visits. Grid / Stacked is, in local storage.

## How it works

### One timeline for all open graphs

A graph's x axis is an index into its own sorted timestamps (`buildTimestampMapping`), not a time.
Two graphs sampled at 5 s and 60 s therefore do not line up. The card builds one sorted timestamp
list over all open graphs and passes it to each `GraphsChart`. Index N is then the same moment in
every chart, which gives aligned stacking, a shared cursor (one index) and shared zoom together.

Trends does the same with its run list: `useTrendsPlot` takes the union of runs instead of its own.

Two details:

- Both y axes use `automargin`, so a wide tick label moves the plot's left edge. Stacked charts need
  automargin off and equal left and right margins, including where one chart has a second axis.
- The shared cursor must not go through the Plotly layout: that redraws every open chart on every
  mouse move. Draw it as an absolutely positioned line over the plot area.

### Miniatures

Plain SVG paths, not Plotly: a user can have dozens of presets. Each unit family is scaled to its own
range. They load when scrolled into view and share one request limit and one request cache, because
presets often use the same panels.

The metrics endpoint returns up to 4000 points for the **whole panel**, whatever the caller needs.
Two optional query parameters fix that for miniatures:

- `maxPoints`: 100 to 4000, default 4000;
- `metricName`, repeatable: only these series.

Lowering the budget alone is not enough. There is a floor of 10 points per series, so a panel with
169 series still returned 1,690 points at a budget of 400.

Measured on the largest panel in the local database (29,728 points, 169 series): 35 ms for today's
read, 26 ms at budget 400, 14 ms for one series at 200 points. That panel is small. **Repeat this on
a large production-size run before step 3**: a read still scans the run's rows for that panel.

## Steps

Each step is one PR and leaves the cards working.

### 1. Trends preset access and update (API), done in v0.2.97.201

- Every `trends-presets` route checks the caller's organizations, as `graph-presets` does.
- `PATCH /trends-presets/:id`: owner or global admin, audit logged, no change of test run.

### 2. Cheap reads for miniatures (API)

- Add `maxPoints` and `metricName` to `GET /metrics/ds-metrics/:testRunId/:panelId`, for the plain,
  downsampled and grouped reads. A series group's name must work as a `metricName`.
- Without the parameters, the answer must be identical to today's.
- Measure on a large run and record the result here.

### 3. Graphs gallery (web)

- Move the panel fetching out of `useGraphsData` into a plain module, so miniatures and open graphs
  share it. Preset loading then also batches per panel, which closes an open item in TODOS.md.
- Lift "analysis range only", events and zoom from `GraphsChart` to the card.
- Add the miniature, the open graph and the gallery. Edit shows today's `GraphsChart` in place at
  full width. Remove `GraphPresetsTable`.
- Send updates through `GraphPresetsAPI` instead of the hand-written requests (also in TODOS.md).
- Grid only in this step.

### 4. Stacked and synced (web)

- Shared timeline, shared cursor, shared zoom, fixed margins, the Grid / Stacked switch.

### 5. Trends gallery (web)

- The same gallery for Trends, reusing the layout, miniature and toolbar parts from steps 3 and 4.
- Move the cursor out of `TrendsCard`, so hovering stops re-rendering the series picker (TODOS.md).
- Remove `TrendsPresetsTable`.

Steps 1 and 2 are independent. 3 needs 2, 4 needs 3, and 5 needs 1 and 4.

## Checks

- Unit: the shared timeline (mixed 5 s / 60 s data, gaps, one empty graph), preset to miniature
  paths, the request cache, and which controls show for own and other people's presets.
- Existing marker, deep link, "Restore view" and card link tests must pass unchanged. If one needs
  editing, decision 1 has been broken.
- In a browser with Vibium: six or more presets, four open, Grid and Stacked, light and dark, a
  phone-width screen, keyboard only, a live run, and a run whose raw data was removed by retention.
- User guide: `docs-user/docs/test-runs/graphs.md` and `trends.md`, with new screenshots.

## Left out

- Dragging charts into an order, saving a set of open charts as a named view, and remembering open
  charts between visits. Add them when someone asks.
- The Compare card. It has presets too, but not this problem.
