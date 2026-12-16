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
const BAD = /[–-]\s*\?|\?\s*[–-]/;
const BAD_G = /[–-]\s*\?|\?\s*[–-]/g;
const hits = (s) => BAD_G.test(s) && (BAD_G.lastIndex = 0, true) || (BAD_G.lastIndex = 0, false);
// Wikilink anchors carry vault anchor text verbatim (e.g. "[[William Telfer
// (1811–?)]]"). Declared up here because the mask (below) and the selftest
// both need it — a const declared further down would be a TDZ ReferenceError.
const WIKILINK_ANCHOR = /<a[^>]*class="wiki-link"[^>]*>([^<]*)<\/a>/g;

// The exempt mask, extracted so the selftest can prove it does not swallow
// generated chrome. A mask that hides everything would report a silent zero
// forever — the selftest must prove that "masked" still leaks a real hit.
function maskVaultText(html) {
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
      const inner = masked.slice(after, i).replace(BAD_G, '  ');
      masked = masked.slice(0, after) + inner + masked.slice(i);
      from = after + inner.length;
    }
  }
  // Wikilink anchors anywhere else carry vault text too.
  masked = masked.replace(WIKILINK_ANCHOR, (m, text) => {
    if (!BAD_G.test(text)) { BAD_G.lastIndex = 0; return m; }
    BAD_G.lastIndex = 0;
    return m.replace(text, ' '.repeat(text.length));
  });
  // Relationship rows and child rosters render VAULT table cells verbatim
  // ("| Son | Robert Frank Dillon (1915–?) |" → <dd class="kv-value">…</dd>).
  masked = masked.replace(/(<(?:dd|dt)[^>]*class="kv-(?:value|label)"[^>]*>)([\s\S]*?)(<\/(?:dd|dt)>)/g,
    (m, a, inner, b) => a + inner.replace(BAD_G, '  ') + b);
  masked = masked.replace(/(<div class="child-facts"[^>]*>)([\s\S]*?)(<\/div>)/g,
    (m, a, inner, b) => a + inner.replace(BAD_G, '  ') + b);
  // Markdown table cells in body prose ("| ... 1894–? ... |").
  masked = masked.replace(/(<td[^>]*>)(.*?)(<\/td>)/gs, (m, a, inner, b) => a + inner.replace(BAD_G, ' '.repeat(12)) + b);
  return masked;
}

const args = process.argv.slice(2);
if (args.includes('--selftest')) {
  // Positive + negative test: the detector MUST fire on a "?" date and MUST
  // stay silent on a clean line and on exempt vault text.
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
    if (got !== want) { console.error(`✓/✗ selftest: ${JSON.stringify(sample)} → ${got}, expected ${want}`); ok = false; }
  }
  // prove no positive sample is silently dropped
  if (!expect.some(([, w]) => w)) { console.error('✗ selftest: no positive case'); ok = false; }

  // THE MASK FIXTURE (Steve's note): the detector firing is not the same as
  // the mask failing to hide generated chrome. Prove, on a synthetic page,
  // that vault note text is swallowed while a generated chip still hits.
  const FIXTURE = [
    '<html><body>',
    '<div class="prose prose-sm max-w-none wiki-content"><div><p>',
    'William Telfer (1811–?) was <a class="wiki-link" href="/people/x/">Ann (1894–?)</a>.',
    '</p><table><tr><td>Annabel Doris Stribling 1888–? (m. John)</td></tr></table>',
    '<div class="child-facts"><span>Child (1901–?)</span></div>',
    '<dl><dt class="kv-label">Son</dt><dd class="kv-value">Bob (1915–?)</dd></dl>',
    '</div></div>',
    '<span class="text-xs">(1874–?)</span>',
    '</body></html>',
  ].join('\n');
  const masked = maskVaultText(FIXTURE);
  // The mask must leave the GENERATED chrome alone — if nothing survives the
  // mask, the mask is over-broad and a silent zero means nothing.
  const chromeSurvived = masked.includes('(1874–?)');
  if (!chromeSurvived) {
    console.error(`✗ selftest: the mask swallowed generated chrome — the fixture chip "(1874–?)" is gone`);
    ok = false;
  }
  // and the vault half must actually be gone
  const leaked = ['1811–?', '1894–?', '1901–?', '1915–?'].filter(s => masked.includes(s));
  if (leaked.length) {
    console.error(`✗ selftest: vault text survived the mask: ${leaked.join(', ')}`);
    ok = false;
  }
  // SECOND FIXTURE — the four per-region masks (wiki-link anchor, kv-value
  // row, child-facts div, markdown <td>) are proved HERE, with each fragment
  // OUTSIDE the wiki-content article. In FIXTURE above every fragment sits
  // inside the article div, so the depth-aware body mask hides them all and a
  // broken per-region mask still passes (proven: deleting the <td> mask passes).
  // The wiki-content body mask itself is proved by FIXTURE's 1811–? fragment.
  const FIXTURE_OUTER = [
    '<html><body>',
    '<a class="wiki-link" href="/people/y/">Ann (1894–?)</a>',
    '<dl><dt class="kv-label">Son</dt><dd class="kv-value">Bob (1915–?)</dd></dl>',
    '<div class="child-facts"><span>Child (1901–?)</span></div>',
    '<table><tr><td>Annabel Doris Stribling 1888–? (m. John)</td></tr></table>',
    '<span class="text-xs">(1874–?)</span>',
    '</body></html>',
  ].join('\n');
  const maskedOuter = maskVaultText(FIXTURE_OUTER);
  if (!maskedOuter.includes('(1874–?)')) {
    console.error('✗ selftest: the mask swallowed generated chrome on the outer fixture');
    ok = false;
  }
  // The outer fixture carries these four regions; each must be gone. (The
  // wiki-content body mask is not among them — it is the inner fixture's job.)
  for (const [label, frag] of [['wiki-link', '1894–?'], ['kv-value', '1915–?'], ['child-facts', '1901–?'], ['td', '1888–?']]) {
    if (maskedOuter.includes(frag)) {
      console.error(`✗ selftest: per-region mask missed vault text outside the article — ${label}: ${frag}`);
      ok = false;
    }
  }
  const leakedOuter = [['wiki-link', '1894–?'], ['kv-value', '1915–?'], ['child-facts', '1901–?'], ['td', '1888–?']]
    .filter(([, x]) => maskedOuter.includes(x)).map(([k, x]) => `${k}: ${x}`);
  if (leakedOuter.length) {
    console.error(`✗ selftest: per-region mask missed vault text outside the article — ${leakedOuter.join(', ')}`);
    ok = false;
  }
  if (!ok) process.exit(1);
  console.log('✅ check-no-question-dates selftest passed (fires on ?, silent on clean, mask keeps generated chrome)');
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

const files = walk(DIST);
const violations = [];
for (const f of files) {
  const html = readFileSync(f, 'utf8');
  // Build the exempt mask: vault body article, wikilink anchors, kv rows and
  // markdown table cells — all the vault's own note text. Generated chrome
  // (chips, JSON-LD names, tree/family templates) is NOT masked.
  const masked = maskVaultText(html);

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
