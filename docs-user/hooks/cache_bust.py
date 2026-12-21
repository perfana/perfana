"""Fingerprint the user guide's own stylesheets so a deploy reaches readers at once.

GitHub Pages serves every file with a long cache lifetime and the CDN keeps
its own copy, so an edited docs/stylesheets/extra.css kept its old address
and readers saw the old look for hours after a deploy. Material fingerprints
its own assets; extra_css it leaves alone.

This hook appends a short hash of each local extra_css file's contents
(`stylesheets/extra.css?h=3fa94c1e`), so the address changes exactly when the
file does. External URLs and entries that already carry a query are left as
they are.
"""
import hashlib
import os


def on_config(config, **kwargs):
    entries = []
    for entry in config["extra_css"]:
        path = str(entry)
        local = os.path.join(config["docs_dir"], path)
        if "?" in path or "://" in path or not os.path.isfile(local):
            entries.append(entry)
            continue
        with open(local, "rb") as f:
            digest = hashlib.sha256(f.read()).hexdigest()[:8]
        entries.append(f"{path}?h={digest}")
    config["extra_css"] = entries
    return config
