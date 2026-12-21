# Upgrade Perfana

An upgrade is two steps, always in this order: **run the migrations of the new version, then start the new services.** The services never change the database themselves.

## Before you start

1. **Read the changes.** `CHANGELOG.md` in the repository lists every version, newest first; [What's new](../whats-new.md) summarises what users and operators notice. Look for new settings and for migrations that need a quiet window.
2. **Back up the database**, or take a snapshot. A migration cannot always be undone, and the encryption key must match the database you restore.
3. **Pick one version tag** for every Perfana image, the migration runner included.

## Steps

1. Run `perfana/perfana-migration:<new version>` against the database, with the same `DB_*` settings as the services. Wait until it exits with status 0.
2. Replace the API, worker, grafana-sync, report service and web containers with the same version.
3. Check the API log at start-up (see [below](#schema-check-at-start-up)) and open a recent test run.

The old services can keep running while the migrations run, but replace them promptly: they are not tested against the newer schema. You can skip versions: the runner applies every migration the database has not had yet, in order.

!!! warning "Start the services after the migrations, never before"
    New services read columns that only the new migrations create. Started early, they fail every read of those tables with `column "…" does not exist`, and pages look empty rather than showing an error. Running the migrations fixes it: no data is lost. Compose and Kubernetes setups should make the services wait for the migration runner. See [Install Perfana](install.md#start-order).

## How the migration runner works

- It records what it applied in the table `typeorm_migrations`.
- It runs every pending migration in one batch and exits with 0 on success, 1 on failure.
- To list applied and pending migrations without changing anything, run the image with the command `show-migrations.js`. It exits with 1 when migrations are pending.
- `revert-migration.js` undoes the most recent migration, one per run. Prefer restoring the backup: not every migration can be undone cleanly.

### Migrations that need care

A few migrations do heavy work the first time they run, or schedule it:

| What | Effect | Control |
|---|---|---|
| Compression of collected metrics | The first run compresses the backlog: hours of disk activity on a large installation. | `DS_METRICS_COMPRESS_INITIAL_START` (default: next 02:00 UTC) |
| Compression of raw samples | The same, for load-test samples. | `RAW_COMPRESS_INITIAL_START` (default: next 03:00 UTC), `RAW_COMPRESS_AFTER` |
| Index builds on large tables | Can take minutes and wait for running analyses. | Upgrade when no test is analysing. |

Some migrations must run as the owner of Perfana's tables. Run the migration runner with the same role the tables were created with. See [Database](database.md).

## Schema check at start-up

The API compares the columns it expects with the database when it starts. A missing column is logged as an error starting *This database is missing schema the entities declare*, naming each missing column. `SCHEMA_DRIFT_CHECK` decides what happens next:

| Value | Behaviour |
|---|---|
| `warn` (default) | Logs the error and starts anyway. |
| `strict` | Refuses to start. Use it to make a rollout fail instead of serving errors. |
| `off` | Skips the check. |

The usual cause is a migration that has not run. Run the migration runner of the same version and restart the API.

The API also refuses to start when its database role has neither `BYPASSRLS` nor superuser (*Startup check failed: database role … has neither SUPERUSER nor BYPASSRLS*). Grant it as described in [Database](database.md).

## If a migration fails

The runner exits with 1 and prints the failing migration and the database error.

- **Do not start the new services.** The old ones keep working against the database.
- A failed migration is not recorded as applied. Fix the cause (a full disk, a lock held by a long query, missing privileges) and run the runner again; it continues from the failed migration.
- The batch is not always all-or-nothing: some migrations commit part of their work on their own. The last row of `typeorm_migrations` tells you what was applied.
- A **fresh** installation on a version before 0.2.97.45 stops with *SAVEPOINT can only be used in transaction blocks*. Use a newer version.

## Rolling back

Rolling back the services without the database is only safe within the same version. After the migrations have run, roll back by restoring the backup and starting the old version's images. An older API against a newer schema usually works for a while but is not tested.

## Checking a database against a fresh one

To see whether a long-running installation has every constraint and column a fresh one has, compare it with a database freshly migrated to the same version. The repository's `npm run check:schema-constraints` script does this read-only and prints the `ALTER TABLE` statement for each difference. Pass the two connection strings in `TARGET_DATABASE_URL` and `REFERENCE_DATABASE_URL`.

**Related**

- [Install Perfana](install.md)
- [Database](database.md)
- [Configuration reference](configuration.md)
- [Troubleshooting](../troubleshooting.md)
