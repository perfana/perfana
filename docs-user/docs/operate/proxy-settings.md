# Proxy settings

When Perfana can reach Grafana, Dynatrace or other tools only through a corporate proxy, configure that proxy once per organization and switch it on for each integration that needs it.

## Configure the proxy

1. Open **Settings** and select the **Proxy** card.
2. Fill in:
    - **Proxy URL**: the full address including protocol and port, for example `http://proxy.company.com:3128`.
    - **Username** and **Password**: only if the proxy asks for them. Leave both empty otherwise.
3. Select **Save**.

Only organization admins can change the proxy; every member can see it. The password is stored encrypted and never shown again: leave the field empty to keep it.

**Delete** removes the proxy. Integrations that have **Use proxy** switched on then connect directly again.

!!! note "Several organizations"
    The proxy belongs to an organization. If you are a member of more than one, the page edits the proxy of one of them, which is not necessarily the organization selected in the sidebar. To set a specific organization's proxy, sign in as an admin who belongs only to that organization.

## Switch it on per integration

Saving a proxy changes nothing on its own. Each connection has its own switch, available once a proxy is configured:

| Integration | Switch |
|---|---|
| Grafana | **Use proxy** in the connection dialog. Loki and Elasticsearch queries that go through a Grafana connection follow its switch. |
| Dynatrace | **Use proxy** |
| Pyroscope | **Use proxy** |
| Distributed tracing (Tempo, Jaeger) | **Use proxy** |
| Splunk | **Connect through the organization proxy** |
| Confluence | **Connect through the organization proxy** |
| Jira | **Connect through the organization proxy** |
| Notification channels (Slack, Teams, Mattermost) | **Use proxy** in the channel dialog, on the system's notification settings. With it on, the check that a Mattermost address is public is left to the proxy. |

## Proxy from the environment

Without a proxy in Perfana, or with **Use proxy** off, the worker's Grafana and Dynatrace calls follow the standard `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` environment variables on the container, if you set them. A proxy configured in Perfana takes priority and has no exception list: every call of an integration with **Use proxy** on goes through it.

**Related**

- [Configuration reference](configuration.md#outbound-proxy)
- [Reverse proxy, TLS and OpenShift](network.md)
