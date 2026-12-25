# Connect Pyroscope

Connect Pyroscope so a test run shows flame graphs of your services for the run's time window, on the [Pyroscope card](../test-runs/pyroscope-card.md). There are two steps: connect Pyroscope for the organization, then tell each system which applications to profile.

**Before you start**

- Select your active organization in the sidebar.
- Know whether your Pyroscope runs **standalone** or as the **Grafana Pyroscope app**, and its URL.
- If Pyroscope requires a login, have a username and password for Perfana to use. For Grafana Cloud Pyroscope, that is the stack's user id and an access policy token with profiles read access.

## Connect Pyroscope

1. Open **Integrations**, select **Add Integration**, choose **Pyroscope** and select **Connect**.
2. Fill in:
    - **Label**: a name for this connection.
    - **Pyroscope URL**: the address users open in the browser. For the Grafana app, the Grafana address.
    - **Backend API URL (Optional)**: the address the Perfana server calls for the flame-graph analysis, when it differs from the Pyroscope URL, for example an internal address. Leave it empty to use the Pyroscope URL.
    - **Username** and **Password (Optional)**: a basic-auth login the Perfana server sends to Pyroscope. The password is stored encrypted and never shown again; leave it blank on an edit to keep it.
    - **Standalone Mode**: on for a standalone Pyroscope, off for the Grafana Pyroscope app.
    - **Use proxy**: send Perfana's requests through the [proxy](../operate/proxy-settings.md).
3. Select **Test Connection**, then **Add Instance**. Test Connection asks Pyroscope for a profile from the Perfana server, with the login, and says whether it got an answer.

To change it later, use **Settings** on the Pyroscope card of the Integrations page. Test Connection works there too, with the stored password. If you change the URL, enter the password again: Perfana does not send a stored password to a new address. To stop sending a login, clear the username.

The login is only for the Perfana server. The flame graphs on the card load in each user's browser, so users of a Pyroscope that requires a login need their own login to it.

## Set up profiling for a system

1. Open the system's configuration (**Systems Under Test** > **Configuration**) and the **Pyroscope** tab.
2. Choose the **Pyroscope Instance**.
3. For each thing to profile, add a combination with **Add Combination**: an **Application Name** as Pyroscope knows it, and a **Profiler Type**, for example `process_cpu/cpu` for CPU or `memory/alloc_in_new_tlab_bytes` for memory allocation.
4. Select **Save Configuration**.

Every run of the system now has a Pyroscope card with a tab per combination. To switch it off, choose **None (Disable Pyroscope)**.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| No Pyroscope card on a run | The system has no Pyroscope instance. Set one on its **Pyroscope** tab. |
| Test Connection fails with the Grafana app | Check the Pyroscope app is installed and enabled in that Grafana, and **Standalone Mode** is off. |
| Test Connection says Pyroscope requires a login, or refused it | Enter or correct the **Username** and **Password**. |
| Test Connection says there is no Pyroscope API | The URL points at something else. Set **Backend API URL** to Pyroscope's own address. |
| *Changing the Pyroscope URL needs the password entered again* | Enter the password with the new URL. |
| The flame-graph analysis fails | The Perfana server cannot reach the Backend API URL, or the login is wrong. |

**Related**

- [The Pyroscope card](../test-runs/pyroscope-card.md)
- [Investigate root cause](../test-runs/root-cause-analysis.md)
