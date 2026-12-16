#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// emit-cloudflare-redirects.mjs — publish the alias → live-page map so a renamed
// person URL answers a REAL HTTP 301 instead of a 200 soft-404.
//
// THE DEFECT
// ----------
// Renamed people slugs are served today as an HTML page carrying
// `<meta http-equiv="refresh">`. The status code is 200. Google scores that a soft
// 404, an RSS/API client parses an HTML stub and calls it content, and a link
// checker reports a live URL when the URL is dead. A permanent move must be a 301.
//
// WHY STATIC HOSTS CANNOT FIX IT
// ------------------------------
// The site is Astro → GitHub Pages, behind Cloudflare. GitHub Pages is a pure
// static host: it cannot set a response status, so it cannot emit 301. Astro's own
// documented SSG answer is the meta refresh — i.e. the defect. dist/_redirects is
// the Netlify / Cloudflare-Pages convention and GitHub Pages does NOT read it.
// Measured 2026-12-04: the file was generated (1,389 rows) and would never have
// been honoured. Generating it was real work aimed at a host that is not in this
// stack. It is kept only as a fallback artefact, not as the fix.
//
// THE FIX THAT WAS MEASURED WORKING
// ---------------------------------
// Cloudflare honours redirects at the edge on the FREE plan, and a rule PUT to the
// http_request_dynamic_redirect ruleset answered a genuine `HTTP/2 301` with a
// `location:` header within ~25s (proven 2026-12-04, then reverted).
//
// BUT the Free plan caps Single Redirect RULES at 100 (measured: the edge ruleset
// accepted a rule, but 1,388 aliases cannot fit). Bulk Redirects is the correct
// transport and is NOT paywalled: measured 2026-12-04, a redirect list accepted an
// atomic PUT of 1,388 items on this Free account and reported num_items=1388.
// Free capacity is ~10,000 URLs per list, so there is no truncation here and no
// plan upgrade to buy. DO NOT "simplify" this back to Single Redirects.
//
// ARCHITECTURE: list holds the data, one rule holds the wiring
// ------------------------------------------------------------
//   1. Bulk Redirect List  "telferwiki-person-aliases"  → one item per alias URL
//   2. Single Redirect Rule (wildcard, zone-level)      → sends matches at that
//                                                          path to the list lookup
// Keeping the data in a list means the 1,388 rows are updated by a single atomic
// PUT and never have to fit inside rule-expression text.
//
// TRAPS, ALL MEASURED THE HARD WAY — DO NOT RE-INTRODUCE
// ------------------------------------------------------
// 1. THE LIST PUT IS ASYNCHRONOUS. `PUT .../items` returns success:True while the
//    read-back still shows the OLD num_items. Measured: immediately after a 1,388-
//    item PUT, GET reported 3 items (the previous contents). Never treat the PUT's
//    success flag as the write landing — poll GET until num_items matches.
// 2. BULK REDIRECT ITEMS NEED FULL ABSOLUTE URLs AND A TRAILING SLASH on the
//    source, and each item's status_code is per-item. A path-only source is rejected.
// 3. THE STATIC 301 RULE IS SEPARATE FROM THE RULESET THIS SCRIPT WRITES. Bulk
//    Redirects are consulted only from a zone rule referencing the list; writing
//    the list alone changes nothing at the edge. Both halves must exist.
// 4. Single Redirect RULES are capped at 100 on Free (measured). Bulk Redirect
//    URLS are ~10,000 (measured). Different quotas — do not conflate them.
// 5. `redirect-log-git.json` carries renames the heuristic log CANNOT derive
//    (the field itself changed, so the old slug is not computable from new data).
//    Reading one log ships an incomplete redirect layer.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

const ORIGIN = 'https://telferwiki.com';
const LIST_NAME = 'telferwikipersonalises';
const DESC_PREFIX = '[301] ';
const RULES_URL = (zone) =>
  `https://api.cloudflare.com/client/v4/zones/${zone}/rulesets/phases/http_request_dynamic_redirect/entrypoint`;
const LISTS_URL = (acct) => `https://api.cloudflare.com/client/v4/accounts/${acct}/rules/lists`;

const ZONE_ID = process.env.CLOUDFLARE_ZONE_ID || '';
const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_PURGE_TOKEN || '';

const DRY = process.argv.includes('--dry-run');

// ── Local-build safety gate ──────────────────────────────────────────────────
// This emitter talks to the network and mutates a live zone. A local `npm run
// build` must never depend on Cloudflare credentials, and must never silently
// publish half a redirect layer because a token happened to be exported. When
// credentials or a build output are absent we SKIP LOUDLY and exit 0 — the CI
// deploy job, which has the secrets, is the only place this actually publishes.
if (!fs.existsSync(DIST) && !DRY) {
  console.log('⏭  emit-cloudflare-redirects: no dist/ — skipping (run after a build)');
  process.exit(0);
}
if (!DRY && (!ZONE_ID || !ACCOUNT_ID || !TOKEN)) {
  console.log('⏭  emit-cloudflare-redirects: no Cloudflare credentials in env — skipping.');
  console.log('   The 301 layer is published by the deploy job, not by a local build.');
  process.exit(0);
}

