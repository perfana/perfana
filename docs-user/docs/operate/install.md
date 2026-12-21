# Install Perfana

Perfana runs as a set of containers next to PostgreSQL, Redis and Keycloak. This page lists the parts, the order to start them in, and the secrets to choose before the first start.

!!! tip "Just want to try it?"
    The [perfana-demo](https://github.com/perfana/perfana-demo) repository starts a complete Perfana with sample data on one machine. It is for evaluation only: it runs in development mode and uses published default passwords and keys. Do not expose it or reuse its secrets.

## The parts

| Part | Image | Port | What it does |
|---|---|---|---|
| PostgreSQL + TimescaleDB | `timescale/timescaledb-ha` | 5432 | All of Perfana's data. See [Database](database.md). |
| Redis | `redis:7` | 6379 | Job queues, live updates and caches. Turn on persistence (`--appendonly yes`) so queued jobs survive a restart. |
| Keycloak | `quay.io/keycloak/keycloak` | 8080 | Sign-in. See [Authentication and users](authentication.md). |
| Migration runner | `perfana/perfana-migration` | none | Creates and updates the database schema, then exits. |
| API | `perfana/perfana-api` | 3001 | The REST API and live updates. Health check: `GET /api/health`. |
| Web | `perfana/perfana-web` | 3000 | The user interface. |
| Worker | `perfana/perfana-worker` | none | Collects metrics and analyses test runs. |
| grafana-sync | `perfana/perfana-grafana-sync` | 3002 | Keeps Grafana dashboards in step and applies profiles to new test runs. |
| Report service | `perfana/perfana-report` | 3003 | Renders PDF reports. Health check: `GET /health/live`. |

Use **the same version tag on every Perfana image**, including the migration runner. Version tags look like `0.2.97.133`; the current version is in the project's `VERSION` file and `CHANGELOG.md`. Avoid `latest` in production: you would upgrade without running the migrations first.

The API, worker and grafana-sync can each run as more than one replica. Run one migration runner at a time.

## Before the first start

1. **Prepare PostgreSQL**: the role, the database, the extensions and the server settings in [Database](database.md).
2. **Prepare Keycloak**: import the Perfana realm and add your own address to the `perfana-web` client. See [Authentication and users](authentication.md).
3. **Choose the secrets.** Generate new values; never copy them from the demo or from an example file.

    | Secret | Where | How |
    |---|---|---|
    | Database password | `DB_PASSWORD` on every Perfana service | Your choice. |
    | Encryption key | `ENCRYPTION_KEY` on the API, worker and grafana-sync, identical on all three | `openssl rand -hex 32`. Back it up: losing it means re-entering every integration's credentials. |
    | Redis password | in `REDIS_URL`, or in `REDIS_PASSWORD` | Your choice, if Redis is reachable by anything but Perfana. See [Redis](configuration.md#redis). |
    | Keycloak admin password | Keycloak's own `KEYCLOAK_ADMIN_PASSWORD` | Your choice. |
    | Keycloak user-search secret | `KEYCLOAK_ADMIN_CLIENT_SECRET` on the API | From the client you create in Keycloak. See [Authentication](authentication.md#let-admins-search-users). |

4. **Decide the addresses**: where users open Perfana, where the browser reaches the API and Keycloak. See [Reverse proxy, TLS and OpenShift](network.md).

## Start order

1. **PostgreSQL and Redis.** Wait until PostgreSQL accepts connections.
2. **Keycloak.**
3. **The migration runner.** Wait until it exits with status 0. If it fails, do not start the services: see [Upgrade Perfana](upgrade.md#if-a-migration-fails).
4. **The API, worker, grafana-sync, report service and web**, in any order.

With Docker Compose, express steps 3 and 4 as `depends_on` with `condition: service_completed_successfully` on the migration runner. On Kubernetes, run the migration runner as a Job (or a Helm pre-install and pre-upgrade hook) and start the services after it completes.

!!! note "Helm chart"
    A Helm repository exists at `https://perfana.github.io/helm-charts`. Check that the chart you use runs the migration image before the services and sets `ENCRYPTION_KEY` and the Keycloak settings described here; adjust its values if not.

## Minimum configuration per service

The [configuration reference](configuration.md) lists every setting. A working installation needs at least the following. The Redis address is `REDIS_URL`, or `REDIS_HOST` and `REDIS_PORT`; use the same form on every service.

| Service | Settings |
|---|---|
| Migration runner | `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME` |
| API | The database settings, the Redis address, `ENCRYPTION_KEY`, `KEYCLOAK_URL`, `KEYCLOAK_REALM`, `FRONTEND_URL`, `APP_URL` |
| Worker | The database settings, the Redis address, `ENCRYPTION_KEY` |
| grafana-sync | The database settings, `ENCRYPTION_KEY` |
| Report service | The database settings, the Redis address |
| Web | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_USE_KEYCLOAK_AUTH=true`, `NEXT_PUBLIC_KEYCLOAK_URL`, `NEXT_PUBLIC_KEYCLOAK_REALM`, `NEXT_PUBLIC_KEYCLOAK_CLIENT_ID` |

## After the first start

1. Open Perfana in a browser and sign in with a Keycloak user that has the `perfana-admin` role.
2. Perfana shows **No organizations yet**. Select **Create Organization**.
3. Add your users to the organization. They must exist in Keycloak first. See [Authentication and users](authentication.md#give-a-user-access).
4. Connect your monitoring under **Integrations** and send a first test run: see the [Quickstart](../getting-started/quickstart.md).

## Checking the installation

- `GET https://<api>/api/health` answers 200 when the API can reach the database and its memory use is within limits.
- The API log has no *This database is missing schema the entities declare* error at start-up. See [Upgrade Perfana](upgrade.md#schema-check-at-start-up).
- After a first test run completes, its page shows a verdict within a few minutes. If it stays on analysing, check the worker log.

**Related**

- [Configuration reference](configuration.md)
- [Database](database.md)
- [Authentication and users](authentication.md)
- [Upgrade Perfana](upgrade.md)
