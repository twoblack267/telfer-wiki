import fs from 'node:fs';
const people = JSON.parse(fs.readFileSync('src/data/people.json','utf8'));
const bySlug = new Map(people.map(p=>[p.slug,p]));
const slugs = JSON.parse(fs.readFileSync('.scratch/contradiction-slugs.json','utf8'));
for (const slug of slugs) {
  const body = (bySlug.get(slug)?.body_markdown)||'';
  const countable = body.replace(/!\[[^\]]*\]\([^)]*\)/g,' ').replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g,' ').replace(/\/images\/[^\s)"']+/g,' ');
  const lines = countable.split('\n');
  const h = lines.findIndex(l=>/^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()));
  if (h===-1) continue;
  let sawBullets=false, loose=[];
  for (let i=h+1;i<lines.length;i++){
    const line=lines[i]; if(/^#{1,4}\s/.test(line.trim())) break;
    const t=line.trim(); if(!t) continue;
    if(/^[-*+]\s/.test(t)){sawBullets=true;continue;}
    if(sawBullets) continue;
    loose.push(t);
  }
  if(loose.length) console.log(slug, '::', JSON.stringify(loose.map(x=>x.slice(0,110))));
}
