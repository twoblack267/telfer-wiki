import fs from 'node:fs';
const raw = JSON.parse(fs.readFileSync('src/data/people.json','utf8'));
const list = Array.isArray(raw)?raw:Object.values(raw);
function count(bodyText){
  let citations=0;
  const countable=bodyText.replace(/!\[[^\]]*\]\([^)]*\)/g,' ').replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g,' ').replace(/\/images\/[^\s)"']+/g,' ');
  const lines=countable.split('\n');
  const headIdx=lines.findIndex(l=>/^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()));
  const firstSrcLine=lines.slice(headIdx+1).find(l=>l.trim().length>0)??'';
  const declaresNone=headIdx!==-1&&/^(?:none|no\s+source)\b/i.test(firstSrcLine.trim());
  if(headIdx!==-1&&!declaresNone){
    let sawBullets=false,loose=0;
    for(let i=headIdx+1;i<lines.length;i++){
      const line=lines[i];
      if(/^#{1,4}\s/.test(line.trim()))break;
      const trimmed=line.trim();
      if(!trimmed)continue;
      if(/^[-*+]\s/.test(trimmed)){
        sawBullets=true;
        const isSelfRef=/\bvault profile\b|^\s*[-*+]\s*[^:]*:\s*\[\[/i.test(trimmed);
        const isNegative=/\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(trimmed);
        if(!isSelfRef&&!isNegative)citations++;
        continue;
      }
      if(sawBullets)continue;
      const t=trimmed.replace(/^[>–—•]+/,'').trim();
      if(t.length>3)loose++;
    }
    if(!sawBullets)citations+=loose;
  }
  return citations;
}
const out={};
for(const p of list) out[p.slug]=count(p.body_markdown);
fs.writeFileSync('.scratch/counts-new.json',JSON.stringify(out,null,1));
const old=JSON.parse(fs.readFileSync('.scratch/all-counts.json','utf8'));
const ch=[];for(const k of Object.keys(out)) if(old[k]!==out[k]) ch.push([k,old[k],out[k]]);
console.log('profiles',list.length,'changed',ch.length);
for(const [k,b,a] of ch) console.log('  ',k,b,'->',a);
