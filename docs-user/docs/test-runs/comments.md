# Comment on a test run

Comments let your team discuss a test run where the evidence is: on a card of the run page, on a row inside a card, or at a moment on a Graphs chart. Each comment starts a thread that others can reply to, and everyone who can see the run sees the thread.

To put comments in order as an argument, see [Write an investigation](investigations.md). To point at a moment on a chart, see [Mark a chart](chart-markers.md).

**Before you start**

- Open a test run at `/test-runs/[id]`.
- You need a Perfana login. An API key can read comments but cannot write, edit or delete them, unless it was created with **Allow writing comments**: then it writes as an AI agent, marked as such (see [Comments from AI agents](ai-agent-comments.md)), and still cannot delete anything.
- Anyone who can see the run can comment on it, reply, and edit or delete their own comments.

## Start a thread on a card

1. Hover over the card you want to comment on.
    A comment icon appears just outside the card's top-right corner.
2. Click the icon.
    The card expands if it was collapsed, and its comments panel opens beside it (below it on a narrow screen).
3. Type your comment in **New comment on this card…** and click **Comment**, or press <kbd>Ctrl</kbd>+<kbd>Enter</kbd> (<kbd>Cmd</kbd>+<kbd>Enter</kbd> on a Mac).
    The thread appears in the panel, and others see it within a second without reloading the page.

Comments are plain text, up to 10,000 characters.

## Mention someone

Type `@` and the first letters of a name in a comment or a reply, then pick the person with the arrow keys and <kbd>Enter</kbd>, or click the name. The list holds the people who can see the test run. The name is highlighted in the comment, and the person finds the comment at the top of **Unread comments** on their Home page until they have read it.

- Removing the name from the text removes the mention.
- Mention someone in a new reply rather than by editing an old comment: a comment they have already seen does not become unread again.
- A mention sends no email or chat message.
- The list is empty when Perfana has no access to the Keycloak user directory. An administrator sets that up with `KEYCLOAK_ADMIN_CLIENT_ID` and `KEYCLOAK_ADMIN_CLIENT_SECRET`.

A comment on the Distributed Tracing card also records that card's view, so opening it later restores the same filters, tab, Summary window and Traces Diff comparison. See [Distributed tracing card](tracing-card.md#comments-on-the-card).

## Comment on a row

Some cards take comments on a single row or section as well as on the whole card: a transaction in **Performance analysis** (on the Overview tab, in each Top 10 list, and an error group on the Error Analysis tab), a row in **Anomaly detection**, an SLO, a Splunk panel, a Loki or Elasticsearch panel or log pattern, a Dynatrace service or host, a tracing service, a Pyroscope profiler, a configuration item on **Configuration** or a dashboard tile on **Dashboards**.

1. Find the row's comment icon. In a table it appears at the end of the row when you hover over it. On a dashboard tile, a Dynatrace service, a tracing service, a Pyroscope profiler and a Splunk, Loki or Elasticsearch panel it is always shown, at the right of the header.
2. Click it.
    The card's comments panel opens. Above the composer it shows **On:** and the row's name, and the composer reads **Comment on *row name*…**.
3. Write the comment and click **Comment**.

A row with threads shows a filled comment icon, with a dot when someone else wrote there since you last looked. To comment on the whole card instead, click the close icon next to the row name in the composer.

The Top 10 lists of transactions, URLs and requests all take comments. A comment on a Top 10 row belongs to that list: the same transaction in another Top 10 list does not show it. A tab of the card that holds commented rows shows a small comment icon in its label, red while one of them is unread. **Show in context** opens the right tab and scrolls to the row; if the tab's own filters, the scenario filter or the **Analysis timerange** switch hide the row, the thread still opens but there is no row to scroll to.

When you open a comment on a configuration item or a dashboard tile, from its link, **Show in context** or an investigation step, the card shows only that item, whatever filters you had set. A bar above the list reads *Showing the item from a comment:* with the item's name, and **Show all** brings back your own filters as you left them. A comment on a configuration item also records which run the card was comparing with: **Restore view** selects that run again, with **Undo** to go back, and the report prints the comparison under the comment. A comment written on the **Traces Diff** tab of the Distributed tracing card, or the **Diff** view of the Pyroscope card, records that it was written on the diff and what it compared: the baseline run, or with **Two time ranges in this run** both ranges as times from the run's start; on the tracing card it also records a summary of the **Compare Traces** result on screen (trace counts, average duration against the baseline, likely root causes, new and missing spans, new errors) and the request it was computed for. That line shows under the comment and in the report. It has no **Restore view**.

## Tag a thread

A tag says what a thread is in an analysis, so a reader can tell the symptom from the cause at a glance. Tags go on the first comment of a thread; replies are never tagged.

| Tag | Use it for |
|---|---|
| **Symptom** | what was observed, for example "p95 jumps at 14:32" |
| **Hypothesis** | a possible explanation that is still being checked |
| **Evidence** | something that supports or narrows down a hypothesis |
| **Ruled out** | an explanation that was checked and does not hold |
| **Root cause** | the explanation you settle on |
| **Action** | what to do about it: a fix, a re-run, a follow-up |

- **When you write it**: pick a tag in **Add tag**, at the left of the composer's buttons. **No tag** clears it. A thread can have one tag, or none.
- **Later**: click **Edit** under your own first comment and change or remove the tag. Only the author can change a tag. Changing only the tag does not mark the comment **(edited)**.

