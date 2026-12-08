# Log viewer

The log viewer shows the live logs of Perfana's own containers in the browser, so a global administrator can look into a problem without shell access to the host. It is off by default and works only on Docker hosts, not on Kubernetes or OpenShift.

## Turn it on

The API reads the logs through the Docker socket. On a Docker Compose installation:

```yaml
services:
  api:
    environment:
      LOG_VIEWER_ENABLED: "true"
      LOG_VIEWER_COMPOSE_PROJECT: perfana   # your compose project name
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    group_add:
      - "0"          # the socket's group, so the non-root API may read it
  web:
    environment:
      NEXT_PUBLIC_LOG_VIEWER_ENABLED: "true"
```

- `LOG_VIEWER_COMPOSE_PROJECT` must match your Compose project name, which is often the name of the directory holding the compose file. Only running containers of that project are listed.
- `group_add` must name the group that owns `/var/run/docker.sock` on the host (`stat -c %g /var/run/docker.sock`). Without it the API cannot read the socket and the list stays empty.

!!! warning "The Docker socket is powerful"
    Read access to the Docker socket lets a process inspect every container on the host, including their environment variables and so their secrets. Mount it read-only and only on the API, and turn the viewer on only where you accept that.

## Use it

1. As a global administrator, open **Log Viewer** in the sidebar (under Configuration).
2. Select a component on the left. Its most recent lines appear and new ones stream in.
3. Use the toolbar:
    - **Lines**: how many past lines to load (100, 500 or 1000).
    - **Follow**: keep scrolling to new lines. The chip shows **Streaming** or **Paused**.
    - **Filter**: show only lines containing the text (not case-sensitive).
    - **Clear**, **Download visible lines** (the filtered lines as a text file) and **Download complete log (gzip)**.

The complete log is streamed from Docker as it is read, so it has no known size in advance. Chrome and Edge save it straight to disk; other browsers hold it in memory first. A reverse proxy must not buffer it: see [Reverse proxy](network.md#what-the-proxy-must-let-through).

## If it does not work

| What you see | Cause |
|---|---|
| No **Log Viewer** in the sidebar | `NEXT_PUBLIC_LOG_VIEWER_ENABLED` is not `true` on the web app, or you are not a global administrator. |
| **No containers found.** | `LOG_VIEWER_ENABLED` is not `true` on the API, the socket is not mounted, the API lacks the socket's group, or `LOG_VIEWER_COMPOSE_PROJECT` does not match. The API log says which. |
| A large download fails | A proxy buffered it or timed out. Download visible lines instead, or read the log on the host with `docker logs`. |

**Related**

- [Configuration reference](configuration.md#api)
- [Troubleshooting](../troubleshooting.md)
