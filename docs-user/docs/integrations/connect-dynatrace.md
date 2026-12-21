# Connect Dynatrace

Connect a Dynatrace environment so Perfana can collect host and service metrics during each test run, show Dynatrace problems and services on the run's **Root Cause Analysis** tab, and link straight into Dynatrace for the run's time range.

Connecting is the first half. The second half is telling Perfana, per system, which Dynatrace hosts and metrics belong to it: see [Map Dynatrace hosts and queries](../configuration/dynatrace-mapping.md).

**Before you start**

- Be an **organization admin** of the organization selected in the sidebar.
- Know whether your Dynatrace is **SaaS** or **Managed**, and its address.
- Have an **API token** that can read entities, metrics and problems (`entities.read`, `metrics.read`, `problems.read`), and request attributes if you use them (`ReadConfig`). On **SaaS**, a **platform token** for the Grail platform API if you will use DQL queries.
- If your browser reaches Dynatrace at a different address than Perfana's servers do (a reverse proxy, or split DNS), have that browser-facing address too.

## Steps

1. In the sidebar, open **Integrations** and select **Add Integration**.
2. Select the **Dynatrace** card. **Configure Dynatrace** opens.
3. Fill in:
    - **Label**: a name for this connection, for example *Production Dynatrace*.
    - **Server URL**: the address Perfana's servers call, for example `https://abc12345.live.dynatrace.com`. It cannot be changed later.
    - **Client URL (Optional)**: the address your browser opens Dynatrace at, only if it differs from the Server URL. On Managed, include the environment path (`…/e/<env-id>`). Links out of Perfana use it; leave it empty and they use the Server URL.
    - **API Token**.
    - **Platform API Token (Optional)**: shown for SaaS. Needed only for **DQL** queries, which Dynatrace answers from Grail. Metric-selector queries (`builtin:...`), including the eight host metrics Perfana adds when you map a host, run on the API token alone. Without a platform token Perfana skips this connection's DQL queries on every run and still collects the rest; the worker log says how many it skipped.
    - **Deployment Type**: **SaaS (Cloud)** or **Managed (On-Premise)**.
    - **Use proxy**: switch on to call Dynatrace through the organization's [proxy](../operate/proxy-settings.md).
4. Select **Test Connection**. On success Perfana shows how many entities it can see, and the **Request Attributes (Optional)** section appears.
5. Optional: under **Request Attributes**, choose the **Test Run ID Attribute** and **Request Name Attribute** your load test sends in its requests. They let the run's Dynatrace views filter to the test's own requests.
6. Select **Configure**.

The connection appears as a card on the Integrations page, with **Configure** and **Delete**.

!!! note "Test Connection uses the proxy"
    With **Use proxy** on, the test goes through the organization's proxy, the same way collection does, so a pass means the real path works. Saving does not depend on it.

## Change the connection later

Select **Configure** on the Dynatrace card. You can change everything except the Server URL. Leave **API Token** empty to keep the current one. The edit dialog has no **Test Connection** button. If the Server URL changes, add a new connection and delete the old one.

## Troubleshooting

| Symptom | What to do |
|---|---|
| *Invalid API token* | The token is wrong or expired. |
| *API token lacks required permissions* | Add the missing scope to the token: see *Before you start*. |
| *Dynatrace API endpoint not found* | Check the Server URL: SaaS looks like `https://<tenant>.live.dynatrace.com`, Managed like `https://<host>/e/<env-id>`. |
| DQL queries collect nothing on SaaS, while host metrics do | Add the **Platform API Token**. |
| Links to Dynatrace open an address your browser cannot reach | Set the **Client URL**. |
| *You do not have permission to create a Dynatrace configuration in this organization* | You are not an organization admin of the organization selected in the sidebar. |

**Related**

- [Map Dynatrace hosts and queries](../configuration/dynatrace-mapping.md)
- [Investigate root cause](../test-runs/root-cause-analysis.md)
- [Proxy settings](../operate/proxy-settings.md)
