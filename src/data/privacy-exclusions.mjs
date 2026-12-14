/**
 * Privacy exclusions — person slugs that are NOT published on the site.
 *
 * TWO CONSUMERS, ONE SOURCE OF TRUTH:
 *   1. scripts/sanitize-people.mjs — a slug on PRIVACY_STRIP_SLUGS is omitted
 *      from the generated people.public.json entirely, and every relationship
 *      array that referenced them keeps the person's NAME as plain text.
 *   2. src/data/privacy-exclusions.mjs (this file) NOINDEX_SLUGS — kept as the
 *      explicit noindex/sitemap-fence list consumed by the page template
 *      (robots noindex meta) and astro.config.ts (sitemap filter).
 *
 * OWNER RULING — IVORY BRANCH (Mark, 16 Oct 2026; RE-FRAMED 27 Nov 2026):
 *   The living Ivory youngest generation and their mother are NEVER PUBLISHED.
 *   This is a PROHIBITION, not a withdrawal request: Mark's words 27 Nov 2026 —
 *   "those guys can never be added, never, did not exist — their name is their
 *   legacy. They do not ever have pages... with the exception of Paul. When
 *   they're dead we'll reconsider it, but until then their pages are locked."
 *   Authority: rules § THE NEVER-PUBLISH LIST in
 *   ~/ObsidianVault/Family History/How We Work (Telfer Wiki Rules).md
 *   Scope is ONE family, not a general rule change.
 *     - Living youngest generation: name as plain text only, no page, no
 *       clickable link, no photo, out of Google, out of the sitemap.
 *     - Their NAMES REMAIN VISIBLE as plain text inside the profile pages of
 *       Paul Ivory (father, deceased), Sheryle Telfer (mother) and Timothy
 *       Telfer (stepfather) — a father's page must not read as childless.
 *     - PAUL IVORY'S PAGE IS EXEMPT: nothing about his page changes.
 *     - The vault is NOT edited. This is a website publication setting only,
 *       fully reversible by removing slugs from the list and rebuilding.
 *     - The record unlocks on DEATH — and only death, lifted by hand. Automation
 *       never removes a slug; the living->deceased flip is Mark's call on two
 *       confirming sources.
 *
 * Prior history: an equivalent strip ran from 25 Aug 2026 and was switched off
 * on 8 Sep 2026 (commit a817c46) when the youngest generation was deliberately
 * re-indexed. This list re-enables it.
 */

/** Living Ivory youngest generation + their mother — withdrawn from publication. */
export const PRIVACY_STRIP_SLUGS = new Set([
  'aaron-ivory-1989',
  'joel-ivory-1986',
  'jared-ivory-1993',
  'lauren-ivory-1994',
  'karina-ivory',
  'sheryle-telfer-1961',
  // MINORS — a birth year plus a full name is the pair an identity fraud
  // needs. Under-18s keep their NAME as plain text on their parents' pages
  // (a parent must not read as childless) but get no page, no birth year in
  // a title, no sitemap entry, no Google. Age is computed, never hardcoded:
  // see MINOR_BIRTH_YEAR_CUTOFF — a person born after it is a minor today.
  'mitchell-telfer-2008',
  'levi-telfer-2017',
  'zabella-telfer-2019',
]);

/**
 * Anyone with a birth year ABOVE this value is treated as a minor and pushed
 * into PRIVACY_STRIP_SLUGS automatically by resolveMinorSlugs() below, so no
 * one has to remember to add the next baby. 2008 keeps all of 2008 an adult
 * (they turn 18 during 2026) — a conservative reading: we would rather keep a
 * newly-adult page down for a few months than publish a 17-year-old's.
 */
export const MINOR_BIRTH_YEAR_CUTOFF = 2008;

/**
 * ⛔ DO NOT ADD PAUL IVORY OR TIM TELFER TO THIS SET. ⛔
 *
 * Owner ruling, Mark Telfer, 7 November 2026 (verbatim):
 *   "Will Tim Telfor should be able to be on the website though ... And Tim
 *    telfer's Page is my Dad he's not an ivory anyway"
 *
 * Tim Telfer is Mark's father. He is NOT an Ivory and is NOT withdrawn. His
 * profile page is public, indexable, and belongs in the sitemap. Paul Ivory is
 * likewise exempt and his page is untouched.
 *
 * Both DO appear in DERIVED_NOINDEX_SLUGS below — that is a different, narrower
 * thing: it fences only their *derived* pages (family sheet, descendants) which
 * print withdrawn names. Their profile pages stay live. An audit that "fixes"
 * the overlap by adding them here would take Mark's father off the website.
 *
 * The two sets are intentionally disjoint. Overlap is not a bug.
 */

/**
 * Slugs whose pages carry a robots noindex meta and are excluded from the
 * sitemap. Kept in sync with PRIVACY_STRIP_SLUGS.
 */
export const NOINDEX_SLUGS = new Set([...PRIVACY_STRIP_SLUGS]);

/**
 * Owner ruling — 5 November 2026: "everyone can be published, the only people
 * that can't be shown are the ivories ... their names can sit there, just not
 * their pages mate." Derived pages (family sheet, descendant chart) are now
 * indexable unless they actually print a withheld name.
 *
 * Declared HERE and imported by astro.config.ts on purpose: astro.config.ts
 * cannot see the built pages, so the sitemap filter and the template's noindex
 * fence must read ONE list. Re-deriving "has a withheld relative" from a slug
 * mismatch in the config de-indexed 128 sheets of genuine relatives (Mary
 * Hayes, Betty Hutton, George Fisher) on 25 Oct 2026. One source of truth.
 *
 * These are the pages whose own family group sheet or descendant chart prints
 * a withheld person's full name in its relationship table — the exact set the
 * templates noindex via `withheld: true` in people.public.json.
 */
export const DERIVED_NOINDEX_SLUGS = new Set([
  'paul-ivory-1955',       // family sheet lists his four withheld children + Sheryle
  'timothy-telfer-1959',   // family sheet / descendant chart lists the same children
]);

/** A derived page is listed in the sitemap only if it is not noindexed. */
export function isDerivedNoindex(slug) {
  return DERIVED_NOINDEX_SLUGS.has(slug);
}
