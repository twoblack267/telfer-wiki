import fs from 'fs';
const slugs = ["agnes-telfer-1848","isabella-telfer-1837","margaret-telfer-1829","emily-michell"];

function countLines(body) {
  const lines = body.split("\n");
  const headIdx = lines.findIndex((l) =>
    /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()),
  );
  if (headIdx === -1) return {citations:0, headIdx};
  const firstSrcLine = lines.slice(headIdx + 1).find((l) => l.trim().length > 0) ?? "";
  const declaresNone = /^(?:none|no\s+source)\b/i.test(firstSrcLine.trim());
  if (declaresNone) return {citations:0, headIdx, declaresNone:true};
  let citations = 0, sawBullets = false, loose = 0;
  for (let i = headIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^#{1,4}\s/.test(line.trim())) break;
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^[-*+]\s/.test(trimmed)) {
      sawBullets = true;
      const isSelfRef = /\bvault profile\b|^\s*[-*+]\s*[^:]*:\s*\[\[/i.test(trimmed);
      const isNegative = /\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(trimmed);
      if (!isSelfRef && !isNegative) citations++;
      continue;
    }
    if (sawBullets) continue;
    const t = trimmed.replace(/^[>–—•]+/, "").trim();
    if (t.length > 3) loose++;
  }
  if (!sawBullets) citations += loose;
  return {citations, headIdx, sawBullets, loose};
}

for (const slug of slugs) {
  const d = JSON.parse(fs.readFileSync(`dist/people/${slug}/data.json`,"utf8"));
  const b = d.body_markdown || "";
  const r = countLines(b);
  console.log(slug.padEnd(24), JSON.stringify(r));
}
