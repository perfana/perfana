# Write an investigation

An analysis usually spans several cards: a symptom on **Performance analysis**, evidence on **Graphs**, a host checked on **Dynatrace**, the cause in **Configuration**. An investigation puts those comments in the order that makes sense, so a reviewer can follow your reasoning from one link, seeing each comment's evidence on the page, instead of searching the cards for it.

An investigation never copies a comment: each step points at a thread, so the reader always sees the comment's current text.

### Start an investigation

1. On a thread's first comment, click **Add to investigation**: in the **All comments** tab, or under the thread in a card's comments panel.
2. Pick an investigation you can edit (your own, or an AI agent's draft) to add the comment as its last step, or click **New investigation…**, type a title and click **Create**.

A new investigation is a **draft**: only you can see it. Organization admins cannot see your drafts either.

### Edit an investigation

Open the run's **Comments** dialog, go to **Investigations** and click **Edit** on one of your investigations. You can:

- change the **Title** and the **Conclusion**, the last thing a reader sees;
- reorder the steps by dragging the handle, or with the up and down arrows;
- add a note to a step, your connecting words such as "so I looked at the hosts…";
- remove a step (the comment itself stays);
- click **Suggest order** to sort the steps by tag, from **Symptom** to **Action**, and then by when each comment was written. It sorts once; you can reorder afterwards.

Click **Save** to keep your changes. Steps are only added with **Add to investigation**; two people adding to the same investigation at the same time both get their step. If someone else saved the investigation, or added a step to it, after you opened the editor, **Save** keeps nothing and says so, so you never overwrite their work: click **Reload** to see their version and make your changes again. An investigation holds at most 50 steps, and each comment appears in it once. **Delete investigation**, at the bottom of the editor, deletes it; its comments stay.

### Publish

Click **Publish** to let everyone who can see the run read the investigation; **Unpublish** makes it a draft again. With unsaved changes the button reads **Save and publish**. An investigation needs at least one step before it can be published, and a published one cannot lose all its steps: unpublish it first. Only the author edits, publishes or unpublishes an investigation (an AI agent's draft is the exception, see [Review an agent's investigation](ai-agent-comments.md#review-an-agents-investigation)). The author, an organization admin and a global admin can delete it; deleting an investigation never deletes its comments.

### Read an investigation

Click **Read** (available once it has a step and no unsaved changes) on an investigation in the **Investigations** tab, or one of the **In: …** chips on a comment in **All comments**. The dialog closes and the investigation opens:

1. **Introduction**: the title, the author and the list of steps. Click **Start**, or a step to begin there.
2. **Steps**: a bar at the bottom of the screen shows the step number (*Investigation · step 3 of 6*), the tag, the card and row, the comment (click **more** for a long one), its author and the author's note for the step. Behind it, the page opens the card, scrolls to the row, shows the recorded chart view and opens the card's comments panel on that thread, so its replies are right there. Opening the panel marks that card's comments as read, as opening it yourself does. If you close the panel, **Open thread** opens it again.
3. **Conclusion**: the investigation's conclusion, with links back to any step.

On the last step, **Next ›** becomes **Conclusion ›**. Use **‹ Prev** and **Next ›**, or the left and right arrow keys, to move through the steps. Press <kbd>Esc</kbd> or click the close icon to leave the investigation. Leaving puts every chart card the investigation changed back to the view you had before, so no single step needs an undo. A row filter that a step applied on **Configuration** or **Dashboards** stays until you click **Show all**.

A step whose comment was deleted shows **Comment deleted**, with its tag and note, and does not move the page. A step on a card this run no longer shows (for example, after an integration was removed) says **card not available on this run**.

Opening an investigation marks the investigation itself as read, but none of the comments in it. The address of each step is shareable (the parameter is still called `story`):

```
/test-runs/[id]?story=<investigation id>&step=<n>
```

Without `step`, the link opens the introduction. Someone else's draft cannot be opened from a link: the page says *This investigation is not available*.

### Share an investigation

When an investigation is published, every channel of the system that has [comment notifications](../configuration/notifications.md#notify-on-comments) turned on gets one message, for example "Daniel published an investigation on Shop run Shop-acc-load-00042: Checkout latency after deploy (6 steps)", with a link to the investigation's introduction, within about 30 seconds. Below that it quotes the conclusion and the first three steps, each with its tag, card and row and its note (or, without a note, the comment), shortened. Write the conclusion and notes with the channel in mind. An investigation is announced once: unpublishing and publishing it again sends nothing new, and an investigation deleted before the message went out is not announced. To print published investigations in a report, set the **Comments** report section's layout to **Investigations** (see [Reporting templates](../configuration/reporting-templates.md#investigations-in-a-report)).

## Related

- [Comment on a test run](comments.md)
- [Mark a chart](chart-markers.md)
- [Comments from AI agents](ai-agent-comments.md)
- [Reporting templates](../configuration/reporting-templates.md#investigations-in-a-report)
