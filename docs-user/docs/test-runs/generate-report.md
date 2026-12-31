# Generate and share a report

A report turns a test run into a self-contained HTML document you can send to people who do not
log in to Perfana: stakeholders, developers, managers. You compose it from sections (SLO results,
Apdex, response times, anomalies, comparisons, graphs, comments and more), start from a saved
template or from scratch, and share it as a link, a PDF, an HTML file or a Confluence page.

**Before you start**

- A test run to report on. Open it from **Test Runs** and go to its **Reporting** tab.
- To start from a template, the run's system needs one for the run's environment and workload; see
  [Manage reporting templates](../configuration/reporting-templates.md). You can also build a
  report from scratch and save it as a template on the way.

## Generate a report

1. **Expand the Reports card.** On the **Reporting** tab, click the **Reports** card. Collapsed, it
    shows how many reports the run has and how many are ready, generating or failed; expanded, it
    lists them under **Generated Reports**.
    ![The Reporting tab with the Reports card](../assets/run-reporting.png)
    *Figure: the Reporting tab. Click the Reports card to expand it.*

2. **Click the + button** (tooltip **Generate New Report**) at the top right of the expanded card.
    The **Generate Report** dialog opens on **Choose a Starting Point**.
    The gear button beside it, **Manage Reporting Templates**, opens the system's
    [Reporting Templates](../configuration/reporting-templates.md) tab instead.

3. **Choose a starting point.**
    - **Start from Scratch** opens an empty report. An empty report offers two starter layouts:
      **Executive summary** (header, SLO summary, Apdex, anomaly detection) and **Full analysis**
      (adds response times, error analysis, top 10 lists and trend charts). Both can be edited
      freely afterwards.
    - **Available Templates** lists the templates saved for this run's system, environment and
      workload, with the number of sections each holds. The default template is starred and
      marked **Default**. Picking one loads its sections; you are editing a copy, shown as
      **Copy of "&lt;template&gt;"** in the dialog title, so the template is not changed unless you
      choose to save it (see step 7). **Back to Template** returns to this screen.

