/**
 * Format person body text for display.
 * Converts [[Wiki Links]] to proper HTML anchor tags.
 */

// A markdown table row is delimited by pipes, EXCEPT pipes inside
// [[wikilinks]] or [text](url). Filtering empty cells after the split
// shifts every later cell left and silently loses the first one — which
// is how children's names vanished from published pages. Split on
// pipes only, then drop exactly the outer empties.
export const splitRow = (line) => {
  const cells = [];
  let cur = '';
  let depth = 0;
  for (let c = 0; c < line.length; c++) {
    const ch = line[c];
    if (ch === '[') depth++;
    else if (ch === ']') depth = Math.max(0, depth - 1);
    if (ch === '|' && depth === 0) { cells.push(cur); cur = ''; }
    else cur += ch;
  }
  cells.push(cur);
  // drop the leading/trailing artefact cells produced by outer pipes
  if (cells.length && cells[0].trim() === '') cells.shift();
  if (cells.length && cells[cells.length - 1].trim() === '') cells.pop();
  return cells.map((c) => c.trim());
};

export function formatBody(body, people) {
  if (!body) return "";

  const BASE = import.meta.env.BASE_URL || "/";

  // Fenced blocks are lifted out of the chain and re-inserted at the end, so the
  // newline/paragraph passes can never touch a verbatim record transcription.
  const fenceStore = [];

  let html = body
    // ── Drop the duplicate `**Role:**` line (itc-20261024-2) ─────────────────
    // The person template renders `person.roles` as the italic chip directly
    // under the name, and many vault profiles ALSO open their body with the same
    // sentence as a `**Role:** …` field line. The reader got the identical
    // paragraph twice, separated only by the "Biography" heading. The chip is the
    // canonical render of that field, so the body copy is the duplicate — remove
    // it here rather than deleting content from the vault. Anchored to a line that
    // STARTS with the label, so a `Role:` mentioned mid-sentence is untouched.
    .replace(/^[ \t]*\*\*Role:?\*\*[^\n]*(?:\n(?![ \t]*\n)[^\n]*)*\n?/gim, '')
    // Same duplicate in its plain/unlabelled form: an opening line that is exactly
    // the role text. Guarded by the caller having a role to render.
    .replace(/^[ \t]*Role:[^\n]*\n?/gim, '')
    // Biography field-summary separator normalisation. Some profiles were generated
    // with a single-line intro that joins labelled fields with literal pipes, e.g.
    //     **Born:** 2 Oct 1868, Tungkillo SA | **Died:** 11 Oct 1950 ... | **Mother:** ... | **Father:** ...
    // Those pipes are field SEPARATORS, not content, but they survive to render as
    // literal " | " visible text on the page. Turn each separator pipe into a real
    // line break so the fields render as separate labelled lines (matching the
    // multi-line field summaries used by better-formed profiles).
    //
    // Safety: only a " | " immediately followed by a bold label containing a colon
    // (**Label:**) is targeted — the exact field-summary signature. This can never
    // touch real markdown table rows (those are "| **Name** |" / "| [[link]] |" cell
    // syntax with NO colon after the bold), nor [[Link|Alias]] wikilinks (those carry
    // a pipe but are followed by plain alias text, not "**Label:**"). Purely presentational.
    .replace(/ \| (?=\*\*[A-Za-z][^*\n:]*?:\*\*)/g, "\n")
    // Fenced code blocks (``` ... ```) — historical register/record transcriptions.
    // MUST be extracted before the blockquote-strip and the \n-><br> pass below:
    // with no fence handler the block fell through to those passes, collapsing a
    // column-aligned register into "PAYNTERGroom", "Groom Age: : SGroom" etc.
    // The placeholder is restored verbatim after the newline passes (see FENCE_RE).
    .replace(/^```[^\n]*\n([\s\S]*?)\n```$/gm, (m, body) => {
      const escaped = body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      fenceStore.push(`<pre class="fence">${escaped}</pre>`);
      return `\u0000FENCE${fenceStore.length - 1}\u0000`;
    })
    // Strip leading blockquote markers (> ) from markdown first — fixes blockquote-wrapped images & notes
    .replace(/^>\s*/gm, "")
    // Strip social media profile URLs — safety net (primary strip is in convert-markdown.mjs)
    .replace(/https?:\/\/(www\.)?(facebook|fb)\.com\/[^\s)\]]+/gi, "[Facebook profile — redacted]")
    .replace(/https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/(in|pub|company)\/[^\s)\]]+/gi, "[LinkedIn — redacted]")
    .replace(/https?:\/\/(www\.)?twitter\.com\/[^\s)\]]+/gi, "[Twitter — redacted]")
    .replace(/https?:\/\/(www\.)?instagram\.com\/[^\s)\]]+/gi, "[Instagram — redacted]")
    .replace(/https?:\/\/(www\.|vt\.)?tiktok\.com\/[^\s)\]]+/gi, "[TikTok — redacted]")
    .replace(/https?:\/\/(www\.)?snapchat\.com\/[^\s)\]]+/gi, "[Snapchat — redacted]")
    .replace(/https?:\/\/(www\.)?youtube\.com\/[^\s)\]]+/gi, "[YouTube — redacted]")
    .replace(/https?:\/\/(www\.)?pinterest\.(com|com\.au)\/[^\s)\]]+/gi, "[Pinterest — redacted]")
    // Strip Notes, Photos, and Links sections — safety net (primary strip is in convert-markdown.mjs)
    // 2026-12-18: anchor at line start. An inline mention ("does not render `## Notes`")
    // is prose, not a section: the old unanchored match ate from inside the backticks,
    // left an orphan backtick and, with the cross-line code-span pass, swallowed the
    // following `## Sources` heading into visible text (william-john-baker-1831).
    .replace(/^## Notes[\s\S]*?(?=^## |(?![\s\S]))/gm, '')
    .replace(/^## Photos[\s\S]*?(?=^## |(?![\s\S]))/gm, '')
    .replace(/^## Links[\s\S]*?(?=^## |(?![\s\S]))/gm, '')
    // Convert [[Link|Alias]] to <a href="${BASE}people/slug">Alias</a>
    .replace(/\[\[([^\]]+)\|([^\]]+)\]\]/g, (match, link, alias) => {
      const slug = lookupSlug(link.trim(), people);
      if (slug) return `<a href="${BASE}people/${slug}/" class="wiki-link">${alias.trim()}</a>`;
      return alias.trim();
    })
    // Convert [[Link]] to <a href="${BASE}people/slug">Link</a>
    .replace(/\[\[([^\]]+)\]\]/g, (match, link) => {
      const slug = lookupSlug(link.trim(), people);
      if (slug) return `<a href="${BASE}people/${slug}/" class="wiki-link">${link.trim()}</a>`;
      return link.trim();
    })
    // Bold **text**
    // `[\s\S]` not `.`: the vault is HARD-WRAPPED at ~80 columns, so an emphasised
    // phrase routinely straddles a newline ("**Until such an entry is\nsighted**").
    // A dot matched no newline, so those pairs survived to the page as literal "**"
    // (itc-20261024-1, the last 3 of 400 pages). Tolerant match, and the captured
    // text keeps its line break so paragraph flow is unchanged.
    .replace(/\*\*([\s\S]+?)\*\*/g, "<strong>$1</strong>")
    // Inline code `text` — archive references (NRS-13660-17-3089) are written in
    // backticks in the vault; without this the backticks reached the page as
    // literal ` characters on 127 person pages.
    // 2026-12-18: the span may wrap a vault hard-wrap (source citations run over
    // two lines, e.g. William Adam Francis Telfer's SA birth registration), so
    // allow \n inside the span — but NEVER across a blank line or a heading, or
    // the span swallows the `## Sources` heading that follows and the note's text
    // leaks as literal "`## Sources" on the page (william-john-baker-1831).
    .replace(/`((?:(?!\n\s*\n|^#{1,6} )[^`])+?)`/gm, (m, body) => `<code>${body.replace(/\s+/g, " ").trim()}</code>`)
    // Italic *text*
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>")
    // Convert headings
    .replace(/^### (.+)$/gm, "<h3 class='font-serif text-lg text-[var(--color-burgundy)] mt-4 mb-0'>$1</h3>")
    .replace(/^## (.+)$/gm, "<h2 class='font-serif text-xl text-[var(--color-burgundy)] mt-4 mb-0'>$1</h2>")
    .replace(/^# (.+)$/gm, "<h1 class='font-serif text-2xl text-[var(--color-burgundy)] mt-4 mb-0'>$1</h1>")
    // Horizontal rule
    .replace(/^---$/gm, "<hr class='my-0 border-[var(--color-border)]'>")
    // Convert markdown tables (header | separator | rows)
    // Tolerant: accepts both GFM leading-pipe (| a | b |) and lax format
    // ( a | b |) where rows may start with whitespace instead of a pipe,
    // and the separator row may have no leading pipe. This fixes the
    // "names not in columns" ragged render seen on Castleton/Murray profiles.
    .replace(
      /^\s*\|?[^\n]+?\|\s*\n^\s*\|?[-|: ]+\|\s*\n(?:^\s*\|?[^\n]+\|\s*\n?)+/gm,
      (match) => {
        // Normalise each line: strip leading pipe + whitespace and trailing pipe + whitespace
        const rows = match.trim().split('\n').map((l) => {
          let s = l.trim();
          if (s.startsWith('|')) s = s.slice(1).trim();
          if (s.endsWith('|')) s = s.slice(0, -1).trim();
          return s;
        });
        if (rows.length < 2) return match;
        const headers = splitRow(rows[0]);
        // Only treat as a table if the 2nd line is a real separator (--- | --- pattern)
        const sep = rows[1].replace(/\|/g, '').trim();
        if (!/^[-: ]+$/.test(sep) || !sep.includes('-')) return match;
        // The table MUST live inside a block-level .table-scroll div so the
        // horizontal-scroll guard in BaseLayout.astro has something to scroll.
        // Putting overflow-x:auto on the <table> itself sizes it to min-content
        // and pushes the last column off-screen on phones (see BaseLayout note).
        // Tables with 4+ columns cannot fit a phone; tag them so BaseLayout can
        // switch them to intrinsic width inside the scroll wrapper instead of
        // cramming cells into unreadable slivers.
        const wideCls = headers.length >= 4 ? ' wide-table' : '';
        // A 2-column table whose first column is a short LABEL (Relation, Mother,
        // Father, Spouse...) needs the nowrap floor in BaseLayout. A 2-column
        // table whose first column holds PERSON NAMES (Family / Children tables)
        // must wrap, or the page overflows. Distinguish by header text.
        const KV = /^(relation|relationship|role|field|attribute|item|key|detail|fact|date|label)$/i;
        const isKV = headers.length === 2 && KV.test(headers[0]);

        // ── KEY/VALUE TABLES BECOME A LIST, NOT A SPREADSHEET (Mark, 4 Nov 2026) ──
        // "Relation | Name" (Parents / Spouses / Siblings) is a two-column grid whose
        // left column is a label and whose right column is one or more names. On a
        // phone that renders as a cramped table with a nowrap label column eating half
        // the width, and the names sliver-wrap into unreadable fragments. Nothing about
        // it benefits from being a table: it is a list of facts. Render it as one —
        // label above, names below, full width, wrapping naturally.
        if (isKV) {
          // ── A BLANK LABEL CONTINUES THE PREVIOUS ROW, IT DOES NOT DELETE IT ──
          // The vault writes multi-list rows as a labelled first row followed by
          // blank-label continuation rows:
          //     | **Siblings** | [[Daryll William Telfer]] (brother) |
          //     |              | [[Susan Shirley Lawrie (1967)]] (sister, adopted) |
          // Treating every blank label as "skip this row" silently threw away all
          // but the first sibling — and with them the '(sister, adopted)' wording
          // that is often the ONLY place the adoption fact appears. Merge each
          // continuation into the row above so the label carries the whole list.
          let html = '<dl class="kv-list my-0 space-y-1.5">';
          let pendingLabel = null;
          let pendingValues = [];
          const flush = () => {
            if (pendingLabel === null) return;
            const value = pendingValues.filter(Boolean).join(', ');
            html += '<div class="kv-item">';
            html += `<dt class="kv-label">${pendingLabel}</dt>`;
            html += `<dd class="kv-value">${value || '<span class="kv-none">not recorded</span>'}</dd>`;
            html += '</div>';
            pendingLabel = null;
            pendingValues = [];
          };
          for (let i = 2; i < rows.length; i++) {
            // ── RECOVER THE EMPTY LABEL CELL THAT NORMALISATION ATE ──────────
            // The normalise pass above does `slice(1)` on a leading pipe, and for a
            // blank-label continuation row `| | [[Name]] (brother) |` that leaves
            // `| [[Name]] (brother)`. splitRow then drops the leftover empty lead,
            // so the row arrives as ONE cell and `cells.length < 2` used to discard
            // it — silently deleting every sibling after the first. Detect the
            // collapsed shape and restore the empty label explicitly.
            let cells = splitRow(rows[i]);
            if (cells.length < headers.length && rows[i].trim().startsWith('|')) {
              cells = ['', ...cells];
            }
            cells = cells.slice(0, headers.length);
            if (cells.length < 2) continue;
            const label = (cells[0] || '').trim();
            const value = cells.slice(1).join(' | ').trim();
            if (!label) {
              // continuation of the row above — only if there is one, and only
              // if it actually carries a value (a trailing blank row is noise).
              if (pendingLabel !== null && value) pendingValues.push(value);
              continue;
            }
            flush();
            pendingLabel = label;
            pendingValues = value ? [value] : [];
          }
          flush();
          html += '</dl>';
          return html;
        }

        const isEmptyCell = (c) => /^[—–\-\u2014\u2013]$/.test(c.trim());

        // ── MARRIAGE ENTRIES BECOME A LIST (Mark, 4 Nov 2026) ────────────────────
        // "# | Married | To | Notes", "Married | To", "Married | To | Notes":
        // one entry per marriage, and the Notes cell often holds a whole
        // sentence. A table squeezes that into a sliver; a block gives it room.
        const isMarriage =
          /^(#|no\.?|marriage|married|wedding|spouse)$/i.test(headers[0]) &&
          headers.length >= 2;
        if (isMarriage) {
          let out = '<div class="marr-list"><ul>';
          for (let r = 2; r < rows.length; r++) {
            const cells = splitRow(rows[r]).slice(0, headers.length);
            while (cells.length < headers.length) cells.push('');
            if (!cells.some((c) => c && !isEmptyCell(c))) continue;
            const when = cells.find((c) => /\d{3,4}/.test(c)) || '';
            let item = '<li class="marr-item">';
            if (when) item += `<div class="marr-when">${when}</div>`;
            for (let c = 0; c < cells.length; c++) {
              const v = cells[c];
              if (!v || isEmptyCell(v) || v === when) continue;
              item += `<div class="marr-fact">${v}</div>`;
            }
            out += item + '</li>';
          }
          return out + '</ul></div>';
        }

        // ── CHILDREN ROSTERS BECOME A LIST (Mark, 4 Nov 2026) ─────────────────
        // "Child | Born | Died | Married" is a roster of people, not tabular
        // data. On a phone the Married column sat off-screen behind a sideways
        // scroll, so the one fact a reader wanted was the one they could not
        // see. Each child is now a block: the NAME first, then only the facts
        // that actually exist. A blank cell says nothing at all.
        const isChildren = /^child(ren)?$/i.test(headers[0]) && headers.length >= 2;
        if (isChildren) {
          let out = '<div class="child-list"><ul>';
          for (let r = 2; r < rows.length; r++) {
            const cells = splitRow(rows[r]).slice(0, headers.length);
            while (cells.length < headers.length) cells.push('');
            if (!cells[0]) continue;                       // no name, no row
            const facts = [];
            for (let c = 1; c < cells.length; c++) {
              const v = cells[c];
              if (!v || isEmptyCell(v)) continue;          // blank or dash: silence
              facts.push(`<span class="child-fact"><span class="child-fact-label">${headers[c]}</span>${v}</span>`);
            }
            out += `<li class="child-item"><div class="child-name">${cells[0]}</div>`;
            if (facts.length) out += `<div class="child-facts">${facts.join('')}</div>`;
            out += '</li>';
          }
          return out + '</ul></div>';
        }

        // ── EMPTY CELLS STAY EMPTY (Mark, 4 Nov 2026) ──────────────────────────
        // A dash in a table cell is only ever a database placeholder — "this field
        // exists and has no value". Printed next to a child who died in infancy it
        // reads as "this child never married, and we are noting the absence", which
        // is a small cruelty dressed as completeness. A blank cell says the same
        // thing without the editorial. So a cell that is nothing but a dash, an
        // en/em dash, or a bare hyphen renders EMPTY.
        let html = `<div class="table-scroll"><table class="w-full border-collapse my-0 text-sm${wideCls}"><thead><tr>`;
        for (const h of headers) {
          html += `<th class="bg-[var(--color-heading)] text-white font-sans font-semibold text-left px-2 py-1">${h}</th>`;
        }
        html += '</tr></thead><tbody>';
        for (let i = 2; i < rows.length; i++) {
          // DO NOT filter empty cells — dropping a blank cell shifts every
          // later cell one column left. Keep positional cells, render dash blanks empty.
          const cells = splitRow(rows[i]).slice(0, headers.length);
          html += '<tr>';
          for (const c of cells) {
            html += `<td class="px-2 py-0.5 border-b border-[var(--color-border)]">${isEmptyCell(c) ? '' : c}</td>`;
          }
          html += '</tr>';
        }
        html += '</tbody></table></div>';
        return html;
      }
    )
    // Convert bullet points
    .replace(/^[-*] (.+)$/gm, "<li class='ml-4 text-[var(--color-ink)]'>$1</li>")
    // Wrap consecutive <li> in <ul>. Skip our roster items: they carry a
    // child-item / marr-item class and are already positioned inside their own
    // list block. Wrapping them again produced <ul><ul><li class="child-item">
    // and an invalid tree (the second <ul> was the inner bullet list, converted
    // later in this chain, so it could not be matched here).
    .replace(/((?:<li(?![^>]*class="(?:child|marr)-item")[^>]*>.*?<\/li>\n?)+)/g, "<ul class='space-y-1 my-0'>$1</ul>")
    // Convert numbered lists
    .replace(/^\d+\.\s+(.+)$/gm, "<li class='ml-4 list-decimal text-[var(--color-ink)]'>$1</li>")
    // Wrap numbered <li> runs in <ol>. This MUST run after the conversion above:
    // the <ul> pass at line ~249 only sees bullet <li>s, so numbered <li>s were
    // emitted with no list parent at all (111 pages, 436 orphan <li> site-wide).
    .replace(/((?:<li(?=[^>]*list-decimal)[^>]*>.*?<\/li>\n?)+)/g, "<ol class='space-y-1 my-0' style='list-style:decimal'>$1</ol>")
    // Images: ![alt](path) — now handles blockquote-stripped markdown.
    // FIXED 2026-12-18: `[^\]]*` stopped at the first "]" in the ALT text, so an alt
    // containing a bracketed word (e.g. "aged [worn] years", esther-jane-telfer-1834)
    // never matched the image pass and left raw `![...](...)` markdown on the page.
    // Alt may now contain balanced brackets; match lazily up to the "](" that opens
    // the path. Same markdown rule as links (balanced parens already handled below).
    .replace(/!\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\(([^)]+)\)/g, (match, alt, src) => {
      if (src.match(/\.(jpg|jpeg|png|gif|webp)$/i)) {
        const imgSrc = src.startsWith("/") ? `${BASE}${src.replace(/^\//, "")}` : `${BASE}${src}`;
        // The alt is vault markdown (it can hold [[wikilinks]], **bold** and plain
        // double quotes). Emitting it raw broke the attribute on 36 pages: the quote
        // ended alt="..." early and the rest of the sentence became bogus attributes
        // (esther-jane-telfer-1834, amy-telfer-1884, charles-farrow-1836, … — 2026-12-18).
        // Escape for the attribute, and print a clean caption from the same text.
        const altPlain = stripWikiLinks(alt).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        return `<figure class="my-0"><img src="${imgSrc}" alt="${altPlain}" class="rounded-lg max-w-full" loading="lazy" /><figcaption class="text-xs text-[var(--color-muted)] mt-1">${altPlain}</figcaption></figure>`;
      }
      return `<a href="${BASE}${src.replace(/^\//, "")}" class="wiki-link" target="_blank">${alt || src}</a>`;
    })
    // Regular links
    // FIXED 2026-11-05: `[^)]+` stopped at the FIRST ")" in the URL, so
    // [BLANGY-TRONVILLE (6).JPG](https://commons.wikimedia.org/wiki/File:BLANGY-TRONVILLE_(6).JPG)
    // rendered as href=".../File:BLANGY-TRONVILLE_(6" — a live 404 citation on
    // Arthur Clifford Stribling's page, and the same shape hits any URL with
    // parentheses (Wikipedia disambiguation pages especially). Balanced match:
    // the target may contain the same number of "(" and ")" it opens. Markdown's
    // own rule. The trailing \)? consumes the real closing paren.
    .replace(/(!?)\[([^\]]+)\]\(((?:[^()]|\([^()]*\))+)\)/g, (m, bang, text, href) =>
      bang ? m : `<a href="${href}" class="wiki-link" rel="noopener">${text}</a>`)
    // Convert paragraphs (double+ newlines) — collapse to single marker
    .replace(/\n\n+/g, "__PARA_BREAK__")
    // Line breaks (single newlines within paragraphs)
    .replace(/\n/g, "<br>");

  // Split on paragraph breaks, wrap only text segments in <p>, leave block elements alone
  const BLOCK_ELEMENTS = /^(<(?:h[1-6]|ul|ol|li|figure|blockquote|hr|table|div|p)[^>]*>)/i;
  const segments = html.split("__PARA_BREAK__");
  html = segments.map(seg => {
    const trimmed = seg.trim();
    if (!trimmed) return "";
    // If segment starts with a block element, leave it alone
    if (BLOCK_ELEMENTS.test(trimmed)) return trimmed;
    // Otherwise wrap in paragraph
    return `<p class='mb-0 text-[var(--color-ink)] leading-relaxed'>${trimmed}</p>`;
  }).join("");

  // Fix any double <p> nesting
  html = html.replace(/<p[^>]*>\s*<p[^>]*>/g, "<p>");
  html = html.replace(/<\/p>\s*<\/p>/g, "</p>");

  // Strip <br> garbage: start/end of output, inside <p> boundaries, and adjacent to block elements
  html = html.replace(/^(<br>)+/i, "");
  html = html.replace(/(<br>)+$/i, "");
  // Strip <br> from start of <p> tags
  html = html.replace(/<p([^>]*)>(<br>)+/gi, "<p$1>");
  // Strip <br> from end of <p> tags
  html = html.replace(/(<br>)+<\/p>/gi, "</p>");
  // Remove <br> immediately before/after block elements (including li siblings)
  html = html.replace(/(<br>)+\s*(<(?:h[1-6]|table|figure|ul|ol|hr|li)[^>]*>)/gi, "$2");
  html = html.replace(/(<\/(?:h[1-6]|table|figure|ul|ol|li)>)\s*(<br>)+/gi, "$1");
  // Strip <br> after <br> (consecutive break collapse)
  html = html.replace(/(<br>)+\s*(<br>)+/gi, "<br>");

  // The bullet-list regex earlier in this chain matches ANY run of <li>…</li>,
  // including the ones the children and marriage rosters already emit inside
  // their own <ul class="x-roster">. That produced <ul><ul><li class="child-item">
  // and an invalid list tree. Drop the injected wrapper so each roster keeps
  // exactly one list element.

  // Restore fenced transcriptions lifted out at the top of the chain.
  if (fenceStore.length) {
    html = html.replace(/\u0000FENCE(\d+)\u0000/g, (m, i) => fenceStore[Number(i)] || '');
  }

  return html;
}

