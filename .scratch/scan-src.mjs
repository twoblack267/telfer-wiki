import fs from 'fs';
import { countCitations } from './table-counter.mjs';
const ppl = JSON.parse(fs.readFileSync('src/data/people.json','utf8'));
const arr = Array.isArray(ppl) ? ppl : (ppl.people || Object.values(ppl));
function countOld(body) {
  const lines = body.split("\n");
  const headIdx = lines.findIndex((l) => /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()));
  if (headIdx === -1) return 0;
  const first = lines.slice(headIdx + 1).find((l) => l.trim().length > 0) ?? "";
  if (/^(?:none|no\s+source)\b/i.test(first.trim())) return 0;
  let c = 0, saw = false, loose = 0;
  for (let i = headIdx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^#{1,4}\s/.test(l.trim())) break;
    const t = l.trim();
    if (!t) continue;
    if (/^[-*+]\s/.test(t)) { saw = true;
      const isSelfRef = /\bvault profile\b|^[-*+]\s*[^:]*:\s*\[\[/i.test(t);
      const isNeg = /\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(t);
      if (!isSelfRef && !isNeg) c++; continue; }
    if (saw) continue;
    const x = t.replace(/^[>–—•]+/, "").trim();
    if (x.length > 3) loose++;
  }
  if (!saw) c += loose;
  return c;
}
let n=0, changed=[], withTableInsideBullets=0;
for (const p of arr) {
  const b = p.body_markdown ?? p.body ?? "";
  if (!b.includes("## Sources")) continue;
  n++;
  const o=countOld(b), nn=countCitations(b).citations;
  if (o!==nn) changed.push({slug:p.slug, o, n:nn});
}
console.log("total people in people.json:", arr.length, "with Sources:", n, "changed:", changed.length);
changed.forEach(c=>console.log(" ", c.slug, c.o, "->", c.n));
