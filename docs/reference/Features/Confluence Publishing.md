# Confluence Publishing

Publishes a generated report as a Confluence page (v0.2.97.95, migration 1835). User guide:
`docs-user/docs/integrations/connect-confluence.md`.

## Flow

`POST /api/confluence/reports/:reportId/publish { configId, title? }` runs synchronously:

1. **Authorize.** `ReportGenerationService.assertCanChangeSharing` (test-run:update on the run, the
   bar for sharing, because publishing copies the report out of Perfana). The connection must belong
   to the run's organization, or 400.
2. **Render charts** in perfana-report (`ConfluenceRenderProcessor`, queue
   `perfana-report-confluence-render`). Confluence storage format has no inline SVG and the API image
   is distroless with no fonts, so the SVGs are screenshotted (2x) in the Chrome that prints PDFs and
   replaced by `<img data-confluence-chart="N" width="W">`. SVGs under 120x60 are icons and are left
   for the converter to drop.
   **The result is not the job's return value**: BullMQ copies return values into its events stream,
   which keeps thousands of entries, and a rendered report is MBs. The job writes
   `confluence-render:<jobId>` with a 600 s TTL and returns the key; the API reads and deletes it.
   The API waits 180 s (`RENDER_WAIT_MS`) and answers 503 after that. The processor (concurrency 1)
   fails any job queued longer ago than the same 180 s (`API_RENDER_WAIT_MS`, a twin constant: keep
   the two equal) instead of rendering it, so a backlog of abandoned jobs never holds the slot a
   retry is waiting for.
3. **Convert** (`apps/api/src/modules/confluence/storage-format.ts`): one generic HTML-to-storage
   converter, not a Confluence variant per renderer. Headings, paragraphs, lists, tables (only
   `colspan`/`rowspan` kept), `http(s)` links, `<details>` → `expand` macro, `data-pill` spans
   (`pill()` in `report-style.ts`) → `status` lozenges, chart images → `<ac:image><ri:attachment>`.
   Scripts, styles, form controls, `opacity="0"` hover readouts, `display:none` and the print header
   are dropped; unknown elements are unwrapped. **Label/value tiles** (a block of 2-4 text-only
   children with a short first label: the run summary, stat cards, the Apdex scenario metrics) are
   gathered across sibling rows and HTML comments into one table: across (labels as a header row)
   when there are at most 8 with short values, down (one label/value row each) otherwise; a lone
   tile reads "**Label**: value"; inside a table cell the rule is off, so a Comparisons cell stays
   lines. The chart series tables (CSS grids with ARIA `role="table"/"row"/"cell"`) become real
   tables, the swatch a coloured ■, or "- -" for a dashed baseline. Lozenges come from `data-pill`
   (`pill()`, `deltaChip()`), `.badge-*`, or — for a report generated before `data-pill` existed,
   since report HTML is stored — a pill-shaped span in one of the five `PILL_FILLS` colours. The
   Comparisons "Show rows" filter (`.report-band-filter`) is dropped; expand titles join the
   summary's parts with " · ". Output is built by hand as XHTML (escaped, every tag closed).
4. **Resolve the parent page.** The connection's `parent_page_id` (NULL = space root), or, when the
   report's system sets a page path for this connection in `systems_under_test.confluence_parent_pages`
   (v0.2.97.97, migration 1836), that path below it — see "Per-system parent pages".
5. **Upsert the page.** Cloud uses REST v2 (`/wiki/api/v2/pages`; Atlassian is retiring v1 content
   endpoints there), Data Center v1 (`/rest/api/content`). A report republished to the same
   connection updates `confluence_page_id` as version n+1, but only while that page still sits in
   the connection's configured space: a page id is unique only within one Confluence, so after the
   connection is pointed at another host or space the stored id could name an unrelated page.
   A page that 404s or is outside the space gets a new page instead.
6. **Record the page** (`confluence_config_id`, `confluence_page_id`, `confluence_page_url` on
   `generated_reports`) straight after the upsert, before any upload. If the upload then fails, a
   retry updates this page rather than creating a second one, which Confluence would refuse anyway
   because titles are unique per space.
7. **Upload charts**, 10 files per request with `X-Atlassian-Token: no-check`, so republish is
   idempotent. Cloud: one v1 `PUT .../child/attachment` per batch (create-or-replace by filename).
   Data Center has **no** PUT on that collection and answers 405 (fixed in v0.2.97.97; the local mock
   accepted it, which is how it shipped): the page's attachments are listed once, new files are
   POSTed to the collection, and a file already there is replaced through
   `POST .../child/attachment/{id}/data` (a second POST of the same name is refused).