function die(msg) {
  console.error(`⛔ emit-cloudflare-redirects: ${msg}`);
  process.exit(1);
}

async function cf(method, url, body, attempt = 1) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  // Measured 2026-12-04: a second item PUT within a minute is refused with
  // code 10040 "you have been ratelimited". This is TRANSIENT, not a rejection —
  // treating it as fatal makes a re-run look broken when the zone is fine.
  const limited = (json?.errors || []).some((e) => e.code === 10040);
  if (limited && attempt <= 4) {
    const wait = 5000 * attempt;
    console.log(`   …ratelimited (10040), retrying in ${wait / 1000}s (attempt ${attempt}/4)`);
    await new Promise((r) => setTimeout(r, wait));
    return cf(method, url, body, attempt + 1);
  }
  return { ok: res.ok, status: res.status, json };
}

// ── 1. Collect the alias map from BOTH logs ──────────────────────────────────
const LOGS = ['scripts/redirect-log.json', 'scripts/redirect-log-git.json'];
const aliasMap = new Map();
for (const rel of LOGS) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) die(`missing log ${rel} — cannot build a complete redirect set`);
  let rows;
  try { rows = JSON.parse(fs.readFileSync(p, 'utf-8')); } catch (e) { die(`cannot parse ${rel}: ${e.message}`); }
  if (!Array.isArray(rows)) die(`${rel} is not an array — shape changed, refusing to guess`);
  for (const r of rows) {
    if (!r || typeof r.from !== 'string' || !r.from) continue;
    if (aliasMap.has(r.from)) continue; // first log wins, keeps precedence stable
    aliasMap.set(r.from, r.to);
  }
}