// Exported so the relationship-link guard (scripts/validate-relationship-links.mjs)
// resolves names through EXACTLY this function instead of re-implementing it and
// drifting. The guard asserts a href only after resolving the same way the page does.
export function lookupSlug(name, people) {
  if (!name || !people) return null;

  // Relationship fields (parents/children/spouses/siblings) store SLUGS, not display
  // names (e.g. "john-smith", "francis-telfer-1809"). Resolve a direct slug match
  // first so sidebar relationship links work. Safe for body [[wiki-links]] too:
  // a display name like "John Smith" never equals a lowercase hyphenated slug.
  const directSlug = people.find(
    (p) => (p.slug || "").toLowerCase() === name.trim().toLowerCase()
  );
  if (directSlug) return directSlug.slug;

  // Extract birth year from name BEFORE stripping (e.g. "James Telfer (1796–1863)" → 1796)
  const yearMatch = name.match(/\((\d{4})/);
  const targetBirthYear = yearMatch ? parseInt(yearMatch[1]) : null;

  let clean = name.replace(/\([^)]*(?:\d|living|deceased|\?)[^)]*\)/g, "").trim().toLowerCase();

  // ── "b. ~1791" IS A BIRTH YEAR, NOT DECORATION (2026-10-25) ────────────
  // The strip above only removes brackets CONTAINING A DIGIT, so "Elisabeth
  // Telfer (b. ~1806, England)" kept its whole parenthetical and could never equal
  // a display_name. Worse, the year regex above is anchored to the bracket's first
  // character, so "b. ~1791" yields targetBirthYear = null even though the vault is
  // telling us exactly which John this is.
  //
  // Consequence, MEASURED not guessed: "John Telfer (b. ~1791, England)" matched no
  // exact display_name (four other men are called plain "John Telfer"), fell through
  // to array order, and returned john-telfer-1805 — a DIFFERENT MAN, born 14 years
  // later. A silently wrong link is the Neil Telfer defect.
  //
  // So: pull a birth year out of "b. YYYY" / "born YYYY" / "c. YYYY" / "~YYYY", strip
  // such an annotation from the comparable name, and use the year to pick the right
  // namesake.
  let annotatedBirth = null;
  const bMatch = name.match(/\([^)]*?\b(?:b\.|born|c\.|~|approx\.?)\s*~?\s*(\d{4})[^)]*\)/i);
  if (bMatch) {
    annotatedBirth = parseInt(bMatch[1], 10);
    clean = clean.replace(/\s*\([^)]*\b(?:b\.|born|c\.|~|approx\.?)[^)]*\)\s*/i, " ").replace(/\s+/g, " ").trim();
  }
  const wantedBirth = annotatedBirth ?? targetBirthYear;

  // Strip leading honorific titles so "Rev. Robert Haining" matches profile "Robert Haining".
  // Titles include a trailing period + space OR a bare space. Safe: only strips at the very
  // start; "Rev. Robert Haining" → "robert haining", never touches a surname or middle name.
  clean = clean.replace(
    /^(rev\.|reverend|dr\.|doctor|mr\.|mister|mrs\.|mrs|miss|missus|ms\.|ms|sir|madam|dame|lady|lord|prof\.|professor|capt\.|captain|sgt\.|sergeant|col\.|colonel|maj\.|major|fr\.|father|x\.?|h\.h\.)\s+/,
    ""
  ).trim();
  if (!clean) return null;

  // Collect ALL exact display_name matches first
  const exactMatches = people.filter(p => p.display_name?.toLowerCase() === clean);
  if (exactMatches.length === 1) return exactMatches[0].slug;
  if (exactMatches.length > 1) {
    // Among multiple exact matches, prefer by target birth year
    if (wantedBirth) {
      const yearExact = exactMatches.find(p => p.birth_year === wantedBirth);
      if (yearExact) return yearExact.slug;
      // The name matches several people and the ref names a year that NONE of them
      // carries. That person is not in the data: refuse rather than let array order
      // hand back a namesake (2026-10-25).
      if (annotatedBirth) return null;
    }
    // Prefer living over deceased
    const living = exactMatches.filter(p => p.is_living);
    if (living.length === 1) return living[0].slug;
    // Fall back to first (by slug sort / array order)
    return exactMatches[0].slug;
  }

  // Check aliases: a profile may carry alternate names that a wiki-link should
  // resolve to (e.g. "David Telfer" → profile "David Mark Kenneth Telfer-Merrick").
  // An alias is essentially another exact name, so match clean (post-trim) against it.
  const aliasMatches = people.filter(p =>
    Array.isArray(p.aliases) && p.aliases.some(a => a && a.toLowerCase() === clean)
  );
  if (aliasMatches.length === 1) return aliasMatches[0].slug;

  // Try first+last match
  const [first, ...rest] = clean.split(/\s+/);
  const last = rest.pop() || "";
  const matches = people.filter(p => p.first_name?.toLowerCase() === first && p.last_name?.toLowerCase() === last);
  if (matches.length === 1) return matches[0].slug;
  if (matches.length > 1) {
    // Prefer by birth year if we have one from the name
    if (wantedBirth) {
      const yearMatch = matches.filter(p => p.birth_year === wantedBirth);
      if (yearMatch.length === 1) return yearMatch[0].slug;
      if (annotatedBirth) return null;
    }
    // Prefer people with a matching middle name
    const middle = rest.join(" ").toLowerCase();
    if (middle) {
      const middleMatch = matches.filter(p => p.middle_name?.toLowerCase() === middle);
      if (middleMatch.length === 1) return middleMatch[0].slug;
    }
    // Prefer living people over deceased
    const living = matches.filter(p => p.is_living);
    if (living.length === 1) return living[0].slug;
    // Fall back to first match (alphabetical order in array)
    return matches[0].slug;
  }

  // Try last name match (for "Telfer" links etc.)
  for (const p of people) {
    if (p.last_name?.toLowerCase() === clean) return p.slug;
  }


  // FIX (Skippy, 2026-09-13): the vault note IS the truth and it is named with the family
  // naming convention ("Mary Ann (Gelligen) Dillon (1887-1954)"), while display_name carries the
  // shortened form ("Mary Ann Dillon") and omits married surnames the convention appends
  // (Tuck / Hucks / Radford / Grant / Roach). The parenthetical stripper above removes only
  // brackets CONTAINING A DIGIT, so the maiden-name bracket survives and the string-match finds
  // nothing - 35 body [[wiki-links]] across 24 profiles were degrading to plain text on the live
  // site. Fall back to the vault_file stem, which is the same name the author actually wrote.
  // Deliberately LAST, so every existing resolution wins first and no current link changes.
  // Index is built per call (people arrays are small) to avoid stale caches.
  // MUST stay identical in scripts/check-body-links.mjs (guard) and src/utils/format-body.mjs
  // (renderer): if the two diverge the guard stops mirroring what actually renders.
  const stemOf = (v) => (v || "").split("/").pop().replace(/\.md$/i, "");
  // Normalise BOTH sides the same way: drop the trailing "(dates)" the convention appends, and
  // drop a bare "(living)/(deceased)/(?)". The target arriving here has ALREADY had its year
  // bracket stripped by clean(), so the stem must lose its year too or the two can never meet.
  const normStem = (s) => s
    .replace(/\s*\([^)]*(?:\d|living|deceased|\?)[^)]*\)\s*$/i, "")
    .replace(/\s*\((?:living|deceased|\?)\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const targetStem = normStem(clean.trim());
  const stemMatches = people.filter((p) => normStem(stemOf(p.vault_file)) === targetStem && targetStem !== "");
  if (stemMatches.length === 1) return stemMatches[0].slug;
  if (stemMatches.length > 1) {
    if (wantedBirth) {
      const yearStem = stemMatches.find((p) => p.birth_year === wantedBirth);
      if (yearStem) return yearStem.slug;
    }
    const livingStem = stemMatches.filter((p) => p.is_living);
    if (livingStem.length === 1) return livingStem[0].slug;
    return stemMatches[0].slug;
  }

  return null;
}

/**
 * Generate relationship sidebar link objects ({ name, slug }) for a person's
 * parents/children/spouses/siblings arrays.
 *
 * Those arrays store SLUGS (e.g. "kylie-telfer"). We resolve each slug to its
 * person so the link href is clean AND the link TEXT shows the display name
 * (not the raw slug) — the same readable name format used everywhere else on
 * the site. Unresolvable slugs fall back gracefully (name=slug, no link).
 */
/**
 * Resolve [[Wiki Links]] inside a short string (role lines, subtitles) to
 * anchors. This is the lighter equivalent of formatBody's wiki-link pass —
 * roles are one-liners and must NOT be run through the full paragraph/heading
 * pipeline. Unresolvable links degrade to plain text (brackets stripped).
 */
export function inlineLinks(text, people) {
  if (!text) return "";
  const BASE = import.meta.env.BASE_URL || "/";
  return text
    .replace(/\[\[([^\]]+)\|([^\]]+)\]\]/g, (match, link, alias) => {
      const slug = lookupSlug(link.trim(), people);
      if (slug) return `<a href="${BASE}people/${slug}/" class="wiki-link">${alias.trim()}</a>`;
      return alias.trim();
    })
    .replace(/\[\[([^\]]+)\]\]/g, (match, link) => {
      const slug = lookupSlug(link.trim(), people);
      if (slug) return `<a href="${BASE}people/${slug}/" class="wiki-link">${link.trim()}</a>`;
      return link.trim();
    })
    // Inline EMPHASIS — the role/tagline line is vault markdown like everything
    // else, but this lighter path never ran the bold/italic passes that formatBody
    // applies to paragraph bodies. So "**Role:** Daughter of … **single physical
    // link** …" reached the page with its asterisks intact, and readers saw raw
    // "**" on 26 of 400 person pages (itc-20261024-1). A one-liner is still
    // markdown; convert it here. Bold BEFORE italic so "**x**" is not eaten as
    // two nested italics. Asterisks inside an existing <a> are left alone.
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`\n]+?)`/g, (m, body) => `<code>${body.replace(/\s+/g, " ").trim()}</code>`)
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
}

