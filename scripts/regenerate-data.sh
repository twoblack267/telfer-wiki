#!/usr/bin/env bash
#
# regenerate-data.sh — ONE-SHOT safe regeneration of genealogy data.
#
# Problem it solves: running convert-markdown.mjs on its own re-imports
# first-person "Mark's X" relationship strings from the vault files back into
# src/data/*.json, which then FAILS the no-mark-refs deploy gate. This wrapper
# runs convert -> purge so regenerated data is both dedup-correct AND gate-clean.
#
# Usage:
#   ./scripts/regenerate-data.sh            # regen + purge + cleanup
#   ./scripts/regenerate-data.sh --keep-bak # keep the .bak safety copies
#
# Exits non-zero if the regenerated data still violates the gate.
set -euo pipefail
cd "$(dirname "$0")/.."

# PATH HARDENING — 2026-10-16. Same fault as night-watch.sh: a Hermes 3.14
# toolchain python earlier on PATH has no PyYAML, and this script's `python3`
# calls must not resolve to it. See the guard in validate-children-reconcile.py.
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

# NODE HARDENING — 2026-12-07. The python line above does not help node: the base
# PATH this script forces contains no node at all, so `node scripts/*.mjs` died with
# "line 44: node: command not found" whenever the script ran from a git post-commit
# hook (a stripped environment — no Homebrew, no ~/.local/bin, no nvm). The regen
# failed loudly, wrote its marker, and the site kept serving yesterday's facts; the
# hook was right, the PATH was the defect. Add the real interpreters explicitly, in
# preference order, then refuse to start if none of them exists. A missing
# interpreter is now a NAMED precondition error at the top of the run, not a death
# halfway through step 1.
for _n in \
  "${TELFER_NODE:-}" \
  "$HOME/.hermes/tools"/node-*/bin \
  "$HOME/.local/bin" \
  "/opt/homebrew/bin" \
  "/usr/local/bin"; do
  if [ -n "$_n" ] && [ -d "$_n" ]; then PATH="$_n:$PATH"; fi
done
export PATH
if ! command -v node >/dev/null 2>&1; then
  echo "" >&2
  echo "REGEN BLOCKED: no 'node' on PATH — the .mjs steps cannot run." >&2
  echo "  PATH: $PATH" >&2
  echo "  Nothing was regenerated; the data files on disk are UNCHANGED (stale)." >&2
  echo "  Install node (or set TELFER_NODE=/path/to/node-dir) and re-run." >&2
  exit 1
fi
NODE_VER=$(node -v 2>/dev/null || echo unknown)

KEEP_BAK=0
[[ "${1:-}" == "--keep-bak" ]] && KEEP_BAK=1

echo "==> Step 0/3: frontmatter parse gate (tw-2026-12-01-001)"
# WHY THIS EXISTS: on 2026-12-01 an unquoted `provisional_why:` value containing a
# colon made PyYAML refuse Effie Telfer's frontmatter. The regen died with exit 1
# BEFORE writing anything — and because nothing names this failure class, the stale
# site read as "someone committed and walked away". Checking here turns that silent
# abort into a refusal that says exactly which file, line and column is at fault,
# and says it before any JSON is overwritten.
python3 scripts/guard-frontmatter-parse.py --vault "${TELFER_VAULT_ROOT:-$HOME/ObsidianVault/Family History}/People" || {
  echo "" >&2
  echo "REGEN BLOCKED: at least one vault profile has unparseable frontmatter." >&2
  echo "Nothing was regenerated — the data files on disk are UNCHANGED and the" >&2
  echo "site will keep serving the previous facts until this is fixed." >&2
  echo "This is the silent-stale-site failure class. Fix the file named above." >&2
  exit 1
}
echo

echo "==> Step 1/3: convert-markdown.mjs (dedupe + orphan purge)"
node scripts/convert-markdown.mjs

echo
echo "==> Step 2/3: purge-mark-refs.py --apply (strip 'Mark's X' from regenerated data)"
python3 scripts/purge-mark-refs.py --apply

if [[ "$KEEP_BAK" != "1" ]]; then
  echo
  echo "==> Cleaning up .bak safety copies (gitignored; keeping tree tidy)"
  find src/data -name "*.bak" -delete
fi

echo
echo "==> Step 2b/3: prove the purge cannot CORRUPT prose (test-purge-mark-refs.py)"
# tw-2026-09-12-043: purge-mark-refs.py rewrites "Mark's <role>" into a bare role word.
# A rule of that shape shipped broken grammar to the live site ("...was Grandfather, who
# died in 2009.") with every gate green. This test asserts the rewrites cannot delete
# adjacent words, leave doubled spaces, or strand a possessive. Run it BEFORE the
# gate-clean check so corruption is caught at the point it is introduced.
PT="$(python3 scripts/tests/test-purge-mark-refs.py 2>&1)" || {
  echo "PURGE CORRUPTION TEST FAILED — a rewrite breaks prose:"
  echo "$PT" | grep -A2 FAIL | head -20
  echo
  echo "Fix: scripts/purge-mark-refs.py — a replacement must not consume words outside"
  echo "the matched phrase, and must not collapse a mid-sentence phrase to a bare role word."
  exit 1
}
echo "OK — purge rewrites do not corrupt prose"

