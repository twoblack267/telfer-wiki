// Candidate table-aware counter, mirroring the live logic exactly except for tables.
export function countCitations(body) {
  const lines = body.split("\n");
  const headIdx = lines.findIndex((l) =>
    /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()),
  );
  if (headIdx === -1) return {citations:0, headIdx};

  const firstSrcLine = lines.slice(headIdx + 1).find((l) => l.trim().length > 0) ?? "";
  const declaresNone = /^(?:none|no\s+source)\b/i.test(firstSrcLine.trim());
  if (declaresNone) return {citations:0, headIdx, declaresNone:true};

  // ── TABLE-AWARE counting (new) ───────────────────────────────────────────
  // Slice the Sources section (heading -> next heading) exactly as kinds does.
  const sectionEnd = (() => {
    for (let i = headIdx + 1; i < lines.length; i++) {
      if (/^#{1,4}\s/.test(lines[i].trim())) return i;
    }
    return lines.length;
  })();
  const section = lines.slice(headIdx + 1, sectionEnd);

  // Locate markdown tables: a header row, then a separator row of only | - : and spaces.
  // A table contributes ONLY its data rows as sources; header and separator are structure,
  // and the prose before/after the table is not a citation row either.
  const isSep = (s) => /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(s) && s.includes("-");
  const splitRow = (s) => s.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

  let citations = 0;
  let sawBullets = false;
  let loose = 0;
  let inTable = false;
  let tableRowIdx = 0;

  for (let i = 0; i < section.length; i++) {
    const line = section[i];
    const trimmed = line.trim();
    if (!trimmed) { inTable = false; continue; }
    if (/^[-*+]\s/.test(trimmed)) {
      if (inTable) inTable = false;
      sawBullets = true;
      const isSelfRef = /\bvault profile\b|^\s*[-*+]\s*[^:]*:\s*\[\[/i.test(trimmed);
      const isNegative = /\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(trimmed);
      if (!isSelfRef && !isNegative) citations++;
      continue;
    }
    if (trimmed.startsWith("|")) {
      if (isSep(trimmed)) { inTable = true; tableRowIdx = 0; continue; } // separator -> data starts after
      if (!inTable) { tableRowIdx = 0; inTable = false; continue; } // header row (before separator) — skip
      tableRowIdx++;
      citations++; // a data row counts once
      continue;
    }
    // prose line inside/after a table or after bullets: never a source entry
    inTable = false;
    if (sawBullets) continue;
    // (loose path preserved for sections written as bare paragraphs, minus table prose)
    if (tableRowIdx > 0) continue; // prose following a table is structure, not a source
    const t = trimmed.replace(/^[>–—•]+/, "").trim();
    if (t.length > 3) loose++;
  }
  if (!sawBullets && tableRowIdx === 0) citations += loose;
  return {citations, headIdx, sawBullets, loose, tables: tableRowIdx};
}
