# Jira Issues

Creates a Jira issue from a test run or a published investigation, or adds the run to an existing issue as a comment, and shows the run's issues with their live status. Cloud and Data Center 8.14+. Operator guide: `docs-user/docs/integrations/connect-jira.md`. Code: `apps/api/src/modules/jira/`, `apps/web/app/test-runs/[id]/components/jira/`.

## Data

| Table (migration 1866) | Holds |
|---|---|
| `jira_configs` | An organization's connections; `api_token` is encrypted, answers carry `[MASKED]` |
| `test_run_issues` | Key, URL and summary of each created or linked issue. Deleted with its run; survives its investigation or connection |

Neither table is in the SUT export: a link names a connection that is not exported.

## Rules worth keeping

- **One shared account per organization** reports every issue. The service appends "Created from Perfana by …" (a comment: "Posted from …") itself, so the caller cannot leave it out or forge it.
- **Creating needs `test-run:update`** on the run, like publishing a report. The connection must belong to the run's organization. The in-app agent (`viaAgent`) and API keys are refused; a key may only list a run's issues.
- **Only a published investigation** can be used: a draft may be private to its author.
- **An existing issue gets a comment, then the link.** `GET /jira/test-runs/:id/issues/search?configId=&q=` searches by key, start of a key, address (it must be on the connection's host) or words of the title. JQL cannot search the start of a key, so that part filters the 50 issues changed last; a whole key is always looked up. Cloud is searched through `/search/jql`, Data Center through `/search`. `POST …/issues/link` places the comment and saves a `test_run_issues` row. A refused comment saves nothing. The same run and issue twice is a 409, unless a report is sent: that is commented and the existing row is kept. It is checked on the key Jira answers with, since a moved issue still answers to its old key. The check is a read and has no unique index behind it, so two people adding at the same moment can both comment.
- **A system can have its own project** per connection: `systems_under_test.jira_project_keys` (connection id to key, migration 1868), set on the system's **Jira** tab. `configFor` hands the rest of the service a copy of the connection with that `project_key`; the copy is never saved. Changing it needs `integration:jira:update`, checked in `SystemsUnderTestService.update`, because it decides whose issue titles the shared account shows. `GET /jira/test-runs/:id/configs` lists a run's connections with the project that applies.
- **The text field is the report sections' `MarkdownField` with `JIRA_SYNTAX`**, so its buttons write wiki markup and the text needs no conversion. Its preview is Perfana's own rendering (`JiraMarkup.tsx`), of what is in the field, without a call to Jira. It covers what `issue-content.ts` and `storage-to-wiki.ts` write plus common marks: when those start writing another construct, add it there too. It builds React elements only, since the text holds other people's comments. Charts are placeholders, because the draft returns no images.
- **Existing issues only in that project.** The shared account may see projects the user may not, and a search shows titles. The key is checked as entered and again as Jira answers it, before anything is returned or sent. Creating is not limited: it shows no existing issue.
- **The comment opens with the verdict** (`runResult`, drafted with `asComment`). An SLO without a verdict and a run ADAPT could not compare are named as such, never counted as passed. The issue's status is never changed.
- **Charts for a comment are attached first**, under names holding the report's id: a comment can then show them on Cloud without a second save, and an earlier report's `chart-001.png` on the same issue is not shown instead.
- **Draft, then create.** `POST …/draft` builds the text and stores nothing; `POST …/issues` sends what the user left in the fields.
- **Tables come from the report.** Failed SLOs, regressions and errors are the report's own section renderers, put through the Confluence
  writer (`htmlToStorage`) and then `storageToWiki` (`apps/api/src/modules/jira/storage-to-wiki.ts`), because a Jira description takes wiki
  markup and not storage format. Jira has no table inside a table, so what failed an SLO follows in a table of its own. Three section
  settings exist for this and are not in the report builder: `failedOnly` (SLO), `largestFirst` (regressions), and the row limit. The run
  details, investigation steps and comments are written in `issue-content.ts`, since they link back to their card.
- **A whole report as the description** (`reportId` on both routes). It takes the path a Confluence page takes: `ConfluenceRenderClient`, `htmlToStorage`, then `storageToWiki`. `reportDescription` lowers the rows per table (all, 50, 25, 10, 5) until the text fits, then cuts at a line. The report must belong to the run, or the answer is 404.
- **Charts are attached after the issue exists.** Only the charts the sent text still names go along, plus the PDF. On Cloud the description is saved again afterwards, because an image stays blank when its file came after the text (JRACLOUD-97869). A failed upload is a `warning` on the created issue and never an error, or the user would create it twice. The report is rendered before the issue is created, so a render failure leaves nothing in Jira.
- **API v2 on both deployments.** v2 takes wiki markup everywhere; v3 is Cloud only and wants Atlassian Document Format. Text from Perfana goes through `esc` in `issue-content.ts`, or `[~user]` mentions somebody.
- **Tokens with scopes only work through `api.atlassian.com/ex/jira/{cloudId}`.** Links always use the site URL.
- **Required fields come from create-meta.** Only fields Jira lists as required are sent on, so a caller cannot set others through the shared account.
- **Status is never stored.** It is read for the 20 newest issues when the page opens, with a 5 second limit, and a failure leaves it empty. A connection that now points at another Jira is not asked.
- **Numbers are copied into the issue**, since data retention may remove the raw data behind the links.

## Address check

`common/security/guarded-fetch.ts` refuses a host that is, or resolves to, a private address, at connect time, unless it is in `INTEGRATION_ALLOWED_HOSTS`. Cloud metadata addresses stay refused. Through the organization proxy the proxy resolves the host, so only the literal check applies. Confluence has the same check. The other integrations still use `validateExternalUrl`.

## Not verified

Built against Atlassian's documentation and a mock. Not yet run against a real Jira Cloud or Data Center, so whether Cloud shows the charts in the text is unproven.

## Not built

An issue type per system, changing an issue's status, removing a link, issues in the user's own name (OAuth), creating from one SLO or regression.