/**
 * Strip wiki-link markup from a string down to plain text (no HTML). Used for
 * attribute values (data-role filters) where anchors are invalid — turns
 * `[[Name (y)–(z)]]` and `[[Link|Alias]]` into `Name (y)–(z)` / `Alias`.
 */
export function stripWikiLinks(text) {
  return String(text ?? "").replace(/\[\[([^\]|]+(?:\|[^\]|]+)?)\]\]/g, (m, inner) => {
    const [, alias] = inner.split("|");
    return alias || inner;
  }).replace(/[\[\]]/g, "")
    // Markdown emphasis and code markers are vault syntax, not prose. Family sheets
    // and search rows print these strings straight to the page (no formatBody pass),
    // so roles like `known as **"Jack"**` and `- **Accident:** …` reached the reader
    // with raw asterisks (families telfer/bosanquet/… — 2026-12-18).
    // Bold before italic so "**x**" is not eaten as two nested italics.
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`\n]+?)`/g, "$1")
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1$2")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Build a CAPTION for a photo — a short, human line — from the alt text.
 *
 * Why this exists (Mark, 4 Nov 2026): the gallery used to print img.alt as the
 * <figcaption>. Alt text is written for a machine that cannot see the picture:
 * it leads with "Photograph of", spells out who is in the frame at length, and
 * often repeats the file's own description. Printed verbatim as a caption it
 * reads like a caption that forgot it was a caption, and it duplicates the alt
 * attribute — screen readers then announce the same sentence twice.
 *
 * The rules, in order:
 *   1. Drop the mechanical opening ("Photograph of", "Portrait of", "Image of",
 *      "Picture of", "Photo of") — the reader can see it is a photograph.
 *   2. If the caption would just restate the person's own name, return "" — the
 *      page is already titled with their name, so the caption adds nothing.
 *   3. Trim to the first sentence, and to a sane length at a word boundary.
 *   4. Keep any wiki links inside the remaining text so captions can still name
 *      relatives as clickable links.
 */