echo
echo "==> Step 2c/3: children reconciler (relationships: is canonical)"
# tw-2026-09-12-008 / -052: convert-markdown.mjs reads `children:` and `relationships:`
# independently, so both are valid YAML, both render, and every other gate stays green
# while they drift. ~96 profiles (27% of the vault) had contradictory child data with
# nothing reporting it. This makes that impossible.
CR="$(python3 scripts/validate-children-reconcile.py 2>&1)" || {
  echo "CHILDREN RECONCILE FAILED — a child name contradicts relationships::"
  echo "$CR" | head -30
  echo
  echo "Fix: relationships: is canonical. Add the name there, or remove it from"
  echo "children:/the prose table. Do NOT add a name to the canonical field just to"
  echo "silence this check — that would invent a child."
  exit 1
}
echo "$CR" | head -4

echo
echo "==> Step 2d/3: resolve-refs.mjs --write (name refs -> slugs) [tw-2026-09-13-034]"
# convert-markdown.mjs imports the vault's relationship frontmatter as RAW NAME STRINGS
# ("Levi Leonard Timothy Telfer (2017-?)"), not slugs. resolve-refs.mjs is the step that
# converts those names back to slugs. It was referenced by NOTHING — not this script, not
# package.json, not .github/ — so every regen silently re-imported raw names and the profiles
# stopped being interlinked, with ALL FOUR validators still exiting 0 (validate-people does not
# assert shape; children-reconcile compares two fields that both carried the same raw names).
# That is the tw-2026-09-13-034 regression. This step closes it at the source.
#
# MUST run AFTER convert-markdown (which creates the name strings) and BEFORE sanitize-people
# (people.public.json, what the site renders, is sanitized from people.json) — and before the
# slug-shape guard below, so the guard verifies the RESOLVED data, not the raw import.
RR="$(node scripts/resolve-refs.mjs --write 2>&1)" || {
  echo "RESOLVE-REFS FAILED — slug resolution could not run:"
  echo "$RR" | tail -20
  exit 1
}
echo "$RR" | grep -E 'RESOLVED|Remaining unresolved|Wrote|NOT person names' | head -5


echo
echo
echo "==> Step 2d2/3: retire-profiles.mjs --write (delete deliberately retired profiles)"
# WHY THIS STEP EXISTS
# --------------------
# convert-markdown.mjs re-appends every record that has no vault_file:
#   existingPeople = [...mergedPeople, ...noVaultFile]
# so a phantom profile can NEVER be removed by deleting it from people.json — the
# next regen restores it from the no-vault-note carry-over. Measured, 2026-10-26:
# deleted stanley-lawrence-pedler-1948, re-ran the pipeline, profile came back.
#
# scripts/retired-profiles.json is the tombstone list: slug -> {reason, replaced_by}.
# This step deletes those slugs and scrubs every back-reference to them. It is
# idempotent, and it REFUSES to act on any entry without a written reason (an
# unexplained removal is data loss, not a correction).
#
# MUST run AFTER convert-markdown + resolve-refs (which recreate the phantoms) and
# BEFORE the crown-jewel guard below (so the guard sees the corrected tree and the
# retirement reads as the declared rename recorded in scripts/redirect-log.json).
RQ="$(node scripts/retire-profiles.mjs --write 2>&1)" || {
  echo "RETIRE-PROFILES FAILED — the tombstone list could not be applied:"
  echo "$RQ" | tail -20
  exit 1
}
echo "$RQ" | tail -4

