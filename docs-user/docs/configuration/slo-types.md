# SLO types reference

Every SLO option and every result an SLO can show. For the steps to create one, see [Define SLOs](define-slos.md).

## Metric SLOs

A metric SLO judges one panel of a dashboard. The panel usually has several **series** (for example one per transaction, host or pod). Perfana summarises each series over the run's [analysis window](../test-runs/analysis-window.md), then compares each summary with the threshold.

### Evaluation Type

| Option | The value judged for each series |
|---|---|
| **Average** (default) | The mean of all its points |
| **Maximum** | The highest point |
| **Minimum** | The lowest point |
| **Last Value** | The most recent point |
| **50th Percentile** | The median |
| **90th**, **95th**, **99th Percentile** | That percentile of its points |
| **Trend** | How fast the series drifts, in % of its mean per hour. See [Trend](#trend-slos) |

On the **Transaction Error Rate** and **Request Error Rate** panels of the performance-test dashboards, **Average** is the failed executions divided by all executions over the window, the same figure the Performance Analysis card shows. The other evaluation types judge the panel's per-interval error-rate points.

### Requirement Operator and Requirement Value

The operator compares each series' value with the **Requirement Value**: less than (default), less than or equal, greater than, greater than or equal, equal to, not equal to.

Type the value with or without a unit. Perfana accepts `ms`, `s`, `m`, `h`, `%`, `b`, `kb`, `mb`, `gb`, `req/s` and `ops/s`, and converts the value to the panel's unit before saving: on a panel in seconds, `500ms` is stored as 0.5. On a panel that shows a fraction as a percentage, `95` is stored as 0.95. A unit that cannot be compared with the panel's, such as `ms` on a percentage panel, is refused. A Trend value is always in %/h and never converted.

### Which series are judged

By default, **every series** on the panel is judged on its own, and the SLO fails if **any** series fails.

- **Match Pattern**: a regular expression. Only series whose names match are judged; for example `^checkout_` or `/api/v1/.*`. An unsafe or invalid pattern is ignored, and then every series is judged.
- **Exclude matching series**: judges every series *except* those matching the pattern.

Series that are not judged are still listed on the run with their value, with **–** as their result, and they cannot fail the SLO. If the pattern leaves nothing to judge, the SLO reads **Not evaluated**.

On a panel with series grouping (for example pods combined into one series per deployment), an SLO judges the individual series (for example each pod), not the groups that anomaly detection compares. Write the match pattern for the individual names.

### Other options

| Option | Effect |
|---|---|
| **Tags** | Labels for filtering SLOs. The tags of failed SLOs are shown on the run. |
| **Average All Values** | Also averages the judged series and fails the SLO if the average fails. A single failing series still fails the SLO. |
| **Use Default If No Data** / **Default Value If No Data** | When the panel has no data at all for the run, judge this value instead, so the SLO passes or fails rather than showing no result. |
| **Apply to analysis timerange only** | Metric SLOs always use the analysis window, whatever this says. |
| **Enabled** (edit only) | A disabled SLO is kept but never evaluated, and produces no result. |

**Average All Values** and **Use Default If No Data** currently take effect only on SLOs that come from a [profile](create-profile.md). On the system's SLO tab they are not yet saved.

## Trend SLOs

A Trend SLO asks whether a series rose or fell during the run, for example memory that keeps growing. Perfana fits a straight line through the series over the analysis window and expresses its slope as a percentage of the series' mean per hour: `+12 %/h` means the series grows by 12% of its average every hour. Positive is rising.

Use it with **less than**, for example *Trend less than 5 %/h* to catch a memory leak.

A slope is only judged when the series clearly follows a line: a correlation of at least 0.5 and at least 10 points. Otherwise the series reads **No clear trend**. It shows its slope, but passes: a noisy series has nothing to flag. These limits are fixed.

On a run, a trend value reads like `+12.3 %/h (r 0.66)`, where *r* is how closely the series follows the line (1 is a perfect line).

While a run is still going, the performance-test series have no trend yet; it is calculated when the run is analysed.

## Aggregated SLOs

An aggregated SLO judges one number for the whole test.

| Metric | Statistic | Threshold in |
|---|---|---|
| **Aggregated transaction response times** (default) | avg, p50, p90, p95 (default), p99, max | milliseconds |
| **Aggregated request response times** | avg, p50, p90, p95, p99, max | milliseconds |
| **Aggregated error percentage** | – | percent |

Operators: `<=` (default), `<`, `>=`, `>`. **Apply to analysis timerange only** (on by default) leaves out requests sent during ramp-up. The metric cannot be changed after creating the SLO. In the list, an aggregated SLO is named after what it checks, for example *P95 Transaction Response Times*.

## Apdex SLOs

An Apdex SLO requires every transaction of the workload to reach a minimum Apdex score.

**Threshold *T*.** Set with **Set Apdex Threshold** on the Performance Analysis card, from 1 to 60,000 ms. A request is *satisfied* at or under *T*, *tolerating* up to 4×*T*, and *frustrated* above. The score is (satisfied + tolerating ÷ 2) ÷ total. A transaction can have its own *T* (**Configure Apdex** in its row menu); otherwise the workload's *T* applies, and without one, 500 ms.

| Option | Default | Effect |
|---|---|---|
| **Minimum Apdex Score Required** | 0.85 | Each transaction's score must be at least this. |
| **Include failed requests in calculation** | off | When off, only successful requests count toward the score. |
| **Apply to analysis timerange only** | on | Leaves out requests sent during ramp-up. |
| **Minimum samples per transaction** | 50 | A transaction with fewer executions (failed ones included) is shown with its score, but is not judged. |

The SLO passes when every judged transaction reaches the minimum. On the run, each transaction shows **Pass**, **Fail**, **Too few** (below the minimum samples) or **N/A**, and its satisfied, tolerating and frustrated counts. If no transaction reaches the minimum samples, the whole SLO reads **Too few samples**.

## Results on a run

On the run's **Service Level Objectives** card, each SLO shows one of:

| Result | Meaning | Fails the run? |
|---|---|---|
| **Pass** | Every judged series or transaction met the requirement. | No |
| **Fail** | At least one did not. | Yes |
| **Not evaluated** | Nothing could be judged, for example because the match pattern excluded every series. | No |
| **Too few samples** | Apdex: no transaction had enough executions. | No |
| **No clear trend** | A Trend SLO result stored by an older version, in which a weak trend was not judged. New runs show **Pass**. | No |
| **⚠ Invalid** | The SLO could not be evaluated, for example *No targets found for processing*. Hover it for the reason. | No |

A Pass or Fail shown with a warning icon is **outdated**: the SLO was changed after this result was stored. Click it to re-evaluate the run with the current settings.

Expand an SLO to see each series with its value and result (**Pass**, **Fail**, **No clear trend**, **Invalid**, or **–** for a series that was not judged), and a chart of the series.

The collapsed card counts passed, failed, invalid and outdated SLOs.

**Related**
- [Define SLOs](define-slos.md)
- [Check SLO results](../test-runs/slo-check-results.md)
- [The Performance Analysis card](../test-runs/performance-analysis.md)
- [Create a profile](create-profile.md)
