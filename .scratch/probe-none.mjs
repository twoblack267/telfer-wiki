// Step-2 narrow fix probe: loose Sources line opening "None."/"No source" -> 0.
// Measures EVERY profile before/after; any page whose count changes outside the
// five "None." pages is a STOP condition.
import fs from 'node:fs';

const NONE_RE = /^(?:none|no\s+sources?|no\s+source\b)/i;

export function countCitations(bodyText, { narrowNone }) {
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
        if (narrowNone && NONE_RE.test(t)) continue;
        loose++;
      }
    }
    if (!sawBullets) citations += loose;
  }
  return citations;
}

const people = JSON.parse(fs.readFileSync('src/data/people.json', 'utf8'));
const changed = [];
const stale = [];
for (const p of people) {
  const b = countCitations(p.body_markdown, { narrowNone: false });
  const a = countCitations(p.body_markdown, { narrowNone: true });
  if (a !== b) changed.push({ slug: p.slug, before: b, after: a });
  if (b >= 2 && ['unverified', 'single_source'].includes(p.evidence_level || '')) stale.push(p.slug);
}
console.log('TOTAL profiles:', people.length);
console.log('PAGES WHOSE COUNT CHANGES:', changed.length);
for (const c of changed) console.log('  ', c.slug, c.before, '->', c.after);
console.log('STALE (unverified|single_source, >=2):', stale.length);
console.log(JSON.stringify(stale));