export function captionFor(alt, linkify, ownerName = "") {
  const raw = stripWikiLinks(alt).trim();
  if (!raw) return "";

  // 1. mechanical opening
  let s = raw.replace(/^(?:a\s+)?(?:black[- ]and[- ]white\s+|sepia\s+|colour\s+|color\s+)?(?:photograph|photo|portrait|image|picture|daguerreotype|ambrotype|carte[- ]de[- ]visite|snapshot)\s+(?:of|showing)\s+/i, "");
  s = s.replace(/^(?:photograph|photo|portrait|image|picture)\s*[:\-–—]\s*/i, "");
  s = s.trim();

  // 2. the caption is not worth printing if it only names the subject
  const norm = (x) => x.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  if (ownerName && norm(s) === norm(ownerName)) return "";
  if (!s) return "";

  // 3. first sentence only, capped
  const firstSentence = s.split(/(?<=[.!?])\s+/)[0] || s;
  let out = firstSentence.replace(/[.\s]+$/, "").trim();
  const MAX = 160;
  if (out.length > MAX) {
    const cut = out.slice(0, MAX);
    const atWord = cut.replace(/\s+\S*$/, "");
    out = (atWord.length > 80 ? atWord : cut) + "…";
  }

  // 4. re-link any names still present
  return linkify ? linkify(out) : out;
}

