-- Retention sizing follow-up: three independent, read-only queries (6-8).
-- Run each one on its own.


-- =====================================================================
-- Query 6: compression state of the newest raw chunks, and the largest
-- (are recent chunks compressed? is the 7 GB requests_error chunk?)
-- =====================================================================
SELECT c.hypertable_name,
       c.chunk_name,
       c.range_start,
       c.range_end,
       c.is_compressed,
       pg_size_pretty(d.total_bytes) AS size,
       d.total_bytes AS size_bytes
FROM timescaledb_information.chunks c
JOIN LATERAL chunks_detailed_size(format('public.%I', c.hypertable_name)::regclass) d
  ON d.chunk_schema = c.chunk_schema AND d.chunk_name = c.chunk_name
WHERE c.hypertable_name IN ('ds_metrics', 'requests_raw', 'transactions', 'requests_error')
  AND (c.range_end > now() - interval '10 days' OR d.total_bytes > 1000000000)
ORDER BY c.hypertable_name, c.range_start;


-- =====================================================================
-- Query 7: compression / retention / refresh jobs and whether they succeed
-- =====================================================================
SELECT j.job_id,
       j.proc_name,
       j.hypertable_name,
       j.schedule_interval,
       j.config,
       s.last_run_status,
       s.last_successful_finish,
       s.next_start,
       s.total_runs,
       s.total_failures
FROM timescaledb_information.jobs j
LEFT JOIN timescaledb_information.job_stats s ON s.job_id = j.job_id
WHERE j.proc_name IN ('policy_compression', 'policy_columnstore', 'policy_retention', 'policy_refresh_continuous_aggregate')
ORDER BY j.proc_name, j.hypertable_name;


-- =====================================================================
-- Query 8: continuous aggregate size by week of bucket, and compression
-- (how fast the aggregates grow per week)
-- =====================================================================
SELECT ca.view_name,
       date_trunc('week', c.range_end)::date AS week,
       count(*) AS chunks,
       bool_or(c.is_compressed) AS any_compressed,
       pg_size_pretty(sum(d.total_bytes)) AS size,
       sum(d.total_bytes) AS size_bytes
FROM timescaledb_information.continuous_aggregates ca
JOIN timescaledb_information.chunks c
  ON c.hypertable_schema = ca.materialization_hypertable_schema
 AND c.hypertable_name = ca.materialization_hypertable_name
JOIN LATERAL chunks_detailed_size(format('%I.%I', ca.materialization_hypertable_schema, ca.materialization_hypertable_name)::regclass) d
  ON d.chunk_schema = c.chunk_schema AND d.chunk_name = c.chunk_name
WHERE ca.view_name IN ('requests_raw_5s', 'requests_raw_passed_5s', 'transactions_5s', 'transactions_passed_5s')
GROUP BY ca.view_name, date_trunc('week', c.range_end)
ORDER BY ca.view_name, week;
