# Find and filter test runs

Browse all your test runs, narrow the list to the ones you care about, share that view, and act on several runs at once.

**Before you start**

- You need to be signed in with an active organization. See [Navigate Perfana](../getting-started/navigating.md).

**Steps**

1. In the sidebar, open **Test Runs**.
    You see a paginated table of runs, with running and completed runs listed.
    ![The Test Runs list with the filter bar and the runs table](../assets/test-runs-list.png)
    *Figure: the Test Runs list - filter by System, Environment, and Workload.*
2. Narrow the list with the **System**, **Environment**, and **Workload** filters at the top.
    Each filter lists its values A–Z, ignoring upper and lower case. Start typing to narrow the list, then pick a value. An empty filter shows all. The table updates to show only matching runs.
3. To clear one filter, click the clear (**×**) button in its field. To clear all filters, click **Clear All**.
    The table returns to showing every run.
4. To share exactly what you're looking at, click the **Share** icon.
    A link to the current filtered view is copied to your clipboard, ready to paste to a teammate.
5. To act on several runs at once, select the checkboxes on the rows you want.
    A batch toolbar appears with actions for the selected runs.

**Batch actions**

The toolbar shows how many runs are selected, and its actions are icons; hover one for its name.

- **Re-evaluate** — checks the SLOs and anomaly detection again against the data already stored. It does not collect data or recalculate statistics.
- **Fetch missing data and re-evaluate** — opens the **Re-fetch Missing Data** dialog for the selected runs: fill gaps in the sources you tick, or switch on **Force re-fetch all data** to collect everything again. See [Re-evaluate or re-fetch a test run](reevaluate-and-refetch.md).
- **Mark as changepoint** / **Remove changepoint** — only when exactly one run is selected. Marks the run as a permanent performance shift that resets the anomaly detection baseline, or removes that mark. The affected runs are re-evaluated.
- **Delete** — permanently removes the selected runs. You're asked to confirm first. Deletion runs in the background, and a run disappears from the list once it is queued. If a deletion fails, the run comes back with a **Deletion failed** status; select it and delete it again to retry. Only an organization admin can delete test runs, and you must be one for every selected run; otherwise the button is greyed out and nothing is deleted.
- **Clear selection**.

At most 100 runs are processed per action.

**Result**
You've found the runs you need, optionally shared the view, and run any batch action across your selection.

**Troubleshooting**

- *The list is empty* — check that the correct organization is active and that your filters aren't too narrow. Click **Clear All** to start fresh.
- *A run shows a gray dash as its result* — nothing judged it. The run has no SLOs, and anomaly detection is in Baseline mode, is set not to fail runs, or has no earlier run to compare with. [Add an SLO](../configuration/define-slos.md) or switch the workload to [Regression mode](../configuration/adapt-settings.md#set-the-anomaly-detection-mode).
- *A completed run shows an orange exclamation mark* — its data is invalid, or its analysis failed or has not finished. Hover it for the reason.
- *A run shows progress but no results yet* — collection or analysis is still running. The live progress banner at the top of the page shows active jobs.

**Related**

- [Read a test run](read-a-run.md)
- [Understand anomaly detection verdicts](understand-adapt.md)
