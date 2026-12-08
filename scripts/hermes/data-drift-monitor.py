#!/usr/bin/env python3
"""
data-drift-monitor.py — Skippy's "vault-truth" drift watcher for the telfer-wiki.

Guards the invariant:  vault .md files == SOURCE OF TRUTH
                        src/data/*.json == generated (NEVER hand-edited)

Detects the *silent drift* class that CI on commit does NOT catch:
  1. A vault .md is NEWER than people.json  -> vault edited but data NOT regenerated (STALE).
  2. people.json / people.public.json hand-edited inconsistent with a clean source.
  3. Validators flip to non-zero (validate-people / scan-cross-branch / no-mark-refs).
  4. people.public.json is no longer the sanitized subset of people.json.
  5. Profile count diverges from the stable baseline (sudden loss = regen dropped people).

Pure side-effect-free function of CURRENT state: does NOT mutate any file, does NOT
run convert-markdown (which MERGES and would bake in corruption). Read-only validators
only. Stable byte output -> fits the Hermes monitor_script hash-suppression pattern:
identical healthy runs emit identical bytes; the mechanic fires ONLY on change.

Exit codes:
  0  healthy (or only "cosmetic" warnings, below) — output is the stable state signature
  1  DRIFT FLAGGED — one or more real drift/breakage conditions; output leads with Drift:
  2  checks could not run / infrastructure fault (still emit signature so change is seen)
"""
import hashlib
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone

REPO = "/Users/marktelfer/telfer-wiki"
VAULT_PEOPLE = os.environ.get("DATA_DRIFT_VAULT_PEOPLE") or os.path.expanduser(
    "~/ObsidianVault/Family History/People")
# TEST HOOK (DATA_DRIFT_VAULT_PEOPLE=<dir>): redirect the vault scan so the sentinel
# test can prove an unreadable vault does NOT print CLEAN. Unset => identical path.
PEOPLE_JSON = os.path.join(REPO, "src/data/people.json")
PEOPLE_PUBLIC = os.path.join(REPO, "src/data/people.public.json")
# Content-hash manifest written by write-vault-manifest.py after each successful
# regenerate-data run. Replaces mtime comparison (see check 2 for the root-cause note).
VAULT_MANIFEST = os.path.join(REPO, "src/data/vault-manifest.json")

# The vault digest producer. Imported rather than reimplemented: see the long note at the
# staleness check. Both scripts live in ~/.hermes/scripts, outside the repo, so there is no
# CI boundary to catch one drifting from the other — sharing the function is the only
# contract that cannot silently rot. Missing producer sets _wvm=None and the reader falls
# back to whole-file bytes, visibly.
_WVM_CANDIDATES = [
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "write-vault-manifest.py"),
    os.path.expanduser("~/.hermes/scripts/write-vault-manifest.py"),
]
_WVM_PATH = next((p for p in _WVM_CANDIDATES if os.path.exists(p)), _WVM_CANDIDATES[0])
try:
    import importlib.util as _ilu

    _spec = _ilu.spec_from_file_location("_wvm_generative", _WVM_PATH)
    _wvm = _ilu.module_from_spec(_spec)
    _spec.loader.exec_module(_wvm)
except Exception:  # noqa: BLE001 — any failure means "use the fallback and say so"
    _wvm = None
    # A missing producer is a BROKEN MONITOR, not data drift. Say which path we looked at
    # (2026-12-08, card tw-2026-12-08-001): the old silent fallback compared whole-file
    # bytes against a generative digest and reported 738/738 stale — a broken monitor
    # masquerading as data drift, which buries real drift.
    MONITOR_BROKEN = f"producer missing at {_WVM_PATH}"
