#!/usr/bin/env python3
"""Checks the built user guide for mistakes `mkdocs build --strict` lets through.

Usage: python3 scripts/check_site.py [site-dir]   (default: site)

1. Indented code blocks. Every code block in the guide is fenced, and a fenced
   block renders as <div class="highlight"><pre><span></span><code>. A bare
   <pre><code> comes from an *indented* block, which in this guide is always a
   mistake: a list item's continuation line indented too far, which renders
   the rest of the step as code.
2. Raw Markdown left in the HTML. A line starting with "1. " or "- " inside a
   <p>, or a "**" pair, means a list or emphasis that did not render: a blank
   line missing before the list, or a step's later paragraph indented 3 spaces
   instead of 4, which ends the list and leaves the next steps as plain text.

3. Unused images. A file in docs/assets that no page, mkdocs.yml or the
   stylesheet references is dead weight, usually an old screenshot.

Exits 1 when it finds anything, and prints the page and the text around it.
"""
import html
import pathlib
import re
import sys

site = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "site")
if not (site / "index.html").is_file():
    sys.exit(f"{site}/index.html not found: run `mkdocs build` first")

# The search index and the 404 page are generated, not written by us.
SKIP = {"404.html"}
CHECKS = [
    ("indented code block (mis-indented list continuation?)", re.compile(r"<pre><code")),
    # Any paragraph with a line that starts like a list item. The paragraph may
    # hold links, bold and code, so match up to </p>, not up to the next tag.
    ("unrendered list item", re.compile(r"<p>(?:(?!</p>).)*?\n[ \t]*(?:\d+\.|[-*]) \S", re.S)),
    ("unrendered bold", re.compile(r"<p>[^<]*\*\*[^<*]+\*\*")),
]

problems = 0
for page in sorted(site.rglob("*.html")):
    rel = page.relative_to(site)
    if rel.name in SKIP:
        continue
    text = page.read_text(encoding="utf-8")
    # Look only at the article body: the theme's own markup is not ours.
    m = re.search(r'<article[^>]*>(.*)</article>', text, re.S)
    body = m.group(1) if m else text
    for label, pattern in CHECKS:
        for hit in pattern.finditer(body):
            problems += 1
            snippet = re.sub(r"<[^>]+>", "", body[hit.start():hit.start() + 200])
            snippet = " ".join(html.unescape(snippet).split())[:120]
            print(f"{rel}: {label}\n    {snippet}")

docs_user = pathlib.Path(__file__).resolve().parent.parent
sources = [*docs_user.joinpath("docs").rglob("*.md"), *docs_user.joinpath("docs").rglob("*.css"),
           docs_user / "mkdocs.yml"]
referenced = "\n".join(p.read_text(encoding="utf-8") for p in sources)
for asset in sorted(docs_user.joinpath("docs", "assets").iterdir()):
    if asset.is_file() and asset.name not in referenced:
        problems += 1
        print(f"docs/assets/{asset.name}: not used by any page; delete it or use it")

if problems:
    print(f"\n{problems} problem(s). Fix the Markdown source, then rebuild.")
    sys.exit(1)
print(f"OK: no rendering problems in {site}")
