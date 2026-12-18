import fs from 'node:fs';

function count(bodyText, mode) {
  let citations = 0;
  const countable = bodyText
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, ' ')
    .replace(/\/images\/[^\s)"']+/g, ' ');
  const lines = countable.split('\n');
  const headIdx = lines.findIndex((l) =>
    /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()),
  );
  let declaresNone = false;
  if (mode === 'narrow' && headIdx !== -1) {
    const firstSrcLine = lines.slice(headIdx + 1).find((l) => l.trim().length > 0) ?? '';
    declaresNone = /^(?:none|no\s+source)\b/i.test(firstSrcLine.trim());
  }
  const dropped = [];
  if (headIdx !== -1 && !declaresNone) {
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
        if (mode === 'wide' && isNegative && !isSelfRef) dropped.push(trimmed.slice(0, 140));
        if (!isSelfRef && !isNegative) citations++;
        continue;
      }
      if (sawBullets) continue;
      if (mode === 'wide') {
        const isNeg = /\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(trimmed);
        if (isNeg) { dropped.push(trimmed.slice(0, 160)); continue; }
      }
      const t = trimmed.replace(/^[>–—•]+/, '').trim();
      if (t.length > 3) loose++;
    }
    if (!sawBullets) citations += loose;
  }
  return { citations, dropped, declaresNone };
}

const raw = JSON.parse(fs.readFileSync('src/data/people.json', 'utf8'));
const list = Array.isArray(raw) ? raw : Object.values(raw);
const only = process.argv.slice(2);
const out = {};
for (const p of list) {
  if (only.length && !only.includes(p.slug)) continue;
  const base = count(p.body_markdown, 'orig');
  const narrow = count(p.body_markdown, 'narrow');
  const wide = count(p.body_markdown, 'wide');
  if (only.length || base.citations !== narrow.citations) {
    console.log(p.slug, 'orig', base.citations, 'narrow', narrow.citations, 'wide', wide.citations, 'declaresNone', narrow.declaresNone);
    if (wide.dropped.length) console.log('   wide-dropped:', JSON.stringify(wide.dropped));
  }
  out[p.slug] = { orig: base.citations, narrow: narrow.citations };
}
fs.writeFileSync('.scratch/nagatha-counts.json', JSON.stringify(out, null, 1));
console.log('profiles', list.length, 'changed narrow vs orig:', Object.values(out).filter((v) => v.orig !== v.narrow).length);
