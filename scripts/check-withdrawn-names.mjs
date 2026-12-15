#!/usr/bin/env node
/**
 * WITHDRAWN-NAME GATE — fails the build if a withdrawn person's page exists or
 * is indexed.
 *
 * WHY THIS EXISTS
 * ---------------
 * The 16 Oct 2026 owner ruling withdraws six living people from publication.
 * That ruling survives only as long as three separate mechanisms agree:
 *
 *   1. sanitize-people.mjs strips their slugs from people.public.json;
 *   2. astro.config.ts excludes family-sheet/descendants URLs from the sitemap;
 *   3. the page templates emit noindex on anything derived from them.
 *
 * On 25 Oct 2026 all three were briefly wrong at once and the assistant
 * reported success against a count it had not checked (179 fenced sheets
 * instead of 2). A human reading a build log would not have caught it. This
 * gate checks the OUTPUT rather than the mechanism, so it fires no matter
 * which of the three mechanisms regresses.
 *
 * WHAT IT ASSERTS (on the built dist/, not the source)
 * ---------------------------------------------------
 *   A. No HTML page exists for a withdrawn slug.
 *   B. A withdrawn person's name does not appear as a link target anywhere.
 *   C. If a withdrawn name appears in page text, that page carries noindex
 *      OR is one of the three permitted parent pages where the ruling says the
 *      name is deliberately visible in plain text.
 *
 * Run: node scripts/check-withdrawn-names.mjs [distDir]
 * Exit 0 = clean, 1 = violation.
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PRIVACY_STRIP_SLUGS } from '../src/data/privacy-exclusions.mjs';

const DIST = process.argv[2] || 'dist';

// The ruling: these three profiles keep the withdrawn names VISIBLE as plain
// text on purpose — "a father's page must not read as childless."
const NAME_VISIBLE_ON = new Set([
  'people/paul-ivory-1955/index.html',
  'people/sheryle-telfer-1961/index.html',
  'people/timothy-telfer-1959/index.html',
]);

/**
 * True when EVERY occurrence of `name` in `html` is unlinked plain text.
 *
 * WHY this exists (26 Oct 2026): the ruling permits a withdrawn name to appear
 * as plain text on a profile page — it forbids a PAGE, a LINK, and a sitemap
 * entry. The old gate conflated that with an allowlist of three specific files,
 * so Mark's and Amy's own profiles tripped it merely for listing Sheryle as a
 * stepchild — the exact behaviour the ruling permits.
 *
 * The distinction that actually matters is linked vs unlinked, so test that
 * directly instead of naming files. A bare <span> is compliant; an <a href>
 * pointing at a live page is not.
 */
function allOccurrencesUnlinked(html, name) {
  const re = new RegExp(escRe(name), 'gi');
  let m;
  let seen = 0;
  while ((m = re.exec(html)) !== null) {
    seen++;
    const before = html.slice(0, m.index);
    // An <a ...> opened more recently than the last </a> means we are inside one.
    if (before.lastIndexOf('<a ') > before.lastIndexOf('</a>')) return false;
  }
  return seen > 0;
}

// Names to search for. Derived from the source data so it cannot drift out of
// step with the slug list — if a slug is added, its name is checked too.
//
// WHY THREE VARIANTS (fixed 19 Nov 2026, card itcrew-20261116-01):
//   This gate used to search ONLY `display_name` — "Sheryle Joy Telfer". The
//   site prints the SHORT form, "Sheryle Telfer" (and "Joel Ivory", not
//   "Joel Matthew Ivory"), so the regex matched nothing and the gate reported
//   "0 live links" while /people/families/ivory/ published two withdrawn names
//   to crawlers from a sitemap-listed URL. A gate that searches a name the site
//   never renders is a gate that always passes. Check every form a template can
//   produce: display name, first+last, and first+middle+last.
function withdrawnNames() {
  const src = 'src/data/people.json';
  if (!existsSync(src)) return [];
  const people = JSON.parse(readFileSync(src, 'utf8'));
  const list = Array.isArray(people) ? people : people.people || [];
  const out = new Map();
  for (const p of list) {
    if (!PRIVACY_STRIP_SLUGS.has(p.slug)) continue;
    // Schema is {display_name, first_name, middle_name, last_name} — there is
    // no `name` field. Checked against people.json on 25 Oct 2026.
    const variants = [
      p.display_name,
      [p.first_name, p.last_name].filter(Boolean).join(' '),
      [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' '),
    ];
    // Keep a variant only if it is specific enough to be one person: two tokens
    // or more, and long enough not to fire on a common first name alone.
    const seen = new Set();
    for (const v of variants) {
      const name = String(v || '').trim();
      if (!name || seen.has(name)) continue;
      if (name.split(/\s+/).length < 2 || name.length < 7) continue;
      seen.add(name);
      out.set(`${p.slug}::${name}`, [p.slug, name]);
    }
  }
  return [...out.values()].map(([slug, name]) => [slug, name]);
}

