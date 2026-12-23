# Tune anomaly detection per metric

Anomaly detection judges each metric with its own settings:

- how to summarise the metric (mean, median, a percentile);
- how big a difference counts;
- whether higher or lower is better;
- whether to ignore the metric at all.

You can set these on one metric from a test run, or write them as **anomaly detection templates** that apply to many workloads at once.

For the workload-wide settings (anomaly detection mode, control group, changepoints), see [Configure anomaly detection](adapt-settings.md).

## How a metric is judged

For each metric, anomaly detection compares the run's value with the control group's value using three checks:

| Check | Fails when the run's value is outside |
|---|---|
| **Percentage** | the control value ± this percentage |
| **IQR** | the control value ± the IQR multiplier × the control group's interquartile range (skipped when that range is 0) |
| **Absolute** | the control value ± this amount (skipped when not set) |

The metric gets a label:

| Label | When |
|---|---|
| **regression** / **improvement** | The percentage check **and** every other check that applies fail, and the metric has a direction. Up or down decides which. |
| **increase** / **decrease** | Same, but the metric has no direction |
| **partial …** | Some checks fail, but not all |
| **no difference** | No check fails |
| **incomparable** | The run or the baseline has too few data points, or no baseline run has the metric |
| **ignored** | The metric is set to be ignored |

**Only `regression` fails a run.** Increase, decrease and partial labels are shown, but never fail it.

So a metric can fail a run only when it has a **direction**, higher or lower is better. A metric without one is informational.

A metric with no settings of its own uses anomaly detection's defaults:

- the **median**;
- a percentage threshold of **15%**;
- an IQR multiplier of **2**;
- no absolute threshold;
- **no direction**.

A metric needs at least **2** data points on the run, and on average per baseline run, before it is compared. Your operator can change that default with `ADAPT_MIN_SAMPLE_COUNT`.

### Where settings come from

Anomaly detection uses the most specific settings that exist: those for the **metric** (series), then those for its **panel**, then the defaults.

Settings belong to a system and workload. Settings for the run's own environment beat settings that apply to every environment.