The tag is shown above the thread's text in the panel, and before the comment in the report's Comments section. A deleted comment keeps its tag.

A thread whose first comment is a step of an investigation you can see shows a chip per investigation under it in the panel, such as **In: Checkout latency after deploy** (two at most, then **+N**), the same as in the Comments dialog. An investigation you can see is a published one, your own draft, or an AI agent's draft. Click one to open that investigation in the reader.

## Reply, edit and delete

- **Reply**: click a thread to expand it, then type in **Reply…** and click **Reply**. Threads are one level deep: every reply belongs to the thread's first comment.
- **Edit**: click **Edit** under one of your own comments, change the text and click **Save**. An edited comment shows **(edited)** after its time.
- **Delete**: click **Delete** under one of your own comments, then **Delete** again to confirm (**Keep** cancels). An organization admin and a global admin also see **Delete** under other people's comments and replies, including an AI agent's, to remove one that should not be there.

**Edit** appears on your own comments only, so nobody can change what someone else wrote. What deleting leaves behind depends on the comment:

- A reply, or a thread with no replies, disappears completely.
- The first comment of a thread that has replies, every graph marker, and every comment that is a step of an [investigation](investigations.md) is replaced by **Comment deleted**. The replies stay readable, and a deleted marker keeps its number on the chart, greyed out. Nobody can reply to a deleted thread. When the comment is in an investigation you can see, the delete confirmation names the investigation and the step.

## See what is new

Perfana keeps track, per card, of which comments you have seen.

- **On Home**: **Unread comments** lists them for all systems, those that mention you first, and they count in the red badge on **Home** in the sidebar.
- **On a card**: a red badge with a number means that many comments by others are unread. A grey badge shows the total when you have read them all. A card with no comments shows no badge.
- **In the run header**: the comments icon next to the tabs shows the run's comment total, in red while comments by others or an [investigation](investigations.md) are unread. Its tooltip says what, for example *Comments: 12, 3 unread · Investigations: 1 unread*. Click it to open the [Comments dialog](#see-every-comment-on-the-run), where **Next unread** opens the next card, in page order, that still has unread comments, so you can work through them one card at a time.
- **In the Comments dialog**: the **All comments** and **Investigations** tabs each show how many are unread, and every unread thread or investigation in their lists is marked with a red dot. A thread counts as unread when its first comment or any reply is.
- **In the test-run list**: a run with comments shows a comment badge. Clicking it opens the run at the first card with unread comments, or at the first card with comments when you have read them all. This badge counts comments only, not investigations.
- **In the panel**: unread threads are tinted and marked with a dot, and listed first.

A comment counts as seen once you open the comments panel of its card; while the panel is open, new comments on that card count as seen as they arrive. Loading the page, expanding a card, opening the Comments dialog or reading an investigation does not mark any comment as read. Only comments from the last 30 days count as unread, and your own comments never do.

An investigation counts as unread when someone else published it since you last opened it: a new publication, publishing it again after unpublishing, or changing its steps while it is published all make it unread again, while a correction to its title or conclusion does not. An AI agent's draft is unread until you open it, and again whenever the agent changes it. Opening an investigation in the reader marks it as read. Your own investigations never count, and only the last 30 days do.

## See every comment on the run

The comments icon in the run header, next to the **Results**, **Root Cause Analysis** and **Reporting** tabs, opens the **Comments** dialog. The icon shows the run's comment total, turns red while there are unread comments by others or unread investigations, and only appears once the run has comments or investigations. On a phone the dialog fills the screen.

The dialog has two tabs:

- **All comments**: the first comment of every thread on the run, newest first, with its tag, card, row or marker, author, time, the first two lines of its text and its number of replies. A comment that is a step of an investigation you can see shows a chip per investigation, such as **In: Checkout latency after deploy** (two at most, then **+N**); click one to open that investigation in the reader. Narrow the list by tag (click a tag chip; pick several to see any of them), by card, by author, to **Markers only**, or to comments **Not in an investigation yet**. **Clear filters** removes them all.
- **Investigations**: the run's [investigations](investigations.md).

On each comment:

- **Show in context** closes the dialog, opens the card, scrolls to the row, shows the recorded chart view and opens the thread, exactly as a [link to the comment](#link-to-a-comment) does.
- **Add to investigation** adds the comment to one of your investigations, or starts a new one.

**Next unread (n)**, at the top of the dialog while anything is unread, closes the dialog and opens the next card with unread comments. Opening the dialog itself marks nothing as read.

## Link to a comment

Every thread has its own address:

```text
/test-runs/[id]?card=<card>&comment=<comment id>
```

Opening it expands the card, opens its comments panel and highlights the thread. If the comment has a recorded chart view, the link also shows that view (see [Restore a chart view](chart-markers.md#restore-a-chart-view)). There is no button to copy this link: take it from the address bar after **Show in context**, or from a notification. If the comment was deleted, the page says *This comment no longer exists.* The links that [comment notifications](../configuration/notifications.md#notify-on-comments) post to your chat channel use this form.

## Related

- [Write an investigation](investigations.md)
- [Mark a chart](chart-markers.md)
- [Comments from AI agents](ai-agent-comments.md)
- [Send notifications to Slack, Teams or Mattermost](../configuration/notifications.md): including posts when comments are added
- [Generate and share a report](generate-report.md): the **Comments** report section
