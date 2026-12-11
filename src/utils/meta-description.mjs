// Shared meta-description budget helper.
//
// WHY: every page in the wiki must emit a <meta name="description"> that fits the
// ~160-character search snippet budget. Before this helper existed the person
// template truncated at 158 chars but the family, timeline, homepage and a
// handful of hand-written person lines did not, so 149 pages shipped
// over-budget descriptions (card itc-20261023-7). Truncating in one shared place
// keeps the rule single-sourced: generated files are never hand-edited.
//
// The cut prefers a real word/sentence boundary so snippets never end mid-word.

export const META_DESCRIPTION_MAX = 158;

// Function words that must never be the last thing a snippet shows. Longest forms first so
// the alternation does not stop at "at" inside "at the". Applied ONLY to the clamped tail.
const DANGLING_TAIL =
  /(?:[\s,;:—–-]+(?:and|or|but|of|in|on|at|to|with|was|were|is|are|the|a|an|for|from|by|as|who|which|that|his|her|their|its|this|these|those|after|before|during|born|died))+$/i;

// Numeric and named entities that end up in a description must be DECODED before the
// layout escapes them for HTML, or Google shows the raw escape: "known as &#34;Cuth&#34;"
// instead of "known as "Cuth"". 22 pages shipped that way (card itc-20261026-2) because
// the renderer emits real quotes, the HTML escape re-encodes them on write, and nothing
// decoded at the end. Decode once, here, at the single point every description passes
// through — do not sprinkle .replace() calls across templates.
const ENTITY_MAP = [
  [/&#0*38;|&amp;/g, "&"],
  [/&#0*34;|&quot;/g, '"'],
  [/&#0*39;|&apos;|&#8216;|&#8217;|&lsquo;|&rsquo;/g, "'"],
  [/&#8212;|&mdash;/g, "\u2014"],
  [/&#8211;|&ndash;/g, "\u2013"],
  [/&#8210;|&#45;/g, "-"],
  [/&#0*60;|&lt;/g, "<"],
  [/&#0*62;|&gt;/g, ">"],
  [/&nbsp;|&#160;/g, " "],
  [/&hellip;|&#8230;/g, "\u2026"],
];
export function decodeDescriptionEntities(text) {
  let s = String(text == null ? "" : text);
  for (const [re, to] of ENTITY_MAP) s = s.replace(re, to);
  // MARKDOWN EMPHASIS AND CODE MARKERS MUST NEVER REACH A CRAWLER (card seo-2026-11-15-005).
  // The description pipeline cleaned brackets and entities but not bold/italic markers, so
  // two live snippets shipped literal asterisks — ida-latter read "Eldest child of Richard
  // Pelling Latter and **Esther Farrow Latter**." — and george-hucks leaked a backtick
  // around `cornwalldiaspora`. The vault is written in markdown, so every tier that reaches
  // this point can carry the markers. Single-sourced here, where the entity cleanup already
  // lives, so no template has to remember.
  s = s.replace(/\*\*\*(.+?)\*\*\*/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(^|[\s(])\*(\S(?:.*?\S)?)\*(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/(^|[\s(])_(\S(?:.*?\S)?)_(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/~~(.+?)~~/g, "$1");
  // Any remaining numeric entity: keep the real character, never the escape.
  s = s.replace(/&#(\d+);/g, (m, n) => {
    const c = Number(n);
    return Number.isFinite(c) && c > 31 && c < 0x110000 ? String.fromCodePoint(c) : " ";
  });
  return s;
}

/**
 * Close a description that fits the budget but stops mid-sentence.
 * A trailing ")" or "]" is a real terminator for a parenthetical citation
 * ("… (A Telfer Family Tree — Supplement 2008)") and must survive; a bare word
 * ("…, Roxburghshire, Scotland") gets a full stop.
 */
function closeShort(text, max = META_DESCRIPTION_MAX) {
  const t = String(text == null ? "" : text).trim();
  if (!t) return t;
  // A DESCRIPTION ALREADY ENDING IN A STOP IS CLOSED — EVEN IF THAT STOP IS A DOUBLE.
  // The test used to allow one trailing period only, so "South Australia." (a place name
  // whose own stop the fact line carries) fell through to the append branch and shipped
  // "South Australia.." — a stray double stop in a meta description (card tw-2026-12-11-002
  // round 2). A run of stops is already terminated; never add another.
  if (/[.!?…\)\]]$/.test(t)) return t;
  if (t.length + 1 <= max) return `${t}.`;
  // No room for the stop: trim to fit, then close.
  return `${t.slice(0, max - 1).replace(/[\s,;:—–-]+$/, "").trim()}.`;
}

/**
 * Fit `text` inside the snippet budget without ending mid-word.
 * @param {unknown} text
 * @param {number} max
 * @returns {string}
 */
export function clampDescription(text, max = META_DESCRIPTION_MAX) {
  const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  // Decode FIRST, both paths: the early return below previously handed back the raw
  // string with `&#34;` still in it, so every under-budget description shipped the literal
  // escape (card tw-2026-10-31-002). Length is measured on what a crawler receives.
  const d = decodeDescriptionEntities(s);
  // Terminator contract applies to SHORT descriptions too. The early return used to hand
  // back an unterminated string untouched, so a 89-char fallback like "James Telfer
  // (1762 – ?). Baptised: 24 September 1762 — Castleton, Roxburghshire, Scotland" shipped
  // with no full stop (20 pages, card itc-20261101-1). Unclamped text that simply lacks a
  // final period is closed with one; mid-sentence cuts get an ellipsis below.
  if (d.length <= max) return closeShort(d);
  const cut = d.slice(0, max + 1);
  // Prefer a sentence boundary, then a clause boundary, then a word boundary.
  // A full stop inside an abbreviation or an initial ("...Castleton (b. 1731) to the present
  // day...") is NOT a sentence boundary. Treating it as one cut the 2026-11-27 timeline
  // description at 143 chars and delivered "...from John Telfer of Castleton (b." with no
  // ellipsis, because the string ended on a "." and the terminator check passed it. Only a
  // stop preceded by a real word and followed by a capital/quote counts as a sentence end.
  const sentenceEnd = (str) => {
    let idx = str.lastIndexOf(". ");
    while (idx > 0) {
      const before = str.slice(0, idx);
      const lastWord = (before.match(/([A-Za-z]+)$/) || [, ""])[1];
      const tooShortToBeAWord = lastWord.length < 2;      // "b", "c", "d", initials
      const opensParen = before.lastIndexOf("(") > before.lastIndexOf(")");
      if (!tooShortToBeAWord && !opensParen) return idx;
      idx = before.lastIndexOf(". ");
    }
    return -1;
  };
  const lastSentence = sentenceEnd(cut);
  const lastClause = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf("; "), cut.lastIndexOf(" — "));
  const lastSpace = cut.lastIndexOf(" ");
  const at =
    lastSentence > max * 0.6
      ? lastSentence + 1
      : lastClause > max * 0.6
        ? lastClause
        : lastSpace > 0
          ? lastSpace
          : max;
  // Never end a snippet on a dangling function word ("…son of Francis Telfer and").
  // 9 pages shipped that tail (card tw-2026-10-31-003). Strip trailing stopwords first,
  // then re-check for a word boundary; only trim when something real is left.
  let out = d.slice(0, at).replace(/[\s,;:—–-]+$/, "").trim();
  for (let i = 0; i < 3; i++) {
    const next = out.replace(DANGLING_TAIL, "").trim();
    if (next === out) break;
    out = next;
  }
  // A clamped snippet must READ as finished. Until 2026-11-02 the tail was trimmed but
  // never terminated, so ~33% of person pages shipped an open sentence — "…the pair
  // shared the birth date 29 August 1858 at Tungkillo" with no full stop and no ellipsis
  // (card itc-20261101-1). The dangling-conjunction check passed them because the cut
  // landed on a noun, not on "and"/"of"/"the". Contract: if we cut mid-sentence, say so
  // with an ellipsis, unless the text already ends on a real terminator.
  if (!/[.!?…]$/.test(out)) {
    // Drop a now-dangling comma/semicolon/dash left by the stopword strip, then close.
    // Reserve one character for the ellipsis so the TOTAL stays inside the budget —
    // appending after the slice pushed a 158-char cap to 159 (caught by self-test).
    out = out.replace(/[\s,;:—–-]+$/, "").trim();
    if (out.length >= max) out = out.slice(0, max - 1).replace(/[\s,;:—–-]+$/, "").trim();
    out += "\u2026";
  }
  return out;
}
