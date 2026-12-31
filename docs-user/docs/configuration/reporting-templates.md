# Manage reporting templates

A reporting template is a saved list of report sections with their settings. When you
[generate a report](../test-runs/generate-report.md), you start from a template and get the same
structure every time, and a CI pipeline can generate reports from one by id.

Templates belong to a system, a test environment and a workload: a report for a run lists only the
templates of that run's system, environment and workload. Use **Copy to...** to reuse them
elsewhere.

**Before you start**

- You have a [system under test](create-system-under-test.md) with at least one test environment
  and workload.

## Open the templates of a system

Either:

- open the system from **Systems Under Test** with its **Configuration** button and choose the
  **Reporting Templates** tab, then pick the environment and workload at the top of the page; or
- on a test run's **Reporting** tab, expand the **Reports** card and click the gear button
  (**Manage Reporting Templates**). This opens the same tab for that run's environment and workload.

![The Reporting Templates tab in system configuration](../assets/sut-reporting-templates.png)
*Figure: the Reporting Templates tab.*

The list can be searched by name, description or creator.

## Create a template

1. Click **Create Template**. The **Create Template** dialog opens.
2. Click **Configure Sections**. The section builder opens; it works the same as the
    [Generate Report dialog](../test-runs/generate-report.md#generate-a-report): add sections from
    the list on the left by click or drag, reorder them, expand each to set it up, and use
    **Preview Section** to check one against a test run. Click **Save Configuration** to return.
3. Enter a **Template Name** and optionally a **Description**.
4. Turn on **Set as default template** to mark it as this workload's default. The default is listed
    first with a star and a **Default** chip when someone generates a report.
5. Click **Create**.

You can also create a template while generating a report: turn on **Save as template** in the
Generate Report dialog and give it a name.

## Change, copy or delete templates

Each row has these actions:

| Action | What it does |
|---|---|
| **Copy template ID** | Copies the id a pipeline passes to generate a report from this template. |
| **Set as default** | Makes this the workload's default template. |
| **Duplicate** | Makes a copy under a new name in the same workload. |
| **Edit** | Opens the template to change its sections, name, description or default flag. |
| **Delete** | Deletes the template after you confirm. |

- **Copy to...** copies the selected templates (or all of them, with none selected) to other
  workloads or environments of the system.
- Select several templates to delete them together with the bin icon in the selection bar.
- A report generated from a template can also update it: when you change the sections of a report
  that started from a template, Perfana asks on **Generate Report** whether to save the changes
  to the template.
- Deleting a template keeps the reports made from it; they stay readable and shared. Only
  regenerating such a report needs the template.

## Section settings

Most sections have a **Section Title** (blank uses the default heading) and a **Text** field for
the words that go with it. The list of section types is in
[Generate and share a report](../test-runs/generate-report.md#section-types); the sections with
settings worth explaining are below.

### Text

Text blocks and section texts accept a subset of Markdown: headings, bold, italic, inline code,
links, bullet and numbered lists, and tables. A table starts each line with `|`, with a
separator line such as `|---|---:|` under the header row (a `:` sets the column's alignment).
Use the toolbar if you do not know Markdown; the preview beside it shows the result. Use `*` for italic: `_underscores_` are left as they are, because metric
names are full of them. Turn off **Enable Markdown** on a text block to print text exactly as
typed. **Alignment** sets left, center, right or justify.

### Test Comparisons

A comparison section needs a baseline. Besides a specific run you can pick one that is resolved
each time a report is generated, which is what you want in a template:

- **Previous run**: the most recent completed run before this one, in the same system,
  environment and workload.
- **Previous SLO-passing run**: the same, limited to runs whose SLOs passed.
- **Control group**: the runs anomaly detection compared this run against, with their pooled
  values, so the section matches the Anomaly Detection card.

When there is no such run, the section says why instead of comparing the run with itself.
Values are printed without units; the unit is shown once in the heading above each table.

## Events in report graphs

The **Graphs** and **Comparisons** sections draw the run's [events](../test-runs/results-cards.md#events) as orange dotted vertical lines, labelled with the event title. Labels that would overlap step down, up to three rows; past that, an event keeps its line and shows its title on hover only. Trend presets, which plot one point per run, never show events.

- In a **Graphs** section, turn off **Show events** to leave them out.
- In a **Comparisons** section, **Show events on the row graphs** appears when **Show a graph per changed row** is on. The events are the current run's, placed at their time since the run's start.

Both switches are on for new and existing sections. A report keeps what it was generated with, so regenerate an older report to add the events.

## Comments in the report sections

A section prints the [comments](../test-runs/comments.md) made on the matching card of the run page, as text at the end of the section. **Include comments** in the section's settings is on by default, also for templates saved before the setting existed. Turn it off to leave them out of that section.

| Comments on | Go in |
|---|---|
| Service level objectives | **SLO Summary** |
| Performance analysis: a transaction | **Apdex Scores** or **Response Times** |
| Performance analysis: a Top 10 row | **Top 10 Lists** |
| Performance analysis: an error group | **Error Analysis** |
| Performance analysis: the whole card | any of these four sections |
| Anomaly detection | **Anomaly Detection** |
| Compare, Graphs, Trends | **Test Comparisons**, **Custom Graphs**, **Trend Charts** |
| Dynatrace: a host or the whole card | **Dynatrace Hosts** |
| Distributed tracing, Loki, Elasticsearch, AWR report | the section of the same name |

- Each thread is printed once, in the first section of the report that matches and has the setting on.
- A comment on a graph marker is printed with its chart in the Comments section, when the report has one that lists the Graphs card. Otherwise it is printed in **Custom Graphs**, which names the marker, its chart and its time without drawing the chart.
- Comments with no matching section in the report, such as those on Configuration or Dashboards, are printed only if you add a Comments section.
- Comments are visible to everyone who can open the report, including through a share link.

## The Comments section

Add a **Comments** section to a template to print the comments that are not already shown in another section.

- **Which comments**: by default the section lists the comments on every card, except those already printed in [their own section](#comments-in-the-report-sections). A section preview lists them all. To narrow it, pick one or more cards in the section's settings; only threads on those cards are included.
- **How they are laid out**: threads are grouped by card. Each thread shows its first comment and its replies in the order they were written, each with the author and the time in UTC, and **(edited)** where a comment was changed. A thread's [tag](../test-runs/comments.md#tag-a-thread), such as **Root cause**, is printed before its first comment.
- **Graph markers**: a thread started with a [marker](../test-runs/chart-markers.md#pin-a-marker) on the Graphs card is headed by the chart it was placed on, drawn from the series and time range recorded with it, with the marker's number called out at its moment. Series that no longer have data are left out of that chart and counted in a note under it.
- **Configuration items**: a thread on a [configuration item](../test-runs/comments.md#comment-on-a-row) prints the comparison it was written against under its first comment, for example *Compared with run Shop-acc-load-00041: 4 → 8 (changed)*, so it stays readable after the card compares with another run.
- **Diff tabs**: a thread written on the Distributed tracing **Traces Diff** tab or the Pyroscope **Diff** view prints the baseline run, or the two time ranges of the run, it was compared with, and for tracing the **Compare Traces** result, under its first comment.
- **Deleted comments** appear as **Comment deleted** where a thread still has replies, so the replies keep their context. A deleted marker gets no chart.
- **Text stays text**: comment text is shown exactly as written. Formatting characters and HTML in a comment are not interpreted.

A report is a snapshot: comments added after you generate it appear only in a report generated again.

### Investigations in a report

Set the section's **Layout** to **Investigations** to print the run's published [investigations](../test-runs/investigations.md) instead of its threads. A section with no title of its own is headed **Investigations**. Every published investigation of the run is included, oldest publication first, with its title, author and conclusion, and then each step in order: its number, tag, card and row, the comment, and the author's note for that step. A step on a Graphs marker is headed by the marker's chart, and a step on a Configuration row shows the comparison it was written against, as in the **By card** layout. A step whose comment was deleted prints **Comment deleted** with its tag and note. An AI agent's investigation names the person who published it and marks the agent, for example *Anna published · proposed by Claude analysis agent* followed by an **AI** chip, and a step written by an agent carries the **AI** chip next to its author. Drafts are never printed, comments that are in no investigation are left out, and the **Cards** filter does not apply. A run with no published investigation shows "No published investigations for this run." To have both the threads and the investigations in one report, add two Comments sections. Sections saved before this option existed keep the **By card** layout.

## The Loki Logs section

Add a **Loki Logs** section to put what the run's logs said into its report: the findings of the Loki Logs card on the run page, frozen at generation. It needs [Loki panels](../integrations/connect-loki.md) on the run's workload; without them the section says so.

The section always opens with four figures: the **error rate** (error lines as a share of all lines) against the baseline, with **Higher**, **Lower** or **In line** beside it, and the counts of **log lines**, **error lines** and **new patterns**. The baseline is the run's control group, or its previous runs when it has none, and is named at the top of the section.

What follows is set in the section's settings:

| Setting | Default | What it adds |
|---|---|---|
| **Applications** | on | Lines, errors, warnings and error rate per application, against the baseline, worst first. An application missing from every baseline run is marked **New**. |
| **Top log patterns** | on | The most frequent log patterns, each marked **New** when no baseline run had it, with a link to the lines in Grafana Explore. |
| **Only new patterns** | off | Leaves the patterns the baseline already had out of that table. Turn it on for a short "what is new in this release" report. |
| **Latest error lines** | off | The newest sampled lines at the chosen **Levels**, verbatim. Log lines can carry user ids, hostnames or tokens: check them before you share or publish the report. |
| **Loki panel totals** | off | The top series of each Loki panel over the whole run. |
| **Levels** | Errors and warnings | Which levels the pattern and line tables list. |
| **Rows per table** | 10 | Up to 50. |
| **Applications** filter | all | Narrows every figure and table to the applications you pick (values of the connection's application label). Add one section per application to report them separately. |

**Suggested setups**

- *Release report*: the defaults. One look tells a reader whether the logs got worse and which application and pattern to blame.
- *Regression hunt*: **Only new patterns** on, **Levels** set to **Errors**, **Latest error lines** on.
- *Per-team report*: one section per application, each with the **Applications** filter set and **Applications** off.

The section reads the pattern and line snapshot taken when the run was analysed, never Loki itself, so it does not depend on how long Loki keeps the logs. It is published to Confluence as tables, with **New**, **Higher** and level badges as status lozenges and the Explore links kept.

**Related**

- [Connect Loki](../integrations/connect-loki.md)
- [Comment on a test run](../test-runs/comments.md)
- [Generate a report](../test-runs/generate-report.md)
- [Create a system under test](create-system-under-test.md)
