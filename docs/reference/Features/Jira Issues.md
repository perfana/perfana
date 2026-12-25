# Jira Issues

Creates a Jira issue from a test run or a published investigation, and shows the run's issues with their live status. Cloud and Data Center 8.14+. Operator guide: `docs-user/docs/integrations/connect-jira.md`. Code: `apps/api/src/modules/jira/`, `apps/web/app/test-runs/[id]/components/jira/`.

## Data

| Table (migration 1866) | Holds |
|---|---|
| `jira_configs` | An organization's connections; `api_token` is encrypted, answers carry `[MASKED]` |
| `test_run_issues` | Key, URL and summary of each created issue. Deleted with its run; survives its investigation or connection |

Neither table is in the SUT export: a link names a connection that is not exported.

## Rules worth keeping

- **One shared account per organization** reports every issue. The service appends "Created from Perfana by …" itself, so the caller cannot leave it out or forge it.
- **Creating needs `test-run:update`** on the run, like publishing a report. The connection must belong to the run's organization. The in-app agent (`viaAgent`) and API keys are refused; a key may only list a run's issues.
- **Only a published investigation** can be used: a draft may be private to its author.
- **Draft, then create.** `POST …/draft` builds the text and stores nothing; `POST …/issues` sends what the user left in the fields.
- **API v2 on both deployments.** v2 takes wiki markup everywhere; v3 is Cloud only and wants Atlassian Document Format. Text from Perfana goes through `esc` in `issue-content.ts`, or `[~user]` mentions somebody.
- **Tokens with scopes only work through `api.atlassian.com/ex/jira/{cloudId}`.** Links always use the site URL.
- **Required fields come from create-meta.** Only fields Jira lists as required are sent on, so a caller cannot set others through the shared account.
- **Status is never stored.** It is read for the 20 newest issues when the page opens, with a 5 second limit, and a failure leaves it empty. A connection that now points at another Jira is not asked.
- **Numbers are copied into the issue**, since data retention may remove the raw data behind the links.

## Address check

`common/security/guarded-fetch.ts` refuses a host that is, or resolves to, a private address, at connect time, unless it is in `INTEGRATION_ALLOWED_HOSTS`. Cloud metadata addresses stay refused. Through the organization proxy the proxy resolves the host, so only the literal check applies. The other integrations still use `validateExternalUrl`.

## Not verified

Built against Atlassian's documentation and a mock. Not yet run against a real Jira Cloud or Data Center.

## Not built

Defaults per system, linking an existing issue, chart images, issues in the user's own name (OAuth), creating from one SLO or regression.
