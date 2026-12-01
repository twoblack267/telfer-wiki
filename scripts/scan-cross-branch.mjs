#!/usr/bin/env node
/**
 * scan-cross-branch.mjs — CROSS-BRANCH CONNECTION-CONTAMINATION detector.
 *
 * Detects the "same-name branch contamination" class at the DATA layer
 * (src/data/people.json), so it runs in CI and fails the build BEFORE it ships.
 *
 * PRECISE SIGNATURE (the survivor contamination, zero false positives on the known
 * James-Telfer-of-Castleton/Sorbietrees naming variance):
 *
 *   A person's SIBLING ref resolves to a person who is ALSO that person's PARENT
 *   or CHILD. That is a structural contradiction — someone can't be both your
 *   sibling and your parent. It is the deterministic residue of a fuzzy first+last
 *   name index wiring a bare same-name ref to the wrong branch / generation.
 *
 *   Concretely this fired on the REAL Lawrie remnant: robert-dunlop-lawrie (father)
 *   and caroline-edna-lawrie (daughter) each list the other as a SIBLING, while the
 *   other is already their parent/child. That is contamination. The James-Telfer
 *   cluster (parent-set variance 'Castleton' vs 'Sorbietrees') does NOT fire because
 *   its siblings never overlap parents/children — so we never false-flag it.
 *
 * Detection rule — flag a sibling ref R of person P when:
 *   (a) R ∈ P.parents  -> sibling is actually a parent  (parent-as-sibling)
 *   (b) R ∈ P.children -> sibling is actually a child   (child-as-sibling)
 *
 * NOTES:
 *   - Only SIBLING fields checked. Parent/child cross-branch alone is EXPECTED and
 *     normal (a child's parent anchors its branch) — only the sibling contradiction
 *     above is contaminated.
 *   - Dangling refs, stub data gaps, and reciprocal-link issues are handled by the
 *     main validator (checks #4/#6) — not this scanner.
 *
 * Usage:  node scripts/scan-cross-branch.mjs
 * Exit code: 0 = clean, 1 = contamination found, 2 = would not judge (write-race).
 *
 * WRITE-RACE GUARD (2026-12-02, card tw-2026-12-01-002)
 * ----------------------------------------------------
 * This scanner reads src/data/people.json, which a regen job rewrites in place.
 * On 2026-12-01 ~20:46 a cron tick read a TORN snapshot mid-regen and asserted a
 * hard structural CONTRADICTION (exit 1) about a file that was milliseconds from
 * being correct — "branch contamination" reported against data still being born.
 * verify-relationships.mjs already refuses to judge such a file; this scanner did
 * not. So it now does exactly the same thing: sample the file twice, settle, and
 * if size or mtime moved, exit 2 ("could not run") — NEVER 1. Exit 1 is a claim
 * about the data and must never be made about a file still being written.
 */

import fs from 'fs';

const PEOPLE = './src/data/people.json';
const RACE_WINDOW_MS = 1500;

function assertStable(path) {
  const a = fs.statSync(path);
  const wait = Date.now() + RACE_WINDOW_MS;
  while (Date.now() < wait) { /* settle */ }
  const b = fs.statSync(path);
  if (a.mtimeMs !== b.mtimeMs || a.size !== b.size) {
    console.log(`⚠ ${path} moved during the read window (size ${a.size}→${b.size}) — a regen is in flight. Refusing to judge.`);
    process.exit(2);
  }
  return b;
}

assertStable(PEOPLE);

const people = JSON.parse(fs.readFileSync(PEOPLE, 'utf-8'));
const bySlug = new Map(people.map(p => [p.slug, p]));