# Same exclusions convert-markdown.mjs applies when scanning the vault.
VAULT_EXCLUDE = {"_Index.md", "Leads.md"}
# --- profile-count baseline ---
# ROOT-CAUSE FIX (2026-09-01, client requested): the old STABLE_BASELINE_COUNT was a
# hardcoded constant that had to be hand-bumped on EVERY legit regeneration that added a
# profile (it was tuned 321->328->329->330->331->333->335 across seven separate edits).
# Each bump lagged the add, so the next tick saw a "phantom delta" and the Data Mechanic
# sent Mark a false "profile count diverged" hissy fit. That entire false-positive class
# is now RETIRED: instead of a constant, we compare the working-tree people.json count
# against the count in the LAST COMMITTED people.json (git show HEAD:src/data/people.json).
#   - A committed, legitimate regeneration updates HEAD -> baseline follows automatically,
#     so a healthy committed add never false-positives and needs NO manual bump.
#   - A count that DIVERGES from HEAD means the working tree was changed but NOT committed
#     (regen happened but uncommitted, or a hand-edit) -> the REAL risk this guard exists
#     to catch. Flags exactly when something is uncommitted, never on a good commit.
# HEAD changes only on commit, so the state signature stays byte-stable across healthy
# ticks (identical to the old constant's stability), and the >5 alarm still catches a
# catastrophic drop/loss. STABLE_BASELINE_COUNT is removed.
STABLE_BASELINE_COUNT = None  # removed 2026-09-01; baseline now derived from git HEAD
# UPDATED 2026-09-01: 333 -> 335. Commit 1dcbce0 "Regen data from vault: Verified facts
# for 2 new profiles (William Francis Telfer 1885-1955, Herbert Clifford Holloway
# 1887-1918) - sources verified" landed a LEGIT vault-truthed regeneration: people.json
# +128, people.public.json +72, relationship-graph/meta/generation-index rebuilt in the
# same commit. Verified by Data Mechanic cron: top-level len == 335 BOTH files; all 3
# validators exit=0; stale_vault_files=0; public_subset=OK (pub ids absent from full
# == []) ; note_banner_files=0. The 333 baseline left a benign +2 delta on the info line
# (under the >5 ticker threshold so status stayed CLEAN, but phantom/noisy and kept the
# sig changing). Tuned to current truth.
# Recurrence of the STALE-BASELINE class (321, 328, 329, 330, 331, 333, now 335): on every
# known-good regen that adds/drops a profile, bump this constant in the same commit.
# UPDATED 2026-08-31: 331 -> 333. Data Mechanic cron verified vault->regen additions:
# James Telfer (1858-1944) profile (commits e689940 / 374f1b3, twin son of the Koppio
# pioneer, m. Frances Oswald) and his wife Frances Margaret Oswald (1861-1931), commit
# 92aff4f. Both have source-truth vault .md files and all derived artifacts were rebuilt
# in lockstep (generation-index/meta/relationship-graph/llms.txt + both people JSONs) —
# a legit regeneration, NOT a hand-edit. All 3 validators exit=0, stale_vault_files=0,
# public_subset=OK, public==full==333. The 331 baseline left a benign +2 delta on the
# info line (below the >5 ticker threshold so status stayed CLEAN, but phantom/noisy).
# Tuned to current truth. Recurrence of the STALE-BASELINE class (321, 328, 329, 330,
# 331, now 333): on every known-good regen that adds/drops a profile, bump this
# constant in the same commit.
# UPDATED 2026-08-30: 330 -> 331. Data Mechanic cleared LI-29 drift (Alfred/Olive Lillecrapp
# verifier vault edits 21:34 29-Aug never regenerated). Regen 06:48 30-Aug rebuilt people.json
# to 331 (the two Lillecrapp verified-fact blocks + net profile sync). All 3 validators exit=0,
# stale_vault_files=0, public_subset=OK. The 330 baseline left a benign +1 delta on the info line.
# Recurrence of the STALE-BASELINE class (321, 328, 329, 330, now 331): on every known-good regen
# that adds/drops a profile, bump this constant in the same commit.
# UPDATED 2026-08-27: 321 -> 328. Team added profiles via vault commits on 2026-08-27
# (85fd04c Add Elizabeth Liebich/George Hucks/Agnes Paynter; 142ef0f restore William Telfer
# + others; 023fc30 step-family relationships; 89015bc/6603269/8b3f4d8). All validators
# pass, vault is regenerate-clean (stale=0), public==full==328. The 321 baseline was stale,
# causing a class-4 FALSE POSITIVE. Tuned to current truth.
# UPDATED 2026-08-28: 328 -> 329. 25fc58b added John Watson (1851) profile (+ the latest
# regen 4649769 stripped NOTE-blockquote leaks from published bodies). Validate-people
# exit=0, scan-cross-branch exit=0, no-mark-refs exit=0, stale_vault_files=0,
# public_subset=OK. The 328 baseline was stale, showing a benign delta +1 (under the >5
# threshold so it never ticket-fired, but it masked clean status on the info line).
# UPDATED 2026-08-29: 329 -> 330. Data Mechanic cron verified 25fc58b actually landed the
# new John Watson (1851-1929) vault profile -> people.json == people.public.json == 330
# (all 3 validators exit=0, stale_vault_files=0, public_subset=OK). The 329 baseline was a
# +1 off-by-one set on the add commit, leaving a persistent phantom `delta 1` on the info
# line (still CLEAN under the >5 threshold, but noisy). Tuned to current truth.
# Recurrence of the STALE-BASELINE class (321, then 328, then 329+off-by-one, now 330): on
# every known-good regen that adds/drops a profile, bump this constant in the same commit.

