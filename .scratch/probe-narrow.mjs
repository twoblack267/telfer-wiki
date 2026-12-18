// Narrow fix probe: a Sources paragraph opening "None."/"No source" counts as zero.
// Prove: only the five "None." pages change; the three must-not-clip pages are unchanged.
import fs from 'node:fs';
import { countCitations } from './provenance-probe.mjs';

const NONE_RE = /^(?:none|no\s+sources?|no\s+source\b)/i;

export function countNarrow(bodyText) {
  // Re-implement: same as default branch, but a loose line matching NONE_RE does not count.
  // We do it by delegating to countCitations and correcting only the loose branch.
  return countCitationsWith(bodyText, { noneAware: true });
}

function countCitationsWith(bodyText, { noneAware }) {
  let citations = 0;
  const countable = String(bodyText || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, ' ')
    .replace(/\/images\/[^\s)"']+/g, ' ');
  const lines = countable.split('\n');
  const headIdx = lines.findIndex((l) => /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()));
  if (headIdx !== -1) {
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
        const isNegative = /\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(trimmed);
        if (!isSelfRef && !isNegative) citations++;
        continue;
      }
      if (sawBullets) continue;
      const t = trimmed.replace(/^[>–—•]+/, '').trim();
      if (t.length > 3) {
        if (noneAware && NONE_RE.test(t)) continue;
        loose++;
      }
    }
    if (!sawBullets) citations += loose;
  }
  return citations;
}

const people = JSON.parse(fs.readFileSync('src/data/people.json', 'utf8'));
const list = Array.isArray(people) ? people : Object.values(people);
const changed = [];
const NONE = new Set(['gwenyth-telfer','ivan-hooper','edward-light','timothy-hooper','mark-telfer-living']);
for (const p of list) {
  const before = countCitations(p.body_markdown, { guardLoose: false });
  const after = countCitationsWith(p.body_markdown, { noneAware: true });
  if (before !== after) changed.push({ slug: p.slug, before, after });
}
console.log('TOTAL profiles:', list.length);
console.log('CHANGED:', changed.length);
for (const c of changed) console.log(`  ${c.slug}  ${c.before} -> ${c.after}${NONE.has(c.slug)?'':'   <<< UNEXPECTED'}`);
for (const s of ['charles-farrow-1836','agnes-telfer-1848','isabella-telfer-1880']) {
  const p = list.find(x => x.slug === s);
  const before = countCitations(p.body_markdown, { guardLoose: false });
  const after = countCitationsWith(p.body_markdown, { noneAware: true });
  console.log(`GUARD ${s}: ${before} -> ${after} ${before===after?'OK':'CLIPPED <<<'}`);
}
