# Upload an Oracle AWR report

An Oracle AWR (Automatic Workload Repository) report shows what an Oracle database did during a time window. Attach the AWR report for your test's window to the test run, and Perfana analyses it and compares it with reports of other runs.

The **AWR Reports** card is always on a test run's **Root Cause Analysis** tab. No integration is needed.

**Before you start**
- Have your DBA create an AWR report in **HTML** for the test's time window, for example with `awrrpt.sql`. Make the snapshot window match the test.

## Upload a report

1. Open the run's **Root Cause Analysis** tab and expand **AWR Reports**.
2. Drag the file onto **Drag & drop your AWR report here**, or click **browse files**. HTML files (`.html`, `.htm`) up to 50 MB are accepted.

    Or select **Upload from URL** and enter the report's address. Perfana fetches it.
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

Select the delete icon (**Delete AWR Report**) and confirm. Its analysis is deleted too.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| *Parsing failed* | The file is not an Oracle AWR report in HTML, for example a text report. Create it in HTML and upload it again. |
| No baseline to compare with | No other run has an analysed AWR report. Upload one to an earlier run first. |

**Related**
- [Investigate root cause](root-cause-analysis.md)
