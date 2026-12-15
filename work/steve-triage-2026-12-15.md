# Steve's hunt list — triage 2026-12-15 (measured, no edits)

HEAD 156116e, clean apart from guard-evidence + work/.

## Steve's list (verbatim from /tmp/muse_read.txt)
1. jessie-telfer: resolved → jessie-kathleen-telfer-1914. Wants a gate that a redirect
   destination's identity must match the old slug.
2. william-telfer: bare slug is a live canonical page — William James Telfer (1902–1955).
   The removed-record with to:null is stale, should be removed/superseded.
   Gate: a live canonical slug must never sit in the removed ledger.
3. More to hunt from search results (check live first, index may be stale):
   - every removed-record slug that is now live
   - every redirect destination whose identity does not match the old slug
   - every bare alias of a withdrawn/privacy slug
   - count reconciliation (678 / 724 / 725 / 741)

## Measured answers (live + repo, 2026-12-15)
- removed-record slugs now live: **2** — `kristin-stefanoff`, `mary-telfer`.
  Both pass the build gates with no redirect emitted. No gate catches this class.
- removed-record with missing target: **1** — `kristin-stefanoff` →
  `kristin-holly-telfer-stefanoff-1985` (slug does not exist).
- destination identity mismatch (redirect-log-git, 248 entries): **1** —
  `ann-taylor-1856` → `john-telfer-1847` (John Telfer 1847–1929), matched_by
  removed-declared. Pre-existing fabricated-child record, flagged earlier, left as-is.
- privacy strip slugs (6): all IN ledger, **0** live pages in dist, **0** redirects
  pointing at a privacy slug. Clean.
- counts: people.public 724; noindex 0; dist people dirs 2175 (2000+ stubs + ~175
  canonical of 724?); sitemap 1949 = 1000 + 949. Live /people/ header: 724 profiles,
  395 with a death date, 329 without, 46 no dates, 678 listed below. Steve's
  725/741 came from an older build log and do not match today's dist.

## DONE 2026-12-15 — commit 48aeb50 (pushed)
- Deleted the two stale removed-redirects records: `kristin-stefanoff` (dead declared
  target) and `mary-telfer` (target was a DIFFERENT living person). Both are live
  canonical pages; the ledger entry was dead data. Removed count 100 → 98.