// Derive a lifespan fresh from the display fields, so a stale stored `lifespan`
// string can never leak a wrong "?" onto a relationship row (the Allen defect:
// birth 1956 recorded but chip still read "? – 2015"). Mirrors the sanitize
// reconciliation exactly. birth_year_display / death_year_display are always
// populated (hold "~" circa, "living", "?" honestly) → lossless, never drops "~".
function derivedLifespan(p) {
  // A missing year is a GAP — never "?" (reads as "died, eventually"), never
  // "living" (asserts life today). Mark's ruling 30 Oct 2026. Both years → range;
  // one → "b. YYYY" / "d. YYYY"; neither → "Dates unknown" — the gap NAMED, not
  // hidden: a deceased relative with no recorded year must not read as a bare
  // name (that is the 2026-08-24 defect the relationship-link guard exists for),
  // and must not print a "?" date either. A living person with no year draws no
  // chip at all: we assert nothing about someone living.
  // This must agree with dLifespan() in pages/people/[slug].astro, because the
  // relationship-links guard asserts the row's chip equals the page's lifespan.
  const b = String(p.birth_year_display ?? "").trim();
  const d = String(p.death_year_display ?? "").trim();
  if (b && d) return `${b} – ${d}`;
  if (b) return `b. ${b}`;
  if (d) return `d. ${d}`;
  return p.is_living === true ? "" : "Dates unknown";
}