let flags = 0;
for (const p of people) {
  if (!p.siblings || p.siblings.length === 0) continue;
  const parentSet = new Set(p.parents || []);
  const childSet = new Set(p.children || []);
  for (const refSlug of p.siblings) {
    if (refSlug === p.slug) continue;
    if (parentSet.has(refSlug)) {
      flags++;
      console.log(`• ${p.slug} lists ${refSlug} as SIBLING but ALSO as PARENT — parent-as-sibling leak`);
    } else if (childSet.has(refSlug)) {
      flags++;
      console.log(`• ${p.slug} lists ${refSlug} as SIBLING but ALSO as CHILD — child-as-sibling leak`);
    }
  }
}

// ─── NOTE-LEAK CHECK (prevents data-maintenance notes rendering to visitors) ──
// Data-hygiene notes like "> **NOTE (26 Aug 2026):** REMOVED the bare ..." inside a
// profile body_markdown leak the internal maintenance log onto the live site. That
// happened across 11+ Telfer/Lawrie/Parker/Dunlop profiles in Aug 2026. This gate
// fails the build if any maintainer NOTE-blockquote survives into the regenerated
// data — forcing it to be relocated to the Corrections Log / converted to a real
// section BEFORE it can publish. Real biographical notes must NOT be written as a
// "> **NOTE (...):**" blockquote: use a "## " section so the guard lets them pass.
let noteFlags = 0;
for (const p of people) {
  const body = p.body_markdown || '';
  const re = /^>\s*\*\*NOTE\s*\(/m;
  if (re.test(body)) {
    noteFlags++;
    // find the offending line for a precise message
    const line = body.split('\n').find(l => /^>\s*\*\*NOTE\s*\(/m.test(l)) || '';
    console.log(`• ${p.slug || p.id}: internal NOTE-blockquote in body leaks to visitors — relocate to Corrections Log or convert to a "## " section`);
  }
}
console.log(`\nNOTE-blockquote leaks found in published data: ${noteFlags}`);

console.log(`\nScanned ${people.length} people. FLAGGED (sibling overlapping parent/child): ${flags}`);
// ─── SAME-NAME BRANCH-LEAK ASSERTIONS (resolver regression guard) ────────────
// The 26-Aug death-year-early-return bug in build-relationship-graph.mjs wired a
// same-name person across branches (e.g. Sorbietrees' sibling "James Telfer
// (1762–1845)" resolving to the CASTLETON James b1761 who died in the same year
// 1845, and vice-versa). That signature does NOT overlap parent/child, so the
// generic check above can't see it. Pin the known stable facts so a resolver
// regression fails here loudly instead of quietly re-leaking:
let sigFlags = 0;
function sig(cond, msg) {
  if (!cond) { sigFlags++; console.log(`• ${msg}`); }
}
const adam1771 = bySlug.get('adam-telfer-1771');
const castletonJames = bySlug.get('james-telfer-1761');
if (adam1771 && castletonJames) {
  sig(!(adam1771.siblings || []).includes('james-telfer-1761'),
      "adam-telfer-1771 (Sorbietrees) must NOT list castleton james-telfer-1761 as sibling");
  sig(!(castletonJames.siblings || []).includes('adam-telfer-1771'),
      "james-telfer-1761 (Castleton) must NOT list Sorbietrees adam-telfer-1771 as sibling");
  sig(!(castletonJames.siblings || []).includes('francis-telfer-1768'),
      "james-telfer-1761 (Castleton) must NOT list Sorbietrees francis-telfer-1768 as sibling");
}
console.log(`Current: same-name branch-leak assertions FAILED: ${sigFlags}`);
console.log(flags === 0
  ? `\n✅ No cross-branch sibling contamination found.`
  : `\n❌ ${flags} sibling ref(s) contradict parent/child structure — same-name contamination. Fix at the VAULT, then regenerate.`);
if (noteFlags > 0) {
  console.log(`\n❌ ${noteFlags} internal data-maintenance NOTE-blockquote(s) leaked into body_markdown. Move them to the Corrections Log (or convert to a "## " section) at the VAULT, then regenerate.`);
}
process.exit((flags === 0 && noteFlags === 0 && sigFlags === 0) ? 0 : 1);