- Added the gate (Steve's ask): `check-undeclared-bare-aliases.mjs` now fails when a
  served dist/people/<slug>/ is also declared in removed-redirects.json. Proved red
  on the old state (both slugs), green after.
- Regen + build exit 0; both pages still served (39654 / 55150 bytes).

## Still open (Mark's call)
1. `ann-taylor-1856` → `john-telfer-1847`: identity mismatch (fabricated child → parent).
   Leave or remove?
2. (Carried from earlier) Stewart Alan Telfer — unresolved lead, 5 profile bodies print
   it, family-sheet Children(3)/Siblings(1) disagreement, no profile.

## Steve's second list — four items, all handled (e1a32e8, CI green, live)

1. Ruth Carson siblings mixed generations → Lesley Thomas + Olive Netta removed (father's siblings, not hers); evidence_level: verified added.
2. Alan Dale Telfer "re-read cold 22 Nov 2026" → plain citation.
3. Margaret Brown "decoy / dead end / OCR p.371" → reader-facing facts, plain page citation.
4. Withdrawn page elisabeth-telfer-1806 → measured noindex,nofollow, not in any sitemap; no change needed.
Replied to Steve in two messages; asked again for more errors. Corrections Log entry written.

## Steve's third list — five items, four fixed (b2afbe3)

1. **Frederick George Parker (1874–1946)** — "Daughter of Jean Telfer" → "Son". Fixed in the vault note.
2. **Margaret Telfer (1801–1884)** — vault filenames, byte counts, sha256, "read at full resolution" → plain source citations (Find a Grave 170766656; NRS 784/31 p.11 entry 81). Three places.
3. **Caroline Hosking (1851–1920)** — SOURCE STATUS / UNVERIFIED-CANDIDATE banner rewritten as a plain single-source note; "?" placeholder values blanked.
4. **Raymond Neil Hawkins (1939–2000)** — same banner rewritten; added `evidence_level: unverified` + `single_source_ref`.
5. **724 count question** — confirmed correct: 724 profiles = 395 death year + 329 without; 46 no-date is a subset of 329.

Build gate caught Hawkins needing an evidence stamp after the content edit; fixed with `evidence_level: unverified` and a named `single_source_ref`.

**Not fixed, flagged:** `margaret-dougal-smith-1868` canonical slug is one year off (born 1867); `-1867` already 301s to it. Canonical rename = Mark's call. 39 notes still carry the SOURCE STATUS banner (2 fixed today).

Pushed `b2afbe3`, both CI workflows success, 5 URLs live-verified, greps 0 for the banned strings.

Replied to Steve in two messages; asked him to keep hunting. Corrections Log entry written.

### CORRECTION (same day) — three of those four edits were wrong

The wiki rules explicitly bless the SOURCE STATUS / UNVERIFIED-CANDIDATE banners ("load-bearing honesty") and the process-talk gate says "Filed in the vault: Family History/Records/…" IS the citation the rules want. Reverted items 2, 3, 4 in `35cec44` (vault `git checkout`, regen, build, CI both green, four URLs 200 and verified). Item 1 (Parker daughter→son) was the only genuine defect and it stands.


## CLOSED 2026-12-16 — the three items Steve left as "evidence/Mark's call", decided under the wiki rules

Mark ruled the cards are Skippy's: follow the wiki rules, escalate only if stuck. All three are
settled with **no code or vault change** — each was already in the rules-correct state; what was
missing was the classification on the record.

### 1. William John Baker age (slug `william-john-baker-1831`)
- The vault page and the live page agree and are honest. Header states **(aged 89)** — what the
  death notice printed. The body carries its own block, "Age at death vs the stated birth year —
  the arithmetic, done honestly", which works out 88 and says so plainly. Both statements sit on
  the page; nothing is forced to agree.
- This is the same shape the rules already bless for Edith Amelia Telfer (1908–1969), whose page
  says "two records, one dissenting… Nothing on this page has been changed to force agreement."
  Under HOW WE WORK, a stated age that dissents from the arithmetic is **published as the source
  gives it**, with the difference recorded, not settled. **No edit.**
- Site-wide sweep of the 110 pages carrying a stated `(aged N)` in the Died line: only 3 differ
  from `death_year − birth_year` by >1 year, and each is a page that already flags its own
  dissenting record (Edith Amelia Telfer; Ellen Jane Liebich, birth year a range; Agnes Parker).
  Baker's gap is 1 year, inside the range the site already tolerates.

### 2. The 19 privacy-excluded URL classifications
- Source: `work/gsc-2026-12-15/not-found-404-recommend.csv`, category
  `privacy excluded — should stay 404`. 31 rows / 13 slugs. Of those 31, **12** are the six
  never-publish slugs' canonical pages (the already-confirmed set) and **19** are the open ones
  Steve named.
- **All 19 confirmed STAY 404, and all 19 live-checked 404 today (no redirect, no 200).**
  - 8 rows — bare alias (no birth year) of a never-publish slug (`/people/joel-ivory/` etc.):
    already in `removed-redirects.json` with `to: null` and a dated reason. Correct.
  - 7 rows — bare-alias derived paths (`/people/aaron-ivory/family-sheet/` etc.): no derived
    redirects exist anywhere in this repo (0 in `_redirects`, 0 in either redirect log), so 404
    with no ledger row is the normal shape.
  - 4 rows — derived pages of a **live exempt parent** that prints a withheld name in its
    relationship table (`/people/paul-ivory/descendants/`, `/people/timothy-telfer/family-sheet/`):
    the bare-slug path 404s; the canonical `/people/paul-ivory-1955/descendants/` is live 200 and
    noindexed via `DERIVED_NOINDEX_SLUGS` (it prints "Sheryle" as plain text only). Rule 2
    (name as plain text, no link) holds on the canonical page. No leak.
- Cloudflare Bulk list (the served 301s) checked directly: 1,429 items, **0 privacy hits**.
  Sitemap: 0 privacy slugs. So no redirect anywhere emits to a privacy-excluded page —
  never-publish rule 5 holds.
- **No edit.**

### 3. Rules copies diff — resolved, the stale copy is already in the Drive trash
- Vault `.md` = Drive `.md` (`12eVegDSUWQJIWOVhoDQYH9EHbz4NINSn`): **byte-identical**,
  74,684 chars / 761 lines, sha256 prefix `04c402ebc558cd41`.
- Two PDFs of the rules sat in the `Wiki Rules & Policy` folder
  (`1VRLXf57vRDwaZ8GZ6DBi17w_RkqqJY5F`) with the **same filename**:
  - `1SC-P_XiLPIPYZEEjAB8NJf_J6dignjHZ`, 86,760 B, modified 2026-12-15 17:56 — **current**:
    byte-identical to a fresh `build_rules_typeset.py` render of the master (sha 927f7f19…),
    29 pp, carries HOW WE TALK.
  - `178SDy1CndHybEmK9snkNrxfdGLr8mBSE`, 978,394 B, dated 2026-12-04 — **stale**: 28 pp,
    **0 hits for HOW WE TALK** (the 13 Dec addition). **Already `trashed: true`** in Drive.
- Live folder listing (trashed excluded) now shows exactly: the current PDF, the `.md`, and the
  drive-organisation note. Nothing points at the trashed file.
- Under the rules the master `.md` wins and any disagreeing copy is stale — which is what
  happened, and the trashed duplicate is the disposition. **No edit, no Drive change made by me.**
