# Connect distributed tracing

Connect a tracing backend so a test run shows the traces of its requests, on the [Distributed Tracing card](../test-runs/tracing-card.md). There are two steps: connect the backend for the organization, then tell each system which services to show.

**Before you start**

- Select your active organization in the sidebar.
- Know which backend you use, **Grafana Tempo**, **Jaeger** or **Elastic APM**, and its URL.
- Make your load test send the test run id and the request name as request headers, and make your services record them on their spans. The card filters traces on them: Tempo through the Grafana dashboard variables `perfanaTestRunId` and `perfanaRequestName`, Jaeger on the tags `perfana-test-run-id` and `perfana-request-name`, Elastic APM on the labels `http_request_header_perfana-test-run-id` and `http_request_header_perfana-request-name`. The OpenTelemetry Java agent records both headers with `OTEL_INSTRUMENTATION_HTTP_SERVER_CAPTURE_REQUEST_HEADERS=perfana-test-run-id,perfana-request-name`. It puts a prefix in front of the names, so on Tempo and Jaeger also set the [span attributes](#span-attributes) of the tracing service. Load tests over a message broker need them too.

## Connect the backend

1. Open **Integrations**, select **Add Integration**, choose **Distributed Tracing** and select **Connect**.
2. Fill in:
    - **Label**: a name for this connection.
    - **Tracing URL**: the address users open in the browser. For Tempo, the Grafana dashboard that shows the traces. If that Grafana uses organizations, end the URL with `?orgId=<id>`; Perfana keeps it in the links it builds, and uses organization 1 otherwise. For Elastic APM, Kibana's trace explorer: `https://<kibana>/app/apm/traces/explorer/waterfall`, with your space in front of `/app` if you use one. Clicking a trace point on the Summary or Traces Diff graph then opens that trace in Kibana.
    - **Tracing UI Type**: **Grafana Tempo**, **Jaeger** or **Elastic APM**.
    - **Backend API URL (Optional)**, Tempo and Elastic APM: the address the Perfana server reads traces from. The Summary, **Traces Diff** and the report section need it. For Elastic APM, enter the Elasticsearch that holds the APM data, usually on port 9200, not Kibana or APM Server. For Tempo, enter Tempo's HTTP API, usually on port 3200; it does not fall back to the Tracing URL, because that is a Grafana dashboard. When Perfana cannot reach Tempo directly, go through Grafana's datasource proxy: `https://<grafana>/api/datasources/proxy/uid/<tempo-datasource-uid>`.
    - **Tempo datasource UID (Optional)**, Tempo only: the UID of this Tempo data source in Grafana, for example `tempo`. With it set, clicking a trace point on the Summary or Traces Diff graph opens that trace in Grafana Explore in a new tab. Leave it empty when the Backend API URL goes through Grafana's datasource proxy: Perfana reads the UID from that URL. Otherwise, without it, trace points are not clickable.
    - **Username**, **Password** and **API Key (Optional)**, Tempo and Elastic APM: credentials for the Backend API URL. For Elastic APM, enter an *encoded* Elasticsearch API key, or a username and password, with the `read` privilege on `traces-apm*` (and `apm-*` for 7.x indices). For Tempo through Grafana, use a Grafana service account token with the **Viewer** role as the API key; behind a gateway with basic auth, a username and password. When an API key is set, it is used instead of the username and password. Leave all three empty when it needs no authentication. On edit, a blank password or API key keeps the stored one, and **Remove the stored API key** clears the key.
    - **Allow Iframe Embedding**: show traces inside the card. Leave it off when the tool refuses to be embedded; the card then offers a link.
    - **Use proxy**: send Perfana's requests through the [proxy](../operate/proxy-settings.md).
3. Select **Test Connection**, then save. Test Connection checks the fields only; it does not call the backend.

To change it later, use **Settings** on the connection's card on the Integrations page.

## Add a tracing service to a system

1. Open the system's configuration (**Systems Under Test** > **Configuration**) and the **Distributed Tracing** tab.
2. Select **Add Tracing Service**.
3. Choose the **Configuration Level**: **System**, **Environment** or **Workload**, and the environment and workload if needed. The most specific level that matches a run is used.
4. Choose the **Tracing Instance**.
5. Under **Service Names**, type each service to trace and press Enter.
6. Optionally set **Traces to analyse**, from 5 to 100. This is how many traces the Summary and Traces Diff read in full. Leave it blank for 20. A larger number gives steadier span and error figures, but each trace is fetched in full, so the analysis takes longer.
7. Optionally set **Fetches at once**, from 1 to 20. This is how many trace bodies Perfana requests from the backend in parallel. Leave it blank for 5. If the analysis warns that the backend rate-limited some fetches (HTTP 429), lower this number.
8. Optionally set **Test run ID attribute** and **Request name attribute**, the names of the [span attributes](#span-attributes) that hold the test run id and the request name. Leave them blank for the default names.
9. Save.

### Span attributes

Perfana finds the traces of a run and of a request by two span attributes. What they are called depends on how your services record the headers. When a workload uses other names than the default, for example because it sends messages instead of HTTP requests, set them on a tracing service at the **Workload** level.

| The load test sends | Test run ID attribute | Request name attribute |
|---|---|---|
| Your services copy the headers to their spans under the same name | blank | blank |
| HTTP headers, OpenTelemetry agent, Tempo or Jaeger | `http.request.header.perfana-test-run-id` | `http.request.header.perfana-request-name` |
| HTTP headers, OpenTelemetry agent, Elastic APM | blank | blank |
| Kafka headers, IBM MQ or other JMS message properties, OpenTelemetry Java agent 2.x | `messaging.header.perfana_test_run_id` | `messaging.header.perfana_request_name` |
| Kafka headers, OpenTelemetry Java agent 3.0 or later | `messaging.header.perfana-test-run-id` | `messaging.header.perfana-request-name` |

A JMS property name cannot contain a hyphen, so an IBM MQ load test sends `perfana_test_run_id` and `perfana_request_name`. Version 2.x of the agent also writes the hyphens of a Kafka header as underscores in the attribute name, so there one tracing service covers both. For Kafka and JMS, the OpenTelemetry Java agent records the headers of your services with:

```bash
OTEL_INSTRUMENTATION_MESSAGING_EXPERIMENTAL_CAPTURE_HEADERS=perfana-test-run-id,perfana-request-name,perfana_test_run_id,perfana_request_name
```

Version 3.0 of the agent replaces this setting with `OTEL_INSTRUMENTATION_COMMON_MESSAGING_HEADERS_INCLUDED`, with the same value.

On Tempo, the Summary, **Traces Diff** and the report section use these names directly. The embedded view is your own Grafana dashboard, whose query names the attributes itself. Perfana passes the names you set as the dashboard variables `perfanaTestRunIdAttribute` and `perfanaRequestNameAttribute`. To use them, add both as variables with the default names as their value, and write `."$perfanaTestRunIdAttribute" = "$perfanaTestRunId"` in the query.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| No Distributed Tracing card on a run | No tracing service matches the run's system, environment or workload. |
| The embedded view is blank | The tool refuses to be embedded. Turn off **Allow Iframe Embedding**. |
| Traces Diff fails with *does not have an API URL configured* | Set **Backend API URL**. |
| Traces Diff fails with *HTTP 401* or *HTTP 403 from tracing instance* | The Backend API URL needs credentials, typically because it goes through Grafana. Set an **API Key** (or **Username** and **Password**) on the connection. If the message says the stored credentials were refused, the key has expired or lacks access to the Tempo datasource. For Elastic APM, it lacks `read` on `traces-apm*`. |
| The Summary finds no traces, but the backend has them | The spans hold the headers under another name. Open a span of the run in the backend, look up the attribute that holds the test run id, and set the [span attributes](#span-attributes). |
| No **Traces Diff** tab on the card | Traces Diff works with Grafana Tempo and Elastic APM. For Elastic APM, set **Backend API URL** on the connection. |

**Related**

- [The Distributed Tracing card](../test-runs/tracing-card.md)
- [Investigate root cause](../test-runs/root-cause-analysis.md)