echo "==> Step 2e/3: CROWN-JEWEL DATA-LOSS GUARD (added 2026-10-24)"
# WHY HERE, IMMEDIATELY AFTER resolve-refs.mjs
# -------------------------------------------------
# resolve-refs.mjs is the step that destroyed family data on 2026-10-24. It
# resolves a display name to a slug by NAME, ignoring birth/death years, so
# 'Alexander Lawrie (1853–1853)' resolved to alexander-lawrie-1776 — the man's own
# grandfather. The result was a resolver that quietly produced a SMALLER set of
# correct-looking relationships, and every downstream gate exited 0.
#
# The guard compares the working people.json against git HEAD. A shrink fails the
# regen HERE — before sanitize writes people.public.json, before the snapshot
# refresh, before anything can be committed or pushed to telferwiki.com.
#
# It also files a Can Do Board card on failure, per Mark's 24 Oct rule: a fired
# data-loss guard must be waiting for him at the 07:00 check, not buried in a log.
# DECLARED SHRINK CORRECTIONS (2026-10-24). These two crown fields were corrected
# against the vault, not lost: william-telfer-1802's 5 "children" included 3 people
# who are not his (his brother and two others the vault places elsewhere), and
# andrew-telfer-1798 is his BROTHER, not his son. The refusals are the fix. Declaring
# them keeps the guard meaningful for every other field instead of lowering its floor.
# RENAME EVIDENCE MUST BE CURRENT (2026-10-25). This guard reads
# scripts/redirect-log.json to tell a legitimate slug RENAME (a new vault profile
# made a bare slug ambiguous) from a vanished profile. That log is written further
# down by generate-redirects.mjs, so a guard that runs first judges today's rename
# against YESTERDAY's log and fails the pipeline for a person who is still there.
# The script only WRITES the log (no dist/ emission yet — writeRedirect's pages are
# emitted in the link-gate chain below), so running it here is safe and keeps the
# guard honest. A failure here is non-fatal: without the log the guard simply
# judges every vanished slug as data loss, which is the safe direction.
node scripts/generate-redirects.mjs > /tmp/redirect-log-refresh.log 2>&1 || {
  # NOT `|| true` (2026-10-25): a syntax/ReferenceError here was swallowed, and the
  # guard then reported two people as VANISHED when the redirect log was simply
  # never rebuilt. A failed log refresh is evidence-backed ignorance — say so and
  # keep the guard's strict judgement, never hide the breakage.
  echo "⚠️  redirect-log refresh failed — crown-jewel guard will judge renames as data loss:"
  tail -5 /tmp/redirect-log-refresh.log
}
# ── THE GUARD MUST JUDGE A FINISHED FILE (2026-11-13) ────────────────────────
# This guard used to run HERE, at Step 2e — i.e. AFTER resolve-refs.mjs had
# rewritten people.json but BEFORE build-relationship-graph.mjs (Step 4) had
# rebuilt parents/children/siblings/spouses from the edge maps.
#
# Between those two points the file is DELIBERATELY incomplete: resolve-refs
# empties the derived arrays so the graph step can rebuild them from the vault's
# `relationships:` strings (see "DO NOT RE-INGEST THE DERIVED ARRAYS" in
# build-relationship-graph.mjs). Running the data-loss guard inside that window
# compares a half-built intermediate against HEAD and reports the rebuild as LOSS.
#
# Measured 2026-11-13: 385 fields / 967 edges "shrank" — parents 2→0 and
# siblings 7→0 for adam-dillon-1870 — and the guard then `exit 1`s BEFORE the
# graph is ever built. Net effect: the pipeline can never complete a regen, the
# file is always left in the intermediate state, and anyone who commits it
# publishes an empty tree. The loss was never real; it was measured mid-flight.
#
# The guard now runs immediately after the graph rebuild (see Step 4/5 below),
# where the arrays are final. Same protection, correct vantage point.

# Fail-closed: retired profiles must not survive into the published data. If the
# retirer silently no-opped (bad list, changed carry-over logic), this catches it
# here rather than letting a phantom ship to telferwiki.com.
RC="$(node scripts/retire-profiles.mjs --check 2>&1)" || {
  echo "RETIRED PROFILE STILL PRESENT AFTER REGEN — refusing to publish:"
  echo "$RC"
  exit 1
}
echo "$RC"

echo
echo "==> Step 3/3: verify gate-clean (validate-no-mark-refs.py)"
# tw-2026-09-13-023: the gate used to run ONLY on src/data/*.json -- the GENERATED
# output. The vault markdown, which is the actual publishing source and the thing a
# human edits, was never scanned by anything: not this script, not .pre-commit-config
# (files: ^src/data/.*\.json$), not the CI workflow (src/data/). So an author could
# write "Mark's grandfather" straight into a profile, and the first place it would be
# noticed was a human reading the live site.
#
# purge-mark-refs.py does not cover this either -- it rewrites "Mark's <role>" into a
# bare role word in the GENERATED data, which is a repair, not a detection. And a
# possessive naming the archivist is not always a family role ("Mark's line",
# "Mark's decision"), so a role-shaped purge cannot see all of them.
#
# CI cannot run this scan: the vault is deliberately outside the repo (local-only, no
# third-party upload). This local pipeline is the only place both exist, so this is
# where the source check belongs.
#
# Scope is deliberate: ONLY People/ is scanned, and it is a HARD FAIL (exit 1).
# Private working notes elsewhere in the vault legitimately use "Mark's" as shorthand,
# so they are not scanned. People/ contains the published profile pages -- the ones the
# site renders verbatim -- and those must read as a record, never as a first-person
# note. Verified fail-closed 2026-09-13: a planted "Mark's grandfather" in
# People/Malcolm Duncan Cameron.md stopped the pipeline at exit 1 with the file and
# line named, and never reached Step 4.
VAULT_ROOT="${TELFER_VAULT_ROOT:-$HOME/ObsidianVault/Family History}"
if [[ -d "$VAULT_ROOT" ]]; then
  VSRC="$(python3 scripts/validate-no-mark-refs.py "$VAULT_ROOT/People" 2>&1)" || {
    echo "SOURCE GATE FAILED — a published profile page under People/ contains a 'Mark's' reference:"
    echo "$VSRC" | head -20
    echo
    echo "Fix: rewrite the sentence so it names the person instead of the archivist"
    echo "(the vault is the archive; it must read as a record, not as a first-person note)."
    exit 1
  }
  echo "OK — vault People/ is clean of archivist references"
