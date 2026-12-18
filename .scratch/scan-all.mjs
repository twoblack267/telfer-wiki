import fs from 'fs';
import { countCitations } from './table-counter.mjs';

function countOld(body) {
  const lines = body.split("\n");
  const headIdx = lines.findIndex((l) =>
    /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()));
  if (headIdx === -1) return 0;
  const first = lines.slice(headIdx + 1).find((l) => l.trim().length > 0) ?? "";
  if (/^(?:none|no\s+source)\b/i.test(first.trim())) return 0;
  let c = 0, saw = false, loose = 0;
  for (let i = headIdx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^#{1,4}\s/.test(l.trim())) break;
    const t = l.trim();
    if (!t) continue;
    if (/^[-*+]\s/.test(t)) {
      saw = true;
      const isSelfRef = /\bvault profile\b|^[-*+]\s*[^:]*:\s*\[\[/i.test(t);
      const isNeg = /\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(t);
      if (!isSelfRef && !isNeg) c++;
      continue;
    }
    if (saw) continue;
    const x = t.replace(/^[>–—•]+/, "").trim();
    if (x.length > 3) loose++;
  }
  if (!saw) c += loose;
  return c;
}

const dir = 'dist/people';
const dirs = fs.readdirSync(dir, { withFileTypes: true }).filter(d=>d.isDirectory());
let moved = [], total=0, oldTotal=0, newTotal=0;
const changed=[];
for (const d of dirs) {
  const f = `${dir}/${d.name}/data.json`;
  if (!fs.existsSync(f)) continue;
  const p = JSON.parse(fs.readFileSync(f,'utf8'));
  const b = p.body_markdown || "";
  if (!b.includes("## Sources")) continue;
  total++;
  const o = countOld(b), n = countCitations(b).citations;
  oldTotal+=o; newTotal+=n;
  if (o !== n) changed.push({slug:d.name, o, n});
}
changed.sort((a,b)=>b.o-a.o);
console.log("pages with Sources:", total, "oldTotal", oldTotal, "newTotal", newTotal, "changed", changed.length);
for (const c of changed.slice(0,50)) console.log(" ", c.slug.padEnd(38), c.o, "->", c.n);
