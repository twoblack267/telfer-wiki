import fs from 'node:fs';
import { countCitations } from './provenance-probe.mjs';

const people = JSON.parse(fs.readFileSync('src/data/people.json','utf8'));
const rows = [];
for (const p of people) {
  const level = (p.evidence_level||'').trim();
  const n = countCitations(p.body_markdown, {guardLoose:false});
  const nGuard = countCitations(p.body_markdown, {guardLoose:true});
  rows.push({slug:p.slug, level, si: p.single_source, n, nGuard, living: p.is_living});
}
fs.writeFileSync('.scratch/all-counts.json', JSON.stringify(rows,null,0));

// stale = claim of no-source (unverified) or single_source, while on-page count >= 2
const stale = rows.filter(r => (r.level==='unverified' || r.level==='single_source' || r.si===true) && r.n>=2);
console.log('TOTAL stale(unverified/single_source but >=2 citations):', stale.length);
for (const r of stale) console.log(r.n, r.level, r.si, r.slug);
