---
aliases:
  - Series grouping rules
  - Kubernetes pod grouping
tags:
  - feature
---

# Series Grouping

Kubernetes resource dashboards name their series after pods (`api-7d9f8c6b5-x2k4p`), and a pod name
changes on every deployment. Two runs of one build then share no series name, so ADAPT reads every
pod as `incomparable` and the Compare card has no baseline for any of them: a CPU or memory
regression on those panels is never reported. A **series grouping rule** tells Perfana that series
whose names differ only by a generated part are one series, so the workload is compared across
deployments.

Shipped in v0.2.97.43 — engine, rules API and web UI in one release — and gained one control per
emitted series in v0.2.97.44. Design: `docs/design/2026-11-01-series-grouping-design.md` and
`docs/design/2026-11-02-series-grouping-multi-aggregation.md`.

## Prerequisite: the series name has to contain the pod name

A rule rewrites a **series name**, so it can only strip a generated segment out of a name that
holds one. A Grafana panel whose query carries no `legendFormat` is named by Grafana after the
query's whole label set — `{__name__="memory_usedHeap_bytes", container="wsi", instance="10.128.4.23:9443", pod="api-7d9f8c6b5-x2k4p", ...}` — which is past
`ds_metrics.metric_name`'s 255 characters, so the writer clamps it (`clampToDsMetricsWidths` in
`apps/worker/src/pipelines/helpers/ds-metrics-columns.ts`, which warns naming the panel). No preset
groups such a name: the pod is buried mid-string among labels that move on their own, and a name cut
at 255 characters may not reach the pod at all. Give the panel a `legendFormat` that names only the
distinguishing labels (`pod: {{pod}}`) and the Kubernetes presets then match, prefix and all —
`pod: api-7d9f8c6b5-x2k4p` groups to `pod: api`.

## What a rule is

A rule belongs to one **workload** of a system and environment (like the analysis window), one
application dashboard, and one panel or every panel on the dashboard. A panel rule overrides a
dashboard-wide one.

| Field | Meaning |
|---|---|
| Pattern | A built-in preset, or a custom JavaScript regex with a replacement (`$1` allowed). Every match is replaced; a rewrite that leaves nothing keeps the raw name. |
| Series per group | Which series the group emits, one per ticked box: **Average per pod**, **Total**, **Highest pod**, **Number of pods**. At least one. A new rule starts with the average and the pod count. |

### Reading the average and the total together

**Average per pod** and **Total** answer different questions, and reading them side by side is what
tells a scale-out apart from a regression:

| | **Average per pod** flat | **Average per pod** up |
|---|---|---|
| **Total** up | scale-out — more pods, same cost each. Not a regression. | a real regression, amplified by the replica count |
| **Total** flat | scale-in with hotter pods | a real regression on a fixed fleet |

Each ticked box is its own series, named for what it measures: `api (avg)`, `api (sum)`,
`api (max)`, `api (count)`. There is no plain `api` — every series carries its suffix.

**That is what makes a rule safe to edit.** Ticking a box adds a series and unticking removes one;
no edit ever changes what an existing series measures. A series the rule does not rename is left
alone entirely and keeps its own name, because a group of one has nothing to combine.