else
  echo "NOTE: vault not found at $VAULT_ROOT — source scan skipped (CI has no vault either)"
fi

VP="$(python3 scripts/validate-no-mark-refs.py src/data/people.json src/data/people.public.json 2>&1)" || {
  echo "GATE FAILED — regenerated data still contains 'Mark's' references:"
  echo "$VP" | head -20
  echo
  echo "Fix: review purge-mark-refs.py patterns or clean affected vault files."
  exit 1
}

COUNT="$(python3 -c "import json,sys;print(len(json.load(open('src/data/people.json'))))")"
echo "OK — $COUNT profiles, no 'Mark's' references, deploy gate passes."

echo
echo "==> Step 4/5: rebuild relationship graph + generations (stale-graph fix)"
node scripts/build-relationship-graph.mjs
node scripts/compute-generations.mjs

echo
echo "==> Step 4z/5: CROWN-JEWEL DATA-LOSS GUARD (moved here 2026-11-13)"
# Reads the baseline with `git show HEAD:src/data/people.json` — HEAD, never the
# working copy — so a re-run cannot ratify an earlier run's mistake.
GJ="$(node scripts/guard-crown-jewels.mjs 2>&1)" || {
  echo "$GJ"
  echo ""
  echo "CROWN-JEWEL GUARD FAILED — the pipeline just tried to LOSE family data."
  echo "Filing the Can Do Board card for the 07:00 check…"
  node scripts/crown-jewel-alarm.mjs || true
  echo ""
  echo "Recover with:  git checkout -- src/data/people.json"
  echo "Then fix the genuine shrink, not the guard."
  exit 1
}
echo "$GJ" | tail -3

echo
echo "==> Step 4b/5: RELATIONSHIP-STRUCTURE VERIFIER (added 2026-10-28)"
# WHY THIS GATE EXISTS
# --------------------
# "Nobody floating in the void" is a data property that no existing gate checked, so two
# defects shipped for weeks:
#   1. Nothing read the body relationship table, so 653 people had no edges on the site.
#   2. 279 of 281 bare-slug redirects pointed from URLs that never existed, and the two
#      real ones were resolved by a birth-year guess rather than by evidence.
# MUST run AFTER Step 4/5 (build-relationship-graph.mjs). Measured 28 Oct: placed before
# it, this gate saw 36 isolated people purely because the graph had not been rebuilt yet —
# a false alarm about a tree that was half-built. Isolation is a property of the FINISHED
# data, so it is judged on the finished data.
#
# This verifier asserts the invariants those defects violated: somebody still has family
# links (reader connected), isolation has not regressed, no person is their own relative,
# no graph edge dangles, no redirect names the wrong person, no living person leaks into
# the published data. Read-only, so it is safe to run at any point.
RS="$(node scripts/verify-relationships.mjs 2>&1)" || {
  echo "$RS"
  echo ""
  echo "RELATIONSHIP STRUCTURE FAILED — refusing to publish a tree where people float."
  echo "Fix the VAULT or the GENERATOR, never src/data/*.json (the next run wipes it)."
  exit 1
}
echo "$RS" | tail -3

echo "==> Step 5/5: regenerate people.public.json (sanitize from people.json)"
# MUST run sanitize, else people.public.json (what the site renders) stays stale.
node scripts/sanitize-people.mjs

