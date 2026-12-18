const CITATION_PATTERNS = [
  /\b\d{4}\/\d{1,6}\b/g,                     // NZ/SA BDM refs, e.g. 1939/6626
  /\b(?:NZBDM|BDM)\s*(?:ref|no\.?)?\s*:?\s*(\d[\d\/.]*)/gi,
  /\b(?:cert|ref)\.?\s*(?:no\.?)?\s*:?\s*([A-Z]?\d[\w\/.-]{2,})/gi,
  /\b(?:rid|record\s*id)\s*[:\s]*(\d+)/gi,   // cemetery record ids
  /\bpre-?1855\s+OPR\b/gi,
  /\bNRS\s*\d+\/\d+/gi,                      // National Records of Scotland refs
  // Named primary sources in prose. Each pattern hits a DISTINCT phrasing so
  // the same phrase is not counted twice ("Parish Register" matched both the
  // OPR rule and the generic rule, inflating the count). Image captions are
  // stripped before counting — a caption is not a citation.
  /\b(?:death|birth|marriage)\s+register\b(?!\s*[,:—-]\s*(?:baptism|image|photo))/gi,
  /\b(?:death|birth|marriage)\s+(?:entry|record|certificate)\b/gi,
  /\b(?:cemetery|burial)\s+(?:record|register)\b/gi,
  /\bOBLIV\b/gi,
  /\bTrove\b/gi,
  /\b(?:headstone|grave)\s+(?:record|inscription)\b/gi,
];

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

const provenance = (() => {
  let citations = 0;
  const seen = new Set();

  // Strip image markdown and bare image URLs — an illustration caption is not
  // a source reference, and counting them inflated counts on figure-heavy pages.
  const countable = bodyText
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, " ")
    .replace(/\/images\/[^\s)"']+/g, " ");

  // 1. An explicit "## Sources" / "## References" section is the strongest
  //    signal there is — slice from the heading to the next heading and count
  //    its entries directly. Do NOT use a lazy [\s\S]*? with a $-lookahead:
  //    in JS that collapses to an empty capture and silently counts zero.
  //
  //    Counting is BULLET-AWARE: one bullet = one source. Indented or plain
  //    continuation lines belong to the entry above them (URLs, "accessed
  //    <date>", "A volunteer-transcribed cemetery inscription, independent of
  //    B1."). Counting those sources inflated long entries — 141
  //    profiles have continuation lines in their Sources section.
  const lines = countable.split("\n");
  const headIdx = lines.findIndex((l) =>
    /^#{1,4}\s*(?:sources?|references?|citations?)(?:\s+(?:and|&)\s+notes)?\s*$/i.test(l.trim()),
  );
  // A Sources section whose FIRST non-empty line opens "None." / "No source"
  // declares that no source exists at all. That paragraph is a statement of
  // absence, not a citation: count it, and suppress the source-kinds
  // label (its words — "no certificate, register entry or burial record" —
  // would otherwise be read exactly those kinds). Narrow on purpose:
  // only the opening words of the block trigger it, so a real citation list
  // that merely mentions a missing record further down is untouched.
  const firstSrcLine = lines.slice(headIdx + 1).find((l) => l.trim().length > 0) ?? "";
  const declaresNone = headIdx !== -1 && /^(?:none|no\s+source)\b/i.test(firstSrcLine.trim());
  if (headIdx !== -1 && !declaresNone) {
    let sawBullets = false;
    let loose = 0; // non-bullet source lines before the first bullet
    for (let i = headIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (/^#{1,4}\s/.test(line.trim())) break; // next section — stop
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (/^[-*+]\s/.test(trimmed)) {
        sawBullets = true;
        // A bullet pointing at another page of THIS site is a cross-reference,
        // not evidence — the archive cannot cite itself. Skip it, and skip any
        // bullet that only reports a record was NOT found.
        const isSelfRef = /\bvault profile\b|^\s*[-*+]\s*[^:]*:\s*\[\[/i.test(trimmed);
        const isNegative = /\b(?:no|not|none)\b[^.;]{0,50}\b(?:record|register|entry|certificate)s?\b/i.test(trimmed);
        if (!isSelfRef && !isNegative) console.log("HIT",JSON.stringify(t.slice(0,80))); citations++;
        continue;
      }
      if (sawBullets) continue; // continuation of the bullet above — not a new source
      // A plain line before any bullet is its own entry (some sections are
      // written paragraphs rather than bullet lists).
      const t = trimmed.replace(/^[>–—•]+/, "").trim();
      if (t.length > 3) loose++;
    }
    if (!sawBullets) citations += loose;
  }

  // (No body-wide pattern pass: sources are counted only from the `## Sources`
  //  section above. Scanning the prose scored sentences that report a record
  //  — "no marriage record found" — the page cited one.)

  // Source KINDS are read from the `## Sources` section only, never from the
  // prose. Prose frequently says "the Castleton marriage registers begin in 1759",
  // which is a statement that no marriage record was found — reading the body as
  // a source list advertised registers this page does not cite. A bullet under
  // Sources is the only thing that counts a source of that kind.
  const kinds = [];
  const srcHead = countable.match(/^##+\s*Sources\b[^\n]*$/im);
  let sourcesBlock = "";
  if (srcHead) {
    const after = countable.slice(srcHead.index + srcHead[0].length);
    const nxt = after.match(/^##+\s/m);
    sourcesBlock = nxt ? after.slice(0, nxt.index) : after;
  }
  for (const [re, label] of SOURCE_KINDS) {
    if (re.test(sourcesBlock) && !kinds.includes(label)) kinds.push(label);
  }
  // A kinds label with no count beside it reads as "No citations recorded ·
  // cemetery record" — the page contradicting itself. Suppress when zero.
  return { citations, kinds: citations > 0 ? kinds.slice(0, 3) : [], changed: formatGitDate(lastmod?.people?.[person.slug]) };
})();