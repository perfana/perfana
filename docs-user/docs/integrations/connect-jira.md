# Connect Jira

Connect Jira so you can create an issue from a test run or an investigation, or add a test run to an issue that exists already. The issue carries what a developer needs to start: the run's details, the failed SLOs, regressions, errors and comments, and links back to Perfana. The test run shows its issues with their current Jira status.

Your organization uses one Jira account for this. That account is the reporter of every issue; the issue text says which Perfana user created it.

**Before you start**

- Select your active organization in the sidebar (**Configuration** group). You must be an administrator of it.
- Know which Jira you have. An address ending in `atlassian.net` is **Cloud**. Anything else is **Data Center** (or the older Server edition), which must be version **8.14 or later**.
- Have a token for a shared account that can **create issues** in the project:
  - **Data Center**: a personal access token. In Jira, click your avatar → **Profile** → **Personal Access Tokens** → **Create token**.
  - **Cloud, normal account**: the account's email address and an API token without scopes from **id.atlassian.com → Security → API tokens**.
  - **Cloud, service account**: a token with scopes that let it read projects and issues, create issues and add comments (`read:jira-work` and `write:jira-work`), and your site's **Cloud ID**. To find the ID, open `https://your-site.atlassian.net/_edge/tenant_info`.
- To add test runs to existing issues, the account also needs the **Add Comments** permission in the default project of the connection, and in the project of each system that has its own.
- To put reports in issues, the account also needs the **Create Attachments** permission in the project, and on Cloud the **Edit Issues** permission.
- Have the **project key** issues go into by default, for example `PERF`. It is the part before the number in an issue key.

If your Jira has an internal address, your Perfana administrator must first add its host to [`INTEGRATION_ALLOWED_HOSTS`](../operate/configuration.md).

## Connect Jira to your organization

1. In the sidebar, open **Integrations**.
2. Click **Add Integration**, choose **Jira**, then click **Connect**.
    The **Add Jira connection** dialog opens.
3. Enter a **Label**, for example `Team Jira`.
4. Choose the **Deployment**: **Data Center / Server** or **Cloud**.
5. Enter the **Jira URL**, the address you open Jira at, including any path.
6. Enter the token. On Cloud, also enter the **Atlassian account email**, or the **Cloud ID** for a token with scopes.
7. Enter the **Default project key** and the **Default issue type**, as it is named in Jira.
8. If your organization reaches Jira through a proxy, turn on **Connect through the organization proxy**.
9. Click **Test connection**.
    Perfana looks up the project and its issue types, or says why it could not. No issue is created.
10. Click **Add**.

## Use another project for a system

Every system under test uses the connection's default project, unless you give it one of its own. You must be an organization administrator.

1. Open the system's configuration and choose the **Jira** tab. The tab only appears once a Jira connection has been added.
2. Enter the **project key** for the connection, for example `PAY`.
3. Click **Save**.

New issues for this system then start with that project, and its test runs and reports can only be added to existing issues in it. Leave the field empty to go back to the connection's default project.

The Jira account needs the same permissions in that project. Everyone who can update a test run of the system can see the titles of its issues.

## Create an issue from a test run

1. Open the test run, click the actions menu (**⋮**) at the top right and choose **Create Jira issue**.
2. Check the **Connection**, **Project key** and **Issue type**. If the project requires other fields, they appear below.
3. Under **Include**, choose what goes into the description: **Failed SLOs**, **Regressions**, **Errors** and **Comments**. They arrive as tables, laid out like the same sections of a report. Each table holds at most 10 rows, the largest regressions first; the rest is in Perfana.
4. Read the **Summary** and **Description** and change what you like. The description uses Jira's text formatting, in which tables are written with `||` and `|`. The buttons above it add bold, italic, headings, lists and links. Click **Preview** to see how it is expected to look in Jira. Charts show as a placeholder there, and less common formatting stays as typed.
    If you change the selection after editing, your edits are kept. Click **Rebuild** to write the text again.
5. Click **Create issue**.

!!! warning "Check for sensitive data"
    Everyone who can see the Jira project can read the issue, also people without access to Perfana. Comments may hold names, hosts or other details.

## Create an issue from a report

