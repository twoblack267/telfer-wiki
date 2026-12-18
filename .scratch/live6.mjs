import fs from 'fs';
const data=JSON.parse(fs.readFileSync('src/data/people.json','utf8'));
const src=fs.readFileSync('src/pages/people/[slug].astro','utf8');
const skStart=src.indexOf('const SOURCE_KINDS');
const skEnd=src.indexOf('\n];', skStart)+3;
let sk=src.slice(skStart,skEnd).replace(/^const SOURCE_KINDS\s*:\s*Array<\[RegExp,\s*string\]>\s*=/,'const SOURCE_KINDS =');
const pStart=src.indexOf('const provenance = (() => {');
const pEnd=src.indexOf('})();', pStart)+4;
let block=src.slice(pStart,pEnd).replace(/^const provenance = /,'');
block=block.replace(/:\s*string\[\]\s*=/g,' =').replace(/new Set<string>\(\)/g,'new Set()').replace(/ as [A-Za-z<>, \[\]\|]+/g,'');
const fn=new Function('bodyText','lastmod','person','formatGitDate', sk + '\nreturn '+block+';');
const six=['stanley-james-pedler-1938','ruth-telfer-1931','shirley-rene-pedler-1942','mary-ellen-pedler-1940','allan-pedler','gladys-telfer'];
for (const s of six){
  const p=data.find(x=>x.slug===s);
  const r=fn(String(p.body_markdown||''), undefined, p, ()=>'');
  console.log(s.padEnd(28), 'citations='+r.citations);
}
