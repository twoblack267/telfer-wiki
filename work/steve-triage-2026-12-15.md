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
