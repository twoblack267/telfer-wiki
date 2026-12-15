/**
 * check-undeclared-bare-aliases.mjs — the gate for a URL that WAS live and now 404s
 * because nobody declared its successor.
 *
 * WHY (Skippy, 2026-10-29):
 *   commit bd834e0 ("Publish a person once") retired undated duplicate pages, correctly.
 *   The law it documented: a retired profile must be declared in
 *   src/data/removed-redirects.json with `to: <survivor slug>`, because
 *   generate-redirects.mjs rebuilds redirect-log.json every run and wipes hand-added
 *   entries.
 *
 *   /people/adam-murray/ and /people/john-telfer-of-castleton/ were retired by that
 *   gate WITHOUT a declaration. Both had previously served a 301 to their alias. On the
 *   29 Oct deploy they became hard 404s while every gate stayed green:
 *
 *     - check-redirect-health.mjs  only inspects aliases that were WRITTEN.
 *     - check-live-slug-regression.mjs compares against HEAD (or ONE commit back). A
 *       removal older than that is invisible: HEAD no longer contains the slug, so it
 *       is not "expected", and nothing asks why it left.
 *
 *   Two independent blind spots with the same shape: neither asks
 *   "which URL did we serve before, and does it still resolve?"
 *
 * WHAT THIS DOES
 *   Replays every slug present in a window of past people.json commits and asserts each
 *   one is served TODAY as either a real page or an alias stub. Anything else is a live
 *   URL that silently died. Exits 1 and prints the exact declaration to paste.
 *
 * Usage:
 *   node scripts/check-undeclared-bare-aliases.mjs [--commits N] [--limit N]
 *   node scripts/check-undeclared-bare-aliases.mjs --commits 40 --limit 0   # full window
 *
 * Exit: 0 clean, 1 undeclared dead URLs found, 2 could not measure (never a false pass).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PRIVACY_STRIP_SLUGS } from '../src/data/privacy-exclusions.mjs';

const REPO = path.resolve(new URL('..', import.meta.url).pathname);
const JSON_REL = 'src/data/people.json';
const DIST = path.join(REPO, 'dist/people');
const DECL = path.join(REPO, 'src/data/removed-redirects.json');

const argv = process.argv.slice(2);
const argVal = (flag, dflt) => {
  const i = argv.indexOf(flag);
  return i !== -1 ? argv[i + 1] : dflt;
};
const COMMITS = Number(argVal('--commits', '40'));
const LIMIT = Number(argVal('--limit', '25'));

function asPeople(p) {
  if (Array.isArray(p)) return p;
  for (const k of ['people', 'profiles']) if (Array.isArray(p[k])) return p[k];
  throw new Error('cannot locate people array');
}

function git(args) {
  return execFileSync('git', args, {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

// --- what the build serves ---------------------------------------------------
if (!fs.existsSync(DIST)) {
  console.error('✋ check-undeclared-bare-aliases: no dist/ — build first. Cannot measure.');
  process.exit(2);
}
const served = new Set(fs.readdirSync(DIST));
// A directory with an index.html is served. Files (index.html itself) are not slugs.
for (const entry of fs.readdirSync(DIST)) {
  if (!fs.statSync(path.join(DIST, entry)).isDirectory()) served.delete(entry);
}

// --- what we served before ---------------------------------------------------
let refs = [];
try {
  refs = git(['log', `-${COMMITS}`, '--format=%H', '--', JSON_REL])
    .trim()
    .split('\n')
    .filter(Boolean);
} catch (e) {
  console.error(`✋ could not read git history: ${e.message}. Cannot measure.`);
  process.exit(2);
}
if (refs.length === 0) {
  console.error('✋ no commits touched people.json. Cannot measure.');
  process.exit(2);
}

const historical = new Map(); // slug -> first commit it appeared in
for (const ref of refs) {
  let rows;
  try {
    rows = asPeople(JSON.parse(git(['show', `${ref}:${JSON_REL}`])));
  } catch {
    continue; // file absent at that ref
  }
  for (const p of rows) {
    if (p.slug && !historical.has(p.slug)) historical.set(p.slug, ref.slice(0, 8));
  }
}

// --- declared retirements are legitimate deaths ------------------------------
let declared = new Set();
try {
  const d = JSON.parse(fs.readFileSync(DECL, 'utf8'));
  declared = new Set(Object.keys(d.removed || {}));
} catch (e) {
  console.error(`✋ could not read removed-redirects.json: ${e.message}. Cannot measure.`);
  process.exit(2);
}

const dead = [];
for (const [slug, ref] of historical) {
  if (served.has(slug)) continue;
  if (declared.has(slug)) continue; // declared: generate-redirects.mjs emits it
  dead.push({ slug, ref });
}

console.log(`🔎 undeclared-alias gate: ${historical.size} slug(s) seen across ${refs.length} commit(s); build serves ${served.size}; ${declared.size} declared retirement(s)`);

// --- a live canonical slug must never sit in the removed ledger ---------------
// (Steve's ask, 2026-12-15.) A removed-redirects entry means "this URL is gone,
// point it at a successor". If the slug is a live person page in dist/people/,
// the ledger is stale: the emitter skips live slugs silently, so nothing catches
// it. A served slug that is ALSO declared removed is a contradiction — fail.
const liveAndRemoved = [...historical.keys()].filter((s) => served.has(s) && declared.has(s)).sort();
if (liveAndRemoved.length > 0) {
  console.error(`\n❌ ${liveAndRemoved.length} slug(s) are LIVE canonical pages AND in the removed ledger:`);
  for (const s of liveAndRemoved) console.error(`   • /people/${s}/  (served, but listed in src/data/removed-redirects.json)`);
  console.error(`\nA removed-redirects entry says the page is gone. A live page is not gone.`);
  console.error(`FIX — delete the stale ledger entry (the page is the canonical URL; nothing to redirect),`);
  console.error(`or if the page really is a retired one, remove it from people.json and rename the slug.`);
  console.error(`A served slug with a removed record is a contradiction: the emitter silently skips it, so the ledger is dead data.`);
  process.exit(1);
}

// --- every withdrawn page must have a ledger entry, and vice versa -----------
// (Steve's ask, 2026-12-15.) kelson-telfer-1946 was served as a "Record withdrawn"
// page with a removed-redirects `to: null` entry but NO redirect-log row, so the
// ledger and the served layer could drift apart without any gate noticing.
// Two directions, both fail-closed:
//   A. a withdrawn page served in dist/people/<slug>/ must be declared with
//      `to: null` in src/data/removed-redirects.json (otherwise the emitter will
//      stop emitting its page on the next regen and it silently becomes a 404);
//   B. a `to: null` declaration must match what is served: either a withdrawn
//      page (A) or a privacy-withdrawn slug that deliberately gets no page at all
//      (PRIVACY_STRIP_SLUGS — the never-publish list; a 404 is the honest answer).

let removedLedger = {};
try {
  removedLedger = JSON.parse(fs.readFileSync(DECL, 'utf8')).removed || {};
} catch (e) {
  console.error(`✋ could not read removed-redirects.json: ${e.message}. Cannot measure.`);
  process.exit(2);
}
const withdrawnServed = new Set();
const disambigServed = new Set();
for (const entry of fs.readdirSync(DIST)) {
  const f = path.join(DIST, entry, 'index.html');
  try {
    if (!fs.existsSync(f)) continue;
    const html = fs.readFileSync(f, 'utf8');
    if (/<title>[^<]*Record withdrawn/i.test(html)) withdrawnServed.add(entry);
    // A disambiguation page ("John Dillon — which one?") is the other honest answer
    // for a to:null ledger entry: the bare name fits more than one person, so the
    // reader picks. generate-disambiguation.mjs emits these.
    if (/<title>[^<]*— which one\?/i.test(html)) disambigServed.add(entry);
  } catch { /* unreadable: the withdrawn-names gate reports it */ }
}
const nullLedger = new Set(Object.entries(removedLedger).filter(([, v]) => v && v.to === null).map(([k]) => k));