**Unticking a box is not free.** The series disappears on the next recalculation. Anomaly detection
drops its own results, but a saved graph preset or a report section pointing at `api (sum)` will
stop matching it. An SLO is not affected: it judges the pods, not the group series (see
[When a rule takes effect](#when-a-rule-takes-effect)). The dialog warns when a saved rule loses a
series this way.

Each box multiplies the number of series on the panel, so a dashboard-wide rule with all four is
four series per group. The dialog prints the total before you save.

**The total and the pod count are reported, not judged — the average and the highest are judged.**
A total and a pod count are both replica-count dependent: scale a Deployment from two replicas to
four and each doubles, which is a scale-out and not a regression. So Perfana gives those two an
*unclassified* comparison setting, which means anomaly detection reports a change in them as a
difference and never as a
regression — it cannot turn a run red on its own. The average and the highest keep whatever
classification the panel has. If you do want a derived series judged, set a comparison
classification on it explicitly and Perfana will leave your setting alone.

Built-in presets:

| Preset | Removes | Example |
|---|---|---|
| Kubernetes pod (Deployment / ReplicaSet) | `-<hash>-<suffix>` | `api-7d9f8c6b5-x2k4p` → `api` |
| Kubernetes pod (DaemonSet / Job) | `-<suffix>` | `fluentd-x2k4p` → `fluentd` |
| IP address and port | the address | `10.0.3.17:8080 requests` → `* requests` |
| Trailing ID | a trailing `-id` / `_id` | `worker_a1b2c3` → `worker` |

The Kubernetes presets use Kubernetes' own generated-name alphabet (no vowels, no `0`/`1`/`3`), so
ordinary names such as `heap-used` or `gc-pause-young` are left alone. A StatefulSet pod
(`db-0`, `db-1`) keeps its name, which is correct: it is stable across deployments. A custom regex
is checked by the same ReDoS guard the worker uses, and the dialog refuses an unsafe one.

## Where you meet it

- **Anomaly detection card.** A banner per panel where a preset would line the run's series up with
  its baseline: *"6 series on "CPU usage per pod" have no baseline, because their names changed
  between runs."* **Group series…** opens the dialog with that preset, **Show rows** filters the
  table to the panel, **Dismiss** hides it in this browser. A second notice appears when the run
  was analysed under different rules than the ones now in force, with a button to recalculate the
  run and its baseline. Groups whose members never report at the same timestamps share one compact
  warning (one group reads its own message, several read as a count); **Details** lists each group.
- **System configuration → Grafana dashboards → Edit.** A *Series grouping* section lists the
  dashboard's rules for the selected workload, with add, edit, enable/disable and delete. There is
  no run here, so the preview uses the workload's most recent completed run.
- **Settings → Profiles → a profile → Dashboards → Edit** (v0.2.97.77). A *Series grouping* section
  holds rules on a profile dashboard. grafana-sync's auto-config writes each one as a workload rule
  (`origin = 'profile'`, `profile_rule_id` set) on every application dashboard built from that
  profile dashboard, for the workload of each run the profile matches. A profile-rule edit reaches
  every such rule nobody has saved since (`updated_by IS NULL`), a delete removes them, and an
  edited one is left alone and labelled *From profile (edited)* on the system page. An empty slot is
  filled; a slot held by a hand-made rule, or by another profile rule, is never taken over. No
  preview here: there is no run to preview against. Five consequences worth knowing:
  - **Deleting a provisioned rule on the system page does not opt the workload out**: the slot is
    empty again, and the profile's next matching run fills it. Disable the rule there instead (that
    is a save, so the rule detaches and stays disabled), or delete it on the profile.
  - **Provisioning recalculates nothing.** Like a rule saved without "Save and recalculate", it applies
    from each run's next analysis; until baseline runs are recalculated, the first grouped runs have
    no group baseline and read as incomparable. Use the anomaly card's stale notice to recalculate.
  - **A copy outlives the profile match.** A workload whose runs stop carrying the profile's tags keeps
    its copies, and they keep following the rule, as provisioned profile SLOs do.
  - **A disabled profile rule creates no new copies**, so it never holds a panel another rule could
    use; the copies it already has are disabled with it. Deleting a profile deletes its dashboards'
    rules too, so a profile created later under the same name starts without them.
  - **Re-pointing a profile dashboard at another Grafana template** (a new dashboard or a new Grafana
    instance for the same uid) deletes the unedited copies its
    rules made and disables its single-panel rules, whose panel ids came from the old template and may
    name unrelated panels on the new one. Re-enable each after checking its panel. An all-panels rule
    stays enabled and is provisioned onto the new template's dashboards on the next matching run.
- **The series picker** (Graphs, Trends, Compare). A grouped series carries an `N pods` badge whose
  tooltip lists the pods it combines in this run. Compare and Trends line runs up, start on the
  groups, and **show pods** switches the panel to the raw per-pod series and back. **Graphs lists a
  grouped panel's pods and its groups side by side**, with no switch (v0.2.97.104; v0.2.97.98
  started it on the pods behind a **show groups** switch): it plots one run, where the raw series
  are the data, while groups exist so runs whose pod names differ can be compared. A pod added in
  Graphs draws its own data: the chart re-reads the panel with `?members=true` for any series the
  grouped answer lacks. An "Open in Graphs" link that names a group adds that group's pods, and
  nothing once they are all on the chart; a link to a whole dashboard adds the pods and ungrouped
  series, not the groups.

