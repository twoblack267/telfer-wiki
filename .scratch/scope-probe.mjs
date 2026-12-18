import fs from 'node:fs';
const raw = fs.readFileSync('src/data/people.public.json','utf8');
const arr = JSON.parse(raw);
const people = Array.isArray(arr) ? arr : (arr.people||Object.values(arr));
console.log('total', people.length);

// replicate the provenance counter from [slug].astro
const SOURCE_KINDS = [
  [/\bparish\s+register|\bOPR\b/i, "parish register"],
  [/\bmarriage\s+register|1939\/6626/i, "marriage register"],
  [/\bdeath\s+register|\bdeath\s+entry\b/i, "death register"],
  [/\bbirth\s+register|\bbirth\s+entry\b/i, "birth register"],
  [/\bcemetery|\bburial\b|\brid\s*\d+/i, "cemetery record"],
  [/\bcertificate\b|\bcert\.\b/i, "certificate"],
  [/\bprobate|\bwill\b/i, "probate record"],
  [/\bheadstone|\bgrave\b/i, "grave record"],
  [/\bcensus\b/i, "census"],
  [/\bnewspaper|\btrove\b|\bobituar/i, "newspaper"],
  [/\bbook\b|\bchapter\b|\bThe\s+Kio\s+Kio\b/i, "book chapter"],
];
function prov(body){
  const bodyText = String(body||'');
  let citations=0;
  const countable = bodyText.replace(/!\[[^\]]*\]\([^)]*\)/g," ").replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g," ").replace(/\/images\/[^\s)"']+/g," ");
  const lines = countable.split("\n");
  const headIdx = lines.findIndex(l=>/^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()));
  const firstSrcLine = lines.slice(headIdx+1).find(l=>l.trim().length>0) ?? "";
  const declaresNone = headIdx!==-1 && /^(?:none|no\s+source)\b/i.test(firstSrcLine.trim());
  if(headIdx!==-1 && !declaresNone){
    let sawBullets=false, loose=0;
    for(let i=headIdx+1;i<lines.length;i++){
      const line=lines[i];
      if(/^#{1,4}\s/.test(line.trim())) break;
      const trimmed=line.trim();
      if(!trimmed) continue;
      if(/^[-*+]\s/.test(trimmed)){
        sawBullets=true;
        const isSelfRef=/\bvault profile\b|^\s*[-*+]\s*[^:]*:\s*\[\[/i.test(trimmed);
        const isNegative=/\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(trimmed);
        if(!isSelfRef && !isNegative) citations++;
        continue;
      }
      if(sawBullets) continue;
      const t=trimmed.replace(/^[>–—•]+/,"").trim();
      if(t.length>3) loose++;
    }
    if(!sawBullets) citations+=loose;
  }
  const kinds=[];
  const srcHead=countable.match(/^##+\s*Sources\b[^\n]*$/im);
  let sourcesBlock="";
  if(srcHead){ const after=countable.slice(srcHead.index+srcHead[0].length); const nxt=after.match(/^##+\s/m); sourcesBlock=nxt?after.slice(0,nxt.index):after; }
  for(const [re,label] of SOURCE_KINDS){ if(re.test(sourcesBlock)&&!kinds.includes(label)) kinds.push(label); }
  return {citations, kinds: citations>0?kinds.slice(0,3):[]};
}

const out=[];
for(const p of people){
  const lvl=(p.evidence_level||'').trim();
  const ss=p.single_source===true;
  const pw=(p.provisional_why||'').trim();
  const isSingle = ss || lvl==='single_source';
  if(isSingle || lvl!=='unverified') continue;
  if(pw) continue; // single+tier uses provisionalWhy path — but unreachable here since not single
  const pr = prov(p.body_markdown);
  if(pr.citations>0) out.push({slug:p.slug, citations:pr.citations, kinds:pr.kinds, title:p.title});
}
out.sort((a,b)=>b.citations-a.citations);
console.log('AFFECTED (unverified + single_source:false + citations>0):', out.length);
for(const o of out.slice(0,60)) console.log(o.citations, o.slug, JSON.stringify(o.kinds));