echo "==> Step 5b/5: RELATIONSHIP INTEGRITY GATE (added 2026-11-06)"
# WHY HERE, IMMEDIATELY AFTER sanitize-people.mjs
# -------------------------------------------------
# On 6 Nov 2026 the merge to main very nearly carried a regenerated
# people.public.json that DROPPED 800 sibling links and rewired 345 profiles,
# because the regen pipeline's people.json had drifted from the committed graph.
# sanitize-people.mjs wrote the damaged file happily, and the only thing that
# caught it was a human reading the merge diff. Nothing in this pipeline did.
#
# It cannot be left to the pre-commit hook or to `npm run build`'s prebuild:
#   • the pre-commit hook only sees what the caller chose to STAGE, so a regen
#     that damages people.public.json but stages only the snapshots slips past;
#   • night-watch commits with `git add -A` and does not run `npm run build`.
# So the gate belongs here, where the file is actually born — and the day after
# the near-miss there was 1 gate after sanitize and 0 before the snapshot
# refresh, which is exactly the hole the damage would have travelled through.
#
# The guard reads people.public.json and REFUSES one-way parent edges, >2
# parents, self-ancestry and near-miss unresolved names. A tree that disagrees
# with itself is worse than a short one.
if ! node scripts/guard-relationship-integrity.mjs; then
  echo ""
  echo "RELATIONSHIP INTEGRITY FAILED — people.public.json contradicts itself."
  echo "  The just-regenerated file is NOT safe to publish. Nothing has been"
  echo "  committed or pushed by this run. Inspect the edges named above."
  exit 1
fi

echo "==> Step 4c/5: DUPLICATE-IDENTITY VERIFIER (added 2026-10-29)"
# WHY THIS GATE EXISTS
# --------------------
# A person is not a row. If one human being becomes two published pages, the site states
# two conflicting things about someone who is dead and cannot object. That happened:
# Carissa Telfer had a full life-record note and a print-derived note from the 2008
# Supplement, which predates her death. The life-record note said "**Canonical profile:**"
# in its body — prose for a human. convert-markdown.mjs decides what becomes a page from
# the `redirect` TAG, so neither note was skipped and both shipped, one calling her
# "daughter of John Robert Telfer and Robyn Telfer" and the other "adopted cousin".
#
# No gate measured this. verify-relationships.mjs asks "is this person linked to family?";
# this asks "is this person actually two people?". Different question, different failure.
# MUST run after Step 5/5 so it reads the same public data the site renders.
# Read-only. Safe at any point. Fix in the VAULT: `redirect` tag on the stub note, plus an
# entry in src/data/removed-redirects.json so the old URL still lands on the survivor.
# POLICY (Mark, 2026-10-29): FILE A CARD, DO NOT HALT THE PIPELINE.
# A duplicate identity is a research problem, not a reason to freeze the whole site at
# 03:00 and leave every other page unpublished. So this gate REPORTS and FILES; it does
# not exit 1. The board card is what gets the fix done. Halt only if the verifier itself
# crashes (unknown state), never merely because it found something.
DU="$(node scripts/verify-duplicate-identity.mjs 2>&1)"
DU_EXIT=$?
echo "$DU" | tail -6
if [ "$DU_EXIT" -eq 0 ]; then
  echo "    (no duplicate identities)"
elif [ "$DU_EXIT" -eq 1 ]; then
  echo "    ⚠️  Duplicate identities FOUND — filed to the Can Do Board, pipeline continues."
  echo "    Fix in the VAULT: \`redirect\` tag on the stub note + an entry in"
  echo "    src/data/removed-redirects.json. See docs/NAMING-RULES.md §6."
  node scripts/file-naming-cards.mjs --from-duplicates "$DU" 2>/dev/null || \
    echo "    (card filing helper not available — finding printed above for the 07:00 check)"
else
  echo "    ❌ DUPLICATE VERIFIER CRASHED (exit $DU_EXIT) — unknown state, refusing to publish."
  exit 1
fi


echo
echo "==> GATE: scan for cross-branch sibling contamination (same-name branch leaks)"
node scripts/scan-cross-branch.mjs || {
  echo
  echo "GATE FAILED — same-name branch contamination found in regenerated data."
  echo "Fix: correct the affected VAULT profile(s) (Siblings/Children fields must not"
  echo "collide with a same-named person in another branch), then re-run this script."
  exit 1
}
echo "OK — no cross-branch sibling contamination, deploy gate passes."

echo
echo "==> Step 6/6: record vault content hashes (src/data/vault-manifest.json)"
# Content-hash truth check. data-drift-monitor.py compares each vault .md against
# this manifest instead of mtimes, so a benign touch/sync/git-checkout no longer
# raises a false DRIFT, while a genuine un-regenerated vault edit still does.
# NON-OPTIONAL (tw-2026-09-14-008): this write must NOT be allowed to fail silently.
# A swallowed failure left vault-manifest.json holding STALE hashes, which the drift
# monitor then reported as a genuine DRIFT — a false positive with no underlying change.
# Fail the regen loudly instead; a regen that cannot record truth is not a regen.
if ! python3 "$HOME/.hermes/scripts/write-vault-manifest.py"; then
  echo "FAIL — vault-manifest.json could not be written." >&2
  echo "       Refusing to report success: the drift check would compare the vault" >&2
  echo "       against STALE hashes and raise a false DRIFT (tw-2026-09-14-008)." >&2
  exit 1
