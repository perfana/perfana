# Add Grafana dashboards to a system

The Grafana dashboards of a system decide which server-side metrics Perfana collects for its test runs: CPU, memory, JVM, database or anything else your Grafana shows. Perfana collects every panel of each dashboard for the run's time window, analyses the series with anomaly detection, and makes them available to SLOs, Graphs, Trends, Compare and reports.

Dashboards are set per **system and environment**. All workloads of that environment use the same dashboards.

Dashboards Perfana creates itself, for Dynatrace hosts, performance-test metrics, Splunk, Loki and Elasticsearch, are not listed on this tab and are not counted or copied by it: they are configured in their own tabs.

**Before you start**

- Your organization has a [Grafana connection](../integrations/connect-grafana.md).
- The panels you want collected give their queries a **legend format**. See [Dashboard requirements](../integrations/connect-grafana.md).

## Add a dashboard

1. Open the system's configuration (**Systems Under Test** > **Configuration**) and, under **Configuration Scope**, choose the **Environment**.
    The **Grafana dashboards** tab opens first. The **Workload** choice does not affect this tab.
    ![A system's configuration page with the Configuration Scope selectors and the Grafana Dashboards tab open](../assets/sut-config.png)
    *Figure: the Grafana dashboards tab.*
2. Select **Add Dashboard**. It is above the table, or in the notice when the environment has no dashboards yet.
    The **Add Dashboard Configuration** dialog opens.
3. In **Select Grafana Dashboard**, pick the dashboard. The list holds the dashboards of every Grafana connection in your organization; each shows its folder path and data source type.
    If the list is empty, the dialog says why: the organization has no Grafana connection yet, a connection did not answer (it is named), or the connections hold no dashboards Perfana has synchronised.
4. Check the **Dashboard Label**. It defaults to `<dashboard name> - <environment>`.
    The label is how the dashboard is named everywhere in Perfana: on charts, in SLOs, in anomaly detection results and in reports. Choose it with care: renaming later does not rename the series already collected.
5. Under **Configure Variables**, set a value for each of the dashboard's template variables.
    - Perfana fills in `system_under_test` with the system name and `test_environment` with the environment, and picks a variable's value when it has only one.
    - Pick a value from the list, or type one. Values are looked up in Grafana for custom, constant and interval variables, and for query variables on InfluxDB and Prometheus data sources. For other variables, type the value.
    - To use the variable's **All** value, type `All`.
6. Select **Add Dashboard**.

If the dashboard cannot be saved, the dialog stays open and shows the reason. The common one is a duplicate: one environment cannot hold the same Grafana dashboard twice under the same label. Choose another label, or edit the existing configuration.

The dashboard appears in the table. It is collected from the next test run of this environment on.

!!! warning "Only the first value of a variable is used"
    The variable fields accept several values, but Perfana collects with the **first** one only. The field says so as soon as it holds more than one value and strikes through the rest, and the table shows the first value with *(+N ignored)*. To collect several pods, hosts or services, use a single value that matches them all, such as `All` or a regular expression, and give the panel's queries a legend format that tells the series apart. [Group series](series-grouping.md) can then combine them again where you need one line.

    A variable left empty uses its **All** value when the dashboard allows **All**, otherwise the value currently selected in the Grafana dashboard.

The same dashboard can be added more than once with different labels and variable values, for example once per service on a shared dashboard.

## Change a dashboard

In the dashboard's row, select **Edit Configuration**. You can change the **Configuration Label** and the values of the **Dashboard Variables**. A variable whose Grafana definition allows it offers **All**. The dashboard itself cannot be changed: delete it and add the other one. If saving fails, the dialog stays open and shows the reason.

The dialog also holds the **Series grouping** rules for the workload chosen under Configuration Scope; see [Group series](series-grouping.md).

A change applies to test runs collected afterwards. To apply it to a run that was already analysed, re-evaluate that run with **force re-fetch**, while Grafana's data source still holds its time window; see [Re-evaluate or re-fetch a run](../test-runs/reevaluate-and-refetch.md).

## View a dashboard in Grafana

In the dashboard's row, select **View in Grafana**. The dashboard opens in a new tab at the Grafana connection's browser address (its *client URL*), with the system, the environment and the configured variable values filled in. The button is disabled when the connection has no client URL or no longer exists.

## Find dashboards

Search by name, label or tag in the search box, or select tags under **Filter by Tags**. With several tags selected, a dashboard matching any of them is shown. Tags are copied from Grafana when the dashboard is added.

## Copy dashboards to another environment or system

Select **Copy all to...**, or select rows and choose **Copy selected to another scope**. In **Copy dashboards**, choose **Another environment** or **Another system** and the target. Both copy only the dashboards shown in the table. A dashboard with the same Grafana dashboard and label already at the target is skipped, unless you switch on **Overwrite existing items**. The result says how many were copied and skipped.

## Delete a dashboard

In the dashboard's row, select **Delete Configuration**.

!!! danger "Deleting removes its results from every run"
    Deleting a dashboard from the system also deletes, for **all existing test runs** of that environment, the dashboard's statistics, anomaly detection results and change points, and every **SLO** defined on it. This cannot be undone. Its panels no longer appear on any run.

The dialog offers **Also delete <dashboard> from Grafana** only when no other configuration uses the same Grafana dashboard: no other environment of this system and no other system, in any organization. Dashboards deleted together count as unused by each other, so deleting a dashboard from every environment at once still offers it. Otherwise the dashboard stays in Grafana.

To delete several, select their rows and choose **Delete selected**. Batch deletes run in the background; each row shows **Queued for deletion**, **Deleting…** or **Deletion failed**. If the batch cannot be queued, the dialog stays open and shows why.

## Troubleshooting

- *The dashboard list in Add Dashboard is empty.* The dialog says why. Check the connection under [Integrations](../integrations/connect-grafana.md).
- *"This environment already has this Grafana dashboard configured under the same label".* Choose another label, or edit the existing configuration.
- *"Could not load values from Grafana".* The message says why. Type the values instead; collection does not depend on the lookup. If it says the variable is not in the stored dashboard, the dashboard changed in Grafana since Perfana last read it.
- *A panel collects nothing.* Check the variable values in the row against what the Grafana dashboard shows with the same values. Only the first value of each variable is used.
- ***View in Grafana** is greyed out.* The Grafana connection has no client URL, or was deleted. Set the client URL under [Integrations](../integrations/connect-grafana.md), or open the dashboard from the run's [Dashboards card](../test-runs/results-cards.md).

## Related

- [Connect Grafana](../integrations/connect-grafana.md)
- [Create a profile](create-profile.md)
- [Group series](series-grouping.md)
- [Define SLOs](define-slos.md)