/**
 * ── GENERATION SANITY FOR RAW NAME REFS (2026-10-25) ──────────────────────────
 *
 * `lookupSlug` is a NAME matcher with no biology in it. The graph builder has had a
 * generation gate since the Neil Telfer defect (a father who died 59 years before
 * his son was born) — but a RAW NAME left in a relationship array never goes back
 * through that builder, so the RENDERER resolved it by name alone and linked it.
 *
 * Measured on live data, before this gate existed:
 *   • david-parker-1822 (b.1822).parents → "Hugh Parker" → hugh-parker-1859,
 *     his own SON, born 37 years after him.
 *   • robert-telfer-1835 (b.1835).children → "Francis John Burton Telfer"
 *     → francis-telfer-1768, born 67 years BEFORE him.
 *   • james-telfer-1858 (b.1858).siblings → "Margaret Rutherford Telfer"
 *     → margaret-telfer-1801, born 57 years earlier.
 *   • joseph-march-1797 (b.1797).children → "Joseph March" → joseph-march-1767,
 *     his own FATHER rendered as his child.
 *
 * Each of those printed a confident, clickable link asserting a family fact that is
 * impossible. A wrong link is worse than no link: it is a fabrication with a URL.
 *
 * Deliberately NOT a full date gate — the builder owns biology. This only catches the
 * blatant, undeniable case: a person can never be their own ancestor, a parent/child
 * edge can never run backwards, and a sibling can never be two generations away.
 * Undated people are never judged; absence of dates is not evidence.
 */
