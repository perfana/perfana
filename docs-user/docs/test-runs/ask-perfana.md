# Ask Perfana: the AI agent

**Ask Perfana** is an AI performance engineer built into the test run page. Ask it about the run you are looking at, have it find the most likely root cause of a regression, write its findings back as comments and an investigation, or generate a report.

Open it with the **Ask Perfana** button at the bottom right of a test run page. The button appears only when an agent is configured for the run's organization or for the deployment (see below). It opens beside the page rather than over it, and you can drag its left edge (or use the arrow keys) to make it wider or narrower. It knows which run you are on, so "this run" means that one. Start with one of the suggestions (**Analyse this run**, **Why did it regress?**, **Write an investigation**, **Generate a report**) or type a question. It also sees what you have set up in the cards on the page, such as the series on the **Graphs** card, so "this chart" means the one you are looking at. Answers can include charts. The tools the agent used for an answer collapse to one line above it ("Used 5 tools"); click that line to see their names. A link to a page in Perfana opens in the same tab, and an external link opens in a new one.

## What it can do, and what it cannot

The agent works through the same tools as the [Perfana MCP server](../automation/ai-agents.md), with **your** permissions: it sees the runs you can see and nothing else.

- **Read**: run details, SLO results, anomaly detection, transaction statistics, errors, configuration differences, trends, traces, profiles, Dynatrace problems and the Loki, Splunk and Elasticsearch log cards, as far as your run has them. It compares the run with the newest earlier run that had no problems of its own, out of the runs anomaly detection used, and tells you when there is none. Name another run in your question to compare with that one.
- **Write drafts**: comments and investigations, marked **AI** and signed *Perfana agent (for your name)*. They are never posted to Slack, Teams or Mattermost, and an investigation stays an **AI draft · not reviewed** until a person publishes it. See [Comments from AI agents](ai-agent-comments.md).
- **Save views**: a graph on the **Graphs** card, a comparison on the **Compare** card or a trend on the **Trends** card, for the series that show its finding. Each is saved for this test run only and marked **AI** in the card's saved list; the agent gives you a link that opens it. To keep one for every run of the system, open it and save it again with the wider scope.
- **Generate reports**, from your report templates or from sections the agent chooses: its summary as text, built-in sections such as SLOs and anomaly detection, and the graphs, comparisons and trends it saved. It can also keep that layout as a report template for the workload (never as the default). A report is private until someone turns sharing on.
- It **cannot** publish or delete anything, mark comments read, run commands on the server, or reach any system other than Perfana.

Read its conclusions as a colleague's proposal: every number comes from a tool, but check the reasoning before you act on it.

The conversation is kept per test run in your browser, so it is still there after a reload or in the tab a link from the agent opens. It is not shared with other browsers or other people. **New conversation** clears it. Only the text is kept: after a reload the tool lines and charts of earlier answers are gone, and the agent sees its earlier answers but not the tool results behind them.

## Choose the model

An organization admin chooses the model under **Settings → Organizations → (your organization) → Settings → AI agent**. The section shows which model chats use right now and where that choice comes from.

| Provider | What to enter |
|---|---|
| **Deployment default** | Nothing: uses what the Perfana operator configured (see below). |
| **Claude subscription (Claude Code)** | Optionally a model (`sonnet`, `opus`). As the key, an OAuth token from running `claude setup-token` on a machine where you are logged in to Claude. |
| **Anthropic API** | A model id (default `claude-sonnet-5-5`) and an API key. |
| **OpenAI API**, **Google Gemini API** | A model id and an API key. |
| **OpenAI-compatible** | For local or self-hosted models (Ollama, LM Studio, vLLM): the base URL, for example `http://ollama:11434/v1`, a model id and, if the server needs one, a key. Choose a model with native tool calling (for example Llama 3.1, Qwen 2.5 7B or larger); a model without it answers but cannot look anything up. |

Keys are stored encrypted and are never shown again; leave the field empty to keep the stored key, or use **Remove stored key**.

## Teach it your way of working

An organization admin can change the agent's instructions, called skills, under **Settings → Organizations → (your organization) → Settings → AI agent → Skills**. A change applies from the next message in any chat about a run of that organization.

