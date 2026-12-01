# Site sweep checklist — JP's spec of 30 Nov 2026

Applied 2026-11-30. Code commit: **0f20c90** (pushed to origin/main, `62a1211..0f20c90`).
Spec source: `~/workspace/user/files/proofaro-site-sweep-changes.md` (the authority).

## Spec items

- [x] **1. `/faq` in sitemap.xml** — Already present (`https://proofaro.ai/faq.html`, same format as the other entries: lastmod / changefreq / priority). Verified, no change needed.
- [x] **2. Home title + share text (new pitch)** — Already live on all six tags (title, meta description, og:title, og:description, twitter:title, twitter:description): title "Proofaro — Catch the mismatch before you hit Send"; description "The call said $4,800. Your email says $4,000. Proofaro checks what you write against what was said — privately, on your computer. Free during early access." The remaining piece, `og:image:alt`, was set in this sweep (item 3).
- [x] **3. New share image `assets/og-share-v2.jpg`** — The new launch image (headline "The call said $4,800. / Your draft said $4,000." + Mismatch found card; visually verified against the old `og-share-centered.jpg` design), at **1200 × 630**, **74,159 bytes** (under 300 KB), md5 `56f7b2a8f657a074cd306d9244dc7299`. Every page's `og:image` and `twitter:image` now point to it (24 files, including `pricing.html` and the `/addin/` guide); `og:image:width`/`height` kept at 1200/630. `og:image:alt` on every page with an og:image, exactly: "The call said $4,800. Your draft said $4,000. Proofaro catches it before you hit Send." `assets/og-launch.jpg` removed once nothing referenced it (git recorded it as a rename to og-share-v2.jpg); zero references remain and the served URL now returns 404.
- [x] **4. Granola title + full titles scan** — Granola `<title>`, `og:title` and `twitter:title` now read **"Granola Alternative That Works Offline — Proofaro"**. Scan of every page's `<title>` + `og:title` + `twitter:title` for "Fully offline", Linux presented as available, "Said vs Written" and the old pitch name ("Offline AI Meeting Assistant"): **0 hits remaining**.
- [x] **5. One footer everywhere** — Verified byte-for-byte: all 20 sitemap pages already carry the identical home footer ("Free tools · FAQ · Our approach · How we keep it private | Privacy · Terms · Security"). No change needed. Note (informational, per spec): static GitHub Pages has no includes, so the identical pasted block **is** the shared snippet — there is no include mechanism to switch to. Outside the sitemap set, 404.html keeps a minimal footer and get.html / share-target.html / preview-new.html are app-flow/preview pages with no standard footer.
- [ ] **6. Header on Privacy, Terms, Security — FLAGGED, needs JP's call** — The spec's premise is stale: all three pages **do** have the standard header (logo → home, Free tools, Request invite). One deliberate difference from the other pages: their "Request invite" is a link to `/` instead of the modal button, because the legal pages carry no invite modal — copying the button verbatim would leave it dead. Left unchanged. JP's options: (a) accept as-is, or (b) approve adding the invite modal markup + script to the three legal pages so the header can be pixel-identical.
- [x] **7. One button label** — "Request invite" (sentence case, no arrow) verified everywhere. The only "Request Invite →" instances were in home-legacy.html, now a redirect stub. Zero remaining.
- [x] **8. `/tools` title + descriptions** — `/tools` title already exactly "Free tools — check emails, invoices and recording notes | Proofaro". `/tools` description set to the spec's exact text (147 chars, meta + og + twitter). `/check` description set to the spec's exact text (137 chars, meta + og + twitter — the spec's own text lands just under the 140 aim; the exact text wins). **Flagged:** 13 other pages sit outside the 140–160 aim (134–181 chars: 404 72, compare 161, consent-note 134, faq 170, fathom 177, fireflies 163, otter 174, pricing 179, private 167, sales-calls 163, security 134, terms 137, tldv 171, whatsapp-check 181). The spec gives no replacement copy for them, so they were left unchanged rather than inventing copy — JP to approve rewrites if wanted.
- [x] **9. One main heading on home** — Already compliant: the static page contains exactly one `<h1>` (hero B); hero A's headline is a `<div class="h1A">` that the variant script converts to an `<h1>` only when variant A is active, simultaneously demoting B's `<h1>` to a div — exactly one visible main heading in both variants. No change needed.
- [x] **Bonus: home-legacy.html → forward to `/`** — Replaced with a redirect stub using the same method as said-vs-written.html (canonical + noindex + meta refresh + `location.replace`).

## Served verification (GitHub Pages, cache-busted fetch after deploy)

Fetched bytes md5-identical to the local files for every spot-checked page:

| Page | md5 (local = served) |
| --- | --- |
| `/` (index.html) | `0b2b8d36f132cfc1686324245e416dda` |
| `/granola-alternative.html` | `b34a445cfafe789f7597d25179b56ec6` |
| `/tools.html` | `2c2662d8bd1ce917ff76e2d86b381bc4` |
| `/check.html` | `8fa3e53f4f3227e972237193c6921fbb` |
| `/home-legacy.html` (redirect stub) | `2c614b697f98d07493a52f1df078d9ce` |
| `/pricing.html` | `838a51d8f9caee6cf008500f1a91ef0f` |
| `/assets/og-share-v2.jpg` | `56f7b2a8f657a074cd306d9244dc7299` |

`https://proofaro.ai/assets/og-launch.jpg` → **HTTP 404** (removed, as intended).

## Needs JP himself

- [ ] **LinkedIn Post Inspector refresh** — pasting the home URL into LinkedIn's Post Inspector to refresh its cached title/image requires **JP's own LinkedIn sign-in**; it cannot be done from here. (WhatsApp/other shares pick up the new tags on their own cache cycle.)
