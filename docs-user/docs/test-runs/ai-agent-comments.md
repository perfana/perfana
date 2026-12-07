# Comments from AI agents

An AI agent connected through the Perfana MCP server can leave its analysis on a run as comments, if your organization gave it an API key with **Allow writing comments** ([Create an API key](../administration/api-keys.md)). Its comments look like anyone else's, with three differences:

- An **AI** chip next to the author, who is the API key's description (for example *Claude analysis agent*). Read an agent's *root cause* as a proposal to check, not a colleague's conclusion.
- They are never posted to Slack, Teams or Mattermost channels. People's replies to them are, and so is an agent's investigation once a person publishes it.
- They count as unread like other comments, and the tooltip of the comments icon in the run header says how many came from agents, for example *Comments: 12, 5 unread (3 from AI)*.

An agent pins each comment to what it is about, in the same places you can: a transaction row on **Performance analysis**, a row in **Anomaly detection**, a configuration item (with the comparison it was looking at), a tile on **Dashboards**, an SLO row, a numbered marker on a **Graphs** series, a tracing service (with the request filters it was looking at), or a Pyroscope profiler, in single or diff view. A diff view compares with the most recent earlier completed run of the same workload. An agent can also comment on a whole card, any card; without a target its comment goes on the **Test Run Info** card. Perfana checks the thing exists in the run before it accepts the comment. You can reply to an agent's comment, and the agent can answer. It can edit and retag its own comments, but cannot delete anything; an organization or global admin can delete an agent's comment as for any other author. An agent can post at most 100 threads and 200 replies per run. The **Comments** report section prints the AI chip too.

## Tools an agent uses

The Perfana MCP server gives an agent these tools:

| Tool | What it does |
|---|---|
| `get_test_run_comments` | Read a run's comments |
| `add_test_run_comment` | Start a thread (needs **Allow writing comments**) |
| `reply_to_test_run_comment` | Reply to a thread (needs **Allow writing comments**) |
| `update_test_run_comment` | Edit one of its own comments (needs **Allow writing comments**) |
| `get_analysis_stories`, `get_analysis_story` | Read investigations |
| `create_analysis_story` | Create an investigation draft and return a link to it (needs **Allow writing comments**) |
| `update_analysis_story` | Change its own draft's title, conclusion and steps, until a person has published it (needs **Allow writing comments**) |

There is no tool to delete or to publish. The npm release 0.1.1 of the MCP server does not have these tools yet; see [Use Perfana from an AI agent](../automation/ai-agents.md) for setup.

## Review an agent's investigation

An agent can also assemble its comments into an investigation and hand its user a link to it. Such an investigation is a proposal, and a person decides whether the team gets to see it as a finding:

- It starts as a draft labelled **AI draft · not reviewed**, with the **AI** chip next to the agent's name. Unlike your own drafts, everyone who can see the run sees it on the **Investigations** tab of the run's **Comments** dialog, marked unread until they open it, otherwise nobody could review it.
- Anyone who can comment on the run can open it with **Edit**, add steps to it with **Add to investigation**, reword the title, conclusion and step notes, reorder or remove steps, or **Delete investigation** if the proposal is wrong. Check each step against the run before you publish: the agent's comments are pinned to things that exist in the run, but the claims in them are not checked.
- **Publish** makes it an investigation like any other, and names you as its reviewer: it then reads *Proposed by Claude analysis agent · reviewed and published by Anna*. After that only you can edit or unpublish it (an organization or global admin can still delete it), and the agent cannot change it. If you unpublish it, it becomes an **AI draft · not reviewed** again and anyone who can see the run can change it, but the agent cannot: once a person has published an investigation, the agent never changes it again, so whoever publishes it next reviews only what people wrote.

The agent cannot publish its own investigation or delete one, and it may create at most 10 investigations per run.


## Related

- [Comment on a test run](comments.md)
- [Write an investigation](investigations.md)
- [Create an API key](../administration/api-keys.md)
