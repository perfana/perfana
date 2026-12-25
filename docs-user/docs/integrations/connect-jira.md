# Connect Jira

Connect Jira so you can create an issue from a test run or an investigation. The issue carries what a developer needs to start: the run's details, the failed SLOs, regressions, errors and comments, and links back to Perfana. The test run shows its issues with their current Jira status.

Your organization uses one Jira account for this. That account is the reporter of every issue; the issue text says which Perfana user created it.

**Before you start**

- Select your active organization in the sidebar (**Configuration** group). You must be an administrator of it.
- Know which Jira you have. An address ending in `atlassian.net` is **Cloud**. Anything else is **Data Center** (or the older Server edition), which must be version **8.14 or later**.
- Have a token for a shared account that can **create issues** in the project:
  - **Data Center**: a personal access token. In Jira, click your avatar → **Profile** → **Personal Access Tokens** → **Create token**.
  - **Cloud, normal account**: the account's email address and an API token without scopes from **id.atlassian.com → Security → API tokens**.
  - **Cloud, service account**: a token with scopes that let it read projects and issues and create issues (`read:jira-work` and `write:jira-work`), and your site's **Cloud ID**. To find the ID, open `https://your-site.atlassian.net/_edge/tenant_info`.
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

## Create an issue from a test run

1. Open the test run, click the actions menu (**⋮**) at the top right and choose **Create Jira issue**.
2. Check the **Connection**, **Project key** and **Issue type**. If the project requires other fields, they appear below.
3. Under **Include**, choose what goes into the description: **Failed SLOs**, **Regressions**, **Errors** and **Comments**. Each list holds at most 10 rows; the rest is in Perfana.
4. Read the **Summary** and **Description** and change what you like. The description uses Jira's text formatting.
    If you change the selection after editing, your edits are kept. Click **Rebuild** to write the text again.
5. Click **Create issue**.

!!! warning "Check for sensitive data"
    Everyone who can see the Jira project can read the issue, also people without access to Perfana. Comments may hold names, hosts or other details.

To create an issue from an investigation, publish the investigation, open it, go to its conclusion and click **Create Jira issue**. The issue then starts with the conclusion and the steps. Comments that are already a step are not repeated.

**Create Jira issue** is there only when your organization has a Jira connection. You must be able to update the test run. The Perfana agent and API keys cannot create issues.

## See the issues of a test run

The issues appear beside the test run's name, with their status in Jira. Click one to open it. An investigation's own issues are also on its conclusion.

Perfana reads the status when you open the page, so a new issue shows it after a reload. Otherwise, an issue without a status means Jira could not be reached, the issue is gone, or its connection was changed or deleted. Perfana does not copy later comments or changes in either direction.

## Troubleshooting

- *Jira rejected the credentials (401)*: the token is wrong or expired, or on Cloud the email does not belong to the token. A token with scopes only works with the **Cloud ID** filled in.
- *The Jira account lacks permission (403)*, or *this account may not create issues there*: ask the project administrator for the **Create Issues** permission.
- *Jira requires the field … which Perfana cannot fill in*: the project requires a kind of field Perfana does not support, such as a user. Pick another issue type, or make the field optional in Jira.
- *… is a private or internal address*: your Perfana administrator must allow the host. See `INTEGRATION_ALLOWED_HOSTS` in [Configuration](../operate/configuration.md).
- *Jira answered with something other than JSON*: the URL points at a login page or a proxy, not at Jira itself. Check the path, for example `/jira`.
- *… was created in Jira, but Perfana could not link it*: the issue exists. Do not create it again; add its key to the run as a comment.