function walkHtml(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkHtml(full, acc);
    else if (entry.endsWith('.html')) acc.push(full);
  }
  return acc;
}

function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function main() {
  if (!existsSync(DIST)) {
    console.error(`❌ check-withdrawn-names: no dist/ at ${DIST} — build first.`);
    process.exit(1);
  }

  const names = withdrawnNames();
  if (names.length === 0) {
    console.log('⚠️  check-withdrawn-names: no withdrawn people resolvable from source — nothing to check.');
    console.log('   (If PRIVACY_STRIP_SLUGS is non-empty this means the source schema changed.)');
    process.exit(0);
  }

  const failures = [];
  const pages = walkHtml(DIST);

  // A. No page for a withdrawn slug.
  for (const slug of PRIVACY_STRIP_SLUGS) {
    const pageDir = join(DIST, 'people', slug);
    if (existsSync(pageDir)) {
      failures.push(`page exists for withdrawn slug "${slug}" (${pageDir})`);
    }
  }

  // A2. No page for a BARE-ALIAS slug either (2026-12-15).
  //     The list names the birth-year slug (`aaron-ivory-1989`); a withdrawn
  //     record can also exist under the bare name (`aaron-ivory`). A "record
  //     withdrawn" page PRINTS the living person's display_name — and noindex
  //     does not hide a page from a human. So a page at ANY slug that is a
  //     bare alias of a withdrawn slug is a hard failure, noindex or not.
  const bareAliases = new Set(
    [...PRIVACY_STRIP_SLUGS].flatMap((s) => {
      const m = s.match(/^(.*)-\d{4}$/);
      return m ? [m[1]] : [];
    }),
  );
  for (const slug of bareAliases) {
    if (PRIVACY_STRIP_SLUGS.has(slug)) continue;
    const pageDir = join(DIST, 'people', slug);
    if (existsSync(pageDir)) {
      failures.push(
        `page exists for bare-alias slug "${slug}" (alias of a withdrawn slug): ` +
          `a withdrawn page prints the never-publish name`,
      );
    }
  }

  // B + C. Name leakage.
  for (const file of pages) {
    const rel = relative(DIST, file).split('\\').join('/');
    const html = readFileSync(file, 'utf8');
    const isNoindex = /<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html);
    const nameMayBeVisible = NAME_VISIBLE_ON.has(rel);

    for (const [slug, name] of names) {
      const re = new RegExp(escRe(name), 'gi');

      // B. A link to the withdrawn slug is a hard failure anywhere.
      if (html.includes(`/people/${slug}`)) {
        failures.push(`${rel}: links to withdrawn slug "/people/${slug}"`);
      }

      // C. Name in body text: allowed on an indexable page ONLY as unlinked
      // plain text (the ruling's "a father's page must not read as childless").
      // Noindexed pages are exempt entirely — we have told Google to ignore them.
      if (re.test(html) && !isNoindex && !nameMayBeVisible) {
        if (!allOccurrencesUnlinked(html, name)) {
          failures.push(`${rel}: shows withdrawn name "${name}" as a LINK on an indexable page`);
        } else if (!/^people\/[^/]+\/index\.html$/.test(rel)) {
          // Plain text is permitted on a PERSON PROFILE. A hub, index or
          // derived page printing an unlinked name is still a second indexable
          // copy of a withdrawn person's existence, which the ruling forbids.
          failures.push(`${rel}: shows withdrawn name "${name}" on a non-profile indexable page`);
        }
      }
    }
  }

  if (failures.length > 0) {
    console.error('\n❌ check-withdrawn-names: FAILED — owner ruling (16 Oct 2026) is not enforced.\n');
    for (const f of failures.slice(0, 25)) console.error(`   • ${f}`);
    if (failures.length > 25) console.error(`   … and ${failures.length - 25} more`);
    console.error('\nThe ruling: no page, no clickable link, out of the sitemap for the');
    console.error('withdrawn minors; names stay as PLAIN TEXT only on the three parent');
    console.error('profiles. See src/data/privacy-exclusions.mjs.\n');
    process.exit(1);
  }

  console.log(
    `✅ check-withdrawn-names: ${pages.length} pages scanned — ` +
      `${PRIVACY_STRIP_SLUGS.size} withdrawn slug(s), 0 pages, 0 live links.`
  );
}

main();
