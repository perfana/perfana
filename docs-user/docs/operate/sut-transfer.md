# System export and import

A global administrator can export a system under test, with chosen test runs, to a file and import that file into another Perfana installation. Use it to reproduce a problem on a test installation or to move a system between installations. It is off by default.

!!! warning "The bundle contains production data"
    An export includes the system's configuration, its test runs' measurements and analysis results, and its integration connections, with their stored credentials still encrypted. Treat the file like a database backup, and keep the feature off where you do not need it.

## Turn it on

Set both, then restart the API and web app:

| Service | Setting |
|---|---|
| API | `SUT_TRANSFER_ENABLED=true` |
| Web | `NEXT_PUBLIC_SUT_TRANSFER_ENABLED=true` |

Only global administrators see the export button and the import page.

## Export a system

1. Open **Systems Under Test** and select the system.
2. Select **Export (admin)**.
3. In **Export System Under Test**, tick the test runs to include. The list shows the 100 most recent runs.
4. Choose what to include:
    - **Include optional resources (events, deep links, Dynatrace, presets…)**, on by default.
    - **Include raw sample data (large: requests, transactions, virtual users)**, off by default.
5. Select **Export** and choose where to save the file.

The file is named `sut-<id>-<date>.ndjson.gz`.

### Large exports

A test run's collected metrics always travel, whether or not raw samples are included, so an export of long runs can reach several gigabytes.

- **Use Chrome or Edge.** They write the file to disk as it arrives. Other browsers keep the whole file in memory and fail on a large export with *Network error*; the dialog says so while it runs.
- **Your reverse proxy must stream it.** Turn off response buffering for the API and allow a long read timeout: see [Reverse proxy](network.md#what-the-proxy-must-let-through). A load balancer that caps the total duration of a request cuts large exports off whatever you do.
- **Export fewer runs per file.** Importing several files of the same system merges them.

If an export fails, the API log has a line `SUT export failed for <id>` with the reason. A cancelled export leaves an empty file behind.

## Import a system

1. Open **SUT Import** in the sidebar.
2. Select **Choose bundle file…** and pick the `.ndjson.gz` file.
3. Choose the **Target organization**.
4. Select **Import**.

The result lists, per table, how many rows were added, already present, or skipped.

What the import does:

- **Everything is placed in the target organization**, with no team.
- **It only adds.** Rows that already exist are left as they are, so importing the same system again, or a second export of it, tops it up. Raw samples of a test run are replaced rather than added twice.
- **It sends no notifications.** Imported comments are treated as already announced.
- **Credentials need the same encryption key.** Integration credentials stay encrypted with the source installation's `ENCRYPTION_KEY`. On an installation with a different key, re-enter them under **Integrations**.

The import refuses:

| Message | Meaning |
|---|---|
| *SUT … already exists in organization …* | The same system was imported into another organization before. Import into that organization, or delete the system first. |
| *A different system named "…" already exists in this organization* | Rename or delete the existing system first. |
| *No column of … here matches the bundle's rows* | This installation has not run its migrations. See [Upgrade](upgrade.md). |

The upload limit is 500 MB, and the API holds the file in memory while importing. Your reverse proxy must accept a request that large on the import address.

**Related**

- [Configuration reference](configuration.md#api)
- [Reverse proxy, TLS and OpenShift](network.md)
- [Troubleshooting](../troubleshooting.md)
