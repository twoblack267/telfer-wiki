import fs from 'fs';
const data=JSON.parse(fs.readFileSync('src/data/people.json','utf8'));
const src=fs.readFileSync('src/pages/people/[slug].astro','utf8');
const skStart=src.indexOf('const SOURCE_KINDS');
const skEnd=src.indexOf('\n];', skStart)+3;
let sk=src.slice(skStart,skEnd);
sk=sk.replace(/^const SOURCE_KINDS\s*:\s*Array<\[RegExp,\s*string\]>\s*=/,'const SOURCE_KINDS =');
const pStart=src.indexOf('const provenance = (() => {');
const pEnd=src.indexOf('})();', pStart)+4;
let block=src.slice(pStart,pEnd).replace(/^const provenance = /,'');
block=block.replace(/:\s*string\[\]\s*=/g,' =').replace(/new Set<string>\(\)/g,'new Set()').replace(/ as [A-Za-z<>, \[\]\|]+/g,'');
const fn=new Function('bodyText','lastmod','person','formatGitDate', sk + '\nreturn '+block+';');
for (const s of ['ruth-telfer-1931','gladys-telfer','agnes-telfer-1848','stanley-james-pedler-1938','isabella-telfer-1880']) {
  const p=data.find(x=>x.slug===s);
  const r=fn(String(p.body_markdown||''), undefined, p, ()=>'');
  console.log(s.padEnd(26), 'cit='+r.citations, 'kinds='+(r.kinds.join(',')||'-'));
}