Mapped [Dynatrace hosts](dynatrace-mapping.md), the performance-test dashboards and [anomaly detection templates](#anomaly-detection-templates) come with settings. Other panels start on the defaults.

## Change one metric's settings from a test run

1. On the test run, open the **Results** tab and expand **Anomaly Detection**.
2. Expand the metric's row and select **Statistical Analysis**.
    The drawer shows the thresholds, the test and control values, and where the current settings come from: **Metric-Specific**, **Panel-Level** or **Default**.
3. Select the gear icon (**Configure Metric**).
    The form opens on the settings anomaly detection used for this metric. A metric with no settings of its own shows the defaults.
4. Choose the **Configuration Scope**:
    - **Single Metric**: this series only.
    - **Entire Panel**: every series on the panel.
    - **This Panel On All Dashboards**: the panel with this title on every dashboard of the workload.
5. Set:
    - **Ignore Metric**: leave this metric out of anomaly detection.
    - **Classification Category**: a label such as RED Duration or USE Saturation. It is descriptive and does not change the verdict.
    - **Direction**: **Higher is better** for throughput, **Lower is better** for response times and error counts, or **No direction (informational, never fails a run)**. Only a metric with a direction can fail a run.
    - **Aggregation Method**.
    - **Percentage Threshold (%)**: required, 0 or more. The percentage check is what a regression needs.
    - **IQR Threshold** and **Absolute Threshold**.
    - **Minimum samples**: the fewest data points a series needs before anomaly detection compares it. Leave it empty for the default.
    - **Compare against** (under *When the baseline has no data*): a value to compare with when no baseline run has the series, for example `0` for an error count that should stay at zero. Leave it empty to report incomparable.
6. Select **Save Configuration**, then choose what to do with existing results:
    - **Without updating analysis**: existing results stay as they are and may show as *outdated*.
    - **Update analysis for this test run**.
    - **Update analysis for all test runs**: re-analyses this workload's finished runs since its latest changepoint.

Saving marks the results computed with the old settings as outdated, also the first time a metric or panel gets settings of its own. An outdated result shows a refresh icon on its conclusion. Select it to re-analyse just that metric.

!!! warning "Saving here detaches the panel from its template"
    Settings saved by hand are never overwritten by an anomaly detection template. To hand the metric or panel back, open the form with the **Single Metric** or **Entire Panel** scope and select **Revert to template / defaults**. That removes the settings saved at that scope and marks the results outdated. The metric then uses the panel's settings or the defaults, and a matching template applies again on the next completed run. Revert is refused for a mapped Dynatrace host's own settings, because only remapping the host would recreate them: edit and save those instead.

## Anomaly detection templates

An anomaly detection template applies the same settings to a panel, or to one series of it, in every matching workload. Use templates when the same dashboards are used by many systems.

There are three scopes:

| Scope | Applies to | Where to manage it |
|---|---|---|
| **Profile** | Runs whose tags match the [profile](create-profile.md), in its organization | The profile's **Anomaly detection templates** tab |
| **Organization** | Every run in the organization | **Settings** > **Profiles** > **All runs in &lt;organization&gt;** |
| **Install-wide** | Every run, in every organization | **Settings** > **Profiles** > **All runs on this install** (global admins only) |

Changing templates needs the SLO management permission in the organization. Others can view them.

### Save a metric's settings as a template

On the metric's settings form, select **Save as template**:

1. **Save to**: a profile the run matches, the organization, or (for global admins) the install.
2. **Dashboards**: **This dashboard**, or **Every dashboard with a panel titled "…"**. Choose the title for Dynatrace host and performance-test dashboards, which have a different dashboard per host or scenario.
3. **Series**: **Every series on the panel**, or only this one.
4. Select **Save template**.

The template gets the form's current values. The metric's own settings are not saved by this action.

### Create or edit a template

On a template page, select **Add template**, or **Edit** on a row.

- **Which panels**:
    - **Dashboard UID**: leave it empty for every dashboard that has the panel. Turn on **Regular expressions** to match the UID, and a panel title, as patterns.
    - **By panel id** or **By panel title**: a panel id is only unique within one dashboard, so use the title when there is no UID.
    - **Metric (series) name**: leave it empty for the whole panel. A series template replaces the panel's settings for that series, so set every field it needs.
- **Classification category**.
- **What this template forces**: tick each field the template sets. Unticked fields keep each panel's own value. The fields are:
    - direction: **Lower is better**, **Higher is better** or **No direction (informational, never fails a run)**;
    - **Ignore metric**;
    - aggregation;
    - percentage threshold;
    - IQR threshold;
    - absolute threshold, or **None (clear it)**;
    - **Minimum samples**;
    - **Compare against, with no baseline**.

The **Forces** column of the template list summarises what each template sets. **Copy to another scope** copies a template, for example from a profile to the organization.

Templates marked with a lock come from the installation's `template_ds_compare_configs.yaml` file. Change them in that file, or copy them to another scope and edit the copy. Global admins can **Export YAML** from the install-wide page.

### When templates apply

Templates are applied each time a run of the workload **completes**, just before anomaly detection analyses it, so that run is the first one judged with them. A panel title is matched against the panels collected in the workload's last 10 completed runs.

When several templates match a panel, the more specific one wins, in this order:

1. The dashboard: an exact UID, then a UID pattern, then no UID.
2. The scope: profile, then organization, then install-wide.
3. The panel: panel id, then exact title, then title pattern.

The dashboard comes first, so an install-wide template naming the exact dashboard beats a profile template with no dashboard UID.

A panel follows its template **until someone saves its settings by hand**:

- Editing a template changes every panel it applies to, on each workload's next completed run.
- When a template stops naming a field, the panel gets back the value it had before.
- When no template matches any more, the panel goes back to the settings it had before any template, or to the defaults.
- Deleting a template does the same, on each workload's next completed run.

Hand-saved panels are never touched. That includes settings saved before version 0.2.97.54, because they may contain a hand edit.

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| A metric that got worse shows **increase**, not **regression** | It has no direction. Set **Direction** to **Higher is better** or **Lower is better**, or use a template with a direction. |
| Every small wobble is a regression | The percentage threshold is too low, or was left empty before version 0.2.97.138, which saved it as 0%. Set a realistic value, and add an IQR or absolute threshold. |
| A template change does not reach a panel | The panel's settings were saved by hand. See the warning above, and [Troubleshooting](../troubleshooting.md#a-change-to-a-compare-template-does-not-reach-a-panel). |
| A series reads **incomparable** | Too few data points, or no baseline run has it. Lower **Minimum samples**, or set **Compare against**. |

**Related**

- [Configure anomaly detection](adapt-settings.md)
- [Understand anomaly detection verdicts](../test-runs/understand-adapt.md)
- [Group series](series-grouping.md)
- [Create a profile](create-profile.md)
