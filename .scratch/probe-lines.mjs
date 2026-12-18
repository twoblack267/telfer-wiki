import fs from 'fs';
const slugs = ["agnes-telfer-1848","isabella-telfer-1837","margaret-telfer-1829","emily-michell"];
for (const slug of slugs) {
  const d = JSON.parse(fs.readFileSync(`dist/people/${slug}/data.json`,"utf8"));
  const lines = (d.body_markdown||"").split("\n");
  const headIdx = lines.findIndex((l) =>
    /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()));
  console.log("=".repeat(72));
  console.log(slug, "headIdx", headIdx);
  for (let i = headIdx+1; i < lines.length; i++) {
    const l = lines[i];
    if (/^#{1,4}\s/.test(l.trim())) { console.log(`  [STOP heading] ${l.trim().slice(0,60)}`); break; }
    const t = l.trim();
    if (!t) continue;
    const isBullet = /^[-*+]\s/.test(t);
    const t2 = t.replace(/^[>–—•]+/, "").trim();
    const counted = isBullet ? "(bullet)" : (t2.length>3 ? "COUNTED" : "short-skip");
    console.log(`  ${counted.padEnd(11)} len=${String(t.length).padEnd(4)} :: ${t.slice(0,110)}`);
  }
}