4. **Arrange the sections.** The list on the left shows the sections in the report, in order.
    Use **Add section** to pick a section type from a searchable menu; the new section goes at
    the end of the list and opens straight away. To place it elsewhere, drag the type from the
    menu into the list and drop it where you want it. Click a row to open only that section's
    configuration on the right. Drag a row by its grip to reorder it, and use the bin icon to
    remove it. A report holds at most 20 sections. See [Section types](#section-types) below.

5. **Configure each section.** Every section has an optional **Section Title** (blank uses the
    default heading) and most have a **Text** field for the words that go with it, with a
    formatting toolbar and a live preview. **Preview Section** renders that one section against
    this run, so you can check it before generating the whole report.

6. **Set the report options** at the top of the dialog:
    - **Report language** picks English or Dutch (Nederlands) for this report. **Organization
      default** uses the language set on the organization (see
      [Manage organizations](../administration/organizations.md)). See
      [Report language](#report-language).
    - **Save as template** also saves this layout as a new template for the run's system,
      environment and workload; give it a **Template Name** that is not already in use.
    - **Baseline Test Run** appears when the report has one or more **Test Comparisons**
      sections. Picking a run here applies it to every such section; a section can still pick
      its own. Besides a specific run you can choose
      **Previous run**, **Previous SLO-passing run** or **Control group**, which are resolved each
      time a report is generated. **Generate Report** stays disabled until every comparison
      section has a baseline.

7. **Click Generate Report.** If you started from a template and changed its sections, Perfana
    asks whether to save those changes to the template too: **Save and generate** updates the
    template for every future report that starts from it, **Generate without saving** leaves it
    alone. The report is generated either way.

**Result**
A progress panel shows while the report is built. When it is done you see **Report ready**, the
report opens in the report viewer, and it appears in the Reports card with status **HTML Ready** (**PDF Ready** once a PDF has been made).
If it fails, you see **Report generation failed** and the row shows the failed status.

!!! note "When Generate is unavailable"
    If the run's raw data has been removed by [data retention](../administration/data-retention.md),
    the + button is disabled and its tooltip says why: a report needs that data to be built.

## View, download and delete a report

Each row in the Reports card has three actions: **View Report** (eye), **Share Report** (share
menu, see below) and **Delete Report** (bin). View and share are available once the report is
completed.

The report viewer has these buttons in its title bar:

| Button | What it does |
|---|---|
| **Refresh** | Reloads the report. |
| **Download as HTML** | Saves the report as one HTML file you can attach to an email or ticket. |
| **Generate and Download PDF** | Renders the report as a PDF and downloads it. |
| **Copy Share URL** | Copies the public link. Disabled while sharing is off. |
| **Open in new tab** | Opens the report on its own page. |
| **Edit report** | Opens the report in the builder, with its sections as they were when it was generated. See [Edit a report and its versions](#edit-a-report-and-its-versions). |
| **Report versions** | Opens the list of the report's versions and the changes between them. |

A report is a snapshot of the run when it was generated. Re-evaluating the run, adding comments or
changing SLOs afterwards does not change it: generate a new report to include them.

## Edit a report and its versions

Editing a report and generating it again does not create a second report. It creates a new
**version** of the same report, so the Reports card shows one row per report, with its newest
version on top and the earlier ones tucked under it.

- **Edit a report.** Open it in the viewer and click **Edit report**, or click the edit icon on a
  section to open the builder on that section. Change what you need and click **Generate Report**;
  the result is the next version. The builder's **Back to viewer** button, shown for a report you
  opened from the viewer, leaves the builder for that report. If you changed its sections, the button
  first generates them as the report's next version and opens that version in the viewer when it is
  ready; if you changed nothing, it just returns you to the current report. If you also changed the
  template the report was made from, Perfana asks whether to save those template changes too.
- **Edit one section from the viewer.** Each section of the report shows a small edit icon. Click it
  to open the builder on that section. Reports generated before this feature have no section icons;
  generate the report again to get them.
- **Show the earlier versions.** A report with earlier versions shows a **v2**, **v3** and so on
  chip on its row, and an expand arrow that shows the earlier versions. The card's count and its
  **versions** badge count reports, not versions.
- **Compare versions.** Click **Report versions** in the viewer, or the history icon on a row, to open
  **Versions of &lt;report&gt;**. It lists each version with its number, when it was generated and who
  generated it. Click **Changes from v&lt;n&gt;** on a version to see what changed since the version
  before it. The changes are shown as added and removed lines, with a few lines of context, for the
  sections and their settings.

Changes can be shown only between versions generated with this feature. A report made before it has
no recorded settings, so **Changes from v1** on the version generated after it shows an error instead
of a list of changes.

Deleting a report removes it and its share link. Deleting a template does not delete the reports
made from it.

## Share a report

A new report is private: only people who can open the run in Perfana can read it. To share it,
click the share button on its row in the Reports card:

- **Create share link** turns on a public link and copies it. Anyone with the link can read the
  report without signing in. The share button turns blue while sharing is on.
- **Copy share link** copies the link again.
- **Stop sharing** turns the link off; it then answers "not found". Turning sharing back on restores
  the same link.
- **Publish to Confluence** creates a page with the report, charts included, in your Confluence
  space; afterwards the menu offers **Publish to Confluence again** and **Open Confluence page**.
  See [Connect Confluence](../integrations/connect-confluence.md).

Changing sharing needs edit rights on the run; a viewer can read reports but not share them.

**What the recipient sees**

- The report opens at `/reports/share/<id>` with no login required.
- They can **Refresh** it, **Print** it, and expand and collapse its sections.
- Charts answer the pointer: hovering a chart shows the time and every series' value at that
  point, and hovering a row in the legend below a chart fades the other lines so one series is easy
  to follow. Hovering a bar shows its series, time and value (for a run mean, its mean and point
  count) and highlights that series' row in the legend. A printed report and a PDF have none of this.
- A link created through the API can carry an expiry date. After it, the recipient sees
  **Share Link Expired**. Links created from the Reports card do not expire.

## Section types

| Section | What it shows |
|---|---|
| **Header** | The report's cover title and a summary of the run (result, SLOs, anomaly detection). Its text can use run values such as the run id. |
| **Section Index** | A clickable table of contents linking to the report's other sections. |
| **Text Block** | Your own text, with headings, bold, italic, links and lists. |
| **SLO Summary** | The run's SLO results and compliance. |
| **Apdex Scores** | Apdex per transaction and scenario, with P95, P99, throughput and virtual users. |
| **Response Times** | Transaction response times and percentiles, with a chart over time. |
| **Anomaly Detection** | Anomaly detection's findings against the control group of previous runs. |
| **Error Analysis** | Failed requests by response code, transaction and time. |
| **Top 10 Lists** | Slowest, highest throughput, highest impact and highest error rate, for transactions, requests or URLs. |
| **Test Comparisons** | This run side by side with a baseline run or the control group, optionally with a graph per changed row. |
| **Custom Graphs** | Metric graphs you pick by dashboard, panel and series, or from a saved graph preset. Add a saved compare preset to draw its series for this run over the same series in the run it was compared against, the baseline dashed. Presets are drawn with the chart type saved with them: line, step, area, bars, points or run mean. A run mean draws one bar per series, its mean over the whole test, all side by side. Unlike the Graphs card, it does not group the bars by transaction. |
| **Trend Charts** | How metrics developed over a series of runs. |
| **Dynatrace Hosts** | Per-host CPU, memory, disk and network averages from Dynatrace. |
| **AWR Analysis** | An uploaded Oracle AWR report; see [Upload an Oracle AWR report](awr-reports.md). |
| **Comments** | The run's comment threads that are not already shown in another section, or its published investigations. See [Comments in the report sections](../configuration/reporting-templates.md#comments-in-the-report-sections). |
| **Loki Logs** / **Elasticsearch Logs** | Log error rate against the baseline, applications and top log patterns. |

Settings specific to a section type are described in
[Manage reporting templates](../configuration/reporting-templates.md).

## Report language

The language covers everything Perfana writes in the report: section headings, table headers,
labels, verdicts and dates. What you or your systems wrote stays as it is: section titles and text
you typed, metric, transaction and dashboard names, and comments. Numbers keep the English format
(`1,234.5`). A pipeline calling `POST /api/reports/generate` or `/api/reports/generate/ad-hoc` can
pass `"language": "nl"` or `"en"`; without it the organization's default applies. Regenerating a
report keeps the language it was generated in.

## Generate reports from a pipeline

A CI job can generate a report from a template after every run and download it as HTML or PDF with
an API key, without a share link. See [CI recipes](../automation/ci-recipes.md#generate-and-publish-a-report) and the
[API](../api.md).

**Troubleshooting**

- *The + button is disabled* — hover it for the reason; usually the run's raw data was removed by
  data retention.
- *Generate Report stays disabled* — a comparison section has no baseline. Pick one under
  **Baseline Test Run**, or in that section.
- *No templates are listed* — templates belong to a system, environment and workload. Create one on
  the system's Reporting Templates tab, or turn on **Save as template** when you generate.
- *A section is empty in the report* — open that section in the dialog and use **Preview Section**;
  most empty sections say why (no SLOs, no baseline, no data for the selected series).
- *Recipient gets "not found"* — sharing is off for that report, or the report was deleted. Turn
  sharing on from the share menu and send the link again.
- *Recipient gets "Share Link Expired"* — the link was created through the API with an expiry date.
  Stop sharing and create the link again from the Reports card.

**Related**

- [Manage reporting templates](../configuration/reporting-templates.md)
- [Compare test runs](compare-runs.md)
- [Comment on a test run](comments.md)
- [Connect Confluence](../integrations/connect-confluence.md)
