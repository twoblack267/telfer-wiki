#!/usr/bin/env node
/**
 * check-photo-captions.mjs — Telfer Wiki photo-caption guard (Skippy, 2026-12-08)
 * ──────────────────────────────────────────────────────────────────────────────
 * WHY IT EXISTS
 *   Mark, 2026-12-08: "make all the captions underneath professional but natural
 *   ... they look a bit AI generated", then "how can we make sure this happens
 *   from now on". A one-off rewrite is not a guarantee. This guard is the
 *   guarantee: it fails the build when any of the caption defects below return.
 *
 * THE THREE DEFECT CLASSES IT PREVENTS (all three actually shipped, and all
 * three were invisible to every existing guard):
 *
 *   C1  CAPTION DETACHED FROM ITS PHOTO.
 *       convert-markdown.mjs only adopts the next line as a caption when the
 *       line IMMEDIATELY below the embed is one whole italic phrase. A blank
 *       line in between silently kills the caption, and the rendered page falls
 *       back to a filename stub. 50 captions on the site were in this state.
 *       → Checked in the VAULT, because only the source shows the adjacency.
 *
 *   C2  FILENAME USED AS THE CAPTION.
 *       The converter's fallback is basename minus extension, split on [-_].
 *       So "Esther telfer kent 8701312" appeared under a portrait: a machine
 *       string doing a human's job. 7 images were in this state.
 *       → Checked in the BUILT HTML, because the fallback happens at convert
 *         time and only the rendered figcaption proves what a reader sees.
 *
 *   C3  FIGURE WITH NO CAPTION AT ALL.
 *       format-body.mjs captionFor() deliberately returns "" when the caption
 *       only names the subject ("Carissa Telfer."), and the template then emits
 *       <figure> with no <figcaption>. Perfectly valid HTML, silently captionless.
 *       → Checked in the BUILT HTML by counting figures against figcaptions.
 *
 * WHY BUILT HTML AND NOT SOURCE, FOR C2/C3
 *   The same rule the presentation guard learned: grepping the source proves what
 *   the data says, not what the visitor sees. Caption adoption, name-suppression,
 *   truncation to 160 chars — all happen downstream of the vault. Measuring the
 *   dist output is the only measurement that cannot be fooled.
 *
 * USAGE
 *   node scripts/check-photo-captions.mjs            # vault + dist
 *   node scripts/check-photo-captions.mjs --dist d   # alternate dist
 *   node scripts/check-photo-captions.mjs --vault v  # alternate vault People dir
 *   node scripts/check-photo-captions.mjs --json
 * Exit 0 = clean, 1 = violations (grouped by class, each named with page + detail).
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { homedir } from 'node:os';

const ROOT = process.cwd();
const argOf = (flag, dflt) => {
  const i = process.argv.indexOf(flag);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const DIST = argOf('--dist', join(ROOT, 'dist'));
const VAULT = argOf('--vault',
  join(homedir(), 'ObsidianVault', 'Family History', 'People'));
const JSON_OUT = process.argv.includes('--json');

const violations = { C1: [], C2: [], C3: [] };

// ── C1: caption must sit DIRECTLY under its embed, with no blank line ────────
// Mirrors convert-markdown.mjs exactly: one whole italic phrase, nothing else on
// the line, and the line must not itself be an embed or a heading.
const ITALIC = /^\*(?!\*)(.+?)\*$/;
const EMBED = /!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/;

function checkVault() {
  if (!existsSync(VAULT)) {
    // In CI the vault is NOT checked out — only this repo is. C1 is unobservable
    // there, but C2/C3 read dist/, which CI does build, so they still run.
    // Saying so out loud beats a silent skip: a green tick must never imply
    // that a check ran when it did not.
    console.log(`[photo-captions] C1 SKIPPED — vault not present (${VAULT}).` +
      ` C2/C3 still enforced against dist/.`);
    return null;
  }
  let files = 0;
  for (const f of readdirSync(VAULT)) {
    if (!f.endsWith('.md')) continue;
    files++;
    const lines = readFileSync(join(VAULT, f), 'utf8').split('\n');
    // only the body matters; frontmatter embeds are not rendered as figures
    let inFm = lines[0]?.trim() === '---';
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (inFm) { if (i > 0 && ln.trim() === '---') inFm = false; continue; }
      const t = ln.trim();
      if (!t || !/^!\[\[|^!\[/.test(t)) continue;
      if (!EMBED.test(t)) continue;

      // Only `![[wikilink]]` embeds use the italic-caption-below convention.
      // Standard markdown `![desc](path)` carries its own alt text and needs no
      // caption line — flagging those is a false positive (confirmed against
      // built HTML: alt renders verbatim). Skip them entirely.
      if (!/^!\[\[/.test(t)) continue;

      const next = lines[i + 1];
      const nextT = next === undefined ? '' : next.trim();

      // A). blank line directly under the embed → caption cannot attach.
      if (nextT === '') {
        // walk past blanks; is there an italic caption waiting beyond?
        let j = i + 1;
        while (j < lines.length && lines[j].trim() === '') j++;
        const beyond = lines[j] === undefined ? '' : lines[j].trim();
        const waiting = ITALIC.test(beyond) ? beyond.slice(1, -1) : null;
        violations.C1.push({
          page: f, line: i + 1,
          detail: waiting
            ? `BLANK LINE between embed and caption — caption "${waiting.slice(0, 60)}" on line ${j + 1} will NOT attach; page renders a filename stub`
            : 'BLANK LINE under embed and no caption follows (filename will be used)',
        });
        continue;
      }
      // B). next line is not a caption at all (another embed, heading, prose).
      if (ITALIC.test(nextT)) {
        const body = nextT.slice(1, -1);
        // C2-partial at source: does the "caption" look like a filename?
        if (looksLikeFilename(body)) {
          violations.C2.push({
            page: f, line: i + 2,
            caption: body,
            detail: 'caption is a filename stub, not prose',
          });
        }
      } else if (!/^!\[\[|^!\[/.test(nextT) && !/^#/.test(nextT) && !/^>/.test(nextT) && !/^\|/.test(nextT)) {
        violations.C1.push({
          page: f, line: i + 1,
          detail: `embed is followed by non-caption line (file fallback will be used): "${nextT.slice(0, 70)}"`,
        });
      }
      // NOTE: next line being another embed / heading / table is legitimate —
      // those images are deliberately uncaptioned or captioned further down by
      // an explicit structure. Only blank-then-caption and plain prose are errors.
    }
  }
  return files;
}

// A caption is "a filename stub" when it is the converter's fallback shape:
// basename minus extension, split on [-_], lightly capitalised. That shape has
// NO real prose in it: no lowercase function words, no sentence punctuation.
// The distinguishing feature is not digits (dates are legitimate) but the total
// absence of connective words — "Esther telfer kent 8701312" vs
// "Grave of Esther Telfer Kent (1870–1930), Mitcham cemetery".
const STOPWORDS = /\b(of|the|and|in|at|on|to|with|from|for|his|her|their|who|was|were|is|are|by|as|a|an)\b/i;
function looksLikeFilename(s) {
  const t = s.trim();
  if (!t) return false;
  if (/[.!?,;:]/.test(t)) return false;          // real punctuation = prose
  if (STOPWORDS.test(t)) return false;           // connective words = prose
  if (/\d{4,}/.test(t)) return true;             // digit-run with no prose around it
  if (/_/.test(t)) return true;                  // "Penny_Telfer_wedding"
  // no punctuation, no connectives: stub-shaped if it starts lowercase or is
  // just a bare name plus nothing else
  return /^[a-z]/.test(t) || t.split(/\s+/).length <= 4;
}

// ── C2/C3: measure the BUILT pages ───────────────────────────────────────────
function checkDist() {
  const PEOPLE = join(DIST, 'people');
  if (!existsSync(PEOPLE)) {
    console.error(`[photo-captions] no dist/people under ${DIST} — run astro build first`);
    process.exit(1);
  }
  let pages = 0, figures = 0, captions = 0;
  for (const d of readdirSync(PEOPLE, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const html = join(PEOPLE, d.name, 'index.html');
    if (!existsSync(html)) continue;
    const h = readFileSync(html, 'utf8');
    const nFig = (h.match(/<figure\b/g) || []).length;
    if (nFig === 0) continue;
    pages++;

    const caps = [...h.matchAll(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/g)]
      .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    figures += nFig;
    captions += caps.length;

    // C3: figure without figcaption
    if (caps.length < nFig) {
      violations.C3.push({
        slug: d.name, figures: nFig, captions: caps.length,
        detail: `${nFig - caps.length} figure(s) render with NO caption (captionFor returned "")`,
      });
    }
    // C2 at render time
    for (const c of caps) {
      if (looksLikeFilename(c)) {
        violations.C2.push({
          slug: d.name, caption: c.slice(0, 90),
          detail: 'rendered caption is a filename stub, not prose',
        });
      }
    }
  }
  return { pages, figures, captions };
}

// ── run ──────────────────────────────────────────────────────────────────────
const vaultFiles = checkVault();
const rendered = checkDist();

const total = violations.C1.length + violations.C2.length + violations.C3.length;

if (JSON_OUT) {
  console.log(JSON.stringify({
    ok: total === 0, vaultFiles, ...rendered, violations,
  }, null, 2));
} else if (total === 0) {
  console.log(`[photo-captions] OK — ${rendered.pages} pages, ` +
    `${rendered.figures} figures, ${rendered.captions} captions, 0 missing; ` +
    (vaultFiles == null
      ? `C1 not checked here (vault absent).`
      : `${vaultFiles} vault files clean.`));
} else {
  console.error('\n── PHOTO CAPTION GUARD ─────────────────────────────────────');
  console.error(`  vault profiles scanned : ${vaultFiles}`);
  console.error(`  pages with figures     : ${rendered.pages}`);
  console.error(`  figures / captions     : ${rendered.figures} / ${rendered.captions}`);
  console.error(`  violations             : ${total}`);
  const show = (cls, title, rows, fmt) => {
    if (!rows.length) return;
    console.error(`\n  ${cls} — ${title}  (${rows.length})`);
    for (const r of rows.slice(0, 25)) console.error(`    • ${fmt(r)}`);
    if (rows.length > 25) console.error(`    … ${rows.length - 25} more`);
  };
  show('C1', 'CAPTION DETACHED FROM ITS PHOTO (vault)', violations.C1,
    (r) => `${r.page}:${r.line} — ${r.detail}`);
  show('C2', 'FILENAME USED AS A CAPTION', violations.C2,
    (r) => `${r.slug || r.page}${r.line ? ':' + r.line : ''} "${r.caption}"`);
  show('C3', 'FIGURE WITH NO CAPTION', violations.C3,
    (r) => `${r.slug} — ${r.detail}`);
  console.error('\n  A caption belongs on the line DIRECTLY under its embed, as one');
  console.error('  italic phrase:  *Plain sentence about the photograph.*');
  console.error('  No blank line. No bold, no nested *emphasis*, no "> " prefix.');
  console.error('  See scripts/convert-markdown.mjs captionOrFilenameAlt().\n');
}

process.exit(total === 0 ? 0 : 1);
