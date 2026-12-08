# Elasticsearch log metrics — spec

Status: **implemented**. Tested against a live Grafana 12.4 with an Elasticsearch 8.19 datasource
(the perfana-demo stack, where afterburner-be ships its logs to Elasticsearch through Fluent Bit).
The model is [[Loki Log Metrics (spec)]] with the nouns changed; this page says only where it
differs and why. Everything not mentioned here — series names per application, the cap and
`OTHER`, `error_rate` pooling, the grid, collection paths, the card, baselines, the profile SLO, ADAPT
seeding — behaves as the Loki spec describes.

## Reached through Grafana, never directly

An Elasticsearch connection (`elasticsearch_configs`) is an **Elasticsearch datasource on a Grafana
instance** Perfana already holds credentials for: `grafana_instance_id` + `datasource_uid`. Every call
is `POST /api/ds/query` with Grafana's Elasticsearch query model, which needs `datasources:query`
only (a **Viewer**). The datasource's index pattern is applied by Grafana and never read; the
datasource list comes from `GET /api/frontend/settings` (which also carries `jsonData.timeField`, used
to prefill the connection's time field), falling back to `GET /api/datasources`.

| Call | Query model |
|---|---|
| metric query (collection, preview) | Lucene `query`, `metrics: [count \| avg/sum/max/min \| percentiles]`, `bucketAggs: [terms per grouping field…, date_histogram]` |
| log lines (snapshot), field discovery | `metrics: [{type: 'logs', settings: {limit}}]`, `bucketAggs: []` |
| field values | `terms` on the field + one date_histogram bucket over the window |

### Grafana names a series in the frame name, not in labels

Grafana's Elasticsearch backend returns one frame per series with plain `Time` / `Value` fields and
the terms values only in the frame **name**, space-joined (`INFO afterburner-be`), which is
ambiguous for values with spaces. `esRangeQuery` therefore sets `alias` to `{{term <field>}}` per terms
field joined by `\u001f`, and `framesToSeries(frames, termFields)` splits the name back into labels in
term order. Measured on Grafana 12.4; field labels, should a version send them, still win.

Two more measured facts: a terms aggregation without `order` / `orderBy` settings is refused by
Elasticsearch (Grafana answers 400 `unexpected status code: 400`), so every terms aggregation carries
both; and a date_histogram bucket's key is its **start**, so samples are not moved back a bucket as
Loki's are.

## Schema (migration 1850)

One migration with the final shape of Loki's 1838-1841:

- `elasticsearch_configs` — label, `grafana_instance_id`, `datasource_uid`, `datasource_name`,
  `level_field` (default `level`), `service_field` (default `service`), `message_field` (default
  `message`), `time_field` (default `@timestamp`), `max_concurrent_queries`. No level parser:
  Elasticsearch documents are already structured.
- `elasticsearch_mappings` — `matchers jsonb` (`[{field, op, value}]`, op `= != =~ !~`) and `filter`,
  the canonical `buildFilterQuery(matchers)` Lucene text, which carries the unique slot.
- `elasticsearch_queries` — `query` in place of `logql`; default dashboard label
  `Elasticsearch logs`, artificial dashboard uid `perfana-elasticsearch-<slug>`.
- `elasticsearch_run_patterns`, `_run_samples`, `_run_services` (with `service` and `level_lines`).

Same ownership, RLS, FK indexes and SUT-export rules as the Loki tables.

## Mappings and panel queries are Lucene

A matcher renders as `field:"value"`, `NOT field:"value"`, `field:/regex/` or `NOT field:/regex/`;
values are always escaped literals, negations go last so the filter never starts with `NOT`. A
Lucene regex is anchored to the whole term, like a LogQL matcher. Validation refuses a mapping whose
matchers all accept the empty string.

A panel's `query` is `$entities` (or `$entities[tag]`) followed by an optional Lucene query. Perfana
sends `(<mapping filter>) AND (<panel query>)`. `validateEsQuery` is the boundary: quotes, `/regex/`
literals, parentheses and range brackets must balance, so the panel query cannot close the group it
sits in, and `$` may appear only as `$testRunId` (substituted as a quoted literal, so it is refused
inside a quoted string, a `/regex/` or a range, where the id's own `"`, `/`, `]` or `\` would end or
stretch the token). A range may not contain a `"`: without quotes Lucene's range is exactly the text up
to the first `]` or `}`, which the validator reads, while quoted range terms follow longest-match lexer
rules (`\"` continues one, a mid-term `"` is plain text) that a validator cannot mirror safely. The
same reasoning governs `/regex/`: `/` is never part of a Lucene term, so every unescaped `/` opens one,
and inside it a backslash may only escape `/` (`REGEXPTERM` honours `\/` alone, longest match). A
backslash directly before `$` is refused too, because the substitution is textual.
Unlike LogQL,
Lucene can OR two filters, but each mapping is still queried on its own so a series is attributed to
the mapping it came from (the Loki naming rules); Explore links do OR them (`mergedFilter`).

Aggregations: `count`, `error_rate`, `sum|avg|max|min(field)`, `pNN(field)` (Grafana `percentiles`);
no `bytes`. Grouping fields must be `keyword` (a terms aggregation on `text` fails); a document
without a grouping field lands in the `(none)` bucket through the terms `missing` setting.

Elasticsearch refuses a search with more than `search.max_buckets` (65,536) buckets, so a request
asks for at most 500 time buckets; terms aggregations return at most 100 values per field.

## Levels

The level is a document field. The card's error rate, the starter panels and `error_rate` read
`level_field` directly. Error and warning sample lines match the field in lower, upper and capitalised
spellings of each level (a keyword match is case-sensitive), falling back to a full-text match on the
message field when no level field is set. The connection test (`detectEsLevelField`) tries the
configured field, then `level`, `log.level`, `severity`, `loglevel` and their `.keyword` variants, and
offers the first on which at least half the documents carry error/warn/info/debug/trace.

## Patterns are always sampled

Elasticsearch has no pattern API. The snapshot clusters up to 2,000 sampled error and warning lines
by shape (`lineShape`, shared with Loki) and stores them with `source = 'sampled'`; counts are over
the sample. Their Explore link narrows to the pattern's longest literal parts as phrases on the
message field (`patternFilter`).

## Not done

- No direct-Elasticsearch mode (own host and API key). The client would need an SSRF guard and its
  own credentials; the Grafana path covers the on-prem case.
- Field discovery reads the newest 50 documents of the window: a field that appears only on rare
  documents is not offered (it can still be typed).
- The 100-values-per-terms and 500-buckets-per-request ceilings are fixed.
