# Omit alert tags and abort runs on alerts

The **Alerts** tab of a system under test has two sections that act on its Grafana and Alertmanager alerts:

- [**Omit tags from alerts**](#omit-tags-from-alerts) removes a tag you do not want to see from the events Perfana saves.
- [**Abort test runs on alerts**](#abort-test-runs-on-alerts) stops a running test when a serious alert fires.

They work independently. A tag that is omitted can still abort a run, because abort rules look at the alert as it arrived.

**Before you start**

- Alerts must reach Perfana and match a running test. See [Set the alert labels](create-system-under-test.md#set-the-alert-labels).
- [Open the system's configuration](create-system-under-test.md#find-a-system-and-open-its-configuration) and select the **Alerts** tab.

![The Omit tags from alerts and Abort test runs on alerts sections on the Alerts tab](../assets/alert-filters.png)
*Figure: the two sections, each with its own rules.*

## Omit tags from alerts

An omit rule removes one tag from an alert before Perfana saves it. The alert itself still shows on the run's [Events](../test-runs/results-cards.md#events) card. Use it for tags that only add noise, such as `pod`.

1. Under **Omit tags from alerts**, select **Add omit rule**.
2. Choose the [alert source](#alert-source).
3. Enter the **Tag key**, for example `pod`. Enter a **Tag value** to remove the tag only when it has that value, or leave it empty to remove it always.
4. Choose [what the rule applies to](#what-a-rule-applies-to).
5. Select **Add**. The rule works from the next alert on.

## Abort test runs on alerts

An abort rule aborts the running tests an alert belongs to when the alert carries a certain tag. Perfana ends such a run at that moment and analyses it. perfana-cli stops the load test on its next keep-alive.

1. Under **Abort test runs on alerts**, select **Add abort rule**.
2. Choose the [alert source](#alert-source).
3. Enter the **Tag key**, for example `severity`. Enter a **Tag value**, for example `critical`, or leave it empty to abort on any value.
    ![The Add abort rule dialog](../assets/alert-filter-dialog.png)
    *Figure: the abort rule form.*
4. Choose [what the rule applies to](#what-a-rule-applies-to).
5. Select **Add**. The rule works from the next alert on.

An alert of a system that a run monitors through [`additionalSutMonitoring`](create-profile.md) never aborts that run.

## Settings both kinds of rule share

### Alert source

Take **Alertmanager** for alerts from Prometheus Alertmanager and from Grafana's unified alerting, which sends in the same format. Take **Grafana** only for Grafana's legacy alerts.

### What a rule applies to

A rule applies to this system, or to all systems in the organization. For this system you can limit it to one **Environment** and one **Workload**.

A rule for all systems is listed on the Alerts tab of each of them, with **All systems** under **Applies to**. Deleting it on one system deletes it for all.

The tables show the rules of all environments and workloads, whatever **Configuration Scope** says.

### Delete a rule

Select the delete icon on the rule's row and confirm. Deleting a system also deletes the rules that apply to that system only.

**Related**

- [Create a system under test](create-system-under-test.md)
- [Events card](../test-runs/results-cards.md#events)