8. Stamp `confluence_published_at` once the uploads succeed. A page recorded with no
   `confluence_published_at` (or an older one) is a publish whose upload failed.

## Per-system space

`systems_under_test.confluence_space_keys` (connection id to space key, migration 1868) replaces the connection's `space_key` for a system's reports. `spaceFor` drops the connection's parent page when the space differs, since that page is in the other space; the system's page path then starts at the root. Changing it needs `integration:confluence:update`, unlike the page path, because it picks another place the shared account can write. `GET /confluence/reports/:reportId/configs` lists a report's connections with the space that applies.

## Per-system parent pages

`systems_under_test.confluence_parent_pages` (jsonb, default `{}`) maps a connection id to a page
path such as `Performance / MyApp`, edited in the system's **Confluence** settings tab (shown only
when a Confluence connection exists) and saved through `PATCH /api/systems-under-test/:id`, which
replaces the whole map. `normalizeConfluenceParentPages` validates it (a refusal is a 400 with the reason; `null` clears the map): keys must be uuids, at most 10
levels of at most 255 characters, an empty path removes the entry, paths are stored as `A / B / C`.

On publish `ensurePagePath` (`confluence.client.ts`) walks the titles down from the connection's
parent page, creating each missing level with a `children` macro body. Four things to know:

1. **A page directly under the previous level wins; failing that, the space's ONLY page of that
   title is used if it sits below the connection's parent page** (anywhere, when the connection has
   none; v0.2.97.99). Nothing outside that parent is adopted, so a report cannot land under an
   unrelated page. On Cloud the v2 search returns only a page's parent, so below a configured parent
   only a direct child of it qualifies. Until then a level matched only a direct child,
   so on Data Center, where titles are unique per space and a page made in the UI sits under the
   space homepage rather than at the root, an existing `Perfana` was missed, re-created, and the
   publish failed with "A page with this title already exists". With two or more same-titled pages
   (Cloud allows that) and none in the expected place, a new level is created.
2. **At the space root on Cloud, a page under the space homepage counts as root-level**, because
   Cloud files top-level pages under the homepage (`homepageId` from `GET /api/v2/spaces`).
3. **Republishing never moves a page, and never walks the path.** `upsertPage` resolves the parent
   (`resolveParentPageId`) only when it creates a page, so a report published before keeps its page
   where it is when the path changes, and its republish neither creates container pages nor fails on a
   Data Center title clash in the new path. A first publish whose title already names a page
   directly under the resolved parent updates that page as a new version instead of failing on the
   duplicate title, but only when its body carries the publish banner (`PERFANA_PAGE_MARKER`, the
   banner's opening words) — i.e. Perfana published it (v0.2.97.99). A page someone wrote by hand,
   or one anywhere else, is never overwritten; the create then fails with Confluence's message. Only new reports (or one whose page was deleted) land
   under the new path. Two first publishes of one system at the same moment can create the same
   container twice on Cloud, which allows duplicate titles; Data Center refuses the second.
4. **A map on the system, not a table.** It is edited and deleted with the system, travels in the
   SUT export, and a key naming a connection that does not exist (deleted, or from another
   environment after an import) is ignored. `/` is the separator, so a title containing `/` cannot
   be a level.

## Connections

`confluence_configs` is org-owned (RLS, four standard policies), modelled on `splunk_configs`:
token encrypted by the entity transformer and masked as `[MASKED]` on read; changing the URL needs
the token re-entered; `integration:confluence:{create,update,delete}` capabilities; optional org
proxy; `redirect: 'error'` so the token only reaches the configured host. Auth: Cloud = Basic
`email:apiToken`, Data Center = Bearer personal access token (Confluence 7.9+). Server/DC older than
7.9 (no PATs, basic auth with a password) is not supported.

**Address check** (v0.2.97.203): the same as Jira's, `common/security/guarded-fetch.ts`. A host that is, or resolves to, a private address is refused at connect time unless it is in `INTEGRATION_ALLOWED_HOSTS`; through the organization proxy only the literal check applies. The stored URL is checked again on every use, since connecting to an IP address does no lookup. Chart uploads are serialised before the request, because the `undici` package's `fetch` does not know Node's `FormData`.

## Known limits

- **Synchronous.** Render + page + uploads in one request. A report with very many charts can trip a
  reverse proxy's read timeout; the upgrade is a queue with a status column.
- **Static copy.** No hover readouts or row filters; the page's info banner links to the test run.
- **Verified against mocks and real Chrome only**, not yet against a live Confluence Cloud or Data
  Center instance.
- `generated_reports` travels in the SUT export, so an imported report carries a
  `confluence_config_id` that does not exist in the target; the next publish just creates a page.
