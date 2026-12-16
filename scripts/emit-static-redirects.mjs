#!/usr/bin/env node
/**
 * emit-static-redirects.mjs — real HTTP 301s for every known old slug (card itcrew-20261204-1)
 *
 * THE DEFECT
 *   A renamed person slug (e.g. /people/elspeth-young/) was served as a static HTML
 *   alias page carrying <meta http-equiv="refresh"> + canonical + noindex. That is a
 *   200 for a permanent move: a soft-404. It burns an extra download and a client-side
 *   hop for users, weakens link-equity consolidation versus a true 301, and confuses
 *   crawlers and agents that will not execute meta-refresh.
 *
 * THE FIX
 *   The site is served by GitHub Pages behind Cloudflare. GitHub Pages DOES honour a
 *   committed `_redirects` file for 301s (proxied through Cloudflare, so the Location
 *   header reaches the client intact). This script writes dist/_redirects from the
 *   SAME source the alias pages come from — the redirect log emitted by
 *   generate-redirects.mjs — so the two layers can never drift apart.
 *
 *   The HTML alias page STAYS as the fallback: if the host ever stops honouring
 *   _redirects, a noindex+canonical interstitial is a degraded 200, not a 404.
 *
 * WHY IT IS A SEPARATE SCRIPT
 *   It runs AFTER generate-redirects.mjs (that is what produces the log it reads), and
 *   it must not touch the alias writer — one job per script, so a failure names itself.
 *
 * USAGE   node scripts/emit-static-redirects.mjs          (wired into postbuild)
 * EXITS   0 always, unless the log it depends on is unreadable in a way that would
 *         silently ship a redirect-less deploy. Fails loudly rather than quietly.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const ABS_BASE = 'https://telferwiki.com';

// TWO LOGS, ONE SOURCE OF TRUTH. There are two alias writers on this site and each
// keeps its own log:
//   scripts/redirect-log.json      — the heuristic (current-fields) generator
//   scripts/redirect-log-git.json  — the git-diff generator, which catches the class of
//                                    rename the heuristic CANNOT see (a field itself
//                                    changed, so the old slug is not derivable from the
//                                    new data; it is only knowable from git history)
// Reading both is the whole point: the 16 aliases the heuristic log does not know about
// are exactly the git-side ones, and they are live URLs. One log is an incomplete watch.
const LOG_CANDIDATES = [
  path.join(ROOT, 'scripts', 'redirect-log.json'),
  path.join(ROOT, 'scripts', 'redirect-log-git.json'),
];

// Build the _redirects body. GitHub Pages syntax: "<from> <to> <status>".
// Every entry is validated against disk so a stale log can never emit a 301 to a
// page that no longer exists (a 301 to a 404 is worse than the interstitial).
//
// Load and merge both logs. A log that is missing is a hard failure — an unread log
// means an ungenerated layer, and silently emitting 1,300 of 1,384 aliases is the
// exact "looks healthy, quietly incomplete" failure this script exists to prevent.
const redirects = [];
const seenFromLog = new Set();
for (const logPath of LOG_CANDIDATES) {
  if (!fs.existsSync(logPath)) {
    console.error(`⛔ emit-static-redirects: missing log ${path.relative(ROOT, logPath)}`);
    console.error('   An unread log means an unemitted 301 layer. Refusing to guess.');
    process.exit(1);
  }
  let rows;
  try {
    rows = JSON.parse(fs.readFileSync(logPath, 'utf-8'));
  } catch (e) {
    console.error(`⛔ emit-static-redirects: could not parse ${logPath}: ${e.message}`);
    process.exit(1);
  }
  if (!Array.isArray(rows)) {
    console.error(`⛔ emit-static-redirects: ${logPath} is not an array — shape changed, refusing to guess.`);
    process.exit(1);
  }
  for (const r of rows) {
    if (!r || typeof r.from !== 'string' || !r.from) continue;
    // First log wins on a duplicate `from`: the heuristic log is the older authority
    // and the git log is the supplement, so precedence stays stable between runs.
    if (seenFromLog.has(r.from)) continue;
    seenFromLog.add(r.from);
    redirects.push(r);
  }
}
// ALIAS-TO-ALIAS HOPS ARE COLLAPSED. The log chains (A -> B -> C) when a slug was
// renamed more than once. Emitting A -> B would cost two round-trips, and if B is an
// alias page whose only job is meta-refresh, a crawler that lands on it sees a 200.
// So each row is followed to its FINAL live destination first, and rows whose
// destination is a live page are dropped (they were never aliases).
const htmlCache = new Map();
function refreshTarget(slugPath) {
  // returns the absolute-ish path this page meta-refreshes to, or null if it is a live page
  if (htmlCache.has(slugPath)) return htmlCache.get(slugPath);
  const file = path.join(DIST, slugPath.replace(/^\/+|\/+$/g, ''), 'index.html');
  let out = null;
  try {
    const html = fs.readFileSync(file, 'utf-8');
    const m = html.match(/<meta[^>]+http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"'>\s]+)/i);
    if (m) out = m[1].replace(/^https?:\/\/[^/]+/, '');
  } catch (_) { /* missing file = treat as live/missing, caller validates */ }
  htmlCache.set(slugPath, out);
  return out;
}