const withdrawnNoLedger = [...withdrawnServed].filter((s) => !nullLedger.has(s)).sort();
if (withdrawnNoLedger.length > 0) {
  console.error(`\n❌ ${withdrawnNoLedger.length} withdrawn page(s) served in dist/people/ with NO ledger entry:`);
  for (const s of withdrawnNoLedger) console.error(`   • /people/${s}/  (Record withdrawn page, but not declared in src/data/removed-redirects.json with "to": null)`);
  console.error(`\nFIX — add "${withdrawnNoLedger[0]}": { "to": null, "reason": "<why no successor exists>", "date": "<YYYY-MM-DD>", "corrections_log": "<heading>" }`);
  console.error(`to src/data/removed-redirects.json. A withdrawn page whose ledger entry is missing will be`);
  console.error(`dropped on the next regen (emit-git-slug-redirects skips it) and the URL silently 404s.`);
  process.exit(1);
}

// The never-publish list names birth-year slugs (aaron-ivory-1989); the removed
// ledger for a privacy withdrawal holds the BARE alias (aaron-ivory). Match on
// either form, same rule as emit-git-slug-redirects.mjs:isNeverPublishSlug.
function isNeverPublish(slug) {
  if (PRIVACY_STRIP_SLUGS.has(slug)) return true;
  for (const p of PRIVACY_STRIP_SLUGS) {
    if (p.startsWith(slug + '-')) return true;
  }
  return false;
}

