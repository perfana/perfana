#!/usr/bin/env python3
"""Checks that every part of the web app is mapped to a page of the user guide.

Usage: python3 scripts/coverage_audit.py   (from docs-user/ or the repo root)

Discovers from apps/web:
  routes           every page.tsx under app/, as a URL path
  cards            every folder under app/test-runs/[id]/components
  config_sections  every *Section.tsx under app/systems/[id]/config/components
  integrations     every *Integration.tsx / *Dialogs.tsx under app/integrations/components

and compares them with coverage.yml. Fails when something in the app is not in
coverage.yml (a feature without documentation), when coverage.yml names a page
or anchor that does not exist, or when it names something the app no longer has.
Entries marked "gap:" are listed but do not fail the run.
"""
import pathlib
import re
import sys

import yaml  # installed with mkdocs

DOCS_USER = pathlib.Path(__file__).resolve().parent.parent
WEB = DOCS_USER.parent / "apps" / "web" / "app"
DOCS = DOCS_USER / "docs"


def discover():
    routes = set()
    for page in WEB.rglob("page.tsx"):
        rel = page.parent.relative_to(WEB)
        # Route groups such as (auth) do not appear in the URL.
        parts = [p for p in rel.parts if not (p.startswith("(") and p.endswith(")"))]
        if parts and parts[0] == "api":
            continue
        routes.add("/" + "/".join(parts))
    cards = {p.name for p in (WEB / "test-runs" / "[id]" / "components").iterdir()
             if p.is_dir() and not p.name.startswith("__")}
    sections = {p.stem for p in (WEB / "systems" / "[id]" / "config" / "components").glob("*Section.tsx")}
    integrations = {re.sub(r"(Integration|Dialogs)$", "", p.stem)
                    for p in (WEB / "integrations" / "components").glob("*.tsx")
                    if re.search(r"(Integration|Dialogs)$", p.stem) and p.stem != "AddIntegrationDialog"}
    return {"routes": routes, "cards": cards, "config_sections": sections, "integrations": integrations}


def slug(heading):
    # Python-Markdown's toc slugify: lowercase, drop punctuation, spaces to hyphens.
    s = re.sub(r"[^\w\s-]", "", heading.strip().lower())
    return re.sub(r"[-\s]+", "-", s).strip("-")


def anchors(page):
    text = page.read_text(encoding="utf-8")
    text = re.sub(r"```.*?```", "", text, flags=re.S)  # headings inside code are not headings
    found = set()
    for m in re.finditer(r"^#{1,6}\s+(.+?)\s*(\{#([\w-]+)\})?\s*$", text, re.M):
        found.add(m.group(3) or slug(re.sub(r"[`*_]", "", m.group(1))))
    return found


def main():
    manifest = yaml.safe_load((DOCS_USER / "coverage.yml").read_text(encoding="utf-8"))
    errors, gaps = [], []
    for kind, found in discover().items():
        mapped = manifest.get(kind) or {}
        for item in sorted(found - set(mapped)):
            errors.append(f"{kind}: {item} is in the app but not in coverage.yml. "
                          "Document it and map it to its page.")
        for item in sorted(set(mapped) - found):
            errors.append(f"{kind}: {item} is in coverage.yml but no longer in the app. Remove it.")
        for item, target in sorted(mapped.items()):
            target = str(target)
            if target.startswith("skip:"):
                continue
            if target.startswith("gap:"):
                gaps.append(f"{kind}: {item}: {target[4:].strip()}")
                continue
            page, _, anchor = target.partition("#")
            path = DOCS / page
            if not path.is_file():
                errors.append(f"{kind}: {item} points at docs/{page}, which does not exist.")
            elif anchor and anchor not in anchors(path):
                errors.append(f"{kind}: {item} points at docs/{page}#{anchor}, which has no such heading.")

    total = sum(len(v) for v in discover().values())
    for gap in gaps:
        print(f"GAP   {gap}")
    for err in errors:
        print(f"ERROR {err}")
    print(f"\n{total} app parts checked, {len(gaps)} known gap(s), {len(errors)} error(s).")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