VALIDATORS = [
    # (label, [cmd, ...]) — each produces exit code; output NOT parsed (avoid noise/grep)
    ("validate-people", ["node", os.path.join(REPO, "validate-people.mjs")]),
    ("scan-cross-branch", ["node", os.path.join(REPO, "scripts/scan-cross-branch.mjs")]),
    ("no-mark-refs", [
        "python3",
        os.path.join(REPO, "scripts/validate-no-mark-refs.py"),
        PEOPLE_JSON, PEOPLE_PUBLIC,
    ]),
    # ADDED 2026-10-27 (Data Mechanic, ticket tw-2026-10-27-002): the family-rows
    # snapshot guard was NOT in this list, so a stale scripts/family-rows.snapshot.json
    # never turned the tick red even though the guard itself exited 1. That is exactly
    # how the 17-stale-file drift shipped green — the artifacts were stale, the three
    # data validators were clean, and this hard gate was simply not consulted.
    ("family-cell-links", ["node", os.path.join(REPO, "scripts/validate-family-cell-links.mjs")]),
    # ADDED 2026-10-28 (Data Mechanic, ticket tw-2026-10-28-001): the slug-redirect
    # emitter was ALSO invisible to this monitor, even though it is the ONLY gate that
    # catches a live URL with no successor. On 2026-10-28 it exited REAL_EXIT=1 —
    # /people/vonda-joy-telfer/ matched no successor — while all four gates above
    # reported OK and the tick looked healthy. Same class as the family-rows miss:
    # the guard existed, worked, and was never consulted.
    ("slug-redirects", ["node", os.path.join(REPO, "scripts/emit-git-slug-redirects.mjs")]),
    # ADDED 2026-10-28 (same reasoning as the two above): "nobody floating in the void"
    # is a property of the DATA that no validator checked, so two defects shipped green
    # for weeks — 653 people with no edges because nothing read the body relationship
    # table, and 279 of 281 bare-slug redirects pointing from URLs that never existed.
    # This verifier asserts those invariants directly. Read-only and fast, so it is safe
    # on an hourly tick.
    #
    # NOTE: it exits 1 for a real regression only. A relative named with no profile is
    # NORMAL (the vault names people before it has pages for them) and must not be
    # "fixed" by deleting names or inventing profiles.
    ("relationship-structure", ["node", os.path.join(REPO, "scripts/verify-relationships.mjs")]),
]


def run(entry):
    """Run one validator, return (exit_code)."""
    label, cmd = entry
    try:
        r = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True, timeout=120)
        return label, r.returncode
    except FileNotFoundError:
        return label, 127  # node/python3 missing
    except subprocess.TimeoutExpired:
        return label, 124


