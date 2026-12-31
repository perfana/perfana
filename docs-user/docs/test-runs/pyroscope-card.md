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
    - **Baseline**, **Current**, **Change** and **% Change**: what the whole application used per second, such as CPU time or allocated memory;
    - **Top Increases** and **Top Decreases**: the functions whose share of the profile changed most, with the share and the use per second on both sides, and the code that called them. Point at **Called from** to see the path to the function.

    Narrow it with **Symbol Filter**, for example `com.example.` for your own code. It matches the function and its callers.

A function is listed when it has at least 1% of either profile, its share changed by half a percentage point or more, and it also uses at least 10% more or less per second. So a longer run does not look worse because it is longer, and a function is not a decrease only because another one grew. When the totals changed but no function is listed, the whole application used more or less.

The analysis is done by the Perfana server. It uses the Pyroscope connection's **Backend API URL**, or its Pyroscope URL, and the connection's username and password if it has them.

The flame graphs themselves, and **Open in Pyroscope**, load in your browser straight from Pyroscope. If Pyroscope requires a login, you need your own login to it; the connection's password is never sent to the browser.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| The card is missing | The system has no Pyroscope instance. Choose one on the system's **Pyroscope** tab. |
| *No Pyroscope configuration found for this test run* | Add an application and profiler combination on the system's **Pyroscope** tab. |
| The flame graph asks for a login, or stays blank | Pyroscope requires a login. Log in to Pyroscope in the same browser. |
| **Flamegraph Analysis** fails with a refused login | Set or correct the username and password on the Pyroscope connection. |
| The flame graph is empty | The application name or profiler type does not match what Pyroscope receives, or the run is older than Pyroscope keeps data. |

**Related**

- [Investigate root cause](root-cause-analysis.md)
- [Connect Pyroscope](../integrations/connect-pyroscope.md)