const lines = [
  '# Generated by scripts/emit-static-redirects.mjs — DO NOT HAND-EDIT.',
  '# Source: the redirect log emitted by scripts/generate-redirects.mjs.',
  '# Every target is verified to exist in dist/ before it is written here.',
  '# Chains are collapsed: one hop, straight to the final live slug.',
  '',
];

let emitted = 0;
const dropped = [];
const seenFrom = new Set();
const chooserOwned = [];

// DISAMBIGUATION GATE (2026-12-16). Same hole as emit-cloudflare-redirects.mjs:
// this emitter replays the alias logs with no ambiguity check, so a bare name
// that owns a chooser page in dist still gets a 301 rule, and _redirects
// outranks static files on the host. Mark's ruling (2026-09-20): an ambiguous
// bare name belongs to the chooser page — the build does not guess.
function isChooserPage(slug) {
  const f = path.join(DIST, 'people', slug, 'index.html');
  if (!fs.existsSync(f)) return false;
  const head = fs.readFileSync(f, 'utf-8').slice(0, 4000);
  return /— which one\?|<title>[^<]*which one\?/i.test(head);
}

for (const r of redirects) {
  if (!r || typeof r.from !== 'string' || typeof r.to !== 'string') continue;
  const from = r.from.replace(/^\/+|\/+$/g, '');
  if (!from || seenFrom.has(from)) continue;

  const isPeople = r.is_people !== false;
  const fromPath = isPeople ? `/people/${from}/` : `/${from}/`;

  if (isPeople && isChooserPage(from)) {
    chooserOwned.push(`${from} (chooser page owns ${fromPath})`);
    continue;
  }

  // Follow the chain. Max 6 hops — a longer chain is a broken alias loop, not a rename.
  let hops = 0;
  let destPath = isPeople ? `/people/${r.to.replace(/^\/+|\/+$/g, '')}/` : `/${r.to.replace(/^\/+|\/+$/g, '')}/`;
  while (hops < 6) {
    const next = refreshTarget(destPath);
    if (!next) break; // destination is a live page
    destPath = next.endsWith('/') ? next : `${next}/`;
    hops++;
  }
  if (hops >= 6) {
    dropped.push(`${from} (chain too long / loop)`);
    continue;
  }

  const destFile = path.join(DIST, destPath.replace(/^\/+|\/+$/g, ''), 'index.html');
  if (!fs.existsSync(destFile)) {
    dropped.push(`${from} -> ${destPath} (destination not built)`);
    continue;
  }
  if (destPath === fromPath) {
    dropped.push(`${from} (self-redirect)`);
    continue;
  }

  lines.push(`${fromPath}  ${destPath}  301`);
  seenFrom.add(from);
  emitted++;
}

// Top-level /families/ shim, mirroring the explicit writeRedirect call in
// generate-redirects.mjs. Emitted here only if the destination page exists.
if (fs.existsSync(path.join(DIST, 'people', 'families', 'index.html')) && !seenFrom.has('families')) {
  lines.push('/families/  /people/families/  301');
  emitted++;
}

lines.push('');

fs.writeFileSync(path.join(DIST, '_redirects'), lines.join('\n'));

for (const d of chooserOwned) console.log(`  ⚠️  chooser page owns ${d} — no rule emitted`);
for (const d of dropped) console.log(`  ⛔ DROP ${d}`);
console.log(`\n🔀 ${emitted} real 301(s) written to dist/_redirects (${dropped.length} dropped, ${chooserOwned.length} chooser-owned)`);
if (emitted === 0) {
  console.log('   ⚠️  zero 301s emitted — every alias is still a 200 interstitial.');
}
