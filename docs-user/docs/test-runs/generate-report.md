# Generate and share a report

This lets you turn a test run into a shareable HTML report and send it to people who do not log in to Perfana — stakeholders, developers, managers. Use it to communicate results after a run.

**Before you start**

- A test run to report on. Open it at `/test-runs/[id]` and go to the **Reporting** tab.

**Steps**

1. On the **Reporting** tab, find the **Report** card and click **Generate Report**.
    The generate-report dialog opens.
    ![The Reporting tab with the Reports card and a Generate Report action](../assets/run-reporting.png)
    *Figure: the Reporting tab - generate a report from the Reports card.*

2. **Confirm the report options** in the dialog and generate it.
    **Report language** picks English or Dutch (Nederlands) for this report; leave it on
    **Organization default** to use the language set on the organization (see
    [Manage organizations](../administration/organizations.md)).
    Perfana builds the report and opens it as an HTML report in a modal.

3. **Share the report.** A new report is private: turn sharing on from the share menu on the
    Reports card. Its link points to `/reports/share/[shareId]`, and anyone with the link can open
    the report without signing in to Perfana until you turn sharing off again.
    To keep reports in Confluence instead, choose **Publish to Confluence** from the same menu; see
    [Connect Confluence](../integrations/connect-confluence.md).

**Result**
You have an HTML report for the run and a link you can send to others.

**What the recipient sees**

- The report opens at `/reports/share/[shareId]` with no login required.
- They can **Refresh** to pull the latest data, **Print** the report, and expand sections.
- Charts answer the pointer: hovering a chart shows the time and every series' value at that point, and hovering a row in the table below a chart fades the other lines so one series is easy to follow. A printed report and a PDF have neither, since paper has no pointer.
- Share links can **expire** — if a recipient reports a dead link, generate and share a fresh one.

**Report language**

The language covers everything Perfana writes in the report: section headings, table headers,
labels, verdicts and dates. What you or your systems wrote stays as it is: section titles and text
you typed in a template, metric, transaction and dashboard names, and comments. Numbers keep the
English format (`1,234.5`). A pipeline calling `POST /api/reports/generate` or
`/api/reports/generate/ad-hoc` can pass `"language": "nl"` or `"en"`; without it the organization's
default applies. Regenerating or retrying a report keeps the language it was generated in.

**Troubleshooting**

- *Recipient gets "link expired" or "not found"* — the share link has expired, or sharing is off for that report. Turn sharing on from the Reports card, or generate the report again and send the new link.

**Related**

- [Customize report content](../configuration/reporting-templates.md), including the [Comments section](../configuration/reporting-templates.md#the-comments-section)
- [Compare test runs](compare-runs.md)
- [Investigate root cause](root-cause-analysis.md)
