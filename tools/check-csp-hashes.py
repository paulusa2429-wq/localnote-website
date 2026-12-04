#!/usr/bin/env python3
"""CSP hash gate for proofaro.ai (JP, 2026-12-04 — the hash rule, made automatic).

Every inline <script> block on a page that carries the Content-Security-Policy
meta tag must have its sha256 hash listed in that page's policy, or the browser
will silently refuse to run it. This check recomputes each inline script's hash
and compares it against the policy, so a hurried edit that changes a script
without updating the policy fails loudly instead of breaking the live site.

Run: python3 tools/check-csp-hashes.py   (exit 0 = pass, 1 = drift found)
Also runs in CI (.github/workflows/csp-hashes.yml) on every push to main.
A red run means the deploy is NOT verified — treat it like a failed build.

Exceptions (documented, deliberate): the 4 Office add-in runtime pages carry no
CSP by design — their policy is a separate ship gate, tested inside Outlook.
"""
import base64
import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

NO_CSP_ALLOWED = {
    "addin/commands.html",
    "addin/taskpane.html",
    "routeb/commands.html",
    "routeb/taskpane.html",
}

SCRIPT_RE = re.compile(r"<script\b([^>]*)>(.*?)</script>", re.S | re.I)
META_RE = re.compile(
    r'<meta[^>]+http-equiv=["\']Content-Security-Policy["\'][^>]*>', re.I
)
CONTENT_RE = re.compile(r'content=(["\'])(.*?)\1', re.I | re.S)
EXECUTABLE_TYPES = {"", "text/javascript", "application/javascript", "module"}


def script_hashes(html: str):
    out = []
    for attrs, body in SCRIPT_RE.findall(html):
        if re.search(r"\bsrc\s*=", attrs, re.I):
            continue
        m = re.search(r'type\s*=\s*["\']([^"\']*)["\']', attrs, re.I)
        stype = m.group(1).strip().lower() if m else ""
        if stype not in EXECUTABLE_TYPES:
            continue  # JSON-LD and other data blocks are not executed
        digest = base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest())
        out.append("sha256-" + digest.decode())
    return out


def policy_hashes(html: str):
    meta = META_RE.search(html)
    if not meta:
        return None
    content = CONTENT_RE.search(meta.group(0))
    if not content:
        return None
    policy = content.group(2)
    for directive in policy.split(";"):
        directive = directive.strip()
        if directive.startswith("script-src"):
            return set(re.findall(r"'(sha256-[^']+)'", directive))
    return set()


def main() -> int:
    failures = []
    checked = 0
    html_files = [
        p
        for p in ROOT.rglob("*.html")
        if ".git" not in p.parts and "node_modules" not in p.parts
    ]
    for path in sorted(html_files):
        rel = str(path.relative_to(ROOT))
        html = path.read_text(encoding="utf-8")
        if "gc.zgo.at" in html:
            failures.append(f"{rel}: still loads GoatCounter from gc.zgo.at (must be self-hosted /assets/count.js)")
        hashes = script_hashes(html)
        policy = policy_hashes(html)
        if policy is None:
            if rel in NO_CSP_ALLOWED:
                continue
            if hashes:
                failures.append(f"{rel}: has {len(hashes)} inline script(s) but NO CSP meta tag")
            continue
        checked += 1
        for h in hashes:
            if h not in policy:
                failures.append(f"{rel}: inline script hash {h} is NOT in the page policy — the browser will block this script. Update the policy hashes (re-run the CSP sweep) or revert the script edit.")
    if failures:
        print("CSP HASH CHECK FAILED:")
        for f in failures:
            print(" -", f)
        return 1
    print(f"CSP hash check passed: {checked} pages, every inline script hash is in its policy.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