export function generationPlausible(relation, subject, candidate) {
  if (!subject || !candidate) return true;
  const sBorn = subject.birth_year, cBorn = candidate.birth_year;
  if (sBorn == null || cBorn == null) return true;   // undated: no evidence, allow
  const gap = sBorn - cBorn;                          // positive = candidate older
  // A parent must still have been ALIVE when the child was conceived. This is the
  // Neil Telfer case exactly: his father was written as "John Ernest Telfer", which
  // is john-telfer-1877 — born 1877 and died 1877 — for a boy born in 1936. The birth
  // gap alone (59 years) sat inside the window below, so the link survived. Dying
  // 59 years before the child's birth is not a large gap, it is an impossibility.
  const cDied = candidate.death_year;
  if (relation === 'parents') {
    if (cDied != null && cDied < sBorn - 1) return false;
    // A parent must be older — by at least a decade in this family's records — and
    // not so much older that the link is plainly cross-generational.
    return gap >= 10 && gap <= 60;
  }
  if (relation === 'children') {
    // The CHILD must be born while the subject was alive.
    const sDied = subject.death_year;
    if (sDied != null && cBorn > sDied + 1) return false;
    return gap <= -10 && gap >= -60;
  }
  if (relation === 'siblings') {
    return Math.abs(gap) <= 30;
  }
  return true; // spouses: age spreads are real, never judged here
}

