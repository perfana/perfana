# Group series

Some series get a new name on every deployment. A Kubernetes pod is called `api-7d9f8c6b5-x2k4p` in one test run and `api-6c4b9d7f2-q8m3r` in the next. Anomaly detection compares each series with the *same* series in the baseline runs, so a renamed series has no baseline: it shows as **incomparable**, and a regression on that panel is never reported.

A **series grouping rule** fixes that. It strips the generated part from each name, so all pods of `api` become one group, and stores one or more series per group, such as `api (avg)` and `api (count)`. Those names are the same in every run, so anomaly detection can compare them.

**When you need it:** the anomaly-detection card on a test run shows many **incomparable** results on one panel, or suggests grouping (see [below](#from-a-suggestion-on-a-test-run)).

## What a rule consists of

| Part | Choices |
|---|---|
| **Pattern** | Which part of a name to strip. See the table below. |
| **Series per group** | Which series to store per group. Tick at least one. Default: **Average per pod** and **Number of pods**. |
| **Applies to** | **All panels on this dashboard**, or one panel. A rule on one panel overrides the all-panels rule for that panel. |

A rule belongs to one workload of one environment of a system, and to one dashboard. Each dashboard has at most one all-panels rule and one rule per panel in each workload.

### Patterns

| Pattern | Strips | Example |
|---|---|---|
| **Kubernetes pod (Deployment / ReplicaSet)** | The two generated suffixes | `api-7d9f8c6b5-x2k4p` → `api` |
| **Kubernetes pod (DaemonSet / Job)** | One five-character suffix | `node-agent-x2k4p` → `node-agent` |
| **IP address and port** | An IP address with an optional port, replaced by `*` | `10.0.3.17:8080` → `*` |
| **Trailing ID** | A final `-` or `_` followed by 4 or more letters or digits | `worker_a91f` → `worker` |
| **Custom regex** | Your own **Regular expression** (JavaScript syntax, at most 500 characters). Every match is replaced by **Replace with** (`$1` allowed; empty removes the match). | |

Series the pattern does not change keep their own name and are not grouped.

### Series per group

Each ticked option becomes its own series, named after the group:

| Option | Series | Value at each moment |
|---|---|---|
| **Average per pod** | `api (avg)` | The average over the group's members |
| **Total** | `api (sum)` | The sum over the members |
| **Highest pod** | `api (max)` | The highest member |
| **Number of pods** | `api (count)` | How many members reported |

Tick **Average per pod** and **Total** together to tell a scale-out from a regression: both rising is a regression; only the total rising means more pods each doing the same work.

Anomaly detection treats **Total** and **Number of pods** as informational, so a scale-out alone never fails a run. **Average per pod** and **Highest pod** use the panel's own anomaly detection settings and can flag a regression.

The labels say "pod" whatever the pattern; read it as "member of the group".

## Create a rule

### From a suggestion on a test run

When grouping would help, the anomaly-detection card of a test run shows a banner such as:

> *14 series on "CPU usage" have no baseline, because their names changed between runs. They look like: Kubernetes pod (Deployment / ReplicaSet). Grouping them lines up 96% of this run's series with the baseline, against 0% now.*

1. Select **Group series…**. The dialog opens with the suggested pattern marked *(suggested)* and the panel already chosen.
2. Check the preview (see [below](#the-preview)), adjust the pattern or the series per group if needed, and choose **This panel** or **All panels on this dashboard**.
3. Leave **Recalculate this run and its N baseline run(s) now** ticked, so anomaly detection has a baseline for the new groups straight away.
4. Select **Save and recalculate**.

**Show rows** filters the card to that panel; **Dismiss** hides the banner in this browser. A banner appears only when the panel has at least two incomparable results, no rule covers it yet, and one of the built-in patterns would line up at least 90% of its series with the baseline.

### On the system's configuration

1. Open the system's configuration and, on the **Grafana dashboards** tab, edit the dashboard.
2. In **Edit Dashboard Configuration**, choose the environment and workload, then under **Series grouping** select **Add rule**.
3. Choose the pattern, the series per group and what it **Applies to**.
4. To create the same rule for other workloads, tick **Also create for other workloads of this system** and pick them. A workload that already has a rule in that slot, or has no matching dashboard, is skipped, and the dialog says why.
5. Select **Save**.

Here no run is open, so nothing is recalculated: the rule takes effect on the next analysis, and runs already analysed offer a recalculation on their anomaly-detection card.

Performance-test dashboards cannot be grouped: their series names are already the same in every run.

### The preview

The dialog previews the rule on the open run, or on the workload's most recent completed run:

- A table of **This run**, **Baseline (N runs)** and **Group**: which series form each group, the series the group produces, and whether the baseline has it (**✓ in baseline** or **not in baseline**).
- A summary: *Before: X of Y series match the baseline · After: A of B group(s) match*.
- Warnings, where they apply:
    - an SLO whose match pattern would select only group names, and so judge nothing;
    - a group name that is also a plain series name in a baseline run;
    - members that report at different timestamps, so the group's values are mostly single pods (grouping assumes the members' samples line up).

The baseline runs are the ones anomaly detection used for this run, or the workload's five previous completed runs if the run has not been analysed yet.

## Apply a rule to runs already analysed

Saving, changing, disabling or deleting a rule changes no stored results. Each run keeps the statistics it was analysed with until it is **recalculated**. A run whose statistics no longer match the rules shows, on its anomaly-detection card:

> *Grouping rules changed since this run's statistics were calculated (N panels).*

Select **Recalculate this run and its baseline**. Perfana recalculates the run and its baseline runs (up to 100), then re-checks SLOs and re-runs anomaly detection. It does not fetch data again, so it works even after your monitoring has dropped the raw data. Runs still in progress are left out: their own analysis applies the rule when they finish.

!!! note "A plain re-evaluate does not apply a rule"
    **Re-evaluate** in the run's menu re-runs SLO checks and anomaly detection on the stored statistics. Use the grouping recalculation instead. See [Re-evaluate or re-fetch a run](../test-runs/reevaluate-and-refetch.md).

## Manage rules

The **Series grouping** section of **Edit Dashboard Configuration** lists the workload's rules with **Applies to** (which shows a panel by its id), **Pattern**, **Combine** and an **Enabled** switch.

- **Edit rule**: change the pattern or the series per group. What a rule applies to cannot change; delete it and create a new one instead.
- **Enabled**: switch a rule off without deleting it.
- **Delete rule**: runs analysed under it keep their grouped statistics until they are recalculated.

Removing a series from **Series per group** deletes that series at the next recalculation. An SLO, saved graph preset or report section that names it stops matching; an SLO then records no verdict rather than failing.

Creating, editing and deleting rules needs the organization admin or member role. Recalculating needs permission to update the test run.

## Rules from a profile

A [profile](create-profile.md) can carry series grouping rules on its dashboards, so every system it applies to gets them:

1. Open the profile, edit one of its dashboards, and under **Series grouping** select **Add rule**. (The section appears once the dashboard is saved.)
2. Choose the pattern, the series per group and the panel. There is no preview: a profile has no test run.

Profile rules are saved as you change them, separately from the dialog's **Save**, and need the organization admin role.

When a test run tagged for the profile is processed, each rule is created on that run's workload, for every dashboard built from the profile dashboard. It never replaces a rule that is already there. On the system page such a rule is labelled **From profile**:

- While nobody edits it on the system, it follows the profile: editing, disabling or deleting the profile rule changes it too.
- Any change on the system page, **including switching it off**, detaches it. It is then labelled **From profile (edited)** and profile changes no longer reach it.
- Deleting it on the system brings it back with the next tagged run. To keep a profile rule off on one system, switch it off there instead: it stays off, but it is detached, so later edits to the profile rule no longer reach it, and deleting the profile rule leaves it behind. Delete it yourself once the profile no longer provisions it.

Pointing a profile dashboard at a different Grafana dashboard removes the rules it created on systems and switches off its single-panel rules, because their panels belonged to the old dashboard. Check and re-enable them afterwards.

## Where grouped series appear

- **Anomaly detection** compares the group series, such as `api (avg)`, instead of the individual pods.
- **Compare, Graphs and Trends** list the group series. A badge such as **3 pods** lists the members; **show pods** switches a panel's list to the individual pods. Graphs lists pods and groups together.
- **SLOs** on a grouped panel still judge each individual series, not the groups. An SLO whose match pattern names only a group judges nothing; the preview warns about it.

**Related**

- [Configure anomaly detection](adapt-settings.md)
- [Understand anomaly detection verdicts](../test-runs/understand-adapt.md)
- [Create a profile](create-profile.md)