fi
echo "OK — vault manifest refreshed; content-hash drift check is authoritative."

echo
echo "==> Step 7/7: refresh Family-row snapshot for the CI dead-link guard"
# The dead-link guard (scripts/validate-family-cell-links.mjs) audits Family-table rows. CI has no
# Obsidian vault, so the rows are committed as scripts/family-rows.snapshot.json and CI audits
# those FOR REAL. Regenerating here keeps the snapshot from silently going stale; the guard also
# hard-fails if the snapshot drifts from the live vault. (Added 2026-09-12.)
if node scripts/make-family-rows-snapshot.mjs; then
  # HARD GATE, not an advisory echo (tw-2026-09-27-001 class, 3rd recurrence via
  # 9f78e6f/5ccb013): a regen that leaves the committed snapshot stale is a regen
  # that will turn the CI family-cell guard red on a vault that is actually correct.
  #
  # --pipeline is REQUIRED here (tw-2026-10-09-00X, 4th recurrence — self-inflicted
  # by the 3rd fix). This script has just written the snapshot seconds ago and
  # night-watch.sh stages it with `git add -A` later, so the "is it staged?" check
  # was ALWAYS true here and could never be satisfied: it forced a nightly exit 1
  # which set BLOCK_PUSH=1, which skipped the very commit that would have staged
  # the file. The gate still checks CONTENT (genuine vault drift) in this mode, and
  # the pre-commit hook still enforces staging at the real commit. Do NOT drop
  # --pipeline: without it the nightly job fails forever while the site is correct.
  if ! node scripts/check-snapshot-freshness.mjs --quiet --pipeline; then
    echo "" >&2
    echo "FAIL — snapshot regenerated but NOT staged (tw-2026-09-27-001 class)." >&2
    echo "       Stage it, then commit the vault/data change and the snapshot TOGETHER:" >&2
    echo "         git add scripts/family-rows.snapshot.json scripts/vault-notes.snapshot.json" >&2
    echo "       (Do NOT hand-edit people.json — the vault is the source of truth.)" >&2
    exit 1
  fi
  echo "OK — snapshot refreshed and staged clean."
else
  echo "FAIL — snapshot not refreshed; CI guard would audit previously committed rows." >&2
  exit 1
fi

echo
echo "==> Step 7b/8: refresh vault-notes snapshot for the body-link guard"
# The body-link guard (scripts/check-body-links.mjs) resolves [[wikilinks]] against
# people.json, but a body link may deliberately point at a NON-PERSON vault note
# (e.g. [[Lawrie Family - Carslake Connection]] in History/). CI has no Obsidian vault,
# so the resolvable note titles are committed as scripts/vault-notes.snapshot.json and
# audited FOR REAL in CI — the same pattern as the family-rows snapshot above.
# (Added 2026-09-18 for tw-2026-09-18-006.)
if node scripts/make-vault-notes-snapshot.mjs; then
  echo "OK — vault-notes snapshot refreshed (commit scripts/vault-notes.snapshot.json if it changed)."
else
  echo "WARNING — snapshot not refreshed; body-link guard will resolve against the previously committed notes."
fi

echo
echo "==> Step 8/8: slug-shape guard (relationship refs must stay slugs) [tw-2026-09-13-034]"
# Fail the regen if the slug-shaped relationship count regressed below the committed baseline,
# or if any relationship entry is a bare display name. Before this guard existed, a regen that
# dropped back to raw vault names exited 0 through every gate in this script. We fail HERE, at
# the end of a real regen, rather than leaving the degradation for a later commit to discover.
if ! node scripts/validate-slug-shape.mjs; then
  echo ""
  echo "FAIL — regenerated data lost relationship slug resolution (tw-2026-09-13-034)."
  echo "       Do NOT hand-edit src/data/people.json. Investigate why resolve-refs.mjs"
  echo "       (Step 2d) did not restore the slugs, fix that, and re-run this pipeline."
  exit 1
fi