// ── 2. Validate both ends against the built output ───────────────────────────
// A 301 into a 404 is worse than the interstitial: the browser follows it and the
// visitor lands on nothing. Follow alias chains to the final live page.
const htmlCache = new Map();
function readIndex(slug) {
  if (htmlCache.has(slug)) return htmlCache.get(slug);
  const p = path.join(DIST, 'people', slug, 'index.html');
  const body = fs.existsSync(p) ? fs.readFileSync(p, 'utf-8').slice(0, 4000) : null;
  htmlCache.set(slug, body);
  return body;
}
function refreshTarget(slug) {
  const body = readIndex(slug);
  if (!body) return null;
  const m = body.match(/http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"'>\s]+)/i);
  if (!m) return slug;
  return m[1].replace(/^https?:\/\/[^/]+/, '').replace(/^\/people\//, '').replace(/\/$/, '');
}

// ── 1b. DISAMBIGUATION GATE (2026-12-16) ─────────────────────────────────────
// A bare name that can mean MORE THAN ONE person gets a chooser page, and the
// build does not guess which one the reader wanted. Mark's ruling, 2026-09-20.
// The redirect list is consulted at the edge BEFORE static files, so an alias
// here silently shadows the chooser page and sends the reader to one arbitrary
// namesake. That bug was fixed in generate-redirects.mjs (c66cc4f) for the
// build-time emitter, but this file replays redirect-log-git.json with no such
// check — leaving five real ambiguities (isabella-telfer, john-lawrie,
// murray-telfer, william-baker, inez-dillon) 301ing over their chooser pages.
// Gate on the built artefact, not on a name heuristic: if dist holds a chooser
// page at that slug, the URL belongs to the chooser, not to the alias map.
function isChooserPage(slug) {
  const p = path.join(DIST, 'people', slug, 'index.html');
  if (!fs.existsSync(p)) return false;
  const head = fs.readFileSync(p, 'utf-8').slice(0, 4000);
  return /— which one\?|<title>[^<]*which one\?/i.test(head);
}

const items = [];
const dropped = [];
const shadowedChooser = [];
for (const [from, to] of aliasMap) {
  if (isChooserPage(from)) {
    // Chooser page wins. Withholding the redirect is the fix; ordering would
    // not help because edge redirects outrank static files.
    shadowedChooser.push(`${from} -> ${to} (chooser page owns /people/${from}/)`);
    console.log(`   ⚠️  chooser page owns /people/${from}/ — withholding redirect to ${to}`);
    continue;
  }
  let dest = to;
  for (let hop = 0; hop < 5 && dest; hop++) {
    const nxt = refreshTarget(dest);
    if (nxt === null || nxt === dest) break;
    dest = nxt;
  }
  if (!dest || refreshTarget(dest) !== dest) {
    dropped.push(`${from} -> ${to} (destination is not a live page)`);
    continue;
  }
  items.push({
    redirect: {
      source_url: `${ORIGIN}/people/${from.replace(/^\/+|\/+$/g, '')}/`,
      target_url: `${ORIGIN}/people/${dest.replace(/^\/+|\/+$/g, '')}/`,
      status_code: 301,
      preserve_query_string: true,
      include_subdomains: false,
      subpath_matching: false,
      preserve_path_suffix: false,
    },
    comment: `person slug rename: ${from} -> ${dest}`,
  });
}

if (!items.length) die('no valid redirect pairs — refusing to publish an empty list');
items.sort((a, b) => a.redirect.source_url.localeCompare(b.redirect.source_url));

console.log(`alias pairs:   ${items.length}`);
if (shadowedChooser.length) {
  console.log(`chooser-owned: ${shadowedChooser.length} (ambiguous bare name — chooser page wins)`);
  for (const d of shadowedChooser) console.log(`   ${d}`);
}
if (dropped.length) {
  console.log(`dropped:       ${dropped.length} (destination not a live page)`);
  for (const d of dropped.slice(0, 10)) console.log(`   ${d}`);
}
if (DRY) { console.log('--dry-run: nothing sent to Cloudflare'); process.exit(0); }
if (!ZONE_ID || !ACCOUNT_ID) die('CLOUDFLARE_ZONE_ID / CLOUDFLARE_ACCOUNT_ID not set');
if (!TOKEN) die('no Cloudflare token (CLOUDFLARE_API_TOKEN or CLOUDFLARE_PURGE_TOKEN)');

// ── 3. Find or create the redirect list ──────────────────────────────────────
let listId = null;
{
  const { ok, json } = await cf('GET', LISTS_URL(ACCOUNT_ID));
  if (!ok || !json.success) die(`cannot list redirect lists: ${JSON.stringify(json.errors)}`);
  const found = (json.result || []).find((l) => l.name === LIST_NAME);
  if (found) listId = found.id;
}
if (!listId) {
  const { ok, json } = await cf('POST', LISTS_URL(ACCOUNT_ID), {
    name: LIST_NAME,
    kind: 'redirect',
    description: 'Person-slug renames on telferwiki.com → real HTTP 301. Generated; do not hand-edit.',
  });
  if (!ok || !json.success) die(`cannot create list: ${JSON.stringify(json.errors)}`);
  listId = json.result.id;
  console.log(`created list ${LIST_NAME}`);
} else {
  console.log(`using list ${LIST_NAME}`);
}

// ── 4. PUT the items, then POLL until they actually land (trap 1) ────────────
const itemsUrl = `${LISTS_URL(ACCOUNT_ID)}/${listId}/items`;
{
  const { ok, json } = await cf('PUT', itemsUrl, items);
  if (!ok || !json.success) die(`item PUT rejected: ${JSON.stringify(json.errors)}`);
}
let landed = -1;
for (let i = 0; i < 12; i++) {
  const { json } = await cf('GET', LISTS_URL(ACCOUNT_ID));
  const row = (json.result || []).find((l) => l.id === listId);
  landed = row?.num_items ?? -1;
  if (landed === items.length) break;
  await new Promise((r) => setTimeout(r, 2000));
}
if (landed !== items.length) {
  die(`list read-back is ${landed}, expected ${items.length} — PUT acknowledged but did NOT land`);
}
console.log(`✅ list holds ${landed} item(s) — verified by read-back, not by the PUT's return value`);

// ── 5. Wire the account rule that consults the list (trap 3) ─────────────────
// Bulk Redirect lists are inert without a rule; num_referencing_filters stays 0
// until one exists. Measured the hard way (2026-12-04):
//   • the rule goes on the ACCOUNT-level http_request_redirect entrypoint, not a
//     zone ruleset — the zone phase rejects from_list with code 20080
//     "from_list field is not available for this phase"
//   • kind must be "root"
//   • the expression needs a DOLLAR PREFIX: `in $listname`, a bare quoted name is
//     a filter parse error (code 20127) — it expects a list reference, not a string
const redirectRule = {
  ref: 'enable_telferwiki_person_aliases',
  action: 'redirect',
  action_parameters: {
    from_list: { name: LIST_NAME, key: 'http.request.full_uri' },
  },
  expression: `http.request.full_uri in $${LIST_NAME}`,
  description: `${DESC_PREFIX}person slug renames -> bulk list ${LIST_NAME}`,
  enabled: true,
};
{
  const entrypoint = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/rulesets/phases/http_request_redirect/entrypoint`;
  let keep = [];
  const cur = await cf('GET', entrypoint);
  if (cur.ok || cur.json?.errors?.some((e) => e.code === 10003)) {
    // 10003 = entrypoint not created yet, which is normal on a fresh account.
    keep = (cur.json?.result?.rules || []).filter((r) => !String(r.description || '').startsWith(DESC_PREFIX));
  } else {
    die(`cannot read bulk-redirect ruleset: HTTP ${cur.status} ${JSON.stringify(cur.json?.errors)}`);
  }
  const put = await cf('PUT', entrypoint, { rules: [...keep, redirectRule] });
  if (!put.ok || !put.json.success) die(`bulk-redirect rule PUT failed: ${JSON.stringify(put.json.errors)}`);
  const live = put.json.result?.rules?.length ?? 0;
  console.log(`✅ bulk-redirect rule wired — entrypoint holds ${live} rule(s) (${keep.length} preserved)`);
}
console.log(`   edge propagation ~25s. Verify: curl -sI ${ORIGIN}/people/<alias-slug>/`);
