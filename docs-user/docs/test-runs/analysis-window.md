# Set the analysis window

Leave the ramp-up and ramp-down of a load test out of its results. Every statistic, SLO check, Apdex score and anomaly detection verdict uses only the **analysis window**: the run minus a start offset (ramp-up) and an end offset (ramp-down).

```
|<- start offset ->|<------------ analysis window ------------>|<- end offset ->|
run start                                                                  run end
```

Without offsets, the minutes in which users log in and load builds up drag the averages down, and anomaly detection compares runs whose warm-up happened to differ.

## Set it when the run starts

The offsets travel with each test run, so set them where you start your tests:

- **perfana-cli**: `analysisStartOffset` under `test` in `perfana.yaml`, or the `--analysisStartOffset` and `--analysisEndOffset` flags of `perfana-cli run start`. Values are ISO-8601 durations such as `PT5M`. perfana-cli uses `PT5M` as the start offset unless you set one.
- **The API**: `analysisStartOffset` and `analysisEndOffset` on `POST /api/test`, in whole seconds, at most 86400 (one day). See the [API reference](../api.md#post-apitest-create-keep-alive-complete-or-abort-a-run).
- **JMeter upload**: the upload dialog's **Analysis start offset (seconds)** field. An upload has no end offset.

Use the same offsets for every run of a workload. Anomaly detection compares a run with earlier runs of the same workload, and that comparison is only fair when they cover the same part of the test.

## Change it after a run

1. Open the run. In the **Test Run Info** card, expand **Timing Information**.
    **Analysis Window** shows the window in use and how long it is (*effective*).
2. Click **Change analysis time range**.
    A chart of throughput, response time and errors opens, with the excluded parts shaded.
3. Drag the two handles of the slider to where the steady load starts and ends. The readouts show the **Start offset**, the **End offset** and what remains (**Effective**).
4. Decide which runs change:
    - Leave **Apply to all test runs of this workload** unticked to change only this run. Its baseline runs keep their own window, so anomaly detection then compares two different windows.
    - Tick it to give every run of this system, environment and workload the same offsets. The dialog shows how many runs will change, and lists any it leaves alone: runs still going, runs shorter than the new offsets, runs of another team, and runs past data retention.
5. Click **Save & Re-analyse**. When applying to all runs, click again to confirm (**Confirm — change N runs**).

The button appears only on a completed run whose raw data is still there. While a run is going, the button is not shown.

**Result**
Perfana re-analyses the affected runs with the new window: it recalculates their statistics, Performance Analysis figures, SLO checks and anomaly detection verdicts. It does not collect data again. A message confirms that re-analysis was queued.

!!! note "At most 100 runs at once"
    Applying to all runs of a workload is refused when it would change more than 100 runs. The dialog says so before you save. Narrow it down by changing runs in smaller groups.

## When the offsets do not fit

If the start and end offsets together are as long as the run or longer, nothing would be left to analyse. Perfana then analyses the **whole run** rather than nothing. The dialog does not let you choose such offsets.

## See the window on the run

- The **Performance Analysis** card has an **Analysis timerange** switch, on by default. Turn it off to include ramp-up and ramp-down in the card's figures, Top 10 lists and Error Analysis. It changes only what the card shows, not the stored results.
- The Graphs card has an **analysis range only** option that draws only the window.
- If every data point falls inside the ramp-up, the Performance Analysis card says *No data within the configured analysis timerange*, and the run reports a **Data Issues** reason. Reduce the start offset.

**Related**

- [How a test run is analysed](how-a-run-is-analysed.md)
- [Re-evaluate or re-fetch a test run](reevaluate-and-refetch.md)
- [Performance Analysis card](performance-analysis.md)
- [Configure anomaly detection](../configuration/adapt-settings.md)