echo
echo "==> Step 9/9: LINK-INTEGRITY GATE CHAIN (fail-closed) [tw-2026-09-18-008]"
# WHY THIS EXISTS
# ---------------
# Every link guard in this repo lives in package.json's `postbuild` chain, which only runs
# on `npm run build`. The nightly job ('Genealogy Verification Pass', 21:30) runs THIS script
# and then `git commit && git push` -- it never builds. So a regen could be committed and
# DEPLOYED to telferwiki.com while check-body-links / the redirect guard / the slug-regression
# guard were all red, and nothing on the nightly path would ever say so.
#
# That is not hypothetical: it is exactly how three ghost URLs
#   /people/charles-farrow-jr-~1865/  /people/florence-nicholas-~1885/  /people/leslie-frank-dillon-~1892/
# were purged from the data, deployed, and then orphaned. The redirect emitter refused to emit
# a partial redirect set -- but only when a human ran a build. The nightly path was silent.
#
# So: run the guards HERE, where both the generated data and the vault exist, and fail the
# regen. A regen that cannot prove its links resolve is not a regen.
#
# ORDER MATTERS: emit-git-slug-redirects.mjs must run BEFORE the guards that check redirect
# coverage -- it is what WRITES the alias pages those guards then verify. --write-pages (not
# bare) is what actually emits dist/people/<old>/index.html; without it the guard sees nothing.
LINK_GATES=(
  "redirects:node scripts/generate-redirects.mjs"
  "git-slug-redirects:node scripts/emit-git-slug-redirects.mjs --write-pages"
  "redirect-health:node scripts/check-redirect-health.mjs"
  "live-slug-regression:node scripts/check-live-slug-regression.mjs"
  "people-links:node scripts/validate-people-links.mjs"
  "links:node scripts/validate-links.mjs"
  "relationship-links:node scripts/validate-relationship-links.mjs"
  "resolver-coverage:node scripts/validate-resolver-coverage.mjs"
  "family-cell-links:node scripts/validate-family-cell-links.mjs"
  "full-tree:node scripts/validate-full-tree.mjs"
  "body-links:node scripts/check-body-links.mjs"
  "living-privacy:node scripts/check-living-privacy.mjs"
)

# ── STALE-DIST GUARD (added 2026-09-22, card tw-2026-09-22-010) ───────────────
# Five of the gates above inspect the BUILT site in dist/ — they walk the rendered
# HTML. But dist/ is only produced by `npm run build`, which this script does NOT
# run. So they were grading whatever build happened to be on disk.
#
# That is wrong in BOTH directions:
#   FALSE FAIL — a dist/ older than the data fails the chain for something that is
#                not a defect. Observed 2026-09-22: 20 "broken links" reported
#                against a build stamped 14:23 while the data was already correct;
#                after `npm run build` the same guard passed 2616/2616.
#   FALSE PASS — a dist/ that PREDATES a regression passes, so the chain reports
#                clean while the site would ship broken. This is the dangerous one.
#
# A stale read must never be reported as a PASS. The dist-reading gates are
# SKIPPED with an explicit notice instead, and the final success line says so.
# 5th occurrence of this trap on this repo.
#
# COMPARISON USED: a data CONTENT HASH, not mtime. mtime cannot work here —
# this script rewrites people.public.json a few lines above, so the data file is
# ALWAYS newer than any existing dist/ and an mtime check skips forever (measured
# 2026-09-22; a permanently-skipped gate is a silent hole, worse than the bug).
# `npm run build` writes dist/.data-hash = sha256(people.public.json)[0:16].
# The gates are safe to run only when that marker matches the file on disk now.
DIST_GATES=" redirect-health live-slug-regression people-links links relationship-links "

DIST_STALE=0
if [[ ! -d dist ]]; then
  DIST_STALE=1
  echo "WARN — dist/ does not exist; the dist-reading gates will be SKIPPED."
elif [[ ! -f dist/.data-hash ]]; then
  DIST_STALE=1
  echo "WARN — dist/.data-hash missing (build predates the stale-dist guard, or was not"
  echo "       made by 'npm run build'); the dist-reading gates will be SKIPPED."
elif [[ -f src/data/people.public.json ]]; then
  CUR_HASH="$(shasum -a 256 src/data/people.public.json | cut -c1-16)"
  DIST_HASH="$(tr -d '[:space:]' < dist/.data-hash)"
  if [[ "$CUR_HASH" != "$DIST_HASH" ]]; then
    DIST_STALE=1
    echo "WARN — dist/ was built from DIFFERENT data (build=$DIST_HASH now=$CUR_HASH)."
    echo "       The dist-reading gates cannot judge the current data and will be SKIPPED."
    echo "       Run 'npm run build' first if you want them to run."
  fi
fi

GATE_FAILED=0
GATE_SKIPPED=0
for entry in "${LINK_GATES[@]}"; do
  NAME="${entry%%:*}"
  CMD="${entry#*:}"

  # A dist-reading gate against a stale (or absent) build must SKIP, not pass.
  if [[ "$DIST_STALE" == "1" && "$DIST_GATES" == *" $NAME "* ]]; then
    echo "SKIP — $NAME (stale dist; re-run after 'npm run build')"
    GATE_SKIPPED=$((GATE_SKIPPED + 1))
    continue
  fi

  OUT="$($CMD 2>&1)" || {
    echo ""
    echo "GATE FAILED — $NAME"
    echo "$OUT" | tail -25
    GATE_FAILED=1
  }
  if [[ "$GATE_FAILED" == "0" ]]; then
    echo "OK — $NAME"
  fi
