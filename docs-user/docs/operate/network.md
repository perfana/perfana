# Reverse proxy, TLS and OpenShift

Most deployments put Perfana behind a reverse proxy or ingress that terminates TLS. This page lists what that proxy has to let through, and what to know when running on OpenShift.

## Addresses Perfana needs to know

| Who | Setting | Value |
|---|---|---|
| API | `CORS_ALLOWED_ORIGINS` | The address users open in their browser, for example `https://perfana.example.com`. Browser requests and live updates from any other origin are refused. Separate several addresses with commas. |
| API | `FRONTEND_URL` | The same browser address. It is the host of every link in a Slack, Teams or Mattermost message. |
| API | `APP_URL` | The same browser address again. It is the host of report share links and of links in reports published to Confluence. |
| Web | `NEXT_PUBLIC_API_URL` | The API address *as the browser reaches it*, ending in `/api`, for example `https://perfana.example.com/api`. |
| Web | `NEXT_PUBLIC_KEYCLOAK_URL` | Keycloak's address as the browser reaches it. |
| API | `KEYCLOAK_URL` | Keycloak's address as the API reaches it. It can be an internal address. If it differs from the browser address, also set `KEYCLOAK_ACCEPTED_ISSUERS` (see [Authentication and users](authentication.md)). |

All three API settings default to a `localhost` address, so set them in every deployment. The web image reads its `NEXT_PUBLIC_*` settings when the container starts, so one image serves every environment. See the [configuration reference](configuration.md).

## What the proxy must let through

- **WebSockets.** Live test-run updates and job progress use Socket.IO on the API, under `/socket.io/`. Forward the `Upgrade` and `Connection` headers, or the pages fall back to slower polling.
- **Uploads.** JMeter result files can be up to 100 MB and AWR reports up to 50 MB. Raise the proxy's request size limit accordingly (in nginx: `client_max_body_size`).
- **Long downloads.** The admin log download and the system export stream their file as it is built, with no known size in advance. Turn off response buffering for the API (Perfana sends `X-Accel-Buffering: no`, which nginx honours) and allow a generous read timeout. Only Chrome and Edge save such a stream straight to disk; other browsers hold the whole file in memory first.
- **Large requests.** The API accepts JSON bodies up to 10 MB (`API_BODY_LIMIT`), which a report preview can need. Do not set the proxy's limit lower.

## Content Security Policy

The web app sends its own `Content-Security-Policy` header. Two things depend on it:

- **Embedded Grafana panels** need Grafana's origin in `frame-src`. Set `NEXT_PUBLIC_CSP_FRAME_SRC` on the web container to a space-separated list, for example `https://grafana.example.com`. Without it, any `https:` origin is allowed and plain-`http` Grafana is blocked.
- **The report viewer and shared report pages** load the report from a `blob:` address. Perfana's own policy always allows that.

If your proxy or CDN **sets or rewrites** `Content-Security-Policy` itself, it replaces Perfana's. Its `frame-src` must then include `'self'`, `blob:` and your Grafana origin, or reports stay blank and Grafana panels do not load, without any error message on the page.

## Integrations over HTTPS

Notification webhooks (Slack, Teams and Mattermost) must use `https`. For the other integrations (Grafana, Dynatrace, Splunk, Loki, Confluence, Jira and others) prefer their `https` address too: Perfana sends their credentials with every request.

For outbound traffic through a corporate proxy, see [Proxy settings](proxy-settings.md).

## OpenShift

Perfana's images run under OpenShift's default **restricted-v2** security context constraint with no changes: an arbitrary user ID with group 0, all capabilities dropped, and no privilege escalation. You do not need a custom SCC, `runAsUser` or a service-account exception, and no service listens on a port below 1024.

- Only the web container writes files at start-up (its runtime settings and its security policy). The images are prepared so an arbitrary user can write those. If either write is refused, the container still starts, but the build-time security policy stays in place: look for a warning in the web container's log.
- The report service keeps its browser profile in `/tmp`. Mount an `emptyDir` there only if you set `readOnlyRootFilesystem`.
- The API, worker, grafana-sync and migration images write nothing to their file system.

**Related**

- [Install Perfana](install.md)
- [Configuration reference](configuration.md)
- [Authentication and users](authentication.md)
