# Perfana user guide

The end-user and operator documentation published at **docs.perfana.io**. It is built with MkDocs Material from `docs/`; the navigation is in `mkdocs.yml`. Engineering notes belong in `docs/reference/` at the repository root, not here.

## Build and check

```bash
pip install -r requirements.txt
```

```bash
mkdocs serve
```

Before you push a change, run the same checks CI runs:

```bash
mkdocs build --strict && python3 scripts/check_site.py site && python3 scripts/coverage_audit.py
```

| Check | Catches | Runs |
|---|---|---|
| `mkdocs build --strict` | Broken links and anchors, pages missing from the nav (`validation` in `mkdocs.yml`) | Every PR and push touching `docs-user/` (`.github/workflows/docs.yml`) |
| `scripts/check_site.py` | Steps rendered as code because a continuation line is indented too far, lists and bold that did not render, unused images | Same |
| `scripts/coverage_audit.py` | An app page, test-run card, system configuration section or integration with no page mapped in `coverage.yml` | Every PR touching `apps/web/app/` or `docs-user/` (`docs-coverage.yml`) |
| lychee | Dead external links | Weekly (`docs-links.yml`); not blocking, since a third-party outage must not block a docs change |

A push to `main` publishes the site.

## Writing rules

- **Check facts against the code.** `docs/reference/` and older pages are often out of date. Name the UI label exactly as the app shows it, in bold.
- **Describe today's behaviour.** When something is broken, say what happens and what to do, and record the defect where the team tracks work. Do not document a fix before it ships.
- **One task or one thing per page.** Steps are numbered, with a blank line before the first one. Indent everything that belongs to a step by 4 spaces: its continuation lines, its screenshot, a nested list and a fenced code block (8 inside an admonition). Python-Markdown needs 4: with 3, a nested list becomes more numbered steps, and a paragraph after a blank line ends the list and leaves the later steps as plain text. `scripts/check_site.py` fails on both.
- **Every code block is fenced**, with a language. One shell command per block, so each can be copied.
- **Text first, pictures second.** Add a screenshot only where it saves words, and only from the demo stack, never from a customer's data.
- **Operators are readers too.** Customers host Perfana themselves: an environment variable, upgrade step or deployment caveat belongs in `docs/operate/`.

## When you change the app

The PR template asks for this; here is what it means in practice.

- **A new page, card, configuration tab or integration.** Write or extend the page that documents it, and add the mapping to `coverage.yml`. The coverage check fails until you do. Use `gap: <what is missing>` only to record a hole you cannot fill in the same PR.
- **A changed label, field, default or message.** Search `docs/` for the old text.
- **A new environment variable.** Add it to `docs/operate/configuration.md`.
- **A new symptom in the root `CLAUDE.md` Common Issues** that a user or operator can see: add the user's view of it to `docs/troubleshooting.md`.
- **Anything a user will notice.** Add a line to `docs/whats-new.md`.

## Release checklist

At each release:

1. Check `docs/whats-new.md` covers the release. Compare it with the commits since the last release that touched `apps/web`, `apps/api` DTOs or environment variables.
2. Check every Common Issue added to the root `CLAUDE.md` since the last release has a `troubleshooting.md` entry, if users can see it.
3. Refresh the screenshots against the demo stack (below) and review the changed images.
4. Check the last weekly link check passed.

## Refresh the screenshots

`scripts/screenshots.mjs` signs in to a running stack and retakes every image in `docs/assets`. Start the **perfana-demo** stack and seed it (`npm run seed`), then from the repository root:

```bash
PERFANA_WEB=http://localhost:4000 PERFANA_USER=<demo user> PERFANA_PASSWORD=<demo password> PERFANA_RUN=<a completed run id> PERFANA_SYSTEM=<its system uuid> PERFANA_ORG=<its organization uuid> node docs-user/scripts/screenshots.mjs
```

`PERFANA_ORG` matters for an admin, who starts with no organization selected and would photograph "Select an organization" on every list page. The script launches Playwright's own Chromium; to use a Chrome you already have instead, such as Vibium's, set `PERFANA_CHROME` to its binary (`vibium paths` prints it).

Pass image names (`node docs-user/scripts/screenshots.mjs teams settings`) to retake only those. A shot that fails is reported and the others still run. The script proves the page rendered, not that the picture matches its caption: look at every changed image before you commit it. A new image needs an entry in the script's `SHOTS` list; the unused-image check fails on an image no page uses.

## Quarterly audit

Once a quarter, beyond what the coverage check enforces:

1. Run `python3 scripts/coverage_audit.py` and work down its `GAP` lines.
2. For each mapped page, open the part of the app it covers and check the page still matches: labels, steps, options. Prioritise pages for parts of the app that changed most since the last audit (`git log --since=... -- apps/web/app/<part>`).
3. Read `GAP-ANALYSIS.md` for open items and questions.
