# Set up alert filters

An alert filter acts on the Grafana and Alertmanager alerts of a system under test that carry a certain tag. It can do one of two things:

- **Omit tag** removes the tag from the alert before Perfana saves it. The alert still shows on the run's [Events](../test-runs/results-cards.md#events) card.
- **Abort run** aborts the running tests the alert belongs to.

**Before you start**

- Alerts must reach Perfana and match a running test. See [Set the alert labels](create-system-under-test.md#set-the-alert-labels).

**Steps**

1. [Open the system's configuration](create-system-under-test.md#find-a-system-and-open-its-configuration) and select the **Alerts** tab.
    The **Alert filters** table lists every filter that acts on this system.
    ![The Alert filters table on the Alerts tab, with the Add filter button](../assets/alert-filters.png)
    *Figure: the alert filters of a system.*

2. Select **Add filter** and choose the **Action**.

3. Choose the **Alert source**. Take **Alertmanager** for alerts from Prometheus Alertmanager and from Grafana's unified alerting, which sends in the same format. Take **Grafana** only for Grafana's legacy alerts.

4. Enter the **Tag key**, for example `severity`. Enter a **Tag value**, for example `critical`, or leave it empty to match any value.
    ![The Add alert filter dialog](../assets/alert-filter-dialog.png)
    *Figure: the alert filter form.*

5. Choose what the filter **applies to**: this system, or all systems in the organization. For this system you can limit it to one **Environment** and one **Workload**.

6. Select **Add**. The filter works from the next alert on.

**Filters for all systems**

A filter for all systems in the organization is listed on the Alerts tab of each of them, with **All systems** under **Applies to**. Deleting it on one system deletes it for all.

**Delete a filter**

Select the delete icon on the filter's row and confirm. Deleting a system also deletes the filters that apply to that system only.

**Good to know**

- An alert of a system that a run monitors through [`additionalSutMonitoring`](create-profile.md) never aborts that run.
- The table shows the filters of all environments and workloads, whatever **Configuration Scope** says.

**Related**

- [Create a system under test](create-system-under-test.md)
- [Events card](../test-runs/results-cards.md#events)
