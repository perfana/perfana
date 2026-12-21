# Connect distributed tracing

Connect a tracing backend so a test run shows the traces of its requests, on the [Distributed Tracing card](../test-runs/tracing-card.md). There are two steps: connect the backend for the organization, then tell each system which services to show.

**Before you start**

- Select your active organization in the sidebar.
- Know which backend you use, **Grafana Tempo**, **Jaeger** or **Elastic APM**, and its URL. Perfana sends no credentials to it.
- Make your load test send the test run id and the request name as request headers, and make your services record them on their spans. The card filters traces on them: Tempo through the Grafana dashboard variables `perfanaTestRunId` and `perfanaRequestName`, Jaeger on the tags `perfana-test-run-id` and `perfana-request-name`, Elastic APM on the matching request-header labels.

## Connect the backend

1. Open **Integrations**, select **Add Integration**, choose **Distributed Tracing** and select **Connect**.
2. Fill in:
    - **Label**: a name for this connection.
    - **Tracing URL**: the address users open in the browser. For Tempo, the Grafana dashboard that shows the traces. If that Grafana uses organizations, end the URL with `?orgId=<id>`; Perfana keeps it in the links it builds, and uses organization 1 otherwise.
    - **Tracing UI Type**: **Grafana Tempo**, **Jaeger** or **Elastic APM**.
    - **Backend API URL (Optional)**, Tempo only: Tempo's HTTP API, usually on port 3200, which the Perfana server calls. **Traces Diff** needs it; it does not fall back to the Tracing URL, because that is a Grafana dashboard. When Perfana cannot reach Tempo directly, go through Grafana's datasource proxy: `https://<grafana>/api/datasources/proxy/uid/<tempo-datasource-uid>`.
    - **Tempo datasource UID (Optional)**, Tempo only: the UID of this Tempo data source in Grafana, for example `tempo`. With it set, clicking a trace point on the Summary or Traces Diff graph opens that trace in Grafana Explore in a new tab. Without it, trace points are not clickable.
    - **Username**, **Password** and **API Key (Optional)**, Tempo only: credentials for the Backend API URL. Through Grafana, use a Grafana service account token with the **Viewer** role as the API key; behind a gateway with basic auth, a username and password. When an API key is set, it is used instead of the username and password. Leave all three empty when Tempo needs no authentication. On edit, a blank password or API key keeps the stored one, and **Remove the stored API key** clears the key.
    - **Allow Iframe Embedding**: show traces inside the card. Leave it off when the tool refuses to be embedded; the card then offers a link.
    - **Use proxy**: send Perfana's requests through the [proxy](../operate/proxy-settings.md).
3. Select **Test Connection**, then save. Test Connection checks the fields only; it does not call the backend.

To change it later, use **Settings** on the connection's card on the Integrations page.

## Add a tracing service to a system

1. Open the system's configuration (**Systems Under Test** > **Edit Config**) and the **Distributed Tracing** tab.
2. Select **Add Tracing Service**.
3. Choose the **Configuration Level**: **System**, **Environment** or **Workload**, and the environment and workload if needed. The most specific level that matches a run is used.
4. Choose the **Tracing Instance**.
5. Under **Service Names**, type each service to trace and press Enter.
6. Optionally set **Traces to analyse**, from 5 to 100. This is how many traces the Summary and Traces Diff read in full. Leave it blank for 20. A larger number gives steadier span and error figures, but each trace is fetched in full, so the analysis takes longer.
7. Optionally set **Fetches at once**, from 1 to 20. This is how many trace bodies Perfana requests from Tempo in parallel. Leave it blank for 5. If the analysis warns that Tempo rate-limited some fetches (HTTP 429), lower this number.
8. Save.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| No Distributed Tracing card on a run | No tracing service matches the run's system, environment or workload. |
| The embedded view is blank | The tool refuses to be embedded. Turn off **Allow Iframe Embedding**. |
| Traces Diff fails with *does not have an API URL configured* | Set **Backend API URL**. |
| Traces Diff fails with *HTTP 401* or *HTTP 403 from tracing instance* | The Backend API URL needs credentials, typically because it goes through Grafana. Set an **API Key** (or **Username** and **Password**) on the connection. If the message says the stored credentials were refused, the key has expired or lacks access to the Tempo datasource. |
| No **Traces Diff** tab on the card | Traces Diff works with Grafana Tempo only. |

**Related**

- [The Distributed Tracing card](../test-runs/tracing-card.md)
- [Investigate root cause](../test-runs/root-cause-analysis.md)
