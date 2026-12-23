# Check SLO results

See whether a test run met the thresholds you set, using pass/fail check results, the Apdex score, and metric series.

**Before you start**

- You need an open test run. See [Read a test run](read-a-run.md).
- SLOs must be defined for the system or workload. See [Define SLOs](../configuration/define-slos.md).

**Steps**

1. On the test run, open the **Results** tab.
    You see the run's result sections.
2. Go to the **Service Level Objectives** section.
    You see a list of check results, each marked as passed or failed.
    ![The Service Level Objectives section listing checks with Pass or Fail results](../assets/run-slo.png)
    *Figure: Service Level Objectives - each check's requirement and Pass/Fail result.*
3. Read each **check result**. A check compares a measured value against the threshold you defined.
    **Fail** (red) means the run missed that target; **Pass** means it met it. A result can also read **Not evaluated**, **Too few samples** or **⚠ Invalid**, and a Pass or Fail with a warning icon is outdated because the SLO changed afterwards; click it to re-evaluate. Every result is explained in [Results on a run](../configuration/slo-types.md#results-on-a-run).
4. For an Apdex SLO, read each transaction's **Apdex** score, a value from 0 to 1 that summarises how satisfying response times were, and its **Pass**, **Fail** or **Too few** result.
    A higher score means more requests were fast enough. **Too few** means the transaction ran too rarely to be judged; it cannot fail the SLO.
5. Expand a check to see each **series** it judged, with its value and result, and a chart of the series over the run.
    A series shown with **–** was not judged, usually because the SLO's match pattern left it out.

**Result**
You know which targets the run met or missed, its Apdex score, and how each measured metric behaved.

**Troubleshooting**

- *No checks appear* — no SLOs are defined for this system or workload yet. See [Define SLOs](../configuration/define-slos.md).
- *A check shows no data* — the metric may not have been collected. Use **Re-fetch** from the run's actions menu to pull the metrics again. See [Re-evaluate or re-fetch a test run](reevaluate-and-refetch.md).
- *A check on a panel with series grouping could not be evaluated* — SLOs judge each individual series (for example each pod), not the grouped series anomaly detection compares. A match pattern written for group names, such as `\(avg\)$`, matches nothing; change it to match the pod names. Re-evaluate the run to replace results stored before this behaviour.

**Related**

- [Define SLOs](../configuration/define-slos.md)
- [SLO types reference](../configuration/slo-types.md)
- [Understand anomaly detection verdicts](understand-adapt.md)
- [Concepts](../concepts.md)
