// Exact extraction of the provenance counter from [slug].astro, for before/after measurement.
import fs from 'node:fs';

export function countCitations(bodyText, { guardLoose }) {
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
        if (guardLoose) {
          const isNegative = /\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(trimmed);
          if (isNegative) continue;
        }
        loose++;
      }
    }
    if (!sawBullets) citations += loose;
  }
  return citations;
}

const people = JSON.parse(fs.readFileSync('src/data/people.json', 'utf8'));
const bySlug = new Map(people.map((p) => [p.slug, p]));
const slugList = JSON.parse(fs.readFileSync('.scratch/contradiction-slugs.json', 'utf8'));
const out = [];
for (const slug of slugList) {
  const p = bySlug.get(slug);
  const before = countCitations(p.body_markdown, { guardLoose: false });
  const after = countCitations(p.body_markdown, { guardLoose: true });
  out.push({ slug, before, after });
}
console.log(JSON.stringify(out, null, 0));
console.log('TOTAL before', out.reduce((a, b) => a + b.before, 0), 'after', out.reduce((a, b) => a + b.after, 0));
