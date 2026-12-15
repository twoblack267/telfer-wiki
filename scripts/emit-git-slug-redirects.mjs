/**
 * emit-git-slug-redirects.mjs
 *
 * WHY THIS EXISTS (Skippy, 2026-09-13, tw-2026-09-13-007):
 *
 * scripts/generate-redirects.mjs is built on a HEURISTIC: it reconstructs the "old slug"
 * from a person's CURRENT fields (firstname-lastname[-YYYY]) and redirects that guess.
 * That can only ever work when the old slug was derivable from data that still exists.
 *
 * It fails completely on the class of change where a FIELD ITSELF changed - which is
 * exactly what shipped in the unpushed regen:
 *   - Sophia Webster (1800)  ->  Sophia March (1803)   (surname changed; maiden -> married)
 *   - and a site-wide flip of the slug scheme: every bare slug gained a birth-year suffix
 *     (aaron-ivory -> aaron-ivory-1989), 216 live URLs in total.
 *
 * For the flip, the heuristic computes oldSlug = 'aaron-ivory-1989' (bare+year), sees it
 * differs from the new slug, and emits a redirect FROM A URL THAT NEVER EXISTED - while
 * never emitting one from 'aaron-ivory', the URL that is live today. 216 real URLs would
 * 404 while the log looked healthy.
 *
 * THE FIX: the old slugs are not a secret. They are a FACT, sitting in git. Read them.
 *   old data  =  git show HEAD:src/data/people.json     (== what the live site serves)
 *   new data  =  src/data/people.json                   (the working tree)
 * Diff the two slug sets and emit a redirect for every old slug that no longer exists.
 * No heuristic can lie about a slug it read directly.
 *
 * Sophistry guard: if ANY old slug cannot be matched to a successor, this script FAILS
 * LOUDLY. It must never quietly emit 215 of 216 and report success - that is the exact
 * failure mode being fixed here.
 *
 * Usage:
 *   node scripts/emit-git-slug-redirects.mjs                # report + write redirect-log-git.json
 *   node scripts/emit-git-slug-redirects.mjs --write-pages  # also write dist/people/<old>/index.html
 *   node scripts/emit-git-slug-redirects.mjs --ref <ref>    # override the "old" ref (default HEAD)
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { PRIVACY_STRIP_SLUGS } from '../src/data/privacy-exclusions.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const WRITE_PAGES = args.includes('--write-pages');
const REF_IDX = args.indexOf('--ref');
// ── COMPARISON BASE (fixed 2026-09-22) ────────────────────────────────────────
// The design assumed "HEAD == what the live site serves". That holds when this
// script runs BEFORE the commit (local regen). It BREAKS in CI, where the commit
// containing the removal has already been made: HEAD and the working tree are then
// identical, so `vanished` is empty, no redirect page is emitted, and a deliberately
// removed profile 404s in production. Observed exactly that: five removals produced
// "wrote 0 redirect page(s) ... 0/0 live URLs covered" in CI while the same run had
// emitted all five locally.
// Fix: when the working tree's people.json is IDENTICAL to HEAD's, step back to the
// previous commit that changed it — that is the state the live site was last built
// from. An explicit --ref still wins, so nothing is taken away from a caller who
// knows better.
const OLD_JSON_REL = 'src/data/people.json';
function resolveBaseRef() {
  if (process.env.REDIRECT_FORCE_SNAPSHOT) return '__SNAPSHOT__';
  if (REF_IDX !== -1) return args[REF_IDX + 1];
  try {
    if (process.env.REDIRECT_DIAG) console.error('[diag] resolveBaseRef: starting');
    // maxBuffer: people.json is ~2 MB, larger than execFileSync's 1 MB default —
    // without this the call throws ENOBUFS and the fallback silently never engages
    // (measured: "spawnSync git ENOBUFS"). 64 MB is ample.
    const headJson = execFileSync('git', ['show', 'HEAD:' + OLD_JSON_REL], {
      cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const workJson = fs.readFileSync(NEW_JSON_ABS, 'utf-8');
    if (process.env.REDIRECT_DIAG) console.error(`[diag] headLen=${headJson.length} workLen=${workJson.length} equal=${headJson===workJson}`);
    if (headJson === workJson) {
      // Working tree matches HEAD: we are post-commit (CI). Use the previous
      // commit that actually changed people.json.
      if (process.env.REDIRECT_DIAG) console.error('[diag] stepping back to previous commit');
      const prev = execFileSync(
        'git', ['log', '-2', '--format=%H', '--', OLD_JSON_REL],
        { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim().split('\n')[1];
      if (process.env.REDIRECT_DIAG) console.error(`[diag] prev=${prev || '(none)'}`);
      if (prev) {
        console.log(`\u2139\ufe0f  working tree matches HEAD; comparing against previous commit ${prev.slice(0, 8)} (the last-deployed state)`);
        return prev;
      }
      // No previous commit available — the CI runner is a shallow clone, so even
      // fetch-depth 2 can leave nothing that CHANGED people.json in range (a commit
      // that only touched a workflow does not count). Fall back to the COMMITTED
      // SLUG SNAPSHOT, which carries no history requirement at all.
      if (process.env.REDIRECT_DIAG) console.error('[diag] no previous commit; will use the committed slug snapshot');
      return '__SNAPSHOT__';
    }
  } catch (e) {
    // git absent or shallow — fall back to HEAD, the original behaviour.
    // Surface the reason when DIAG is set: a silent fallback here produced a
    // production 404 once already (buffer overflow, ENOBUFS).
    if (process.env.REDIRECT_DIAG) console.error(`[diag] resolveBaseRef fell back to HEAD: ${e && e.message}`);
  }
  return 'HEAD';
}
const NEW_JSON_ABS = path.join(REPO, OLD_JSON_REL);
const DIST_DIR = path.join(REPO, 'dist/people');
const LOG_ABS = path.join(REPO, 'scripts/redirect-log-git.json');
// NOTE: resolveBaseRef() is invoked HERE, after the constants it reads are
// initialised. Calling it at the top threw "Cannot access 'NEW_JSON_ABS' before
// initialization" — swallowed by the catch, so the fallback silently never ran.
const REF = resolveBaseRef();
const ABS_BASE = 'https://telferwiki.com';

function bail(msg) {
  console.error(`\n\u274c FATAL: ${msg}\n`);
  process.exit(1);
}

function asPeople(parsed) {
  if (Array.isArray(parsed)) return parsed;
  for (const k of ['people', 'profiles']) if (Array.isArray(parsed[k])) return parsed[k];
  bail('could not locate the people array in people.json');
}

// --- read the OLD data straight out of git ---------------------------------
// The snapshot path (REF === '__SNAPSHOT__') is used when git history is too shallow
// to contain the previous people.json. scripts/slug-baseline.snapshot.json holds the
// slug set as at the last published state, so the guard still knows which URLs were
// live. See resolveBaseRef above.
let oldRaw;
try {
  if (REF === '__SNAPSHOT__') {
    const snap = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/slug-baseline.snapshot.json'), 'utf-8'));
    console.log(`\u2139\ufe0f  comparing against the committed slug snapshot (${snap.count} slugs, generated ${snap.generated_at})`);
    // Synthesise just enough shape: the matcher only needs slug/display_name/tags/vault_file.
    const bySlug = new Map(asPeople(JSON.parse(fs.readFileSync(NEW_JSON_ABS, 'utf-8'))).map((p) => [p.slug, p]));
    // 2026-12-15: the snapshot now carries `identities` (slug -> display_name/first/middle/last/
    // tags/vault_file) captured from the pre-rename state, so a vanished slug can be matched by
    // the SAME identity fallback chain as a real git diff. Without this every vanished slug
    // synthesised to { slug, display_name: slug } and the chain matched none of them.
    const ident = snap.identities || {};
    // Always apply the captured identity for vanished slugs: the bySlug lookup only covers slugs
    // that still exist, and vanished ones must carry their old name to match their successor.
    oldRaw = JSON.stringify(snap.slugs.map((s) => {
      const cur = bySlug.get(s);
      if (cur) return cur;
      return Object.assign({ slug: s, display_name: s, tags: [], vault_file: null }, ident[s] || {});
    }));
  } else {
    oldRaw = execFileSync('git', ['-C', REPO, 'show', `${REF}:${OLD_JSON_REL}`], { encoding: 'utf-8', maxBuffer: 1 << 28 });
  }
} catch (e) {
  bail(`git could not read ${REF}:${OLD_JSON_REL} (${e.message.split('\n')[0]}). Refusing to guess.`);
}
const OLD = asPeople(JSON.parse(oldRaw));
const NEW = asPeople(JSON.parse(fs.readFileSync(NEW_JSON_ABS, 'utf-8')));

const oldBySlug = new Map();
for (const p of OLD) if (p.slug) oldBySlug.set(p.slug, p);
const newBySlug = new Map();
for (const p of NEW) if (p.slug) newBySlug.set(p.slug, p);

const vanishedFromDiff = [...oldBySlug.keys()].filter((s) => !newBySlug.has(s)).sort();

// --- STANDING RENAMES: the snapshot's old slugs count as vanished on every build ---------
// Same reasoning as declared removals below: a rename is forever, not one-commit. The diff
// only sees the last commit's changes; when a slug was renamed years ago it never appears
// in the diff again, so its alias page is never re-emitted and the URL 404s again after a
// rebuild. The committed snapshot carries the pre-rename slug set plus their identity fields
// (2026-12-15), so union those vanished slugs in on every run.
const snapshotVanished = [];
try {
  const snap = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts/slug-baseline.snapshot.json'), 'utf-8'));
  for (const s of snap.slugs || []) {
    if (!newBySlug.has(s) && !oldBySlug.has(s)) {
      snapshotVanished.push(s);
      if (!oldBySlug.has(s)) {
        const ident = (snap.identities || {})[s] || {};
        oldBySlug.set(s, Object.assign({ slug: s, display_name: s, tags: [], vault_file: null }, ident));
      }
    }
  }
} catch {
  // No snapshot — carry on with the diff alone.
}

// Declared removals are loaded HERE (not further down) because `vanished` needs them.
// A profile can be REMOVED from the vault on purpose — not renamed, not purged as a
// phantom twin — genuinely removed because the evidence did not support it, or because
// the owner withdrew it for privacy.
const REMOVED_ABS = path.join(REPO, 'src/data/removed-redirects.json');
let REMOVED = {};
try {
  REMOVED = JSON.parse(fs.readFileSync(REMOVED_ABS, 'utf-8')).removed || {};
} catch {
  // No declarations yet — fine, fall through to normal matching.
}

// --- DECLARED REMOVALS ARE FOREVER, NOT ONE-COMMIT ---------------------------------
// tw-2026-10-29-001: `vanished` used to be computed ONLY from the diff between the
// previous commit's people.json and the working tree. `removed-redirects.json` was then
// consulted as a lookup table for those slugs. That is backwards for anything older than
// one commit: the removal enters history, next run it is no longer "vanished", so no alias
// page is emitted — and because dist/people is rebuilt from scratch, yesterday's alias page
// is GONE. Measured 2026-10-29: 61 of the 67 declared removals were live 404s, including
// the privacy-withdrawn Ivory children. A declared destination is a standing promise to a
// visitor and must be emitted on every build until it is removed from the JSON.
//
// So: union the diff-derived vanished slugs with every slug declared in the file.
//
// PRIVACY-STRIPPED SLUGS ARE EXCLUDED, and this is deliberate (owner's ruling, 26 Oct 2026):
// a withdrawn person gets NO page, not even a meta-refresh stub, because the stub sits at the
// withdrawn person's own URL and confirms that identity existed. A 404 says nothing at all.
// An earlier attempt emitted those six aliases and CI's check-withdrawn-names correctly failed
// the build. That gate was right. Do not re-add the exemption without changing the ruling.
//
// The remaining bug this fixes: a removal older than the last commit was invisible to the
// diff, so its alias page was never re-emitted after a rebuild — 61 of 67 declared URLs were
// live 404s on 2026-10-29, all of them non-private corrections.
const isPublished = (s) => newBySlug.has(s) && !PRIVACY_STRIP_SLUGS.has(s);
const declaredSlugs = Object.keys(REMOVED).filter(
  (s) => !newBySlug.has(s) && !PRIVACY_STRIP_SLUGS.has(s),
);
const vanished = [...new Set([...vanishedFromDiff, ...snapshotVanished, ...declaredSlugs])]
  .filter((s) => !PRIVACY_STRIP_SLUGS.has(s))
  .sort();
const appeared = [...newBySlug.keys()].filter((s) => !oldBySlug.has(s)).sort();

// --- identity fallback chain -------------------------------------------------
// Not a guess: four independent signals, tried in order of decreasing strength.
// Sophia Webster needs #3, so #3 has to exist or she 404s alone.
function tagKey(p) {
  const t = (p.tags || [])
    .map((x) => String(x).toLowerCase())
    .filter((x) => x !== 'person' && x !== 'ancestor' && x !== 'brick-wall' && x !== 'australian-immigrant');
  return t.sort().join('|');
}
function nameKey(p) {
  return [p.first_name, p.middle_name, p.last_name].filter(Boolean).map(String).join(' ');
}

const idx = {
  display_name: new Map(),
  vault_file: new Map(),
  tagset: new Map(),
  namekey: new Map(),
};
// NOTE (2026-09-18, tw-2026-09-17-007): this index used to be built from `appeared`
// ONLY — slugs that are new in this regen. That made the fallback chain blind to the
// commonest rename of all: one where the OLD slug vanishes and the NEW slug is a page
// that ALREADY EXISTED (e.g. a phantom `name-~1892` twin is purged and the true
// `name` page survives). `appeared` is empty in exactly that case, so the index was
// empty, so every vanished slug became "unresolvable" and the build refused — or worse,
// on a run where `appeared` was non-empty by luck, matched against the wrong person.
// Index ALL current slugs. A slug that exists today is a legitimate redirect target
// whether it is brand new or pre-existing.
for (const s of newBySlug.keys()) {
  // 2026-12-15: never route a redirect onto a privacy-excluded page. These slugs are
  // stripped from the build (robots noindex, page absent), so a meta-refresh pointing at
  // them is both a dead link and a leak of a living person's existence. check-redirect-health
  // now fails the deploy on it. A vanished slug that would have matched one is "gone".
  if (PRIVACY_STRIP_SLUGS.has(s)) continue;
  const p = newBySlug.get(s);
  const push = (map, key) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(s);
  };
  push(idx.display_name, (p.display_name || '').trim());
  push(idx.vault_file, p.vault_file);
  push(idx.tagset, tagKey(p));
  push(idx.namekey, nameKey(p));
}

const matched = [];
const unresolved = [];

// ── DECLARED RENAMES (added 2026-11-13) ──────────────────────────────────────
// The identity fallback chain below is a heuristic over CURRENT fields: display_name,
// vault_file, tagset, namekey. It is blind to the commonest rename of all — one where
// nothing about the person changed except the thing that generates the slug. A vault
// file retitled from (1801–?) to (1801–1884) keeps first_name, middle_name, last_name
// and display_name identical, so namekey and display_name both collide with every
// other "Margaret Telfer" in the archive, no candidate is unique, and the chain gives
// up. That is the right behaviour — it must never guess between people — but it leaves
// an honest rename unresolvable, and the gate then blocks the whole regen.
//
// src/data/declared-renames.json is the written statement: old slug, new slug, and the
// reason. It is checked against the CURRENT data, so a stale entry (declared target no
// longer published) is reported rather than silently obeyed, and it cannot be used to
// invent a person — the target must exist in people.json right now.
const RENAMES_ABS = path.join(REPO, 'src/data/declared-renames.json');
let RENAMES = {};
try {
  RENAMES = JSON.parse(fs.readFileSync(RENAMES_ABS, 'utf-8')).renames || {};
} catch {
  // No declarations — fine, fall through to normal matching.
}

// ── EXPLICIT REMOVALS (added 2026-09-22, card tw-2026-09-22-011) ─────────────
// A profile can be REMOVED from the vault on purpose — not renamed, not purged as a
// phantom twin, but genuinely withdrawn because the evidence did not support it.
// Such a person has NO successor by any of the keys below (display_name, vault_file,
// tagset, namekey), so the gate would fail closed and the whole regen would stop.
// That behaviour is correct — a silent 404 is worse — but a deliberate removal needs
// a declared destination instead of an invented one. src/data/removed-redirects.json
// carries those declarations, each with a reason, a date and the Corrections Log
// heading that records it. Consulted FIRST, before any heuristic matching.
// (Loaded earlier, at the `vanished` computation, because declared removals must join
// the emit set on every build — see tw-2026-10-29-001 above.)

for (const oldSlug of vanished) {
  // `o` can be undefined for a DECLARED slug that is older than the diff window — it is
  // not in the previous commit's people.json, which is exactly why it was lost before.
  // Fall back to the declaration's own text; never invent a name from the slug.
  const o = oldBySlug.get(oldSlug) || {
    display_name: REMOVED[oldSlug]?.person || REMOVED[oldSlug]?.to || oldSlug,
    vault_file: null,
    tags: [],
  };

  // 1. Explicitly-removed profile: use the declared destination.
  const declared = REMOVED[oldSlug];
  if (declared) {
    if (declared.to && newBySlug.has(declared.to)) {
      matched.push({
        from: oldSlug,
        to: declared.to,
        matched_by: 'removed-declared',
        display_name: o.display_name,
        reason: declared.reason,
      });
      continue;
    }
    // Declared as removed with no successor (or a successor that no longer exists):
    // record it and do NOT invent a target.
    unresolved.push({
      from: oldSlug,
      display_name: o.display_name,
      vault_file: o.vault_file,
      tags: o.tags,
      removed: true,
      reason: declared.reason,
    });
    continue;
  }

  // 1) A DECLARED RENAME wins, but only if its target is published RIGHT NOW.
  //    A declaration is a written promise about one specific pair of URLs, so it is
  //    stronger than any heuristic — and checked, so it can never point at a person
  //    who is not in the current data.
  let found = null;
  const declaredTo = RENAMES[oldSlug];
  if (declaredTo) {
    if (isPublished(declaredTo)) {
      found = { to: declaredTo, how: 'declared-rename' };
    } else {
      console.error(
        `⚠️  declared-renames.json names ${declaredTo} as the successor of ${oldSlug}, ` +
        `but no such slug is published in people.json — ignoring the declaration.`,
      );
    }
  }
  // 2) Otherwise the identity fallback chain.
  const attempts = [
    ['display_name', (o.display_name || '').trim()],
    ['vault_file', o.vault_file],
    ['tagset', tagKey(o)],
    ['namekey', nameKey(o)],
  ];
  for (const [how, key] of attempts) {
    if (found) break;
    const cands = idx[how].get(key);
    if (cands && cands.length === 1) { found = { to: cands[0], how }; break; }
  }
  if (found) matched.push({ from: oldSlug, to: found.to, matched_by: found.how, display_name: o.display_name });
  else unresolved.push({ from: oldSlug, display_name: o.display_name, vault_file: o.vault_file, tags: o.tags });
}

// --- THE GATE: refuse to be 215/216 -----------------------------------------
// DECLARED REMOVALS WITH NO SUCCESSOR (added 2026-10-28). A profile can be retired
// because the person DOES NOT EXIST — a phantom manufactured by the book's OCR text
// layer (kelson-telfer-1946: 'KelsonBOAL,TELFER,' where two lines interleaved). Such a
// page has no rightful successor, and inventing one would send readers to a stranger.
// A declaration with to:null is exactly that statement, written down with a reason and
// a date in src/data/removed-redirects.json. Before this, such a declaration was
// collected as `unresolved` and FAILED the whole regen — the declared-removal path
// pushed the record and then fell through to an unconditional exit 1, so the one
// correction the file exists to permit was unshippable.
// These are NOT counted as covered live URLs: an honest report must not claim a
// redirect that does not exist. They are listed separately and emitted as a 410-style
// gone page (no refresh, no canonical, noindex) so the old URL explains itself instead
// of silently 404-ing.
const declaredGone = [];
const stillUnresolved = [];

// ⛔ NEVER-PUBLISH NAMES: a "record withdrawn" page PRINTS the person's display_name.
// For a slug on PRIVACY_STRIP_SLUGS that is the one thing the never-publish rule exists
// to prevent (2026-12-15: five bare alias slugs were emitted as 200 pages printing the
// living Ivory children and their mother). A privacy-withdrawn slug therefore gets NO
// page at all — it 404s, and the 404 template prints neither slug nor name.
// Match on the slug OR on its birth-year alias form: the list names
// `aaron-ivory-1989`, but the withdrawn record is the bare `aaron-ivory`.
function isNeverPublishSlug(slug) {
  if (PRIVACY_STRIP_SLUGS.has(slug)) return true;
  for (const p of PRIVACY_STRIP_SLUGS) {
    if (p.startsWith(slug + '-')) return true;   // bare alias -> birth-year slug
  }
  return false;
}

for (const u of unresolved) {
  const d = REMOVED[u.from];
  if (d && d.to === null) {
    if (isNeverPublishSlug(u.from)) {
      // NO page. No name. Stays a dead 404.
      console.log(`   ⛔ /people/${u.from}/ — never-publish (PRIVACY_STRIP_SLUGS): NO page emitted, stays 404`);
      continue;
    }
    declaredGone.push({ from: u.from, display_name: u.display_name, reason: d.reason });
  } else {
    stillUnresolved.push(u);
  }
}
if (stillUnresolved.length) {
  console.error(`\n\u274c ${stillUnresolved.length} live URL(s) could NOT be matched to a successor:`);
  for (const u of stillUnresolved) console.error(`   /people/${u.from}/   (${u.display_name}; ${u.vault_file})`);
  console.error(`\nRefusing to emit a partial redirect set. Every one of the ${vanished.length} live URLs`);
  console.error(`must resolve, or the rest of the set is a false sense of safety.`);
  console.error(`If a page is gone because the PERSON never existed, declare it with "to": null in`);
  console.error(`src/data/removed-redirects.json and a written reason — do not point it at a stranger.\n`);
  process.exit(1);
}

// --- shape of the change, reported honestly ---------------------------------
console.log(`\nComparing ${REF} -> working tree  (${OLD.length} -> ${NEW.length} people)`);
console.log(`  live URLs that vanish : ${vanished.length}`);
console.log(`  new URLs appearing    : ${appeared.length}`);
const byHow = {};
for (const m of matched) byHow[m.matched_by] = (byHow[m.matched_by] || 0) + 1;
console.log(`  matched by            : ${Object.entries(byHow).map(([k, v]) => `${k}=${v}`).join(', ')}`);

const interesting = matched.filter((m) => m.matched_by !== 'display_name');
if (interesting.length) {
  console.log(`\n  (matched by a fallback signal - these are the ones a name-based diff would have dropped)`);
  for (const m of interesting) console.log(`    /people/${m.from}/ -> /people/${m.to}/   [via ${m.matched_by}]`);
}

// --- write pages -------------------------------------------------------------
fs.mkdirSync(path.dirname(LOG_ABS), { recursive: true });
fs.writeFileSync(LOG_ABS, JSON.stringify(matched, null, 2));

if (WRITE_PAGES) {
  let written = 0, skipped = 0;
  for (const r of matched) {
    const dir = path.join(DIST_DIR, r.from);
    const file = path.join(dir, 'index.html');
    // never overwrite a real page with a redirect stub
    if (fs.existsSync(file) && !fs.readFileSync(file, 'utf-8').includes('http-equiv="refresh"')) {
      skipped++;
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    const target = `${ABS_BASE}/people/${r.to}/`;
    // The LABEL is the person's real name, so it must come from the DESTINATION,
    // never from r.display_name. In snapshot mode the old record is synthesised as
    // { slug: s, display_name: s } (see line ~134) because the committed snapshot
    // stores slugs only — so r.display_name IS the old slug, and every stub read
    // "Redirecting to helen-telfer". The destination is always a live record in
    // people.json, so its display_name is authoritative. Fall back to the slug
    // only if the destination somehow has no name.
    const destRec = NEW.find((p) => p.slug === r.to);
    const label = (destRec && destRec.display_name) || r.display_name;
    fs.writeFileSync(file, `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Redirecting to ${label}</title>
  <meta http-equiv="refresh" content="0;url=${target}">
  <link rel="canonical" href="${target}">
  <meta name="robots" content="noindex">
</head>
<body>
  <p>Redirecting to <a href="${target}">${label}</a>...</p>
</body>
</html>
<script>location.replace('${target}');</script>`);
    written++;
  }
  console.log(`\n  wrote ${written} redirect page(s) into dist/people/  (skipped ${skipped} real page(s))`);

  // GONE PAGES for declared removals with no successor. A visitor arriving at a URL
  // for a person who never existed should be told so in words, not handed a silent 404
  // or a redirect to somebody else. noindex, no canonical, no refresh: this page does
  // not move anyone, it explains.
  let goneWritten = 0;
  for (const g of declaredGone) {
    const dir = path.join(DIST_DIR, g.from);
    const file = path.join(dir, 'index.html');
    if (fs.existsSync(file) && !fs.readFileSync(file, 'utf-8').includes('name="robots"')) {
      continue;                                     // never overwrite a real page
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Record withdrawn — ${g.display_name}</title>
  <meta name="robots" content="noindex, nofollow">
</head>
<body>
  <h1>This record has been withdrawn</h1>
  <p>There is no person named <strong>${g.display_name}</strong> in the Telfer family record.</p>
  <p>The page you followed came from a transcription error in the source book, not from a person.
  It has been removed rather than redirected, because there is no one to redirect you to.</p>
  <p><a href="${ABS_BASE}/">Return to Telfer Wiki</a></p>
</body>
</html>`);
    goneWritten++;
  }
  if (goneWritten) console.log(`  wrote ${goneWritten} "record withdrawn" page(s) for declared removals with no successor`);
}

console.log(`\n\u2705 ${matched.length}/${vanished.length - declaredGone.length} live URLs covered`
  + (declaredGone.length ? ` (+${declaredGone.length} declared gone: no successor exists)` : '')
  + `. Log: scripts/redirect-log-git.json\n`);
for (const g of declaredGone) console.log(`   \u2717 /people/${g.from}/ — removed, no successor page: ${g.display_name}`);
