// FAITHFUL copy of [slug].astro provenance counter (lines 416-466), plus the narrow rule.
import fs from 'node:fs';
const NONE_RE = /^(?:none|no\s+sources?|no\s+source\b)/i;

function count(bodyText, narrow) {
  let citations = 0;
  const countable = String(bodyText || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, ' ')
    .replace(/\/images\/[^\s)"']+/g, ' ');
  const lines = countable.split('\n');
  const headIdx = lines.findIndex((l) => /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()));
  if (headIdx === -1) return 0;
  let sawBullets = false;
  let loose = 0;
  for (let i = headIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{1,4}\s/.test(line.trim())) break;
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^[-*+]\s/.test(trimmed)) {
      sawBullets = true;
      const isSelfRef = /\bvault profile\b|^\s*[-*+]\s*[^:]*:\s*\[\[/i.test(trimmed);
      const isNegative = /\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?/i.test(trimmed);
      if (!isSelfRef && !isNegative) citations++;
      continue;
    }
    if (sawBullets) continue;
    const t = trimmed.replace(/^[>–—•]+/, '').trim();
    if (t.length > 3) {
      if (narrow && NONE_RE.test(t)) continue;   // THE NARROW RULE
      loose++;
    }
  }
  if (!sawBullets) citations += loose;
  return citations;
}

const raw = JSON.parse(fs.readFileSync('src/data/people.json', 'utf8'));
const list = Array.isArray(raw) ? raw : Object.values(raw);
const changed = [];
for (const p of list) {
  const b = count(p.body_markdown, false);
  const a = count(p.body_markdown, true);
  if (b !== a) changed.push([p.slug, b, a]);
}
console.log('profiles:', list.length);
console.log('changed:', changed.length);
for (const [s, b, a] of changed) console.log(`  ${s}  ${b} -> ${a}`);
for (const s of ['charles-farrow-1836','agnes-telfer-1848','isabella-telfer-1880','john-telfer-1848']) {
  const p = list.find(x => x.slug === s);
  if (!p) { console.log(`MISSING ${s}`); continue; }
  const b = count(p.body_markdown, false), a = count(p.body_markdown, true);
  console.log(`GUARD ${s}: ${b} -> ${a} ${b===a?'UNCHANGED OK':'CHANGED <<<'}`);
}
// also: total citations across all profiles
let tb=0, ta=0; for (const p of list) { tb += count(p.body_markdown,false); ta += count(p.body_markdown,true); }
console.log('TOTAL citations all profiles:', tb, '->', ta);
