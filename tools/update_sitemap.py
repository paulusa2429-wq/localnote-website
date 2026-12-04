#!/usr/bin/env python3
"""Refresh sitemap.xml <lastmod> dates from git history.

For each <loc> in sitemap.xml, find the page's source file and set its
<lastmod> to the date of the last commit that touched that file.
Run from the repo root. Used by .github/workflows/sitemap-dates.yml on
every push to main, and safe to run by hand.
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITEMAP = ROOT / "sitemap.xml"


def file_for(loc: str) -> Path | None:
    path = loc.replace("https://proofaro.ai", "").strip("/")
    candidates = (
        [ROOT / "index.html"] if path == ""
        else [ROOT / f"{path}.html", ROOT / path / "index.html", ROOT / f"{path}.html".replace("/", "/")]
    )
    for c in candidates:
        if c.is_file():
            return c
    return None


def last_commit_date(f: Path) -> str | None:
    out = subprocess.run(
        ["git", "log", "-1", "--format=%cs", "--", str(f.relative_to(ROOT))],
        cwd=ROOT, capture_output=True, text=True,
    )
    d = out.stdout.strip()
    return d or None


def main() -> int:
    text = SITEMAP.read_text(encoding="utf-8")
    changed = 0

    def fix(m: re.Match) -> str:
        nonlocal changed
        block, loc, old = m.group(0), m.group(1), m.group(2)
        f = file_for(loc)
        if f is None:
            print(f"WARN no file for {loc}", file=sys.stderr)
            return block
        d = last_commit_date(f)
        if d and d != old:
            changed += 1
            return block.replace(f"<lastmod>{old}</lastmod>", f"<lastmod>{d}</lastmod>")
        return block

    new = re.sub(
        r"<url><loc>(https://proofaro\.ai[^<]*)</loc><lastmod>(\d{4}-\d{2}-\d{2})</lastmod>",
        fix, text,
    )
    if new != text:
        SITEMAP.write_text(new, encoding="utf-8")
    print(f"lastmod updated for {changed} URL(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
