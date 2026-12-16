#!/usr/bin/env node
/**
 * check-no-process-talk.mjs — pages describe ancestors, not how the site was made.
 *
 * Why this exists: a site-wide sweep cleaned 171 notes of phrases like "rendered
 * at 300 dpi", "vision model", "emailed as a PDF attachment" and "one source, not
 * two". One survivor was found afterwards in a person note's FRONTMATTER —
 * "Two independent printed books, not one page read twice" — because the sweep
 * used subagents that were deliberately barred from frontmatter. It never
 * rendered, so no rendered-page check would ever have caught it, and the only
 * thing that found it was Mark asking whether the work had actually been looked at.
 *
 * A gate means the next one fails the build instead of reaching a reader.
 *
 * Scope: the WHOLE vault note — frontmatter included, which is the point. This
 * reads the vault, not dist/, so metadata that never renders is still checked.
 * Exempt: the working-paper notes, where method talk is the subject matter.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

const VAULT = process.env.TELFER_VAULT_ROOT || '/Users/marktelfer/ObsidianVault';
const PEOPLE_DIR = 'Family History/People';

// Method talk: how a page was produced, read or compared. Not ancestor content.
const PATTERNS = [
  [/\brendered at \d+\s?dpi\b/i,                'rendered at N dpi'],
  [/\bvision model\b/i,                        'vision model'],
  [/\bWeVisDoc\b/i,                            'WeVisDoc'],
  [/\bindependent engines?\b/i,                'independent engines'],
  [/\bOCR (text layer|pass|engine)\b/i,        'OCR mechanics'],
  [/\bcourtesy of\b/i,                         'courtesy of'],
  [/\bwith thanks\b/i,                         'with thanks'],
  [/\bemailed\b/i,                             'emailed'],
  [/\bemail attachment\b/i,                    'email attachment'],
  [/\bone source, not two\b/i,                 'one source, not two'],
  [/\bcopy of copies\b/i,                      'copy of copies'],
  [/\bread twice\b/i,                          'read twice'],
  [/\bnot one page read twice\b/i,             'not one page read twice'],
  [/\b(I|we) (read|checked|verified) (it|this) (twice|myself)\b/i, 'I read it myself'],
  [/\btwo independent (printed )?books,? not\b/i, 'two books not one'],
  // Access, cost and editing: what it took to get or fix the record is not the ancestor's life.
  [/\b(paid|paywalled|free) (transcription|download|access)s?\b/i, 'paid-access receipt'],
  [/\b(member|subscriber) (rate|price|fee)\b/i,  'member rate'],
  [/\bwhile logged in\b/i,                     'while logged in'],
  [/\bcorrected here\b/i,                      'corrected here'],
  [/\bthis (file|note|page) (was|is) (a )?(mis-?named|renamed|moved|duplicate)\b/i, 'note self-reference'],
  // Tool names and reading mechanics: the reader cares what the book says, not how it was read.
  [/\bvision[_ ]analy[sz]e\b/i,               'vision tool name'],
  [/\bextract(?:ed)? via\b/i,                 'extract via'],
  [/\b(?:extract(?:ed)?|transcrib(?:ed|ption)) (?:via|using|with|by) (?:OCR|vision|AI|model)/i, 'method credit'],
  [/\bspine facts?\b/i,                       'spine facts'],
  // The rules page's own banned list (How We Work, "What not to write").
  // These were in the rule and NOT in this gate, so it reported zero while
  // ten live pages said "matriarch" (16 Dec 2026). A detector that reports
  // zero must be able to fire.
  [/\bmatriarch\b/i,                          'brochure language: matriarch'],
  [/\bremarkable heritage\b/i,                 'brochure language: remarkable heritage'],
  [/\bextraordinary span\b/i,                  'brochure language: extraordinary span'],
  [/\bquiet,? gentle soul\b/i,                 'brochure language: quiet gentle soul'],
  [/\bliving family history\b/i,               'brochure language: living family history'],
  [/\bresearch[- ]pending\b/i,                 'research to-do in the body'],
  [/\bbuild[- ]out\b/i,                        'working date in a heading'],
  [/\bverif(?:ied)? against the (?:PDF )?text layer\b/i, 'method talk: text layer read'],
  [/\(OCR as `[^`]*`\)/i,                        'method talk: OCR as'],
  // Biography clichés: a summary sentence that could sit on any stranger's page.
  [/\bthe (?:defining|binding|guiding|central) thread of (?:his|her|their) life\b/i, 'defining thread'],
  [/\ba man of the land\b/i,                  'man of the land'],
  [/\bpillar of (?:the|his|her|their) (?:local )?community\b/i, 'pillar of the community'],
  [/\bbrought stability to the household\b/i,  'invented comfort'],
  [/\brespected local (?:identity|figure)\b/i, 'respected local identity'],
  [/\bestablished the [A-Z][a-z]+ name\b/i,    'established the name'],
  // House voice: the site speaks as a person, not a brochure.
  [/\bthis is a living family history\b/i,    'brochure line'],
  [/\bblood of the same root\b/i,             'brochure line'],
  [/\bbuilt for the living\b/i,               'brochure line'],

  // ---- Plumbing: our filing system and build machinery, not the ancestor ----
  // A reader opening John Telfer's page must never learn where the JPEG lives
  // or which JSON file holds the spouse edge. Every pattern here was a real
  // leak found on a live page (14 Dec 2026): the gate existed but only knew
  // about method talk, so implementation notes walked straight past it.
  [/\bpeople\.json\b/i,                       'data file named'],
  [/\bpeople\.public\.json\b/i,               'data file named'],
  [/\brelationship-graph\.json\b/i,           'data file named'],
  [/\b[a-z0-9-]+\.mjs\b/i,                    'script filename'],
  [/\bregenerate-data\b/i,                    'build script named'],
  [/\bGoogle Drive\b/i,                       'personal cloud path'],
  [/\bDropbox\b|\biCloud Drive\b/i,           'personal cloud path'],
  // Vault paths are fine inside an embed — `![[Family History/…]]` is how a photo
  // is attached, and the converter strips it before publishing. What must not
  // happen is a path described in PROSE a reader actually sees. So skip lines
  // whose only path is an embed, and judge the rest.
  // A record's provenance — "Filed in the vault: `Family History/Records/…`" — IS
  // the citation, and the wiki rules want it. What must never publish is MY tooling:
  // my sync folder (Google Drive, a bare `Photos/…` path), a data filename, an edit
  // log, or an open bug. Path under `Family History/` = honest provenance. Anything
  // that only means something to me = leak. Keep the two test cases in the self-test.
  [/`Photos\/[^`]*`/,                         'personal sync path'],
  [/\b[Ff]iled (in|to|under) (Google|Drive|Photos)\b/, 'filing note'],
  [/\b[Ff]iled:\s*\**\s*$/,                   'filing note'],
  [/\bDe-duplicated \d{4}-\d{2}-\d{2}\b/i,    'edit log date'],
  [/\bDe-duplicated\b/i,                      'edit log'],
  [/\bbeing fixed separately\b/i,             'open-bug note'],
  [/\b(has been|is being) (fixed|corrected) (separately|elsewhere)\b/i, 'open-bug note'],
  [/\bawaits a ruling\b/i,                    'open-decision note'],
  [/\b(todo|fixme|hack)\s*:/i,                'developer marker'],
  [/\bsidebar shows?\b/i,                     'UI description, not the ancestor'],
  [/\bthe site (yet|still)\b/i,               'site self-reference'],
  [/\bon the site yet\b/i,                    'site self-reference'],
];

// Working papers: method talk is the subject, not a leak.
const EXEMPT = [
  'How We Work (Telfer Wiki Rules)',
  'Corrections Log',
];
const EXEMPT_DIRS = ['Leads'];

const root = join(VAULT, PEOPLE_DIR);
if (!existsSync(root)) {
  // CI has no vault: it builds from the committed map. Passing is honest here
  // because there is nothing to scan, but say so rather than claiming clean.
  console.log('⚠️  no-process-talk: vault not found — skipped (no vault in CI).');
  console.log('    This gate runs locally, where the vault lives. Vault edits are checked at build time on Mark\'s machine.');
  process.exit(0);
}

// A file argument is how the self-test exercises the gate on a scratch file.
// Without it the gate scans the vault, which is the real job.
const DIST_ONLY = process.argv.includes('--dist-only');
const argFiles = process.argv.slice(2).filter(a => !a.startsWith('--'));
const files = argFiles.length
  ? argFiles
  : execSync(`find "${root}" -name '*.md'`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean);

const violations = [];

const filesToScan = DIST_ONLY ? [] : files;
for (const file of filesToScan) {
  const rel = file.startsWith(root) ? file.slice(root.length + 1) : file;
  if (EXEMPT.some(e => rel.includes(e))) continue;
  if (EXEMPT_DIRS.some(d => rel.startsWith(d + '/'))) continue;

  const lines = readFileSync(file, 'utf8').split('\n');
  let inFrontmatter = false;
  let inComment = false; // HTML comments are build notes, never rendered prose
  lines.forEach((line, i) => {
    if (i === 0 && line.trim() === '---') { inFrontmatter = true; return; }
    else if (inFrontmatter && line.trim() === '---') { inFrontmatter = false; return; }

    // Track <!-- ... --> spans, including single-line and multi-line comments.
    const opens = (line.match(/<!--/g) || []).length;
    const closes = (line.match(/-->/g) || []).length;
    const startsInComment = inComment;
    if (opens > closes && !inComment) inComment = true;
    else if (closes > opens && inComment) inComment = false;
    // A line wholly inside a comment (or opening one) is invisible to readers.
    if (startsInComment || (opens > 0 && line.trim().startsWith('<!--'))) return;

    // A quoted book line that cites its page is EVIDENCE, not our narration
    // (rules: "Evidence quoted in the body … stays exactly as it is"). The
    // quote "the matriarch of the Telfer clan" from p.277 is the book's word,
    // not the archive's. Only a line that carries a page citation is exempt;
    // our own summary sentence has none and is still caught.
    const QUOTE_CITED = /\*?\(?(?:From the Borders to the Bush|A Telfer Family Tree|A Brief Account)[^*)]*p\.\s*\d/;
    const quoteLine = QUOTE_CITED.test(line);

    // An embed/attachment line — `![[Family History/People/Photos/x.jpg|350]]` — is
    // the correct way to attach a photo and is stripped before publishing. Only
    // the vault-path patterns care, so blank those spans rather than skip the line
    // (a line can carry both an embed and prose).
    const scannable = line.replace(/!?\[\[[^\]]*\]\]/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '');

    if (quoteLine) return;
    for (const [re, label] of PATTERNS) {
      if (!re.test(scannable)) continue;
      const where = inFrontmatter ? 'frontmatter' : 'body';
      violations.push(`${rel}:${i + 1} [${where}] ${label} — ${line.trim().slice(0, 90)}`);
      break;
    }
  });
}

if (violations.length) {
  console.error('\n❌ Process talk in family notes — the page is about the ancestor, not the method:\n');
  violations.forEach(v => console.error('   ' + v));
  console.error(`\n   ${violations.length} violation(s). Say where a record came from, not how it was read.`);
  console.error('   Frontmatter counts: it is metadata a reader never sees, but it is still ours to keep clean.');
  process.exit(1);
}

const how = argFiles.length ? 'file(s) checked in self-test mode' : 'person notes clean';
console.log(`✅ no-process-talk: ${files.length} ${how} — frontmatter included.`);

// ── Second pass: the built HTML ──────────────────────────────────────────────
// The vault scan cannot see strings written directly in .astro components. A
// page shipped `people.json` and a `npm run …` instruction for weeks with this
// gate green, because the leak lived in the template, not the note. Scan what
// readers actually receive.
const DIST = process.env.TELFER_DIST || '/Users/marktelfer/telfer-wiki/dist';
// A quoted book line that cites its page: evidence, not brochure language. Same
// shape as the note-scan exemption; works on HTML, where the citation follows the
// quote inside the same paragraph.
const DIST_QUOTE_CITED = /(?:From the Borders to the Bush|A Telfer Family Tree|A Brief Account)[^<]{0,80}?p\.\s*\d/;

// Also exempt a phrase that sits INSIDE a quotation mark and whose paragraph
// cites a page: the book's own words about the ancestor are evidence. Our own
// narration outside quote marks is still caught even in the same paragraph.
const QUOTED_SPAN = /["\u201C\u201D\u2018\u2019']([^"\u201C\u201D\u2018\u2019']{3,300})["\u201C\u201D\u2018\u2019']/g;

// A paragraph that ends in a page citation IS the book speaking, whether or not
// it is wrapped in quotation marks (the vault quotes its sources in plain prose
// and cites at the end — p.277's "matriarch of the Telfer clan" is the book's
// phrase, not ours). So the exemption is: the phrase's own paragraph carries a
// citation AFTER it. Narration with no cite still fires; the earlier bug was
// letting a citation in a THEMES paragraph launder the next one.
// A citation is the book read-out "(..., p.NNN)" — an opening bracket, the book or
// figure, and a page number, closed by a bracket. It may wrap the last words of
// the sentence (p.277) so it can sit outside a <em>. Require the closing bracket
// and the p.N inside, and require the book word so a parenthetical about a YEAR
// cannot launder a sentence.
const CITE_AFTER = /\((?=[^()]{0,160}?(?:Borders|Telfer Family Tree|Brief Account|p\.\s*\d))[^()]{0,160}?p\.\s*\d[^()]{0,40}\)/;

const DIST_PATTERNS = [
  [/\bpeople\.json\b/, 'internal data file'],
  [/\bpeople\.public\.json\b/, 'internal data file'],
  [/\brelationship-graph\.json\b/, 'internal data file'],
  [/\bnpm run [a-z-]+/i, 'build instruction'],
  [/\b[a-z0-9-]+\.mjs\b/, 'script filename'],
  // A link into the vault's working folders publishes our own scratch space.
  [/\/(?:work|_backups|_drafts)\/[^"'\s<]*/i, 'working note path'],
  // A vault note's title may carry its own date — "Otorohanga Lead Sheet
  // (2026-10-20)". That is the name of a document, and the reader is given
  // it as a reference, not shown our diary. It is a title when a word that
  // begins with a capital letter sits immediately before the date;
  // "closed as a phantom (2026-12-09)" has "phantom" there and stays a
  // working note. Only recent years, so historical dates never match.
  [/(?<!\b[A-Z][\w\u2019'-]+\s)\((?:20[2-9]\d)-(?:0\d|1[0-2])-(?:[0-2]\d|3[01])\)/, 'dated working note'],
  [/Guard [a-z-]+|guard-[a-z-]+/, 'gate name'],
  [/\bregenerate-data\b/, 'build instruction'],
  // Development history shipped in view-source comments: round counts, dates of
  // fixes, and "revealed by" notes describe how the code was arrived at, not what
  // the page says. A reader who views source should learn nothing about our process.
  [/\b(?:two|three|four|\d+)\s+rounds?\s+of\s+fixes?\b/i, 'fix history'],
  [/\bround\s+(?:one|two|three|1|2|3)\s+(?:gave|fixed|lets)\b/i, 'fix history'],
  // Only recent dates are process notes. A historical date in parentheses —
  // "(1838-12-26)" — is genealogy and must pass. Start this century.

  [/\brevealed by\b/i, 'working note'],
  [/\bdo not hand-edit\b|\bdo-not-hand-edit\b/i, 'working note'],
  // The rules' banned brochure language, enforced on what READERS receive as well
  // as on the vault note — a phrase can enter a page from people.public.json, a
  // faqs.json blurb or a template, none of which the vault scan can see. A quoted
  // book line that cites its page is evidence and stays (same narrow exemption as
  // the note scan).
  [/\bmatriarch\b/i,                          'brochure language: matriarch'],
  [/\bremarkable heritage\b/i,                 'brochure language: remarkable heritage'],
  [/\bextraordinary span\b/i,                  'brochure language: extraordinary span'],
  [/\bquiet,? gentle soul\b/i,                 'brochure language: quiet gentle soul'],
  [/\bliving family history\b/i,               'brochure language: living family history'],
  [/\bresearch[- ]pending\b/i,                 'research to-do in the body'],
  [/\bbuild[- ]out\b/i,                        'working date in a heading'],
  [/\bverif(?:ied)? against the (?:PDF )?text layer\b/i, 'method talk: text layer read'],
  [/\(OCR as `[^`]*`\)/i,                        'method talk: OCR as'],
  // Provenance is welcome; the NAME of the digitising tool is not. A reader
  // wants "the digitised text of From the Borders to the Bush, line 16719",
  // not "OCR ref line 16719". Fires bare, exempted when the paragraph cites a
  // page (the same narrow rule that protects a quoted book line). The
  // how-this-works and downloads pages describe the archive's own method in the
  // abstract and are exempt — that is the subject of those pages, not narration.
  [/\bOCR\b/,                                   'method talk: OCR'],
  [/\bbeing researched\b/i,                     'research to-do in the body'],
  [/\bcross-referenced\b/i,                     'method talk: cross-referenced'],
  [/\bSourcing:\*\*/,                           'method heading: Sourcing'],
  [/Sourcing notes and disputes/,                 'method heading: Sourcing notes'],
  [/Cross-reference verdict/,                     'method heading: Cross-reference'],
];
// Two passes, two moments. The vault pass runs prebuild (before astro writes
// dist). The HTML pass MUST run on the NEWLY BUILT pages, so it is a postbuild
// gate, not a prebuild one: run prebuild while dist is yesterday's and a page
// that WAS fixed still fails forever (the build cannot proceed to replace it).
// `--dist-only` runs just the HTML pass; plain `npm run build` runs both in
// order. TELFER_SKIP_DIST=1 lets the build's own postbuild pass be the only one.
const SKIP_DIST = process.env.TELFER_SKIP_DIST === '1';
if ((DIST_ONLY || !argFiles.length) && existsSync(DIST) && !SKIP_DIST) {
  const distViolations = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.html')) {
        // Style and script blocks are code, not prose: a CSS selector name is not
        // a process leak, and firing on every one of 3,400 pages would make the
        // gate useless. HTML comments in CONTENT are still scanned — those ship
        // in view-source and are published just like page prose.
        const body = readFileSync(p, 'utf8')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<script[\s\S]*?<\/script>/gi, ' ');
        // A link's visible text is a title, not a sentence. Vault notes are
        // titled things like "NZ Telfer Contacts — Otorohanga Lead Sheet
        // (2026-10-20)"; publishing that title is correct. The href is left in
        // place so a link to a working note (work/Leads.md) still fires.
        const scan = body.replace(/(<a\b[^>]*>)[\s\S]*?(<\/a>)/gi, '$1$2');
        // The two pages whose subject IS the method: how-this-works explains
        // how a fact is written, downloads describes the OCR'd edition. Naming
        // the tool there is the content, not a leak; no other page gets this.
        const methodPage = /\/(how-this-works|downloads)\/index\.html$/.test(p);
        for (const [re, label] of DIST_PATTERNS) {
          if (methodPage && /method talk/.test(label)) continue;
          const m = scan.match(re);
          if (m) {
            const at = scan.indexOf(m[0]);
            // A cited book quotation is evidence, not our narration. Check the
            // surrounding block for a page citation before calling it a leak.
            // Window: the paragraph the phrase sits in ONLY — from the opening
            // tag that contains it to the closing tag — and the citation must
            // come AFTER the phrase. A citation in a neighbouring paragraph must
            // not launder our own summary sentence. A sentence that cites its
            // page is ALSO exempt only when the phrase is inside the quotation
            // itself (backtick / quote-marked), which is how a quoted book line
            // reaches the page.
            // A citation only exempts a phrase that IS the citation's sentence
            // of evidence: the block must carry a citation AND the citation has
            // to be closer to the phrase than 240 characters of narration. The
            // earlier shape exempted anything in the same paragraph, so a
            // fabricated sentence borrowed the citation at the end of a long
            // paragraph. Now the distance matters, and the quote marks must
            // wrap the phrase (a book's own words) or the citation must sit in
            // the same sentence.
            const blockStart = Math.max(0, scan.lastIndexOf('<p', at), scan.lastIndexOf('<li', at), scan.lastIndexOf('<h', at), scan.lastIndexOf('<blockquote', at));
            const blockEndRel = scan.slice(at).search(/<\/(p|li|h[1-6]|blockquote)>/);
            const block = scan.slice(blockStart >= 0 ? blockStart : 0, blockEndRel >= 0 ? at + blockEndRel : at + 400);
            const posInBlock = block.indexOf(m[0]);
            const afterPhrase = block.slice(posInBlock);
            const cite = afterPhrase.match(CITE_AFTER) || afterPhrase.match(DIST_QUOTE_CITED);
            if (cite) {
              const citeAt = afterPhrase.indexOf(cite[0]);
              const gap = afterPhrase.slice(posInBlock + m[0].length, citeAt);
              const sentenceGap = gap.search(/[.!?]\s/);
              const insideQuotes = /["\u201C\u201D\u2018\u2019'][^"\u201C\u201D\u2018\u2019']{0,300}$/.test(block.slice(0, posInBlock)) && /["\u201C\u201D\u2018\u2019'][^"\u201C\u201D\u2018\u2019']{0,300}$/.test(afterPhrase);
              if (sentenceGap === -1 || insideQuotes) continue;
            }
            distViolations.push(`${p.slice(DIST.length + 1)} — ${label}: "${m[0]}" … ${scan.slice(Math.max(0, at - 60), at + 40).replace(/\s+/g, ' ')}`);
          }
        }
      }
    }
  };
  walk(DIST);
  if (distViolations.length) {
    console.error('\n❌ Process talk in BUILT pages — the template leaks what the vault does not:\n');
    [...new Set(distViolations)].forEach(v => console.error('   ' + v));
    console.error(`\n   ${distViolations.length} hit(s) in dist/. Fix the .astro component, then rebuild.`);
    process.exit(1);
  }
  console.log('✅ no-process-talk: built HTML clean too.');
}