export function getLinksForRelationships(relationshipNames, allPeople, context = null) {
  const subject = context?.subject || null;
  const relation = context?.relation || null;
  return relationshipNames.map((entry) => {
    // A WITHDRAWN relative (privacy strip) arrives as { plain_name } — the
    // person has no page, so this renders as plain text with NO link. Set
    // deliberately: a father's page must still name his children.
    if (entry && typeof entry === "object") {
      const plain = entry.plain_name || entry.name || "";
      return { name: plain, slug: null, lifespan: undefined, plain: true };
    }
    const person = allPeople.find((p) => (p.slug || "") === entry.trim());
    if (person) return { name: person.display_name, slug: person.slug, lifespan: derivedLifespan(person) };
    // A RAW NAME WITH EXPLICIT YEARS IS NEVER RE-RESOLVED (fixed 2026-10-24).
    // The pipeline writes a raw display name into a relationship field only when
    // it REFUSED to bind that ref. Two refusals exist and they need opposite
    // handling:
    //
    //   1. UNDATED raw name — the vault gave nothing but a name, and the name did
    //      not match exactly one profile. Nothing was disproved, it merely could
    //      not be proven: "James Cowan", "Andrew Telfer". These legitimately
    //      re-resolve; the guard below would otherwise hide 30 real relatives.
    //
    //   2. YEARS ON THE NAME — "John Ernest Telfer (1877-1877)",
    //      "Adam Murray (1812-1882)". The years ARE the evidence that let the
    //      pipeline test the candidate and reject it. Re-binding such a ref by
    //      bare name is how Neil Ronald Telfer (b.1936) was handed a father who
    //      died 59 years before he was born: `lookupSlug` is a pure NAME matcher
    //      with no dates, so it cheerfully overruled the gate. It must not.
    //
    // So: dates present ⇒ plain text, always. No dates ⇒ resolve, as before.
    //
    // FIXED 2026-10-25: the rule above was over-broad and it broke 12 real links.
    // A NON-LIFESPAN PARENTHETICAL IS PART OF THE NAME, not evidence of refusal.
    // "John Telfer (b. ~1791, England)" carries a birth PLACE and a "~" — that is a
    // disambiguator the vault author wrote to distinguish him from other Johns, and
    // `lookupSlug` resolves it correctly. But the old test (`\d{3,4}` inside any
    // parenthetical) saw the 1791, classified the ref as a REJECTED lifespan, and
    // printed the man as plain text on his sister's page — a real relative silently
    // unlinked, while his page linked fine the other way.
    //
    // Only a PROPER LIFESPAN is evidence of refusal: (1877–1877), (1812-1882),
    // (1853–1853) — year, dash, year/death-word. A "(b. ~1791, England)" or
    // "(fl. 1998)" style annotation denotes identity and must be resolved.
    const LIFESPAN_SHAPE = /\(\s*~?\d{4}\s*[–-]\s*(?:\d{4}|living|\?)\s*\)/;
    const hasYears = LIFESPAN_SHAPE.test(entry);
    if (hasYears) {
      // Show the bare name: the years belonged to the candidate the gate
      // REJECTED, so printing them beside this person would assert the very
      // match that was refused.
      //
      // FIXED 2026-10-25: the old strip removed EVERY dated parenthetical and
      // collapsed all whitespace, which turned `Jean "Jane" Lawrie (1836–1914)`
      // into `Jean "Jane" Lawrie` — and the guard's text is what a reader sees.
      // Strip only a TRAILING lifespan, so the name the vault author wrote is
      // preserved verbatim and only the refused annotation goes.
      const bare = entry.replace(/\s*\(\s*~?\d{4}\s*[–-]\s*(?:\d{4}|living|\?)\s*\)\s*$/, "").trim();
      return { name: bare || entry, slug: null, lifespan: undefined, plain: true };
    }
    // EXPLICIT "NO PROFILE" MARKER (2026-10-28). The researcher can assert in the vault
    // that a named relative has no record and must not be linked — "Elisabeth Telfer
    // (bap. 1774, no profile)". The data layer now honours that, but the render layer was
    // still resolving the name on its own and emitting a real <a href>. That is the same
    // wrong-person link one level down: Thomas Telfer's daughter, baptised 1774, rendered
    // as a link to a woman born in England in 1806. Print the name, refuse the link.
    if (/no[-\s]profile|do not link|not the same person/i.test(entry)) {
      return { name: entry, slug: null, lifespan: undefined, plain: true };
    }
    // Not a slug and not a refused dated ref — try resolving a display-name/
    // wiki-link to a slug, keep the original text as the link label.
    const slug = lookupSlug(entry, allPeople);
    let linkedLifespan;
    if (slug) {
      const linked = allPeople.find((p) => p.slug === slug);
      // ── THE LAST LINE OF DEFENCE (2026-10-25) ──────────────────────────────
      // A name match is not a relationship. If the name resolved but the DATES make
      // the claim impossible, print the name and refuse the link. This is where a
      // father stops being rendered as his son's child, and where a man born 67
      // years after another stops being his father. See generationPlausible().
      if (linked && !generationPlausible(relation, subject, linked)) {
        return { name: entry, slug: null, lifespan: undefined, plain: true };
      }
      if (linked) linkedLifespan = derivedLifespan(linked);
    }
    if (!slug) return { name: entry, slug: null, lifespan: undefined, plain: true };
    return { name: entry, slug, lifespan: linkedLifespan };
  });
}
