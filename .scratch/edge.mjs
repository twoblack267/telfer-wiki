import fs from 'fs';
const ppl = JSON.parse(fs.readFileSync('src/data/people.json','utf8'));
const arr = Array.isArray(ppl) ? ppl : (ppl.people || Object.values(ppl));
let tablesInBulletSections=0, sectionsWithTableAndBullets=0;
for (const p of arr) {
  const b = p.body_markdown ?? p.body ?? "";
  const lines=b.split("\n");
  const hi = lines.findIndex((l)=> /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()));
  if (hi===-1) continue;
  let hasT=false, hasB=false;
  for (let i=hi+1;i<lines.length;i++){
    if (/^#{1,4}\s/.test(lines[i].trim())) break;
    if (lines[i].trim().startsWith("|")) hasT=true;
    if (/^[-*+]\s/.test(lines[i].trim())) hasB=true;
  }
  if (hasT&&hasB) sectionsWithTableAndBullets++;
  if (hasT) tablesInBulletSections++;
}
console.log("Sources sections containing a table:", tablesInBulletSections, "| containing BOTH table and bullets:", sectionsWithTableAndBullets);