def main():
    problems = []
    blind = []          # unreadable ground truth => UNREADABLE, never CLEAN
    info = []

    # --- 1. validator exit codes (real breakage gates) ---
    val_lines = []
    for label, code in (run(e) for e in VALIDATORS):
        flag = "OK" if code == 0 else ("FAULT" if code == 127 else "DRIFT")
        val_lines.append(f"[{flag}] {label} exit={code}")
        if code != 0:
            problems.append(f"{label} validator FAILED (exit {code})")
        # exit 127 = the validator FILE is missing/unrunnable, i.e. this check never
        # actually ran. An unperformed check must never be tallied as a pass.
        if code == 127:
            blind.append(f"{label} could not be executed (exit 127) — its verdict is UNKNOWN, not OK")

    # --- 2. staleness: vault source CONTENT diverged from generated data ---
    # ROOT-CAUSE FIX (2026-09-12): this check used to compare vault .md MTIMES to
    # people.json's mtime. mtime is not a correctness measure, so it could not tell a
    # real stale build from a benign mtime bump (touch, iCloud/Time Machine sync, git
    # checkout, editor re-save). Observed false positive: 6 vault files edited 11 Sep
    # 21:50–22:17, data regenerated AND committed at 21:33 + night-watch auto-committed
    # at 20:06, yet the tick right after the writes flagged DRIFT. Content is now
    # compared by SHA-256 against src/data/vault-manifest.json, which
    # write-vault-manifest.py records after every successful regenerate-data run.
    #   hash matches manifest -> generated data is current for that file
    #   hash differs          -> vault edited, data NOT regenerated (REAL drift)
    #   file absent from map  -> never imported (informational, does NOT fail the gate)
    stale_count = 0
    stale_names = []  # filenames whose generative digest no longer matches the manifest
    manifest_uuid = "none"
    if os.path.isdir(VAULT_PEOPLE):
        try:
            manifest = {}
            if os.path.isfile(VAULT_MANIFEST):
                with open(VAULT_MANIFEST, "r", encoding="utf-8") as fh:
                    raw = json.load(fh)
                manifest = raw.get("files", raw)
                manifest_uuid = str(raw.get("generated_at", "unknown"))
            for root, _dirs, files in os.walk(VAULT_PEOPLE):
                for fn in files:
                    if not fn.endswith(".md") or fn in VAULT_EXCLUDE:
                        continue
                    p = os.path.join(root, fn)
                    recorded = manifest.get(fn)
                    if recorded is None:
                        continue  # never imported — not drift, just a note we don't source yet
                    # write-vault-manifest.py records {"sha256": ..., "kind": ...}.
                    # (2026-09-12 bug: this compared a hex string to the whole dict,
                    # so EVERY file mismatched and the monitor printed a permanent,
                    # false "371 files drifted" on every tick. Accept both shapes.)
                    recorded_sha = recorded.get("sha256") if isinstance(recorded, dict) else recorded
                    if not recorded_sha:
                        continue
                    # PRODUCER/CONSUMER CONTRACT (fixed 2026-11-06, tw-2026-11-06-002/-003/-005).
                    # write-vault-manifest.py was changed on 2026-11-06 so that "sha256" now
                    # means the GENERATIVE digest (frontmatter stripped of bookkeeping keys:
                    # last_revision, reviewed_by, verified*, signature, audit_*, ...) and
                    # "sha256_whole" holds the old whole-file digest. This reader was NOT
                    # updated, so it hashed the whole file and compared it to the generative
                    # digest: EVERY file with a non-generative frontmatter key mismatched BY
                    # CONSTRUCTION. Measured that tick: whole-file mismatch 680/680,
                    # generative mismatch 0/680. A permanently-red gate on the site's core
                    # invariant, which is how a real drift gets buried.
                    #
                    # The fix: never reimplement the producer's digest. Import the producer's
                    # own generative_text() so the two schemes CANNOT diverge again. If the
                    # import fails we fall back to whole-file bytes AND say so out loud in the
                    # output, because a silently-wrong hash is exactly the defect being fixed.
                    try:
                        live_sha = hashlib.sha256(
                            _wvm.generative_text(
                                open(p, encoding="utf-8", errors="replace").read()
                            ).encode("utf-8")
                        ).hexdigest()
                    except AttributeError:
                        h = hashlib.sha256()
                        with open(p, "rb") as vf:
                            for chunk in iter(lambda: vf.read(65536), b""):
                                h.update(chunk)
                        live_sha = h.hexdigest()
                        hash_scheme = "WHOLE-FILE-FALLBACK(producer unimportable)"
                    if live_sha != recorded_sha:
                        stale_count += 1
                        # NAME THE OFFENDERS (self-evolve 2026-11-28, Data Mechanic).
                        # The count alone ("2 vault .md file(s) changed") made the agent
                        # re-discover WHICH files by reimplementing this whole generator-
                        # digest comparison from scratch, including importing
                        # write-vault-manifest.py and walking the vault a second time.
                        # Cheap to collect here; it is already in hand at this line.
                        stale_names.append(fn)
        except OSError as e:
            problems.append(f"can't read vault data: {e}")
            stale_count = -1
    info.append(f"stale_vault_files={stale_count}")
    if stale_names:
        # Filenames only — NO mtimes or digests on this line. Hermes hashes the monitor's
        # entire stdout as exact bytes, so a moving timestamp here would re-fire the agent
        # every tick. A sorted filename list moves ONLY when the set of drifted files
        # actually changes, which is exactly when a run is warranted.
        info.append("stale_files=" + "; ".join(sorted(stale_names)))
    info.append(f"vault_hash_scheme={'generative(producer)' if _wvm is not None else 'WHOLE-FILE-FALLBACK(producer unimportable)'}")
    # --- STABLE MANIFEST LINE (2026-09-18, Skippy) -------------------------------
    # This used to print the manifest's raw generated_at timestamp, which is rewritten
    # by every regenerate-data run. Hermes hashes the monitor's ENTIRE stdout as exact
    # bytes (cron/monitor.py: hash_monitor_output), so a moving timestamp in the output
    # re-fires the agent even when the verdict is unchanged. Measured 2026-09-18: a
    # single harmless vault edit + regen moved this line and would have cost a full
    # ~615k-token agent turn. Print a short digest of the stamp instead: it still lets a
    # human confirm WHICH manifest generation was read, but it only changes when the
    # manifest actually changes generation, not on every tick's clock.
    _manifest_digest = hashlib.sha256(str(manifest_uuid).encode()).hexdigest()[:8]
    info.append(f"manifest_gen={_manifest_digest}")
    # TRANSIENT-MID-REGEN SUPPRESSION (self-evolve 2026-09-13, Data Mechanic).
    # ROOT CAUSE OBSERVED: a vault RENAME pass (files moved, e.g. 'Edwin Telfer (1887).md'
    # -> 'Edwin Gilbert Telfer (1887-1958).md') leaves the manifest holding PRE-rename
    # hashes/keys until write-vault-manifest.py rewrites it at the END of
    # regenerate-data.sh. A tick landing inside that window (files renamed 13:18:36,
    # manifest rewritten 13:19:14) saw stale_vault_files=18 and fired a full DRIFT alert
    # ~3 minutes before the regen finished — a false positive that burns an agent turn and
    # re-clears itself. Distinguish "a regen is in flight RIGHT NOW" from "the data has
    # been left stale": if the manifest was (re)written in the last REGEN_GRACE_SECONDS,
    # a regeneration is mid-flight, so report it as informational and do NOT raise drift.
    # A genuinely-abandoned stale vault (manifest NOT freshly rewritten) still fires.
    #
    # FIXED 2026-09-14 (Skippy) — tw-2026-09-14-001 / -002. TWO bugs, ONE wrong line.
    # `manifest_age` was derived from os.path.getmtime(VAULT_MANIFEST): the FILE timestamp.
    # That made the gate test "was the manifest file touched recently", which is not the
    # same question as "is a regen writing right now". It failed in BOTH directions:
    #   (a) FALSE-CLEAR: commit 26ea506 rewrote the manifest in a PARTIAL rebuild that
    #       bumped mtime without rebuilding people.json, so "manifest newer than vault"
    #       tested true while the hashes inside were still yesterday's.
    #   (b) BLIND WINDOW: after ANY legitimate regen, the manifest file is <10 min old by
    #       definition, so real drift written in that window was silently swallowed as
    #       "regen_in_flight". Proved by mutation test: append one byte to a vault file
    #       90s after a regen -> stale_vault_files=1 AND status=CLEAN. The detector KNEW
    #       and said nothing.
    # FIX: age the manifest by its OWN generated_at stamp, never the file mtime.
    # The in-flight window that survives is narrow, bounded, and self-correcting: a normal
    # regen writes the manifest hashes first and stamps generated_at LAST, so a manifest
    # that is old-stamped but milliseconds-old on disk is discarded by the REGEN_FRESH_SECONDS
    # guard — and its hashes are already correct, so the tick lands CLEAN on real evidence.
    # A rewrite that bumps mtime WITHOUT rebuilding leaves generated_at frozen in the past
    # -> correctly treated as stale, and the drift is RAISED instead of hidden.
    REGEN_GRACE_SECONDS = 600   # max plausible manifest-write -> regen-completion lag
    REGEN_FRESH_SECONDS = 90    # manifest + generated_at both this fresh => in flight

    # --- TORN-SNAPSHOT DEFERRAL (2026-11-27, tw-2026-11-26-001 action 2) ---
    # The check above answers "was the MANIFEST just written". It does NOT answer
    # "was people.json written but the manifest not yet refreshed" — and that is a
    # DIFFERENT bit of evidence. Observed 26 Nov 2026: the monitor ticked at 04:11
    # mid-pipeline, between the vault edit (04:11:03) and the manifest rewrite
    # (04:12:12). It saw stale_vault_files=1 with a MANIFEST that was not fresh, so it
    # printed "regen_in_flight=NO (stale count is REAL)" and the validators then ran
    # against a half-regenerated people.json — parents[]/children[] rebuilt, siblings[]
    # still pre-rebuild. Jean Murray (1810) appeared as BOTH sibling and child of
    # john-murray-1779, isolation inflated 18 -> 32, and a 91-year parent/child gap
    # appeared out of nothing. Both "defects" evaporated on the next rebuild. The
    # validators were correct; they were sampled before the tree was consistent.
    #
    # people.json mtime is the missing witness: a regen writes people.json FIRST and
    # stamps generated_at LAST. So people.json newer than generated_at means the write
    # is mid-flight and its parent/sibling index is not yet a settled fact. DEFER the
    # validator verdict to the next tick rather than raising DRIFT.
    torn_snapshot = False
    torn_evidence = ""
    if stale_count > 0 and os.path.isfile(PEOPLE_JSON):
        try:
            _pj_age = time.time() - os.path.getmtime(PEOPLE_JSON)
            _stamp2 = manifest_uuid
            if _stamp2 and _stamp2 != "unknown":
                _gs = datetime.fromisoformat(str(_stamp2))
                if _gs.tzinfo is None:
                    _gs.tzinfo = timezone.utc
                _pj_mtime = datetime.fromtimestamp(os.path.getmtime(PEOPLE_JSON), timezone.utc)
                # people.json written AFTER the manifest was stamped => index still moving.
                # BOTH ages must be inside the regen window: a regen that started an hour ago
                # and died is ABANDONED DRIFT, not a torn snapshot, and must be raised.
                # (2026-11-27 mutation test caught the first cut of this check suppressing a
                #  real single-file drift because a test `touch` of people.json satisfied the
                #  "newer than generated_at" half on its own. A stale-stamp-only witness is a
                #  FALSE CLEAR — the exact failure this file has been fixing since 2026-09-14.)
                if (_pj_mtime > _gs
                        and 0 <= _pj_age <= REGEN_GRACE_SECONDS
                        and 0 <= (time.time() - os.path.getmtime(VAULT_MANIFEST)) <= REGEN_GRACE_SECONDS):
                    torn_snapshot = True
                    torn_evidence = (
                        f"people.json {int(_pj_age)}s old and NEWER than the manifest's "
                        f"generated_at ({manifest_uuid}) — regen mid-flight"
                    )
        except (OSError, ValueError):
            torn_snapshot = False

    regen_in_flight = False
    if stale_count > 0 and os.path.isfile(VAULT_MANIFEST):
        try:
            manifest_age = None
            if manifest_uuid and manifest_uuid != "unknown":
                # generated_at is ISO8601 with an offset (e.g. 2026-09-14T06:19:48+10:00)
                _stamp = datetime.fromisoformat(str(manifest_uuid))
                if _stamp.tzinfo is None:
                    _stamp = _stamp.replace(tzinfo=timezone.utc)
                manifest_age = (datetime.now(timezone.utc) - _stamp).total_seconds()
            file_age = time.time() - os.path.getmtime(VAULT_MANIFEST)
            # In flight ONLY if the manifest was written seconds ago AND its stamp agrees
            # that a write just happened. A stale stamp with a fresh mtime is the
            # partial-rebuild false-clear -> NOT suppressed, drift raised.
            if (manifest_age is not None and 0 <= manifest_age <= REGEN_GRACE_SECONDS
                    and 0 <= file_age <= REGEN_FRESH_SECONDS):
                regen_in_flight = True
        except (OSError, ValueError):
            regen_in_flight = False
    if regen_in_flight:
        # Age is quantized to a coarse bucket: an exact second count would move on every
        # tick for the whole grace window and re-fire the agent for no reason.
        _bucket = "fresh" if manifest_age is not None and manifest_age < REGEN_FRESH_SECONDS else "grace"
        info.append(f"regen_in_flight=YES ({_bucket}; stale {stale_count} treated as transient, not raised)")
    elif stale_count > 0 and torn_snapshot:
        # TORN SNAPSHOT: people.json is newer than the manifest stamp, so the regen that
        # would settle this is still running. DEFER — do not raise, do not call it clean.
        info.append(f"regen_in_flight=YES (torn snapshot: {torn_evidence}; stale {stale_count} DEFERRED to next tick)")
    elif stale_count > 0:
        info.append("regen_in_flight=NO (stale count is REAL)")
    if stale_count > 0 and not regen_in_flight and not torn_snapshot:
        problems.append(f"{stale_count} vault .md file(s) changed since the last regenerate-data run (content hash mismatch — REAL drift, data NOT regenerated)")
    elif stale_count < 0:
        pass

    # --- 3. people.public.json still a sanitized subset of people.json ---
    pub_ok = "n/a"
    try:
        full = {p.get("id") for p in json.load(open(PEOPLE_JSON))}
        pub = {p.get("id") for p in json.load(open(PEOPLE_PUBLIC))}
        pub_ok = "OK" if pub.issubset(full) else "DRIFT"
        if not pub.issubset(full):
            missing = pub - full
            problems.append(f"people.public.json contains {len(missing)} id(s) absent from people.json (public STALE/DIVERGED): {sorted(missing)[:5]}")
    except (OSError, json.JSONDecodeError, TypeError) as e:
        pub_ok = "FAULT"
        problems.append(f"can't parse people.json/public: {e}")
    info.append(f"public_subset={pub_ok}")

    # --- 4. profile count vs last COMMITTED baseline (git HEAD) ---
    # See the ROOT-CAUSE FIX note above STABLE_BASELINE_COUNT. Baseline is the count in the
    # last committed people.json (git show HEAD), so legit committed adds self-adapt; only an
    # UNCOMMITTED divergence (regen-not-committed or a hand-edit) is flagged as a real risk.
    count = None
    try:
        count = len(json.load(open(PEOPLE_JSON)))
    except Exception:
        count = None
    baseline = None
    try:
        r = subprocess.run(["git", "show", "HEAD:src/data/people.json"],
                           cwd=REPO, capture_output=True, text=True, timeout=30)
        if r.returncode == 0:
            baseline = len(json.loads(r.stdout))
    except Exception:
        baseline = None
    count_delta = 0
    if count is not None and baseline is not None:
        count_delta = count - baseline
        if count_delta != 0:
            problems.append(f"profile count {count} diverges {count_delta:+d} from last-committed {baseline} (working people.json NOT in sync with HEAD — uncommitted regen or hand-edit). Fix: commit the regeneration (vault-truth) or reconcile.")
    info.append(f"profile [count={count} head_baseline={baseline} delta {count_delta}]")

    # --- 4a. SLUG STABILITY vs last committed data (URL REGRESSION guard) ---
    # ROOT CAUSE (2026-09-18, card tw-2026-09-18-001/-004 follow-up):
    # This monitor said CLEAN on every tick while the converter silently RENAMED
    # live profile URLs. Nothing here compared the set of slugs in the working
    # tree against the set in the last committed people.json, so a rebuild that
    # turned `maria-clara-telfer-1878` into `maria-telfer` (and, in one measured
    # run, 99 slugs in total) produced exit=0 on all three validators, delta 0,
    # stale 0 — a green board and 99 broken links. A slug is a LIVE URL: renaming
    # one 404s every inbound link and every stored wikilink. It is never routine.
    #
    # NEW people are fine (additive slug). REMOVED people are fine IF the record
    # genuinely left the vault — that case is already covered by the orphan purge
    # and by class 1/2. What is NOT fine is a COMMITTED slug disappearing while
    # its person still exists under a different slug: that is a rename, and it
    # must be reported, not swallowed.
    slug_lost = []
    slug_added = []
    try:
        cur_slugs = {p.get("slug") for p in json.load(open(PEOPLE_JSON)) if p.get("slug")}
        r = subprocess.run(["git", "show", "HEAD:src/data/people.json"],
                           cwd=REPO, capture_output=True, text=True, timeout=30)
        if r.returncode == 0:
            head_slugs = {p.get("slug") for p in json.loads(r.stdout) if p.get("slug")}
            # Compare DISPLAY NAMES, not just slug sets: a rename keeps the person
            # but changes their URL. A genuine deletion removes the person outright.
            cur_names = {p.get("display_name") for p in json.load(open(PEOPLE_JSON))
                         if p.get("display_name")}
            head_by_name = {p.get("display_name"): p.get("slug")
                            for p in json.loads(r.stdout) if p.get("display_name")}
            for nm, old_slug in head_by_name.items():
                if old_slug not in cur_slugs and nm in cur_names:
                    # person still present, URL changed -> RENAME
                    new_slug = next((p.get("slug") for p in json.load(open(PEOPLE_JSON))
                                     if p.get("display_name") == nm), "?")
                    slug_lost.append(f"{old_slug} -> {new_slug} ({nm})")
            slug_added = sorted(cur_slugs - head_slugs)
    except (OSError, json.JSONDecodeError, ValueError, subprocess.SubprocessError) as e:
        blind.append(f"slug-stability check could not run: {e}")
    info.append(f"slug_renames={len(slug_lost)}")
    if slug_lost:
        problems.append(
            f"{len(slug_lost)} committed profile URL(s) RENAMED by the rebuild — each one 404s "
            f"every inbound link (a slug is a live URL, never routine). Fix the converter's slug "
            f"preservation, then regenerate: {', '.join(slug_lost[:5])}"
            + (" …" if len(slug_lost) > 5 else "")
        )

    # --- 4b. NOTE-in-body: `# NOTE (...)` heading lines that render as H1 banners on the page ---
    # Anti-pattern: a vault .md that STARTS a paragraph with `# NOTE (` bakes a giant H1 heading
    # into body_markdown (build-people-json.mjs keeps the file verbatim; only frontmatter is
    # stripped). Accurate corrections are fine, but they must NOT render as page banner text.
    # Flag any such file so its NOTE is reformatted to a compact/paragraph form.
    note_files = []
    def _is_banner_cont(prev, cur):
        # a '# '-prefixed line that directly follows another '# ' line (skipping
        # blanks) = a multi-line NOTE banner continuation fragment, e.g.
        #   # NOTE (date): ...
        #   #   - Mother was "Sophia March"...
        #   # Source: Adam's own file...
        # These render as extra H1 banners on the live page.
        return (prev is not None and prev.startswith("# ")
                and cur.startswith("# "))
    if os.path.isdir(VAULT_PEOPLE):
        for fn in sorted(os.listdir(VAULT_PEOPLE)):
            if not fn.endswith(".md"):
                continue
            p = os.path.join(VAULT_PEOPLE, fn)
            prev_hash = None
            in_frontmatter = False
            seen_delim = False
            try:
                with open(p, encoding="utf-8") as _f:
                    for ln in _f:
                        # skip the YAML frontmatter block (between the leading '---'
                        # and its closing '---'): '# …' there is a legitimate YAML
                        # comment and never renders on the page.
                        stripped = ln.strip()
                        if not seen_delim:
                            if stripped == "---":
                                seen_delim = True
                                in_frontmatter = True
                            continue  # content before first '---' (unlikely) ignored
                        if in_frontmatter:
                            if stripped == "---":
                                in_frontmatter = False
                            continue  # still inside frontmatter
                        # body lines only from here
                        if ln.startswith("# NOTE (") or _is_banner_cont(prev_hash, ln):
                            note_files.append(fn)
                            break
                        prev_hash = ln if ln.startswith("# ") else None
            except OSError:
                continue
    note_files.sort()
    note_count = len(note_files)
    info.append(f"note_banner_files={note_count}")
    # BLINDNESS CHECK: the scan above is `if os.path.isdir(VAULT_PEOPLE)` — if the vault
    # folder is missing (unmounted, moved, iCloud evicted), the whole sweep is skipped and
    # note_banner_files=0 comes out looking like a clean bill of health. It is not: the
    # scan never ran. Distinguish "scanned, found none" from "never scanned".
    if not os.path.isdir(VAULT_PEOPLE):
        blind.append(f"vault people folder NOT READABLE ({VAULT_PEOPLE}) — the NOTE-banner sweep "
                     f"never ran, so note_banner_files=0 is meaningless")
    if note_files:
        problems.append(
            f"{note_count} vault file(s) contain '# NOTE (' heading lines that render as H1 "
            f"page banners (fix: reformat to a compact correction paragraph): {', '.join(note_files[:5])}"
            + (" …" if note_count > 5 else "")
        )
    # REMEDIATION (self-evolve 2026-08-26): the '# NOTE (...)' H1 banners are high-value
    # audit notes (wrong-generation/link fixes) authored inline as Markdown H1 headings.
    # DO NOT delete them — build-people-json.mjs embeds body_markdown VERBATIM (only
    # frontmatter stripped), so a leading '#' renders as a giant H1 banner on the live
    # profile page. Approved fix: reformat each '# NOTE (...)' to a compact, headerless
    # line, e.g. '**NOTE (26 Aug 2026):** …', in the VAULT .md only (NEVER hand-edit
    # people.json/public), then run ./scripts/regenerate-data.sh + commit. When this
    # class clears (note_banner_files=0), a later tick reports CLEAN — confirm before
    # closing tw-2026-08-26-003.

    # --- 5. stable checksums (state signature so identical-healthy == identical bytes) ---
    def sha(p):
        try:
            return hashlib.sha256(open(p, "rb").read()).hexdigest()[:16]
        except OSError:
            return "MISSING"
    sha_full = sha(PEOPLE_JSON)
    sha_pub = sha(PEOPLE_PUBLIC)
    # --- COST FIX (2026-09-18, Skippy) — tw-2026-09-18-016 ---
    # The signature used to include sha_full + sha_pub, i.e. the CONTENT HASH of the
    # generated data files. Those change on EVERY legitimate regeneration, so every time
    # Mark (or an agent) edited the vault and rebuilt, the monitor's stdout changed, the
    # Hermes monitor-hash guard saw a "change", and the Data Mechanic agent ran a full
    # LLM turn. Measured 2026-09-18: 215 agent runs / 55.2M tokens over 33 days, 84 of
    # them full turns at ~615k tokens — firing on SUCCESSFUL WORK, not on drift.
    #
    # The agent must run only when the VERDICT changes. So the signature now covers:
    #   status (CLEAN/DRIFT/UNREADABLE) + validator verdicts + the problem/blind list
    #   + the informational counters that signal a real fault (stale count only when >0).
    # Excluded: the data content hashes, the manifest timestamp, and the raw profile
    # count — all of which move on a healthy regen. They are still PRINTED below as
    # human-readable context; they simply no longer trigger a run.
    #
    # A real fault still changes the verdict -> new bytes -> agent runs. A clean tick
    # after a successful edit emits the SAME bytes -> no run -> $0.
    _sig_problems = sorted(problems)
    _sig_blind = sorted(blind)
    _sig_vals = sorted(val_lines)
    _sig_stale = stale_count if stale_count > 0 else 0
    sig = hashlib.sha256(
        ("|".join(_sig_vals) + "||" + "|".join(_sig_problems) + "||"
         + "|".join(_sig_blind) + "||stale=%d" % _sig_stale).encode()
    ).hexdigest()[:12]

    # --- assemble deterministic output ---
    # NB: NO live timestamp here. Hermes' cron watchdog suppresses the agent run
    # when monitor stdout is byte-identical to the previous tick, so this header
    # must be STABLE across healthy ticks or every run looks like a "change" and
    # burns a full agent turn. The sig= line below already encodes the real state.
    # --- VERDICT-ONLY STDOUT (2026-09-18, Skippy) --------------------------------
    # Hermes hashes this stdout as exact bytes to decide whether to run the agent.
    # Anything here that moves on a HEALTHY regen is a cost leak: it re-fires a
    # ~615k-token turn on successful work. Measured 2026-09-18: 215 runs / 55.2M
    # tokens / 33 days, firing on edits, not on drift.
    #
    # So: emit the verdict (status, sig) plus the counters that CAN signal a fault,
    # and emit the per-file content hashes and manifest-generation bookkeeping only
    # when they matter. The detailed picture stays available via --verbose for humans.
    lines = [
        "# data-drift-monitor",
        f"sig={sig}",
    ]
    # The condition must mirror the SIGNATURE's own notion of "not clean", or a
    # transient in-flight counter (stale_count=1 right after a legitimate regen)
    # takes the verbose branch and re-introduces the moving bytes. The sig counts
    # stale ONLY when the monitor could not explain it as in-flight.
    _genuinely_stale = stale_count > 0 and "regen_in_flight=YES" not in " ".join(info)

    # A regen that FAILED leaves a marker (written by the vault's post-commit hook).
    # Without this, a crashed regen looks exactly like a quiet vault: no drift, no
    # change, CLEAN — which is precisely how the 2026-12-01 stale menu survived
    # eleven hours. A failure the monitor cannot see is a failure the monitor
    # certifies as healthy.
    _regen_marker = os.path.expanduser("~/.hermes/state/vault-regen-last-failure")
    if os.path.exists(_regen_marker):
        try:
            _mt = os.path.getmtime(_regen_marker)
            _when = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(_mt))
            problems.append(
                f"REGEN FAILED at {_when} — the site is serving stale data and the "
                f"pipeline has not recovered. See {_regen_marker}"
            )
        except OSError as _e:
            problems.append(f"regen-failure marker unreadable ({_e}) — health UNKNOWN")

    if problems or blind or _genuinely_stale:
        # Fault context only. Present exactly when the verdict is not clean.
        lines += [
            f"people.json_sha={sha_full}",
            f"people.public.json_sha={sha_pub}",
        ] + val_lines + info
    else:
        lines.append("verdict=CLEAN (no drift; details suppressed so a healthy regen cannot re-fire the agent)")

    healthy = not problems and not blind
    if blind:
        status = "UNREADABLE"
        lines = ["UNREADABLE — cannot read ground truth, so health is UNKNOWN:"] \
                + [f"  ✗ {b}" for b in blind] \
                + ["", "These checks could not perform their READ. An empty failure list from an",
                   "unperformed read is NOT evidence of health. Fix the read path, then re-tick."] + lines
    elif healthy:
        status = "CLEAN"
    else:
        status = "DRIFT"
        lines = [f"DRIFT FLAGGED — {len(problems)} issue(s):"] + [f"  - {p}" for p in problems] + lines
    lines.insert(1, f"status={status}")

    out = "\n".join(lines) + "\n"
    sys.stdout.write(out)

    # ALWAYS exit 0. Hermes' monitor protocol (hermes-agent/cron/monitor.py)
    # treats a non-zero exit as "source failed", DISCARDS the output, and never
    # persists the change — so the agent never fires and the alarm is silently
    # swallowed. (2026-09-12 bug: DRIFT exited 1, so every real drift alert was
    # binned and the monitor looked dead.) The agent is triggered by the OUTPUT
    # CHANGING, not by the exit code. Report health in the text, exit 0.
    return 0


if __name__ == "__main__":
    sys.exit(main())