done

if [[ "$GATE_FAILED" != "0" ]]; then
  echo ""
  echo "LINK-INTEGRITY GATE FAILED — refusing to report success (tw-2026-09-18-008)."
  echo "Do NOT commit or push this regen: the nightly job's push deploys straight to"
  echo "telferwiki.com, and a red link guard means the site would ship broken links."
  echo "Fix the underlying cause (usually: a vault profile rename that orphaned a live URL —"
  echo "add the old->new pair to the redirect source, do NOT hand-edit src/data/*.json),"
  echo "then re-run this script."
  exit 1
fi
if [[ "$GATE_SKIPPED" != "0" ]]; then
  # Honest reporting: a skipped gate is NOT a passed gate. Say which, and how to run them.
  echo "OK — link-integrity gate chain clean ($GATE_SKIPPED gate(s) SKIPPED: stale dist)."
  echo "     Those gates inspect the BUILT site. Run 'npm run build' to check them."
else
  echo "OK — link-integrity gate chain clean."
fi

# ---------------------------------------------------------------------------
# Sitemap <lastmod> map (added 2026-09-21).
#
# WHY HERE: gen-lastmod.mjs reads the git last-commit date of each person's
# markdown file in the Obsidian vault and writes src/data/lastmod.json. It must
# run AFTER the people data is final (so slugs exist) and BEFORE the build, so
# the published sitemap carries real per-page freshness.
#
# WHY IT MUST EXIST AT ALL: dates cannot be resolved inside the Astro build —
# CI checks out only this repo, so the vault (a separate repo at an absolute
# local path) is absent there. Resolving dates here and committing the result
# is what makes local and CI builds agree. v2 tried it in astro.config.ts and
# the published sitemap carried ONE identical timestamp across all 981 URLs.
#
# NON-FATAL: a failure here leaves the previous lastmod.json in place, which is
# stale-but-valid. It never blocks the regen or corrupts the sitemap.
# ---------------------------------------------------------------------------
echo "==> gen-lastmod.mjs (sitemap per-page lastmod)"
if node scripts/gen-lastmod.mjs; then
  echo "OK — src/data/lastmod.json refreshed"
else
  echo "WARN — gen-lastmod.mjs failed; keeping the previous src/data/lastmod.json"
  echo "       (dates will be stale until this runs clean; site still builds)"
fi

# ---------------------------------------------------------------------------
# SLUG-GUESSABILITY GATE (added 2026-11-21).
#
# WHY THIS GATE EXISTS: a reader told the site owner, verbatim, "there's some
# broken links on the website... a few dead links, like John Robert's page and
# Rosemary's page, where the web address is in a different order than you'd
# guess." The pages were fine. Their URLs were /people/john-telfer-robert/ and
# /people/rosemary-telfer-miriam/ — the middle name sits AFTER the surname, so
# anyone typing the obvious /people/john-robert-telfer/ got a 404.
#
# WHY NOTHING CAUGHT IT: this failure is silent. Nothing errors, nothing warns,
# no log line appears. The page simply isn't at the address a reader would guess.
# The reader does not report it. They close the tab. 146 pages carried a middle
# name and nobody knew how many were unreachable.
#
# WHAT WAS TRIED FIRST, AND WHY IT FAILED: the first fix hardcoded the two
# reported slugs. That is exactly the wrong shape of fix — it repairs what was
# reported and nothing else, so the 144 other middle-name pages stayed dead.
# This gate derives the whole set from the data on every run, so a profile added
# tomorrow cannot repeat the mistake quietly.
#
# WHY IT REPORTS BEFORE IT BLOCKS: a new alias is a public URL. Failing the
# build on day one would block every regen for a defect that already shipped.
# So this prints the full list and does NOT fail the build yet. Once the list is
# empty and has stayed empty, add --enforce to scripts/check-slug-guessability.mjs
# here to make it a hard gate. Do not add --enforce while the debt is non-zero
# unless you intend to block deploys.
# ---------------------------------------------------------------------------
echo "==> GATE: slug guessability (can a reader reach every page by guessing?)"
if node scripts/check-slug-guessability.mjs --enforce; then
  echo "OK — slug-guessability gate passed."
else
  echo "GATE FAILED — slug-guessability: a published page is not reachable at the"
  echo "              URL a reader would type. Either emit an alias (preferred) or,"
  echo "              if the guess is ambiguous, add it to the withheld set with a"
  echo "              reason. Do NOT rename the canonical slug — that breaks every"
  echo "              inbound link and citation."
  exit 1
fi