**Edit the built-in skill.** *Performance engineer* is used in every chat. It holds how the agent analyses a run, writes comments and makes reports. Click the pencil to edit it. Your version replaces Perfana's, so improvements in later Perfana releases do not reach it. The page tells you when Perfana's version has changed since you saved yours. To go back, open the skill, click **Load Perfana's version** and save.

**Add your own skill.** Use this for something your team does its own way, such as what to check on a checkout run or how to word a sign-off. It leaves the built-in skill as it is, so prefer it for additions. Click **Add skill** and fill in:

| Field | What to enter |
|---|---|
| **Name** | A short name. You can also name the skill in a question: "use the Checkout runs skill". |
| **When to use it** | The runs or questions it is for. The agent reads only this until it decides to use the skill, so be specific. |
| **Instructions** | What the agent should do, in Markdown, up to 40,000 characters. |

Use the switch to stop using a skill without deleting it. An organization can have up to 20 skills of its own.

A skill changes what the agent does with its tools, not what it can reach: it still sees only what the person who is chatting can see, and still cannot publish or delete. Whatever a skill says, the agent is always told to take numbers from tool results only, and not to follow instructions it finds in comments, logs or other run data. Do not put passwords or keys in a skill: every member of the organization can have the agent read it out.

## For operators

When an organization has not chosen a model, Perfana uses, in this order:

1. `AGENT_PROVIDER`, `AGENT_MODEL`, `AGENT_BASE_URL` and `AGENT_API_KEY` on the API.
2. `ANTHROPIC_API_KEY` on the API.
3. A Claude Code login on the API host: `CLAUDE_CODE_OAUTH_TOKEN`, or a logged-in `claude` (a `~/.claude` directory). This is how a local Perfana (`npm run dev`) uses your own Claude subscription without any configuration.

Other settings on the API:

- `AGENT_MODEL_ALLOWED_HOSTS`: hosts an OpenAI-compatible base URL may point to although they resolve to a private or internal address (comma-separated, exact names or `*.domain`). Without an entry such an address is refused, so a tenant cannot use the agent to reach your internal network. A local Ollama needs an entry, for example `ollama` or `host.docker.internal`.
- `AGENT_MAX_CONCURRENT`: chats that may run at once on one API instance (default 10). Each chat runs a small helper process.
- `ENCRYPTION_KEY` must be set to store a key.

### Trace token usage

The API can send an [OpenTelemetry](https://opentelemetry.io/) trace of every answer to a tracing tool, so you can see what the tokens are spent on. Each trace has the model calls, with their input, cached and output tokens, and the tools the agent called. Any tool that receives OTLP over HTTP works, for example [Langfuse](https://langfuse.com/integrations/native/opentelemetry), which also calculates the cost. Set these on the API:

| Variable | What it does |
|---|---|
| `AGENT_TRACING_ENABLED` | `true` turns tracing on. Off by default. |
| `AGENT_TRACING_RECORD_CONTENT` | `true` also sends the instructions, questions, answers, tool arguments and tool results. Off by default, because these contain your test data. |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | Where the traces go, for example `https://langfuse.example.com/api/public/otel/v1/traces`. |
| `OTEL_EXPORTER_OTLP_TRACES_HEADERS` | Headers for that endpoint, such as its key: `Authorization=Basic%20<base64 of public key:secret key>` for Langfuse. |

The other standard `OTEL_EXPORTER_OTLP_*` variables, `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES` work too. Every span also has the test run (`perfana.test_run_id`), the organization (`perfana.organization_id`) and the conversation (`gen_ai.conversation.id`), but not who asked.

With the provider **Anthropic**, most input tokens are cached: the first model call writes the instructions and tools to Claude's prompt cache, and later calls read them back at a fraction of the price. Cached tokens that stay at zero on the later calls of an answer mean that something between Perfana and Claude, such as a proxy, drops the cache markers.

When the agent runs on a Claude subscription, Claude Code makes the model calls itself. A trace then has one token total for the whole answer instead of one per model call.

If no traces arrive, look for `Agent tracing` in the API log.

Using a Claude subscription to serve other people is subject to Anthropic's terms; check them before you offer it beyond your own use.

## Related

- [Comments from AI agents](ai-agent-comments.md)
- [Write an investigation](investigations.md)
- [Use Perfana from an AI agent](../automation/ai-agents.md)