## The dialog

The dialog shows the run's real series before anything is saved: each group, its members in this
run and in the baseline, whether the group is in the baseline, each extra series the group will add,
and a *Before / After* line (*"0 of 6 series match the baseline · 2 of 2 groups match · 2 extra
series added"*). The *After* figure counts **groups**, because that is what baseline matching is
about; the extras are counted separately as series. The preview is computed in the browser with the
same function the worker uses, so it cannot disagree with what the analysis will do. The preset
that matches the most names is preselected and marked *(detected)*.

It warns about four things:

- **unticking a box on a saved rule**, which deletes that series on the next recalculation, so
  anything referencing it by name stops matching;
- an **SLO** whose match pattern selects only the rule's group names (`^api$`, `\(avg\)$`). SLOs judge
  each raw series, so such a pattern judges nothing; a pattern that matches the pods keeps working;
- a **group name that is also a raw series name** in a baseline run that has not been recalculated —
  that run's series of that name is pooled into the group until it is;
- a group whose members report at **different timestamps**, so its average is mostly single pods
  (grouping assumes a source that aligns its samples, as Prometheus range queries do).

**Also create for other workloads of this system** creates the same rule elsewhere in one step; a
copy never overwrites an existing rule, and the result says which workloads were skipped and why.

## When a rule takes effect

A rule changes how **statistics** are computed, not the stored data: `ds_metrics` is never
rewritten. It applies to a run the next time its statistics are calculated — on the next analysis,
or when you choose **Save and recalculate** (the run and its baseline runs) or **Recalculate** on
the stale notice. Until baseline runs are recalculated, a group has no baseline in them. Charts,
saved graph presets and reports holding a group name draw it by combining its members.

A rule changes what **anomaly detection** compares, not what an **SLO** judges (v0.2.97.78). An
SLO on a grouped panel is evaluated against each raw series (each pod), computed during the SLO
check from the run's `ds_metrics`, exactly as on an ungrouped panel; a threshold meant for one pod
would be meaningless against `api (sum)` or `api (count)`. The one exception is a re-evaluate
scoped to a single group series (`api (avg)`), which judges that series; the next full re-evaluate
judges the pods again. A match pattern written
against group names (`\(avg\)$`) therefore matches nothing and reads as "could not be evaluated".
Stored SLO results change only when the run is evaluated again.

## Permissions

Reading and previewing follow the system's organization like any other resource. Creating, editing
or deleting a rule needs the SLO capability (`benchmark:manage`, org admins and members), because a
rule changes ADAPT verdicts the way an SLO does. Recalculating needs `test-run:update` on the run.
A rule on a profile dashboard follows the profile instead: any member of the profile's
organization can read it, and creating, editing or deleting it needs org-admin there, like every
other profile write. Every write is audited.

## For developers

- Worker: "Series grouping happens at the statistics layer, in its own INSERT" in
  `apps/worker/CLAUDE.md`.
- API: "A series group is not a `ds_metrics` series, so every raw reader expands it" and "Series
  grouping rules: who may write them, and what apply does" in `apps/api/CLAUDE.md`; profile rules in
  "A profile series grouping rule is provisioned per workload and followed while unedited" there.
- grafana-sync: `GroupingRuleProcessorService` in [[Grafana Sync Overview]].
- Web: "Series grouping in the web" in `apps/web/CLAUDE.md`.
- Routes: `/series-grouping-rules` (CRUD, `preview`, `apply`),
  `/profiles/:id/dashboards/:dashboardId/grouping-rules` (CRUD),
  `/test-runs/:id/series-grouping-suggestions`, `/test-runs/:id/series-grouping-status`, and
  `?members=true` / `/metrics/ds-metrics/distinct-series` on the metric routes. All in Swagger.
