# Understand anomaly detection verdicts

Anomaly detection, Perfana's automated regression detection, compares each metric of a test run with a control group of earlier runs of the same system, environment and workload. It then decides whether the run regressed.

Every metric series counts: the load-test results, Grafana and Dynatrace metrics, and the log metrics collected from [Splunk](../integrations/connect-splunk.md), [Loki](../integrations/connect-loki.md) and [Elasticsearch](../integrations/connect-elasticsearch.md), such as error lines or error rate per service. Out of the box, more error lines and a higher error rate on the Loki and Elasticsearch starter panels count as a regression. Other log panels are reported but cannot fail a run until you give them a **Direction**; see [Tune anomaly detection per metric](../configuration/tune-adapt.md).

**Before you start**

- Open a test run that has finished and been analysed. See [Read a test run](read-a-run.md).

## Read the card

On the test run, open the **Results** tab. The **Anomaly Detection** card shows:

![The Results tab with the collapsed Anomaly Detection card: 70 regressions detected and a badge per conclusion](../assets/run-adapt.png)
*Figure: the Anomaly Detection card on the Results tab, collapsed. Click it to expand the table of results.*

- the number of **Regressions Detected**;
- a badge per conclusion, with a count. Click one to filter on it.

Other badges:

| Badge | Meaning |
|---|---|
| **Baseline mode** | The run is in Baseline mode and cannot fail on anomaly detection. See [Configure anomaly detection](../configuration/adapt-settings.md). |
| **Changepoint** | A new baseline starts at this run. |
| **N unresolved** | Regressions from earlier runs that are still there. |
| **outdated** | Settings changed since these results were calculated. |
| **Feedback required**, **Accepted**, **Confirmed regression** | The feedback state of the run. |

Expand the card to see one row per metric. The columns are Dashboard, Panel, Metric, Classification, Conclusion, Test Value, Control Group and Difference. Filter by dashboard, panel, classification or conclusion, or search.

The Difference column is red when the value went up and green when it went down, whatever the metric's direction. The Conclusion is what counts.

A Control Group value captioned **configured** means no baseline run had the series. It is compared with a value set in its anomaly detection settings instead.

## Conclusions

| Conclusion | Meaning | Fails the run? |
|---|---|---|
| **regression** | Clearly worse than the baseline | Yes |
| **improvement** | Clearly better | No |
| **increase** / **decrease** | Clearly different, but the metric has no direction (higher or lower is better), so anomaly detection cannot say worse or better | No |
| **partial regression**, **partial improvement**, **partial increase**, **partial decrease** | Some checks found a difference, not all | No |
| **no difference** | In line with the baseline | No |
| **incomparable** | Too few data points on the run or in the baseline, or no baseline run has this series | No |
| **ignored** | The metric is set to be ignored | No |

The run regresses on anomaly detection when at least one metric is a **regression**, or when a regression from an earlier run is still unresolved. Combined with the SLO results, that decides whether the run passes.

To change how a metric is judged, expand its row, select **Statistical Analysis** and the gear icon. See [Tune anomaly detection per metric](../configuration/tune-adapt.md).

## Give feedback

When anomaly detection finds regressions on a run whose SLOs did not fail, a banner asks for feedback on the run as a whole:

- **Mark as Variability**: the differences are acceptable. The run passes on anomaly detection and stays in later baselines.
- **Mark as Regression**: the run really is worse. It fails and is left out of later baselines.
- **Mark as Changepoint**: performance changed permanently on purpose. A new baseline starts at this run.

Without feedback, the run joins later baselines as it is.

The **Unresolved Regressions** tab lists regressions first seen in earlier runs that this run still shows. You can mark them as variability, accept them as a regression, or mark a changepoint.

For what each choice does to later runs, see [Configure anomaly detection](../configuration/adapt-settings.md#give-feedback-on-a-run).

## When there is no result

- **While the run is going**, the card says results will be available after the test run has finished.
- **With no usable baseline**, the card explains why instead, for example because the run is a changepoint or the baseline runs were too short. See [When anomaly detection has no baseline](../configuration/adapt-settings.md#when-anomaly-detection-has-no-baseline).

**Troubleshooting**

| Symptom | Cause and fix |
|---|---|
| A slower run passes on anomaly detection | The workload may be in Baseline mode, the default for a new workload. Switch it to **Regression** on the system's **Anomaly detection** tab. Or **Fail the test run on a regression** is off there. Or the metric has no direction: it then reads **increase**. |
| Many series read **incomparable** | They have too few data points, or are new or renamed. See [Troubleshooting](../troubleshooting.md#a-series-reads-incomparable-in-anomaly-detection). For Kubernetes pods, use [series grouping](../configuration/series-grouping.md). |
| A known, intended change keeps failing runs | Mark the first run after the change as a changepoint. |

**Related**

- [Configure anomaly detection](../configuration/adapt-settings.md)
- [Tune anomaly detection per metric](../configuration/tune-adapt.md)
- [Check SLO results](slo-check-results.md)
- [Concepts](../concepts.md)