const nullUnserved = [...nullLedger].filter((s) => !withdrawnServed.has(s) && !disambigServed.has(s) && !isNeverPublish(s)).sort();
if (nullUnserved.length > 0) {
  console.error(`\n❌ ${nullUnserved.length} "to": null ledger entry(ies) match NO served withdrawn page:`);
  for (const s of nullUnserved) console.error(`   • /people/${s}/  (declared gone, but no Record-withdrawn page is served for it)`);
  console.error(`\nFIX — a "to": null declaration must match what is served: either a Record-withdrawn page in`);
  console.error(`dist/people/<slug>/, or a PRIVACY_STRIP_SLUGS entry (which deliberately gets NO page — a 404).`);
  console.error(`If the page was served before and is now absent, either re-emit it or delete the stale declaration.`);
  process.exit(1);
}

if (dead.length === 0) {
  console.log('✅ clean: every slug we have ever served is still served or deliberately declared.');
  process.exit(0);
}

console.error(`\n❌ ${dead.length} URL(s) were served before and are served by nothing now, with no declaration.`);
console.error('   Each one is a live link, bookmark or search result that now 404s.\n');
for (const d of dead.slice(0, LIMIT || dead.length)) {
  const guess = served.has(`${d.slug}`) ? '' : `  (last seen at ${d.ref})`;
  console.error(`   • /people/${d.slug}/${guess}`);
}
if (LIMIT && dead.length > LIMIT) console.error(`   … ${dead.length - LIMIT} more (raise --limit)`);

console.error(`
FIX — declare each one in src/data/removed-redirects.json under "removed", with the
surviving slug (never invent one; point only at a page that exists):

  "${dead[0].slug}": {
    "to": "<survivor-slug>",
    "reason": "why the old URL moved",
    "date": "${new Date().toISOString().slice(0, 10)}",
    "corrections_log": "<Corrections Log heading>"
  }

Then re-run scripts/regenerate-data.sh. Do NOT hand-edit src/data/redirect-log.json —
generate-redirects.mjs rebuilds it every run and wipes hand-added entries.`);
process.exit(1);
