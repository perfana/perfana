# Upload an Oracle AWR report

An Oracle AWR (Automatic Workload Repository) report shows what an Oracle database did during a time window. Attach the AWR report for your test's window to the test run, and Perfana analyses it and compares it with reports of other runs.

The **AWR Reports** card is always on a test run's **Root Cause Analysis** tab. No integration is needed.

**Before you start**

- Have your DBA create an AWR report in **HTML** for the test's time window, for example with `awrrpt.sql` and report type `html`. Make the snapshot window match the test. Text reports can't be analysed and are refused.

## Upload a report

1. Open the run's **Root Cause Analysis** tab and expand **AWR Reports**.
2. Drag the file onto **Drag & drop your AWR report here**, or click **browse files**. HTML files (`.html`, `.htm`) up to 50 MB are accepted. A text report (`.txt`, or a file with no HTML in it) is refused with *AWR reports must be HTML; generate the report with report type html*.

    Or select **Upload from URL** and enter the report's address. Perfana fetches it when it analyses the report. A URL ending in `.txt` is refused straight away; if the address returns a text report, the report shows **Parsing failed** with the same message.

3. Wait for the report to be analysed. The card updates on its own.

To add another report to the run, select **+** (**Upload AWR Report**). Choose between a run's reports in **Select Report**.

Anyone who can see the run can upload, compare and delete its reports. The report is stored in Perfana's database.

## Read the analysis

The collapsed card counts the reports and the findings: **critical**, **warnings** and **info**. Expanded, a report has these tabs:

- **Insights**: findings Perfana drew from the report.
- **Top SQL**: the statements that used the most time.
- **Wait Events**: what sessions waited on.
- **Segments**: the busiest tables and indexes.
- **Compare**: comparison with another run's report.

## Compare with another run

1. On the **Compare** tab, choose a report in **Select baseline test run**. The list offers up to 20 analysed reports of other runs, those of the same database first.
2. Select **Compare**.

The result says **Performance Regressed**, **Performance Improved** or **Performance Stable**, and counts **SQL Regressions**, **SQL Improvements**, **Wait Increases** and **New SQL**. The **Summary**, **SQL Changes**, **Wait Events**, **Load Profile** and **Insights** tabs give the details.

## Delete a report

Select the delete icon (**Delete AWR Report**) and confirm. Its analysis is deleted too. A message confirms the delete, or says why it failed.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| *Parsing failed* | The card shows the reason under it. Select **Retry Parsing** to analyse the stored report again, for example after a Perfana upgrade or when a URL was briefly unreachable. If the reason is *AWR reports must be HTML*, the report is a text report: create it in HTML and upload it again. If Perfana did not keep the report's content, Retry says so; upload the report again. |
| No baseline to compare with | No other run has an analysed AWR report. Upload one to an earlier run first. |

**Related**

- [Investigate root cause](root-cause-analysis.md)
