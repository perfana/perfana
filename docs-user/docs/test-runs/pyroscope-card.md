# The Pyroscope card

The **Pyroscope Profiling** card on a test run's **Root Cause Analysis** tab shows flame graphs from Pyroscope for the run's time window: which code paths used the CPU or allocated memory. It can also compare two runs, or two parts of one run, to show which functions got more expensive.

**Before you start**
- [Connect Pyroscope](../integrations/connect-pyroscope.md), and set up profiling for the system (see that page).

The card appears when the system has a Pyroscope instance. There is a tab for each application and profiler combination set up on the system.

## Single View

**Single View** shows the flame graph of the whole run. **Open in Pyroscope** opens it in Pyroscope.

## Diff View

**Diff View** compares two flame graphs.

1. Choose what to compare with:
    - **Another test run**: pick a **Baseline Test Run**. The card picks a completed run of the workload to start with.
    - **Two time ranges in this run**: drag the **Baseline range** and **Compare range** sliders. Each slider shows its offset from the start of the run and the clock time. They start at the first and last third of the run.
2. Read the comparison flame graph.
3. Expand **Flamegraph Analysis** for numbers:
    - **Baseline Total**, **Current Total**, **Delta** and **% Change**;
    - **Top Increases** and **Top Decreases**, the functions that changed most.

    Narrow it with **Symbol Filter**, for example `com.example.` for your own code.

The analysis uses the Pyroscope connection's **Backend API URL**, or its Pyroscope URL. It cannot reach a Pyroscope that requires a login.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| The card is missing | The system has no Pyroscope instance. Choose one on the system's **Pyroscope** tab. |
| *No Pyroscope configuration found for this test run* | Add an application and profiler combination on the system's **Pyroscope** tab. |
| The flame graph is empty | The application name or profiler type does not match what Pyroscope receives, or the run is older than Pyroscope keeps data. |

**Related**
- [Investigate root cause](root-cause-analysis.md)
- [Connect Pyroscope](../integrations/connect-pyroscope.md)
