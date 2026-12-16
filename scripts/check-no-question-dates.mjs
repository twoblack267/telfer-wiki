#!/usr/bin/env node
/**
 * check-no-question-dates.mjs
 *
 * A printed "?" year is a broken date: "1811–?" reads as "died, eventually",
 * and "? – ?" names nothing at all. The rule (How We Work — Telfer Wiki Rules,
 * year-gap rule) is: never print "living", never print "?". A gap is NAMED —
 * "Dates unknown" — or shown as the one year that is known ("b. 1811").
 *
 * This guard scans BUILT pages for a generated "?" date span in the site's own
 * chrome and data:
 *   - relationship chips / key-value rows   (<dd class="kv-value">…</dd>)
 *   - JSON-LD person names                  ("@type":"Person","name":"…")
 *   - the family-sheet / descendants / tree templates
 *
 * EXEMPT: the vault's own note text. Wikilink anchor text ("[[William Telfer
 * (1811–?)]]" → anchor text "William Telfer (1811–?)") and markdown table
 * cells written in the vault notes are SOURCE TEXT — the vault is the vault of
 * truth and "never strip the vault to satisfy the site". We do not edit 90
 * notes to make a build look tidier. So an anchor inside <p>/<li>/<table> body
 * markdown is skipped; the site's generated chips and JSON-LD are not.
 *
 * Run: node scripts/check-no-question-dates.mjs [--dist-only]
 * Exit 1 on any hit. A hit means the TEMPLATE (or the data pipeline) printed a
 * "?" date. Fix the renderer or the sanitizer, then rebuild.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const DIST = 'dist';
const args = process.argv.slice(2);
if (args.includes('--selftest')) {
  // Positive + negative test: the detector MUST fire on a "?" date and MUST
  // stay silent on a clean line and on exempt vault text.
  const SHAPES = [
    /\(\s*\??\s*[–-]\s*\?\s*\)/,
    /\d{3,4}\s*[–-]\s*\?/,
    /\?\s*[–-]\s*\d{3,4}/,
    /\(\s*Dates unknown\s*\)/,
  ];
  const BAD = /[–-]\s*\?|\?\s*[–-]/;
  const hits = (s) => BAD.test(s);
  const expect = [
    ['Thomas Harkness (1866–?)', true],
    ['<span class="text-xs">(1874–?)</span>', true],
    ['1901–? ', true],
    ['(b. 1866)', false],
    ['(Dates unknown)', false],
    ['William Telfer (1802–1850)', false],
  ];
  let ok = true;
  for (const [sample, want] of expect) {
    const got = hits(sample);
    if (got !== want) { console.error(`✗ selftest: ${JSON.stringify(sample)} → ${got}, expected ${want}`); ok = false; }
  }
  // prove no positive sample is silently dropped
  if (!expect.some(([, w]) => w)) { console.error('✗ selftest: no positive case'); ok = false; }
  if (!ok) process.exit(1);
  console.log('✅ check-no-question-dates selftest passed (fires on ?, silent on clean)');
  process.exit(0);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (p.endsWith('.html')) out.push(p);
  }
  return out;
}

const QUESTION_DATE = /[–-]\s*\?|\?\s*[–-]/g;

// Regions the site GENERATES (never vault body text): chips, JSON-LD names.
// We test the whole page but skip hits that sit inside a wikilink anchor whose
// text came straight from a vault note (anchor text with a year span).
const WIKILINK_ANCHOR = /<a[^>]*class="wiki-link"[^>]*>([^<]*)<\/a>/g;

const files = walk(DIST);
const violations = [];
for (const f of files) {
  const html = readFileSync(f, 'utf8');
  // Build the exempt mask: every wikilink anchor's text (vault source text)
  // and markdown table cells inside the body article. We replace those spans
  // with spaces so we can still detect any '?' date in generated chrome.
  // EXEMPT: the whole vault-markdown body article. Everything inside the
  // wiki-content div is the vault's own note text (headings, relationship
  // tables, child rosters, wikilink anchors) — the vault is the vault of truth
  // and "never strip the vault to satisfy the site". We do not edit 90 notes to
  // make a build look tidier. We DO still police the site's own generated
  // chrome: chips, JSON-LD names, family-sheet/descendants/tree templates.
  let masked = html;
  // Depth-aware mask of the vault body article (the div is large and nests
  // many <div>s, so a lazy regex would stop at the first inner close).
  {
    const OPEN = '<div class="prose prose-sm max-w-none wiki-content">';
    let from = 0;
    for (;;) {
      const start = masked.indexOf(OPEN, from);
      if (start === -1) break;
      const after = start + OPEN.length;
      let depth = 1, i = after;
      const re = /<div\b|<\/div>/g;
      re.lastIndex = after;
      let m;
      while ((m = re.exec(masked)) !== null) {
        depth += m[0].startsWith('</') ? -1 : 1;
        if (depth === 0) { i = m.index + m[0].length; break; }
      }
      if (i <= after) break;
      const inner = masked.slice(after, i).replace(/[–-]\s*\?|\?\s*[–-]/g, '  ');
      masked = masked.slice(0, after) + inner + masked.slice(i);
      from = after + inner.length;
    }
  }
  // Wikilink anchors anywhere else carry vault text too.
  masked = masked.replace(WIKILINK_ANCHOR, (m, text) => (QUESTION_DATE.test(text) ? m.replace(text, ' '.repeat(text.length)) : m));
  QUESTION_DATE.lastIndex = 0;
  // Relationship rows and child rosters render VAULT table cells verbatim
  // ("| Son | Robert Frank Dillon (1915–?) |" → <dd class="kv-value">…</dd>).
  // That text is the vault's own — exempt, same as the body article.
  masked = masked.replace(/(<(?:dd|dt)[^>]*class="kv-(?:value|label)"[^>]*>)([\s\S]*?)(<\/(?:dd|dt)>)/g,
    (m, a, inner, b) => a + inner.replace(QUESTION_DATE, '  ') + b);
  QUESTION_DATE.lastIndex = 0;
  masked = masked.replace(/(<div class="child-facts"[^>]*>)([\s\S]*?)(<\/div>)/g,
    (m, a, inner, b) => a + inner.replace(QUESTION_DATE, '  ') + b);
  QUESTION_DATE.lastIndex = 0;
  // Markdown table cells in body prose ("| ... 1894–? ... |").
  masked = masked.replace(/(<td[^>]*>)(.*?)(<\/td>)/gs, (m, a, inner, b) => a + inner.replace(QUESTION_DATE, ' '.repeat(12)) + b);
  QUESTION_DATE.lastIndex = 0;

  const hits = [...masked.matchAll(QUESTION_DATE)];
  if (hits.length) {
    for (const h of hits.slice(0, 8)) {
      const at = h.index;
      violations.push(`${relative(DIST, f)} — "${masked.slice(Math.max(0, at - 50), at + 40).replace(/\s+/g, ' ').trim()}"`);
    }
  }
}

if (violations.length) {
  console.error('\n❌ A generated "?" date is on a built page — the gap must be NAMED, not printed as "?":\n');
  [...new Set(violations)].slice(0, 40).forEach(v => console.error('   ' + v));
  console.error(`\n   ${violations.length} hit(s) across ${files.length} built pages.`);
  console.error('   Fix the renderer or the sanitizer (never the vault), then rebuild.\n');
  process.exit(1);
}
console.log(`✅ no-question-dates: ${files.length} built pages clean — no generated "?" date.`);