1. On the test run's **Reporting** tab, open the **Reports** card, click the share icon of the report and choose **Create Jira issue**.
    You can also start from the test run's actions menu and pick the report under **Description from**; it is the same dialog. A test run without a finished report has only its key data to choose.
2. Read the text and change what you like. The whole report is in it. A line such as `!chart-001.png|width=800!` is a chart: remove the line and that chart is left out.
3. Click **Create issue**.
    Perfana attaches the charts, and the PDF when the report has one.

To put the report on an issue that exists already, choose **Add to existing Jira issue** in the same menu and pick the issue. Perfana places the report as a comment. This also works for an issue the test run is linked to already.

Jira limits the length of a description or comment. For a long report Perfana shortens the tables and says how many rows are left out; a report that is still too long is cut at the end. The attached PDF is always complete.

If the issue was created but the charts or the PDF did not arrive, the dialog says so. Attach them in Jira; do not create the issue again.

## Add a test run to an existing issue

Use this to show that an issue is solved, or that it is still there: Perfana places a comment with the run's results on the issue, and links the issue to the test run.

1. Open the test run, click the actions menu (**⋮**) and choose **Add to existing Jira issue**.
2. Click **Issue** and pick one from the list. It starts with the issues changed last; type a key, the start of a key or words of the title to search, or paste the address of an issue.
    Perfana shows the summary and status of the issue, so you can check it is the right one. The list holds only issues in the project of the system, or else the **Default project key** of the connection. An organization administrator can [set a project for a system](#use-another-project-for-a-system).
3. Choose what goes into the comment. It opens with the result: how many SLOs passed and whether there were regressions. **SLO results** lists the passed SLOs too, at most 10 rows with failed ones first. Under **Comment from** you can pick a report instead.
4. Read the **Comment** and change what you like, for example to say what was fixed.
5. Click **Add to issue**.

An SLO that was not evaluated is not counted as passed. A run that was not compared with earlier runs says so.

Perfana does not change the status of the issue; close it in Jira. A test run can be added to the same issue once; a report of it can still follow.

## Create an issue from an investigation

To create an issue from an investigation, publish the investigation, open it, go to its conclusion and click **Create Jira issue**. The issue then starts with the conclusion and the steps. Comments that are already a step are not repeated.

**Create Jira issue** is there only when your organization has a Jira connection. You must be able to update the test run. The Perfana agent and API keys cannot create issues or add to them. The same goes for **Add to existing Jira issue**.

## See the issues of a test run

The issues appear beside the test run's name, with their status in Jira. Click one to open it. An investigation's own issues are also on its conclusion.

Perfana reads the status when you open the page, so a new issue shows it after a reload. Otherwise, an issue without a status means Jira could not be reached, the issue is gone, or its connection was changed or deleted. Perfana does not copy later comments or changes in either direction.

## Troubleshooting

- *Jira rejected the credentials (401)*: the token is wrong or expired, or on Cloud the email does not belong to the token. A token with scopes only works with the **Cloud ID** filled in.
- *The Jira account lacks permission (403)*, or *this account may not create issues there*: ask the project administrator for the **Create Issues** permission.
- *This test run can only be added to issues in project …*: the issue is in, or was moved to, another project. Give the system that project, or use a connection with that project as its default.
- *Jira refused this: Issue Does Not Exist*: the key is wrong, or the Jira account may not see that issue.
- *The comment is on …, but Perfana could not link the issue*: the comment was placed. Do not add the run again.
- *The charts may be missing from the issue* or *The PDF may be missing from the issue*: the account lacks the **Create Attachments** permission (on Cloud also **Edit Issues**), or the file is larger than Jira allows.
- *Jira requires the field … which Perfana cannot fill in*: the project requires a kind of field Perfana does not support, such as a user. Pick another issue type, or make the field optional in Jira.
- *… is a private or internal address*: your Perfana administrator must allow the host. See `INTEGRATION_ALLOWED_HOSTS` in [Configuration](../operate/configuration.md).
- *Jira answered with something other than JSON*: the URL points at a login page or a proxy, not at Jira itself. Check the path, for example `/jira`.
- *Jira gave no usable answer, so the issue may exist already*: Jira took too long or the connection dropped. Look in the project first; try again only when the issue or comment is not there.
- *… was created in Jira, but Perfana could not link it*: the issue exists. Do not create it again; add its key to the run as a comment.
