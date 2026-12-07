# Configure Grafana dashboards

The **Grafana dashboards** tab of a system's configuration lists the Grafana dashboards Perfana collects metrics from for one environment. Every test run of that environment collects from them, whatever its workload. Dashboards Perfana creates itself, for Dynatrace hosts, performance-test metrics, Splunk and Loki, are not shown here: they are configured in their own tabs.

Open it from **Systems Under Test** > **Edit Config**, choose the **Environment** under **Configuration Scope**, and open the **Grafana dashboards** tab.

## Add a dashboard

1. Select **Add Dashboard**. It is above the list, or in the notice when the environment has no dashboards yet.
2. Under **Select Grafana Dashboard**, pick a dashboard. The list holds the dashboards of every Grafana instance in the system's organization.
    If the list is empty, the dialog says why: the organization has no Grafana instance yet (add one under **Integrations**), an instance did not answer (it is named), or the instances hold no dashboards Perfana has synchronised.
3. Check the **Dashboard Label**. It defaults to *dashboard name - environment*.
4. Fill in the dashboard's **variables**. Perfana proposes the values Grafana offers and preselects the system and environment variables. You can type a value that is not offered.
5. Select **Add Dashboard**.

If the dashboard cannot be saved, the dialog stays open and shows the reason. The common one is a duplicate: one environment cannot hold the same Grafana dashboard twice under the same label. Choose another label, or edit the existing configuration.

### Only the first value of a variable is used

A variable field accepts several values, but collection substitutes **only the first** into the dashboard's queries. The field says so as soon as it holds more than one value and strikes through the rest, and the list shows the first value with *(+N ignored)*. To collect for several values, add the dashboard once per value under different labels, or use **All** where the dashboard offers it.

## Edit a dashboard

Select the pencil on its row to change the label, the variable values or its [series grouping](series-grouping.md). A failed save shows its reason in the dialog, which stays open.

## View a dashboard in Grafana

Select the monitor icon on its row. The dashboard opens in a new tab on the Grafana instance's browser address (its *client URL*), with the system, environment and the configured variable values filled in. The button is disabled when the instance has no client URL or no longer exists.

## Copy dashboards to another system or environment

Select rows and choose the copy icon, or, with nothing selected, **Copy all to...**. Both count and copy only the dashboards shown in the list.

## Delete dashboards

Select the bin on a row, or select rows and choose the bin in the toolbar. A batch delete runs in the background, and each row shows *Queued for deletion*, *Deleting...* or *Deletion failed* until it is gone. If the batch cannot be queued, the dialog stays open and shows why.

Perfana offers **Also delete from Grafana** only when no other configuration uses the same Grafana dashboard: no other environment of this system, no other system, in any organization. Dashboards deleted together count as unused by each other, so deleting a dashboard from every environment at once still offers it. Otherwise the dashboard stays in Grafana.
