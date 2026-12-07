# Connect Pyroscope

Connect Pyroscope so a test run shows flame graphs of your services for the run's time window, on the [Pyroscope card](../test-runs/pyroscope-card.md). There are two steps: connect Pyroscope for the organization, then tell each system which applications to profile.

**Before you start**
- Select your active organization in the sidebar.
- Know whether your Pyroscope runs **standalone** or as the **Grafana Pyroscope app**, and its URL.
- Perfana sends no credentials to Pyroscope. It must be reachable without a login, from the browser and from the Perfana API.

## Connect Pyroscope

1. Open **Integrations**, select **Add Integration**, choose **Pyroscope** and select **Connect**.
2. Fill in:
    - **Label**: a name for this connection.
    - **Pyroscope URL**: the address users open in the browser. For the Grafana app, the Grafana address.
    - **Backend API URL (Optional)**: the address the Perfana API uses for the flame-graph comparison, when it differs from the Pyroscope URL.
    - **Standalone Mode**: on for a standalone Pyroscope, off for the Grafana Pyroscope app.
    - **Use proxy**: send Perfana's requests through the [proxy](../operate/proxy-settings.md).
3. Select **Test Connection**, then **Add Instance**.

To change it later, use **Settings** on the Pyroscope card of the Integrations page. **Test Connection** is only available while adding.

## Set up profiling for a system

1. Open the system's configuration (**Systems Under Test** > **Edit Config**) and the **Pyroscope** tab.
2. Choose the **Pyroscope Instance**.
3. For each thing to profile, add a combination with **Add Combination**: an **Application Name** as Pyroscope knows it, and a **Profiler Type**, for example `process_cpu/cpu` for CPU or `memory/alloc_in_new_tlab_bytes` for memory allocation.
4. Select **Save Configuration**.

Every run of the system now has a Pyroscope card with a tab per combination. To switch it off, choose **None (Disable Pyroscope)**.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| No Pyroscope card on a run | The system has no Pyroscope instance. Set one on its **Pyroscope** tab. |
| Test Connection fails with the Grafana app | Check the Pyroscope app is installed and enabled in that Grafana, and **Standalone Mode** is off. |
| The flame-graph comparison fails | The Perfana API cannot reach the Backend API URL, or Pyroscope requires a login. |

**Related**
- [The Pyroscope card](../test-runs/pyroscope-card.md)
- [Investigate root cause](../test-runs/root-cause-analysis.md)
