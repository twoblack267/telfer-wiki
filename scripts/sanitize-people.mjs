#!/usr/bin/env node
/**
 * sanitize-people.mjs
 * Build-time sanitization for public output
 * - Publishes ALL people (no generation-gap filter)
 * - Scrub PII from body_markdown (emails, phones, addresses, IDs)
 * - Hides children/grandchildren of living people
 * - Strips private fields, keeps only public-safe data
 * - Outputs to src/data/people.public.json
 *
 * Run: node scripts/sanitize-people.mjs
 * Input: src/data/people.json
 * Output: src/data/people.public.json
 */

import fs from 'fs';
import { PRIVACY_STRIP_SLUGS } from '../src/data/privacy-exclusions.mjs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const INPUT_PATH = path.resolve(__dirname, '../src/data/people.json');
const OUTPUT_PATH = path.resolve(__dirname, '../src/data/people.public.json');

// ─── PII Scrubbing ──────────────────────────────────────────────────────────

/**
 * Scrub personally identifiable information from text content.
 * Handles: emails, phones, street addresses, PO boxes, Medicare, licences.
 */
function scrubPII(text, opts = {}) {
  if (!text) return text;
  // HISTORICAL ADDRESSES ARE EVIDENCE.
  // The street-address rule below deletes "200 Long Street" from a 1956 funeral
  // notice, leaving "of ,". It must only run for LIVING people — a deceased
  // ancestor's recorded address is a 19th/20th-century record, not PII.
  const scrubStreet = opts.scrubStreet !== false;

  let result = text;

  // ── Strip actual PII values (replace with nothing, not a label) ──────────

  // Emails — anything@anything.anything
  result = result.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/gi, '');

  // Australian mobile: 0412 345 678, +61 412 345 678, etc.
  result = result.replace(
    /(?:\+?61[\s\-.]?)?0?4[\s\-.]?\d{2}[\s\-.]?\d{3}[\s\-.]?\d{3}\b/g,
    ''
  );

  // Australian landline: 08 1234 5678, +61 8 1234 5678, etc.
  result = result.replace(
    /(?:\+?61[\s\-.]?)?0[23578][\s\-.]?\d{4}[\s\-.]?\d{4}\b/g,
    ''
  );

  // Medicare numbers (4+5+1 digit, starting 2-6)
  //   Separator is [^\S\r\n]? — SAME-LINE whitespace only, never a newline.
  //   `\s?` let the separator swallow "\n" and welded a FindAGrave memorial ID
  //   to the "3." list marker on the next line ("202782259\n3"), deleting both
  //   from kathryn-telfer-1961 (memorial id gone, Sources entry 3 amputated).
  //   Measured at f059f5c: exactly ONE hit for the old pattern across all 731
  //   people, that cross-newline false positive; zero hits in the public data.
  result = result.replace(/[2-6]\d{3}[^\S\r\n]?\d{5}[^\S\r\n]?\d\b/g, '');

  // PO Box addresses
  result = result.replace(
    /(?:PO\s*Box|Post\s*Office\s*Box)\s+\d+/gi,
    ''
  );

  // Street-level addresses: number + street name + street type suffix
  if (scrubStreet) result = result.replace(
    /\b\d{1,4}\s+[A-Z][a-zA-Z']+(?:\s+[A-Z][a-zA-Z']+)*\s+(?:St(?:reet)?\.?|Rd(?:oad)?\.?|Ave(?:nue)?\.?|Ln(?:ane)?\.?|Dr(?:ive)?\.?|Ct(?:ourt)?\.?|Pl(?:ace)?\.?|Cres(?:cent)?\.?|Hwy(?:ay)?\.?|Pde(?:ade)?\.?|Tce(?:race)?\.?|Close|Way|Circuit|Cir(?:cuit)?\.?)\b/g,
    ''
  );

  // Also catch any [X redacted] leftovers from manual entries
  result = result.replace(/\[(?:email|phone|address|Medicare|PO Box)\s*redacted\]/gi, '');
  // Catch [redacted for privacy] and similar
  result = result.replace(/\[redacted\s*(?:for\s+)?(?:privacy|security|protection)\]/gi, '');

  // ── Line-by-line cleanup ──────────────────────────────────────────────────

  const LABEL_RE = /^\s*(?:-\s+)?\*\*(?:Email|Phone|Mobile|Telephone|Fax|Contact|Address|Residential\s+Address|Postal\s+Address|Street\s+Address):\*\*/i;

  let lines = result.split('\n');
  let clean = [];

  for (const line of lines) {
    // Check if line starts with a known PII label
    if (LABEL_RE.test(line)) {
      // Strip the label part, backticks, parentheses, commas — if nothing meaningful remains, skip it
      let rest = line.replace(LABEL_RE, '').replace(/[`()\s,;:]+/g, '').trim();
      if (rest === '') continue; // line was just a label with empty values
    }
    clean.push(line);
  }

  result = clean.join('\n');

  // Remove **Contact:** lines where contact values were stripped (empty backticks)
  result = result.replace(/^\*\*Contact:\*\*\s*``\s*\([^)]*\),?\s*``\s*\([^)]*\)\s*$/gm, '');
  // Same for a single contact
  result = result.replace(/^\*\*Contact:\*\*\s*``\s*\([^)]*\)\s*$/gm, '');
  result = result.replace(/^-\s+\*\*Address:\*\*\s*,?\s*.+\s+\d{4}\s*$/gim, '');

  // Remove empty markdown comment lines: <!-- ... -->
  result = result.replace(/<!--\s*.*?-->\s*\n?/g, '');

  // Remove lines that are now just whitespace
  result = result.replace(/^[ \t]+$/gm, '');

  // Collapse 3+ consecutive newlines to 2
  result = result.replace(/\n{3,}/g, '\n\n');

  // Trim trailing whitespace per line
  result = result.replace(/[ \t]+\n/g, '\n');

  return result.trim();
}

// ─── Public / Private Field Lists ────────────────────────────────────────────

// Fields to EXCLUDE from public output
const PRIVATE_FIELDS = new Set([
  'body_stripped',
  'vault_file',
  '_stub_source',
  '_stub_relationship',
  'relationships',  // raw relationships table - replaced by parents/children/spouses/siblings
  'related_trees',
  'confidence',
  'dna_matches',
  'haplogroup_mt',
  'haplogroup_y',
]);

// Fields to KEEP in public output (body_markdown included, PII-scrubbed)
const PUBLIC_FIELDS = [
  'id',
  'slug',
  'first_name',
  'middle_name',
  'last_name',
  'birth_year',
  'death_year',
  'birth_date',       // full date of birth — SAME rule for living and deceased
  'death_date',
  'birth_place',
  'death_place',
  'birth_year_display',
  'death_year_display',
  'display_name',
  'aliases',          // alternate names a wiki-link may resolve to (e.g. "David Telfer")
  'title',
  'lifespan',
  'generation',
  'branch',
  'is_living',        // PRIVACY posture only — no recorded death → private. NOT a life status.
  'is_deceased',      // FACT: a death is recorded. The only status the site may assert.
  // Evidence provenance (added 2026-10-28). Mark's rule: nobody may float off on
  // their own with no sauce, just a document. The vault records its own confidence;
  // without these three keys the site showed a single-witness page with the same
  // unblinking confidence as a certified one. `provisional_why` is the vault author's
  // own wording and is rendered verbatim — never summarised, never upgraded.
  'evidence_level',
  'single_source',
  'provisional_why',
  'body_markdown',  // included but PII-scrubbed below
  // Maiden name — public: it is the CORRECTION of a misleading surname, not
  // private data. Absent (null) means the vault has no record; the template
  // renders nothing rather than asserting "no maiden name".
  'maiden_name',
  'roles',
  'tags',
  'parents',
  'children',
  'spouses',
  'siblings',
  // Step relationships (added 2026-09-22). Rendered in their own labelled section
  // so a step-parent/stepchild is never presented as a blood relation.
  'step_parents',
  'step_children',
  'images',
  'person_photo',
];

// ─── Deduplicate: keep per-(first,last,birth) the entry with year in slug ────

/**
 * A slug counts as "carrying a real year" only when the 4 digits are separated from
 * the name by a hyphen — i.e. `charles-farrow-jr-1865`.
 *
 * The bare /^\d{4}$/ test was wrong: the legacy phantom slugs `…-jr-~1865` also END in
 * four digits, so they scored as "the real entry with full data" and EVICTED the genuine
 * `charles-farrow-jr` record (dropped as a "bare-slug stub"), leaving `birth_year:
 * "~1865"` — a string in a numeric field — on the public site. Fixed 2026-09-14
 * (site bug-hunter cards tw-2026-09-14-019 / -020).
 */
function hasRealYearSuffix(slug) {
  return /-\d{4}$/.test(slug || '');
}

function deduplicatePeople(arr) {
  const seen = new Map(); // key -> best entry
  const dropped = [];

  for (const p of arr) {
    const by = p.birth_year ?? '';
    // ALWAYS include middle_name, including when a birth_year is present.
    // MUST match convert-markdown.mjs (line ~377) exactly: the converter was fixed
    // on 2026-09-18 (7635c6a) to always include middle_name, but this file was NOT
    // touched by that commit — the two implementations of the same key diverged.
    // The consequence was concrete: a year-bearing first+last-only key collapsed
    // genuinely distinct same-name twins and the LATER record was discarded. That
    // evicted two published, fully-evidenced deceased people from people.public.json
    // (francis-telfer-1875 Francis Charles Telfer 1875-1954, and james-telfer-1866
    // James Telfer 1866-1946 — different parents from their namesakes) and hid them
    // from the live site. Making the key unconditional distinguishes them, so fewer
    // records are dropped and both survive. Restores content; mints no new slugs.
    const namePart = (p.first_name || '') + (p.middle_name || '') + (p.last_name || '');
    const key = (namePart + '|' + by).toLowerCase();
    const hasYear = hasRealYearSuffix(p.slug);
    const existing = seen.get(key);

    if (!existing) {
      seen.set(key, p);
    } else {
      const existingHasYear = hasRealYearSuffix(existing.slug);
      // Prefer the one with year in slug — that's the 'real' entry with full data
      if (hasYear && !existingHasYear) {
        // Current has year, existing doesn't — swap
        seen.set(key, p);
        dropped.push(existing.slug);
      } else {
        dropped.push(p.slug);
      }
    }
  }

  if (dropped.length > 0) {
    console.log(`🧹 Deduplicated: removed ${dropped.length} duplicate entries (bare-slug stubs)`);
    dropped.forEach(s => console.log(`   - ${s}`));
  }
  return Array.from(seen.values());
}

// ─── Load Data ──────────────────────────────────────────────────────────────

let people = JSON.parse(fs.readFileSync(INPUT_PATH, 'utf-8'));
console.log(`📚 Loaded ${people.length} raw people entries`);
people = deduplicatePeople(people);
console.log(`📚 After dedup: ${people.length} unique people`);

const slugToPerson = new Map(people.map(p => [p.slug, p]));

// ─── Identify Living People ─────────────────────────────────────────────────

const LIVE_CUTOFF = 1940;
const livingPeople = people.filter(p =>
  p.is_living === true ||
  (p.birth_year && p.birth_year >= LIVE_CUTOFF && !p.death_year)
);

console.log(`👤 Living people identified: ${livingPeople.length}`);

// ─── Visibility: ALL people are visible — no generation filter ────────────

const visible = new Set(people.map(p => p.slug));

console.log(`👁️  Visible people: ${visible.size} / ${people.length}`);

// ─── Build display-name-to-slug resolution ──────────────────────────────────
// The relationship fields in people.json store DISPLAY NAMES (e.g. "Adelaide Elsie Pearl")
// not slugs. We need to resolve them to slugs to check visibility.

/** Strip parenthetical date ranges from a display name */
function stripDates(name) {
  return name.replace(/\s*\([^)]*\d[^)]*\)\s*/g, '').trim();
}

/** Check if a slug ends with 4 digits (year suffix) */
function hasYearInSlug(slug) { return /\d{4}$/.test(slug); }

/** Build a map from possible display-name variants to slug */
function buildNameToSlug(people) {
  const map = new Map();
  for (const p of people) {
    if (!p.slug || !p.display_name) continue;
    const thisHasYear = hasYearInSlug(p.slug);
    // Helper: prefer year-suffixed slug when multiple entries share a key
    const preferYear = (key) => {
      if (!map.has(key)) return true;
      return thisHasYear && !hasYearInSlug(map.get(key));
    };
    // Exact slug match (for entries that somehow already have slugs)
    map.set(p.slug, p.slug);
    // Exact display name — prefer year-suffixed slug
    if (preferYear(p.display_name.toLowerCase())) {
      map.set(p.display_name.toLowerCase(), p.slug);
    }
    // Display name without parenthetical dates
    const noDate = stripDates(p.display_name).toLowerCase();
    if (noDate && noDate !== p.display_name.toLowerCase()) {
      if (preferYear(noDate)) map.set(noDate, p.slug);
    }
    // First name + last name (handles middle initials in relationship data)
    // When multiple people share first+last (6 James Telfers!), prefer year-suffixed slug
    if (p.first_name && p.last_name) {
      const firstLast = `${p.first_name.toLowerCase()} ${p.last_name.toLowerCase()}`;
      if (preferYear(firstLast)) map.set(firstLast, p.slug);
    }
    // Birth-year-suffixed variants for disambiguation
    // (so "James Telfer (1761–1845)" resolves to james-telfer-1761, not a random James Telfer)
    if (p.display_name && p.birth_year) {
      const displayNameLC = p.display_name.toLowerCase();
      if (p.death_year) {
        const key = `${displayNameLC} (${p.birth_year}–${p.death_year})`;
        if (preferYear(key)) map.set(key, p.slug);
      } else {
        const key = `${displayNameLC} (${p.birth_year}–)`;
        if (preferYear(key)) map.set(key, p.slug);
      }
      // ADOPTION-QUALIFIED VARIANT (2026-11-04). Vault cells now label adopted
      // children inline: "Susan Shirley Lawrie (1967–living, adopted)".
      // stripDates() cannot remove that inner comma-qualified text, so the entry
      // would bind to NOTHING and the page would silently lose the child.
      // Map the qualifier away, keeping the date brackets.
      const adoptedLC = displayNameLC.replace(/(\([^)]*?),\s*adopted[^)]*\)/gi, '$1)');
      if (adoptedLC !== displayNameLC) map.set(adoptedLC, p.slug);
      // Also just birth year alone
      const birthKey = `${displayNameLC} (${p.birth_year})`;
      if (preferYear(birthKey)) map.set(birthKey, p.slug);

    }
  }
  // ── QUALIFIER FALLBACKS (2026-11-04) ───────────────────────────────────────
  // Every key above is built from `display_name`, so it carries THIS person's own
  // dates. A vault cell naming someone else carries THAT person's dates and often
  // a qualifier, e.g. "Murray John Telfer (1911–1982, adopted)". The vault's years
  // for Julia's adopted son disagree with his own record, so no display-name key
  // can ever match — the child silently fell to the plain-text branch.
  //
  // These fallbacks strip qualifiers and use the map's OWN keys as the vocabulary,
  // so they inherit every disambiguation rule above instead of re-implementing it.
  // NOTE: registering every year-qualified key under its bare name (tried first)
  // is WRONG — it would let any "Murray Telfer" claim a 1924-born stranger. Keep
  // the years; only drop the trailing qualifier.
  // 1) QUALIFIER-PAREN FORM, built for every known person: "name (y1–y2)" AND
  //    "name (y1–y2, adopted)". The vault's years are its own evidence; when they
  //    disagree with the profile's we still refuse (see the map-only loop below).
  for (const p of people) {
    if (!p.display_name || !p.slug) continue;
    const base = stripDates(p.display_name).toLowerCase();
    if (!p.birth_year) continue;
    const tail = p.death_year ? `${p.birth_year}–${p.death_year}` : String(p.birth_year);
    const plainKey = `${base} (${tail})`;
    if (!map.has(plainKey)) map.set(plainKey, p.slug);
    for (const qual of ['adopted', 'step', 'foster', 'illegitimate']) {
      const qk = `${base} (${tail}, ${qual})`;
      if (!map.has(qk)) map.set(qk, p.slug);
    }
  }
  for (const [key, slug] of [...map]) {
    // "x (a–b, adopted)" → "x (a–b)"  |  "x (a–b, adopted" → "x (a–b"
    let stripped = key.replace(/,\s*[a-z][^(),]*(?:\)|$)/, ($0) => ($0.endsWith(')') ? ')' : ''));
    stripped = stripped.replace(/\((\s*~?\d{3,4}[^)]*?)(?:,\s*[a-z][^)]*)?\)/i, '($1)');
    if (stripped !== key && !map.has(stripped)) map.set(stripped, slug);
  }

  return map;
}

const nameToSlug = buildNameToSlug(people);

/** Resolve a relationship entry (display name or partial) to a slug if visible */
function resolveToVisible(entry) {
  if (!entry) return null;
  // Already a slug / person id — pass through directly if that person is visible.
  // Some relationships store slugs (e.g. "adam-telfer-1799") instead of display
  // names; previously these fell through every name-match and were dropped.
  const entryLC = entry.toLowerCase();
  if (slugToPerson.has(entryLC) || slugToPerson.has(entry)) {
    const exists = slugToPerson.has(entry) ? slugToPerson.get(entry) : slugToPerson.get(entryLC);
    const slug = exists ? (exists.slug || entry) : entry;
    return visible.has(slug) ? entry : null;
  }
  // Try the entry as-is
  if (nameToSlug.has(entryLC)) {
    const slug = nameToSlug.get(entryLC);
    return visible.has(slug) ? entry : null;
  }
  // Try without parenthetical dates
  const noDate = stripDates(entry).toLowerCase();
  if (noDate && noDate !== entryLC && nameToSlug.has(noDate)) {
    const slug = nameToSlug.get(noDate);
    return visible.has(slug) ? entry : null;
  }
  // Try first+last (if entry is just a name like "James Telfer")
  const parts = entry.toLowerCase().split(/\s+/);
  if (parts.length >= 2) {
    const firstLast = `${parts[0]} ${parts[parts.length - 1]}`;
    if (nameToSlug.has(firstLast)) {
      const slug = nameToSlug.get(firstLast);
      return visible.has(slug) ? entry : null;
    }
  }
  return null;
}

/**
 * Resolve a relationship entry to a PUBLICATION decision.
 *
 * Returns one of:
 *   { slug }            — normal case, renders as a clickable link.
 *   { plainName }       — the person is on PRIVACY_STRIP_SLUGS: they are NOT
 *                         published, but their NAME must still appear as plain
 *                         text on this page (owner ruling: a father's page must
 *                         not read as childless).
 *   null                — unresolvable or genuinely absent; drop as before.
 *
 * Order matters: the privacy check runs FIRST so a withdrawn person can never
 * be re-introduced to the published data by a later name match.
 */
function resolveRelationship(entry, field) {
  if (!entry) return null;

  const entryLC = String(entry).toLowerCase();
  let slug = null;
  if (slugToPerson.has(entryLC) || slugToPerson.has(entry)) {
    const exists = slugToPerson.has(entry) ? slugToPerson.get(entry) : slugToPerson.get(entryLC);
    slug = exists ? (exists.slug || entry) : entry;
  } else if (nameToSlug.has(entryLC)) {
    slug = nameToSlug.get(entryLC);
  } else {
    const noDate = stripDates(entry).toLowerCase();
    if (noDate && noDate !== entryLC && nameToSlug.has(noDate)) slug = nameToSlug.get(noDate);
    else {
      const parts = entryLC.split(/\s+/);
      if (parts.length >= 2) {
        const firstLast = `${parts[0]} ${parts[parts.length - 1]}`;
        if (nameToSlug.has(firstLast)) slug = nameToSlug.get(firstLast);
      }
    }
  }

  // NO SILENT DELETION (2026-10-24). This used to `return null` for any name it
  // could not bind to a visible profile, and resolveRelationshipArray() filtered
  // those nulls away. That is how Mark Kenneth Telfer lost Allen Merrick and
  // Sheryle as step-parents, Tim lost his four Ivory stepchildren, and the Lawrie
  // step-link vanished: the vault said it in plain English, the resolver genuinely
  // could not bind the name to a profile, and the pipeline DELETED THE PERSON
  // instead of recording an unresolved ref. A name we cannot bind is a research
  // gap, not a non-relationship — carry it as a plain_name so the page still
  // renders it (unlinked) and it stays visible as work to do.
  if (!slug) {
    // A YEAR IN THE ENTRY IS EVIDENCE, NOT DECORATION (2026-11-04). stripDates()
    // used to throw the whole bracket away, so "Murray John Telfer (1911–1982,
    // adopted)" collapsed to "Murray John Telfer" — and the vault ALSO holds a
    // different Murray Telfer with no years. The reader saw a bare name and could
    // not tell WHICH Murray the "Adopted Son" row meant. Keep the vault's own
    // bracket verbatim when it carries years; strip only a qualifier-only bracket.
    // AN UNBOUND SPOUSE IS NOT AN UNBOUND CHILD (fixed 2026-11-04).
    // "Husband of Rona Mary Alcorn" names a woman with no profile in the tree —
    // she married in 1941 and never appears as a Telfer. Rendering her as a bare
    // unlinked name makes the SPOUSE card look broken. A spouse with no profile
    // is still a spouse: keep the name and say plainly why there is no link.
    //
    // `field` must be threaded from the caller: resolveRelationship() receives
    // only the entry string, so resolveRelationshipArray() passes the field name.
    const raw = String(entry);
    // Keep the vault's years (evidence, per the note above) but NEVER a "?" —
    // "(1866–?)" reads as "died, eventually". Rewrite the unknown half to a
    // one-year form: "(1866–?)" → "(b. 1866)". A gap is named, not printed as "?".
    const cleanedRaw = raw
      .replace(/\(\s*(\d{3,4})\s*[–-]\s*\?\s*\)/g, "(b. $1)")
      .replace(/\(\s*\?\s*[–-]\s*(\d{3,4})\s*\)/g, "(d. $1)")
      .replace(/\(\s*\?\s*[–-]\s*\?\s*\)/g, "(Dates unknown)")
      .replace(/\s*[–-]\s*\?/g, "")
      .replace(/\?\s*[–-]\s*/g, "");
    const plain = /\d{3,4}/.test(raw) ? cleanedRaw.trim() : stripDates(raw).trim();
    // AN UNBOUND SPOUSE IS NOT AN UNBOUND CHILD (fixed 2026-11-04): a spouse with
    // no profile still renders by name in the SPOUSE card; say why there is no link.
    const asSpouse = field === "spouses" && Boolean(plain) && !/no[- ]profile/i.test(plain);
    return plain ? { plainName: asSpouse ? `${plain} (no profile)` : plain } : null;
  }

  if (PRIVACY_STRIP_SLUGS.has(slug)) {
    const person = slugToPerson.get(slug);
    // TAG IT. A privacy-stripped relative and an unresolved name-variant both
    // arrive downstream as { plain_name }, and templates cannot tell them
    // apart. Fencing "any slug-less placeholder" de-indexed 128 family sheets
    // and 200+ legitimate historical relatives (Mary Hayes, Betty Hutton,
    // George Fisher …) on 25 Oct 2026. The flag makes the distinction explicit
    // so derived pages fence on privacy ONLY.
    return {
      plainName: person?.display_name || stripDates(String(entry)),
      withheld: true,
    };
  }

  return visible.has(slug) ? { slug: String(entry) } : null;
}

/** Map a relationship array through resolveRelationship, keeping plain names. */
function resolveRelationshipArray(arr, field) {
  return (arr || [])
    .map((entry) => resolveRelationship(entry, field))
    .filter(Boolean)
    .map((r) => (r.slug !== undefined ? r.slug : { plain_name: r.plainName, ...(r.withheld ? { withheld: true } : {}) }));
}

// ─── Age-Gate Privacy Guardian ────────────────────────────────────────────────
//
// Owner decision (Aug 2026): anyone UNDER 18 must not have school, occupation,
// or any locating detail published — only name + relationships + DOB. A build
// time-of-run date makes the gate recompute automatically as people age past 18.
const BUILD_DATE = new Date(); // set at build; recomputes the gate each regenerate

/**
 * Strip locator detail (school/occupation/location) from a minor's bio.
 * Works at line level so a "School: Riverview HS" line is removed whole.
 * Only drops lines that clearly NAME a school/occupation/place for the minor,
 * leaving generic biographical statements intact.
 */
function guardMinorBio(text) {
  if (!text) return text;
  const out = [];
  for (const raw of text.split('\n')) {
    const line = raw;
    const trimmed = line.replace(/^\s*[-*+]\s*/, '').trim();
    // Drop explicitly-labelled locator/occupation lines (drop whole line)
    if (/^\*\*\s*(School|College|Occupation|Job|Work|Employer|Workplace|Residence|Resides|Lives|Lives at|Address|Worked at)\b/i.test(trimmed)) {
      continue;
    }
    // Drop bullet/line only when it NAMES a specific school/institution or a
    // specific residence for the minor — e.g. "at St John's College" —
    // but keep generic lines like "He attends school in Brisbane."
    if (/^\*\*\s*(School|College|Attends|Studied|S)|(attends|studies|studied|works|worked|employed)\b.*?\b(school|college|university|tafe)/i.test(line) &&
        /[A-Z][a-z]{2,}/.test(line)) {
      continue;
    }
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Redact exact street addresses from a LIVING person's public bio while leaving
 * suburban/town/state/region intact.
 *
 * Owner decision (Mark, Aug 2026): for adults, schools and workplaces are fine
 * to publish — the one thing we must NOT post is an EXACT street address.
 * Minors (<18) are handled separately by guardMinorBio (schools + workplaces +
 * addresses). Deceased people are never touched.
 *
 * SAFETY: we do NOT regex over free prose (too risky — dates like "28 August"
 * and years get misread as addresses). Instead we drop whole lines that are
 * EXPLICITLY labelled as an address, using the same line-level pattern
 * guardMinorBio already trusts. This is deterministic and can never mangle a
 * biography sentence. Suburbs/towns/states ("Redcliffe, Queensland") are kept.
 */
function redactLivingAddresses(text) {
  if (!text) return text;
  const out = [];
  for (const raw of text.split('\n')) {
    const line = raw;
    const trimmed = line.replace(/^\s*[-*+]\s*/, '').trim();
    // Drop a whole line that explicitly labels a physical address.
    // Matches: **Address:** 41 Brookfield Rd, Kenmore 4069
    //          - **Address:** 1 Chrystal St, Kippa Ring 4020
    //          Address: PO Box 1234  /  Postal address: ...
    // Does NOT touch suburb/state plain text or marriage "at [venue]".
    if (/^\*\*\s*(Address|Postal\s*Address)\b/i.test(trimmed) ||
        /^Address\s*:/i.test(trimmed)) {
      continue;
    }
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * PUBLIC-FIGURE EXCEPTION (owner decision, 22 Sep 2026).
 *
 * The working rules allow a LIVING person to be named on the site for the
 * public work they have genuinely done — the precedent is Graham Carslake,
 * named as the author of a family-history work. Mark's ruling of 22 Sep 2026
 * extended this to a public ministry: Daryll William Telfer's church role.
 *
 * This is deliberately NOT a general loosening. It works like this:
 *   - The exception is opt-in PER PERSON, by slug, in the list below. Nothing
 *     applies automatically and no heuristic decides it.
 *   - It preserves ONE section and one only: a section whose heading is
 *     literally `## Public Role`. Every other section is still dropped by
 *     DROP_SECTIONS exactly as before.
 *   - Everything else about that person is still stripped — residence,
 *     schooling, personal stories, notes, sources, the lot. Adding a person to
 *     this list cannot leak any of it, because the code only ever copies the
 *     `## Public Role` section.
 *   - Required fields inside that section are checked, so a section that
 *     accidentally carries a residence or an employer field is refused rather
 *     than published.
 *
 * To use the exception for someone new, the family decision must be recorded
 * in the vault's Corrections Log first (the rules require that for every use),
 * and only then is the slug added here.
 */
const PUBLIC_FIGURE_SLUGS = new Set([
  'daryll-telfer',   // Public ministry — family decision 2026-09-22, corrected in Corrections Log.
]);

// Slugs whose `## Education` section is published despite being living
// (owner decision, Mark, 18 Oct 2026 — he supplies the facts himself).
const EDUCATION_OK_SLUGS = new Set([
  'mark-telfer-1986',
  'amy-telfer',
]);

const PUBLIC_ROLE_HEADING = /^\s*##\s+Public Role\s*$/i;

// ── CLEARED CLIPPINGS ON LIVING PAGES (owner ruling, Mark, 12 Nov 2026) ─────
// The rules ("How We Work (Telfer Wiki Rules)") say a newspaper clipping naming
// a living person is cleared exactly like a photo: it goes live once Mark or the
// Can Do Board clears it. So a cleared clipping is a document section, sibling to
// `## Marriage Certificate — …`.
//
// Two gates, both required, both fail-closed:
//   1. the slug is listed here (a per-person ruling, never a blanket pass), and
//   2. the heading itself carries its clearance:
//        `## Clipping — <title> (cleared by Mark, 12 Nov 2026)`
//      Without the parenthesised `(cleared by …, date)` the heading does not
//      match and is dropped like any other unknown heading.
//
// Adding a person here cannot leak `## Evidence`, `## Notes`, `## Sources` or
// any narrative section: only a heading that passes CLEARED_CLIPPING_HEADING
// survives, and only that section's own body comes with it. Clearance must be
// recorded in the vault's Corrections Log, as with every other exception.
const CLEARED_CLIPPING_SLUGS = new Set([
  'kathleen-hancock',   // 1977 engagement notice — Mark cleared 2026-11-12.
]);

const CLEARED_CLIPPING_HEADING =
  /^\s*##\s*Clipping\s*[—–:-]\s*\S.*\(\s*cleared\s+by\s+[^)]+\)\s*$/i;


/**
 * Extract the `## Public Role` section from a living person's body, if present.
 * Returns the section text (heading included) or null. Nothing else is read.
 */
function extractPublicRoleSection(text) {
  if (!text) return null;
  const lines = text.split('\n');
  const start = lines.findIndex((l) => PUBLIC_ROLE_HEADING.test(l));
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n').trim();
}

/**
 * Strip private/personal detail from a LIVING person's public bio down to the
 * owner-approved keep-list (owner decision, Mark, Aug 2026):
 *   KEEP   — full name, full DOB, family relationships (parents/siblings/
 *            spouse/children), marriage/divorce status, photos + captions.
 *   STRIP  — narrative bios (Life Summary / Notable Event / Family Stories),
 *            residence/locality (current OR listed), education/school,
 *            occupation/employer, diagnoses / mental-health, aliases /
 *            "also known as", personality, SOCIAL (facebook/instagram/etc.),
 *            and research-provenance (Source / Evidence / Facebook-Lead /
 *            Profile URL / who provided the lead + when).
 *
 * Applied to EVERY living person (after PII scrub, minor gate, and
 * living-address redaction). Deceased people are NEVER touched — per the
 * owner rule "once you're dead you're fair game even if your body is still
 * warm", deceased profiles keep their full published content.
 *
 * Deterministic + line/section based (same style as the existing address
 * guard): we drop whole labelled field-lines (bolded `**X:**`, bare `- X:`
 * bullets) and whole `## Section`s. We never regex over free prose (dates/
 * places get misread). Marriage/divorce survives because the `## Family`
 * table + `## Marriage` sections (spouse row, "m. date", ceremony) are
 * untouched. Family-table rows are pipe-delimited — never matched by the
 * dash-bullet field drops.
 *
 * SLUG: when the slug is on PUBLIC_FIGURE_SLUGS, a `## Public Role` section is
 * preserved (see the block-comment above). Everything else is unchanged.
 */
function stripLivingPrivateContent(text, slug) {
  if (!text) return text;

  const allowPublicRole =
    Boolean(slug) && PUBLIC_FIGURE_SLUGS.has(String(slug).trim());

  const allowEducation =
    Boolean(slug) && EDUCATION_OK_SLUGS.has(String(slug).trim());

  // ── CLEARED-CLIPPING EXCEPTION (owner ruling, 12 Nov 2026) ──────────────
  // "How We Work (Telfer Wiki Rules)" rules that a newspaper clipping naming a
  // living person is cleared the same way as a photo: it goes live once Mark or
  // the Can Do Board clears it. A cleared clipping is therefore a document
  // section, like `## Marriage Certificate — …`, and `## Clipping — …` must
  // survive the living-person filter.
  //
  // The heading is deliberately self-invalidating: `## Clipping — <title>
  // (cleared by <who>, <date>)` without the parenthesised clearance fails the
  // pattern and is dropped like any other unknown heading. Fail-closed — an
  // uncleared clipping publishes nothing, exactly as before.
  const allowClearedClipping =
    Boolean(slug) && CLEARED_CLIPPING_SLUGS.has(String(slug).trim());

  // Sections dropped wholesale for living people (narrative/residence/
  // occupation/research-provenance).
  const DROP_SECTIONS = /^\s*##\s*(Life Summary|Stories\s*(&|and)\s*Memories|Memories|Notable Event|Family Stories|Timeline|Timeline\s*\([^)]*\)|Notes?|Residence|Residences|Residency|Occupations?|Qualifications?|Career|Employment|Work History|Ministry|Education|Diagnoses?|Health|Aliases?|Also Known As|Source|Sources|Evidence|Research Notes|Research Notes[\s&]*Decisions|Research Needed|Research\s+Required|To Do|TODO|Leads?|Tracking|Facebook Lead|Profile URL|Citations?|References|Public Role)\b/i;

  // ── POSITIVE keep-list (fix, 22 Sep 2026) ───────────────────────────────
  // The guard used to be a BLOCK-list: anything not named in DROP_SECTIONS
  // passed straight through. That is backwards for a privacy control — a
  // future author inventing a new heading (say "## Ministry") would publish
  // silently. It did exactly that during the public-figure work: a section
  // headed "## Ministry (vault record — not published)" published in full.
  // Now only headings on this POSITIVE list survive for a living person.
  // Unknown heading -> dropped. Fail-closed by construction.
  //
  // Suffixed forms matter: the vault uses "## Marriage — Sandra Lea Smith &
  // Leonard Arthur Dance (18 Aug 1974)" and "## Baptism — 12 September 1982"
  // for document-grade records, which the keep-list ruling KEEPS. So these
  // match on the leading word followed by the END of the heading or a
  // separator (— / - / : / (). That matters: a bare \b would let
  // "## Family Stories" match "Family", publishing a personal story on a
  // living person's page — which is exactly what happened on 22 Sep 2026.
  // Match rule (deliberately strict — a loose regex here published a living
  // person's "## Family Stories" on 22 Sep 2026):
  //   BARE headings must match the WHOLE heading: "## Family", "## Photos".
  //   SUFFIXED headings must be one of the known document forms, i.e. the
  //     leading word followed by a separator: "## Marriage — ...",
  //     "## Marriage Certificate — ...", "## Baptism — ...".
  // Anything else — "## Family Stories", "## Ministry", a brand-new heading —
  // does not match and is therefore dropped.
  const KEEP_SECTIONS = new RegExp(
    '^\\s*##\\s*(' +
      [
        // bare-only headings
        '(?:Family|Families|Relationships?|Photos?|Photographs?|Photography|Gallery|Media)\\s*',
        // document headings, bare or with a separator + anything after
        '(?:Marriage(?:\\s+Certificate)?|Divorce(?:\\s+Certificate)?|Baptism|Christening|Wedding)\\s*(?:[—–:\\-].*)?',
      ].join('|') +
    ')\\s*$',
    'i'
  );

  // Explicitly-labelled bolded field lines dropped wholesale (covers
  // `**Field:**`, `- **Field:**`).
  const DROP_FIELDS = /^\s*(?:-\s*)?\*\*\s*(Residence|Resides|Lives?|Lived|Located|Location|Address|Postal Address|Education|Studied|School|College|Occupation|Occupation\(s\)|Employer|Employer\(s\)|Work|Worked at|Job|Workplace|Diagnoses?|Diagnosis|Mental health|Health|Also known as|Alias|Aka|Nickname|Facebook|Facebook profile|Instagram|TikTok|Twitter|LinkedIn|Website|Social|Social media|Contact|Phone|Mobile|Profile URL|Access Date|Provided By|Evidence chain)[^:]*:/i;
  const DROP_FIELDS_BARE = /^\s*(?:-\s*)?\b(Residence|Resides|Lives?|Lived|Location|Address|Occupation|Education|Employer|School|Schooling|Contact|Phone|Mobile|Facebook|Instagram|TikTok|Twitter|LinkedIn|Website|Profile URL|Access Date|Provided By)\s*:/i;
  // Drop named-academic-qualification bullets (e.g. `- **Bachelor of Music
  //   Education** — University of Adelaide (2004–2007)`) which leak education
  //   detail that isn't a labelled `**Education:**` field line.
  const DROP_QUAL = /^\s*-\s*\*\*(Bachelor|Master|Masters|Diploma|Certificate|Degree|Graduate|Postgraduate|Studied|Ph\.?D|B\.\s?\w+|M\.\s?\w+|A\.\s?\w+)[^*]*\*\*/i;
  // Bare `- Social:` / `- Location:` bullets (label not bolded).
  const DROP_BARE_BULLET = /^\s*-\s*(Location|Employer|Occupation|Residence|Address|School|Schooling|Phone|Mobile|Facebook profile|Facebook|Instagram|TikTok|Twitter|LinkedIn|Website|Profile URL)\s*:/i;

  const out = [];
  let inDropSection = false;

  for (const raw of text.split('\n')) {
    const trimmed = raw.replace(/^\s*[-*+]\s*/, '').trim();

    // Enter/exit section stripping at `## ` headings.
    if (/^##\s/.test(trimmed)) {
      // POSITIVE keep-list: a heading survives ONLY if it is Family /
      // Marriage / Divorce / Photos. Everything else — including any heading
      // we have never seen before — is dropped. Fail-closed.
      // EXCEPTION: `## Education` survives for slugs on EDUCATION_OK_SLUGS
      // (owner decision, 18 Oct 2026).
      const keep =
        KEEP_SECTIONS.test(trimmed) ||
        (allowEducation && /^\s*##\s*Education\s*$/i.test(trimmed)) ||
        (allowClearedClipping && CLEARED_CLIPPING_HEADING.test(trimmed));
      inDropSection = !keep;
      if (inDropSection) continue;         // heading itself dropped
    } else if (inDropSection) {
      continue;                            // content inside a dropped section
    }

    // Drop a horizontal rule that has become a dangling separator. With the
    // positive keep-list, whole section runs are now removed, so their `---`
    // lines would otherwise survive as orphans at the top of the bio.
    if (/^\s*---+\s*$/.test(raw) && out.length === 0) continue;

    // Drop labelled sensitive field-lines (bolded, bare, or bullet forms).
    if (DROP_FIELDS.test(raw) || DROP_FIELDS_BARE.test(raw) || DROP_QUAL.test(raw) || DROP_BARE_BULLET.test(raw)) continue;

    // Scrub a social-media SOURCE CREDIT embedded in a caption or line.
    // A photo is on the keep-list, but the credit beneath it can name a
    // private person's social account, e.g.:
    //   "... Source: Post by Crystal McDonald (@mummyof587) on TikTok, 3 days prior. [Link](https://vt.tiktok.com/...)"
    // The photo and its genuine caption stay; only the credit is removed.
    // NOTE: scrubSocialCredit returns the line BYTE-IDENTICAL when no credit
    // signal is present — see its doc-comment for why that matters.
    out.push(scrubSocialCredit(raw));
  }

  let result = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  // ── PUBLIC-FIGURE EXCEPTION ────────────────────────────────────────────
  // Re-attach ONLY the `## Public Role` section, and only for a slug the
  // family has ruled on. Safety checks run first: if the section carries a
  // residence/address/contact field or a social handle, it is refused outright
  // rather than published. Fail-closed — a refused section publishes nothing.
  if (allowPublicRole) {
    const roleSection = extractPublicRoleSection(text);
    if (roleSection) {
      const FORBIDDEN_IN_ROLE =
        /^\s*(?:-|\*)?\s*\**\s*(Residence|Resides|Lives?|Lived at|Address|Postal Address|Location|Phone|Mobile|Contact|Email|School|Schooling|Education|Facebook|Instagram|TikTok|Twitter|LinkedIn|Social|Aliases?|Also known as)\s*\**\s*:/im;
      const hasHandle = AT_HANDLE.test(roleSection);
      if (FORBIDDEN_IN_ROLE.test(roleSection) || hasHandle) {
        console.warn(
          `  ⚠ public-figure exception REFUSED for "${slug}": the ## Public Role ` +
          `section contains a residence/contact/social field. Nothing added.`
        );
      } else {
        result = `${result}\n\n${roleSection}`;
      }
    }
  }

  return result;
}

// Platform names that can appear as part of a source credit.
const SOCIAL_PLATFORMS =
  'TikTok|Facebook|Instagram|Twitter|LinkedIn|Snapchat|Threads|Reddit|Pinterest';

// A social-platform URL — the strongest credit signal.
const SOCIAL_URL =
  /https?:\/\/[^\s)]*(?:tiktok|facebook|instagram|twitter|linkedin|snapchat|threads|reddit|pinterest)\./i;

// An @handle — a social account handle.
const AT_HANDLE = /(?<![A-Za-z0-9._-])@[A-Za-z0-9._]{3,}\b/;

/**
 * Remove a social-media source credit from a line, keeping everything else
 * unchanged.
 *
 * HARD RULE: if the line carries NO credit signal — no social-platform URL,
 * no "Source:"/"via"/"posted on" clause naming a social platform, and no
 * @handle — the line is returned EXACTLY as it came in, character for
 * character. This prevents the regression where ordinary content (image
 * alt-text padding, "[Title](youtube-url)" link text, filenames) was
 * silently rewritten. Note YouTube is deliberately NOT a credit signal:
 * YouTube is a publication venue, not a personal social account.
 */
function scrubSocialCredit(line) {
  if (!line) return line;

  const hasSourceClause = new RegExp(
    `\\b(?:source|via|from|per|posted\\s+on|post\\s+by)\\b[^.]*\\b(?:${SOCIAL_PLATFORMS})\\b`,
    'i'
  ).test(line);

  const creditSignal =
    SOCIAL_URL.test(line) || AT_HANDLE.test(line) || hasSourceClause;

  // No credit signal → untouched. Not one character changes.
  if (!creditSignal) return line;

  let s = line;

  // 1) A markdown link whose URL is a social platform: drop the whole link.
  s = s.replace(
    /\[[^\]]*\]\((https?:\/\/[^\s)]*(?:tiktok|facebook|instagram|twitter|linkedin|snapchat|threads|reddit|pinterest)\.[^\s)]*)\)/gi,
    ''
  );

  // 2) A bare social URL.
  s = s.replace(
    /https?:\/\/[^\s)]*(?:tiktok|facebook|instagram|twitter|linkedin|snapchat|threads|reddit|pinterest)\.[^\s)]*/gi,
    ''
  );

  // 3) A "Source: … <platform> …" clause (to end of sentence).
  s = s.replace(
    new RegExp(`\\bSource\\s*:\\s*[^.]*\\b(?:${SOCIAL_PLATFORMS})\\b[^.]*\\.?`, 'gi'),
    ''
  );
  s = s.replace(
    new RegExp(`\\b(?:via|from|per|posted\\s+on|post\\s+by)\\b[^.]*\\b(?:${SOCIAL_PLATFORMS})\\b[^.]*\\.?`, 'gi'),
    ''
  );

  // 4) A parenthetical naming a platform: "(Facebook: Name)" / "(Name on TikTok)".
  s = s.replace(
    new RegExp(`\\(\\s*[^)]*\\b(?:${SOCIAL_PLATFORMS})\\b[^)]*\\)`, 'gi'),
    ''
  );

  // 5) Any remaining @handle.
  s = s.replace(/(?<![A-Za-z0-9._-])@[A-Za-z0-9._]{3,}\b/g, '');

  // Tidy ONLY the artefacts the removals above created.
  s = s.replace(/\[[^\]]*\]\(\s*\)/g, '')      // markdown link with empty target
       .replace(/\s+\(\s*\)/g, '')              // stray " ()"
       .replace(/[ \t]{2,}/g, ' ')
       .replace(/\s+([.,;*])/g, '$1')
       .replace(/([.,;])\s*\./g, '$1')
       .replace(/\.\s*\./g, '.')
       .replace(/\(\s*\)/g, '')
       .replace(/\*{2,}/g, '*')
       .replace(/[ \t]+$/g, '')
       .trim();

  return s;
}

// ─── Withheld-name scrub for free-prose fields ──────────────────────────────
/**
 * Remove the names of privacy-withheld people from a block of free prose.
 *
 * WHY THIS EXISTS (19 Nov 2026, card itcrew-20261116-01): the Ivory withdrawal
 * (owner ruling 16 Oct 2026) strips slugs from publication and tells templates to
 * render those relatives as plain text. But `roles` is prose copied out of the
 * vault — "First husband of Sheryle Telfer, father of Aaron, Jared, Lauren & Joel
 * Ivory" — so the names shipped to /people/families/ivory/ (sitemapped, indexable),
 * /search/ and the family sheets. The withdrawal was enforced everywhere except
 * the one place that actually printed the words. Publishing the prose IS publishing
 * the name; this closes it at the source.
 *
 * Matching is deliberately loose on the middle name ("Sheryle Joy Telfer" must be
 * caught by the short form too) but requires first AND last, so it can never fire
 * on a common first name alone.
 */
export function scrubWithheldNamesFromProse(values, withheldNames) {
  if (!withheldNames || withheldNames.size === 0) return values;
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [];
  const firstNames = new Set();
  for (const name of withheldNames) {
    const parts = String(name).trim().split(/\s+/);
    if (parts.length < 2) continue;
    const head = escRe(parts[0]);
    const tail = escRe(parts[parts.length - 1]);
    patterns.push(new RegExp(`${head}(?:\\s+[A-Z][\\w'\\u2019-]*)*\\s+${tail}`, 'g'));
    firstNames.add(parts[0]);
  }
  if (patterns.length === 0) return values;

  // LIST FORM. A role often names a whole sibship by FIRST NAME only:
  // "father of Aaron, Jared, Lauren & Joel Ivory". The full-name patterns above
  // catch "Joel Ivory" but leave "Aaron, Jared, Lauren" published — which is the
  // same disclosure, just spelled differently. Build one alternation of every
  // withdrawn first name and collapse a whole comma/&/and list of them in a single
  // pass. Restricted to the same sentence fragment so we cannot swallow a
  // legitimate sibling who shares a first name with a withdrawn person — the
  // pattern only fires on a LIST where two or more withdrawn first names appear
  // together, never on a lone first name.
  const firstAlt = [...firstNames].map(escRe).join('|');
  const listRe = new RegExp(
    `\\b(?:${firstAlt})\\b` +      // two or more withdrawn first names in a row,
    `(?:\\s*(?:,|&|\\band\\b)\\s*(?:${firstAlt})\\b)+`, // separated by , & or 'and'
    'g'
  );

  const REDACTED = 'a family member whose own record is withheld';
  return values.map((v) => {
    let out = String(v);
    // List form first — it is the superset, and doing it first stops the
    // full-name pass from leaving a ragged "Aaron, Jared, Lauren & <redacted>".
    out = out.replace(listRe, REDACTED);
    for (const re of patterns) out = out.replace(re, REDACTED);
    // NOTHING REDACTED → the string is not ours to tidy. The cleanup chain
    // below exists to repair damage a redaction leaves behind ("Levi & Zabella"
    // → "Levi& Zabella" was it eating the space around a surviving '&' in
    // prose that never mentioned a withheld person at all). Own-voice prose
    // passes through verbatim.
    if (out === String(v)) return v;
    return out
      // Collapse the lists a redaction can leave behind: "X, Y & Z" -> "a family member…"
      .replace(new RegExp(`(?:${REDACTED})(?:,\\s*(?:${REDACTED}))+`, 'g'), REDACTED)
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([,.&])/g, '$1')
      .replace(/([,.&])\s*(?=[,.&])/g, '$1')
      .trim();
  });
}

// ─── Build Public Output ────────────────────────────────────────────────────
// buildPublicPeople() is exported + run-guarded so tests can import
// stripLivingPrivateContent without triggering the side-effectful write.

export function buildPublicPeople() {
const publicPeople = [];

for (const person of people) {
  // ── PRIVACY STRIP (owner ruling, Mark, 16 Oct 2026 — Ivory branch) ────────
  // A slug on PRIVACY_STRIP_SLUGS is NOT published: no page is generated, no
  // photo, no index entry, no sitemap row. Their NAME survives on the pages of
  // relatives via resolveRelationship()'s plain-text path (see below), so a
  // father's page never reads as childless. Reversible: remove the slug from
  // src/data/privacy-exclusions.mjs and rebuild.
  if (PRIVACY_STRIP_SLUGS.has(person.slug)) {
    console.log(`🔒 Privacy strip: withholding ${person.slug} from publication` +
      (person.is_living ? '' : ' (NOT LIVING — check the list)'));
    continue;
  }

  const publicPerson = {};

  // ── WITHHELD-NAME SCRUB IN ROLE STRINGS (19 Nov 2026, card itcrew-20261116-01)
  // `roles` is free prose lifted from the vault: "First husband of Sheryle
  // Telfer, father of Aaron, Jared, Lauren & Joel Ivory". The whole point of
  // PRIVACY_STRIP_SLUGS is that those names appear as PLAIN TEXT ONLY on the
  // three parent profiles — but the sentence leaked onto /people/families/ivory/,
  // /search/ and the family sheets, which are indexable and sitemapped. Publishing
  // the prose is publishing the name. Scrub here, at the single point every
  // template reads from, so no future template can re-leak it.
  const withheldNames = new Set();
  for (const p of people) {
    if (!PRIVACY_STRIP_SLUGS.has(p.slug)) continue;
    const full = String(p.display_name || '').trim();
    if (!full) continue;
    withheldNames.add(full);
    // The site prints the short form ("Joel Ivory"), not "Joel Matthew Ivory".
    const parts = full.split(/\s+/);
    if (parts.length > 2) withheldNames.add(`${parts[0]} ${parts[parts.length - 1]}`);
  }

  // Copy public fields
  for (const field of PUBLIC_FIELDS) {
    if (person[field] !== undefined) {
      let val = person[field];
      // PII-scrub body_markdown before publishing
      if (field === 'body_markdown') {
        val = scrubPII(val, { scrubStreet: person.is_living === true });
      }
      if (field === 'roles' && Array.isArray(val)) {
        val = scrubWithheldNamesFromProse(val, withheldNames);
      }
      publicPerson[field] = val;
    }
  }

  // Filter relationship display names to only visible people
  // (data stores display names like "Adelaide Elsie Pearl", not slugs)
  // Relationship arrays carry EITHER a link target (string slug/display name)
  // OR a `{ plain_name: "…" }` object for a withdrawn (privacy-stripped)
  // relative — the latter renders as unclickable text. See resolveRelationship.
  publicPerson.parents = resolveRelationshipArray(person.parents, 'parents');
  publicPerson.children = resolveRelationshipArray(person.children, 'children');
  publicPerson.spouses = resolveRelationshipArray(person.spouses, 'spouses');
  publicPerson.siblings = resolveRelationshipArray(person.siblings, 'siblings');
  // Step relations (added 2026-09-22) — same visibility rule as the biological
  // arrays: a step relation to a non-visible person is dropped, never leaked.
  publicPerson.step_parents = resolveRelationshipArray(person.step_parents, 'step_parents');
  publicPerson.step_children = resolveRelationshipArray(person.step_children, 'step_children');

  // ── Age gate (owner decision, Aug 2026): UNDER-18s get school/occupation/
  //    location detail stripped from their public bio. Gate recomputes every
  //    build as people age; unknown birth_year ⇒ treated as normal (no guess).
  const by = person.birth_year;
  if (typeof by === 'number') {
    const age = BUILD_DATE.getFullYear() - by;
    if (age < 18 && publicPerson.body_markdown) {
      publicPerson.body_markdown = guardMinorBio(publicPerson.body_markdown);
    }
  }

  // ── Living-ADDRESS gate (owner decision, Aug 2026): for adults, schools and
  //    workplaces are fine to publish — but NO EXACT STREET ADDRESS anywhere on
  //    a living person (suburb/town/state stays). Deceased people keep records.
  //    Runs for every living person (adult or minor) as a second pass after the
  //    minor gate, so any street address the minor gate missed is also caught.
  if (person.is_living && publicPerson.body_markdown) {
    publicPerson.body_markdown = redactLivingAddresses(publicPerson.body_markdown);
  }

  // ── LIVING-PRIVACY gate (owner decision, Aug 2026): every living person's
  //    public bio is stripped down to the keep-list (name, DOB, family
  //    relationships, marriage/divorce, photos w/ captions). Narrative bios,
  //    residence, education, occupation, diagnoses, aliases are dropped.
  //    Runs last, for every living person, after PII/minor/address passes.
  //    Deceased people are never touched.
  if (person.is_living && publicPerson.body_markdown) {
    publicPerson.body_markdown = stripLivingPrivateContent(publicPerson.body_markdown, person.slug);
  }

  // ── Lifespan reconciliation (owner decision, Sep 2026): `lifespan` is derived
  //    fresh from birth_year_display / death_year_display every build, so a stale
  //    stored string can never drift out of sync with the year fields again (the
  //    Allen defect: chip kept "? – 2015" after birth 1956 was recorded).
  //    Display fields are fully populated for all records and carry "~" circa and
  //    "?" honestly. They no longer carry the word "living": a missing death year is
  //    unknown, and printing "living" there was an unfounded claim (rules L306-L308).
  //    This is a lossless pure derivation:
  //        born_auth = birth_year_display   dead_auth = death_year_display
  //        lifespan  = born_auth + " – " + dead_auth      (never drops "~")
  // Blank death display (a LIVING person) shows the birth year alone — no dangling
  // dash, no "?". Mark's ruling 30 Oct 2026: no death status on a living person.
  // Blank death display means "no death date recorded" — it is NOT proof of life
  // (Mark's ruling 30 Oct 2026 noted, but a missing year is a GAP: "1740 – ?" reads
  // as "died, eventually", "1740 – living" asserts life today, and "1740 – " is a
  // dangling dash). Name the gap instead: both years → range; one → "b. YYYY" /
  // "d. YYYY"; neither → "Dates unknown" for a DECEASED person (the gap is named
  // on the row and the page), '' for a LIVING person (we assert nothing).
  const _b = String(publicPerson.birth_year_display ?? '').trim();
  const _d = String(publicPerson.death_year_display ?? '').trim();
  publicPerson.lifespan =
    _b && _d ? `${_b} – ${_d}`
    : _b ? `b. ${_b}`
    : _d ? `d. ${_d}`
    : publicPerson.is_living === true ? ''
    : 'Dates unknown';
  publicPeople.push(publicPerson);
}

// ─── Display-name disambiguation (2026-10-28) ────────────────────────────────
// build-people-json.mjs emits display_name as "Mark David Telfer (1877–1946)".
// That lifespan was being stripped downstream, so every namesake rendered as
// bare "Mark Telfer" — 24 collisions across the site (8 James Telfers, 4 John
// Telfers), and on the search page two indistinguishable "Mark Telfer" rows
// pushed a real Telfer Mark under the fuzzy Margaret/Martha flood.
// The year is ALREADY printed on the row (it is `lifespan`), so carrying it in
// the name costs no new information and makes a collision impossible to read as
// a duplicate person. Only colliding names are touched: a unique name keeps its
// plain form. The lifespan suffix is derived here, never copied, so it can never
// drift from birth_year_display / death_year_display.
{
  const counts = new Map();
  for (const p of publicPeople) {
    const n = stripDates(p.display_name || '').toLowerCase();
    if (n) counts.set(n, (counts.get(n) || 0) + 1);
  }
  let disambiguated = 0;
  for (const p of publicPeople) {
    const bare = stripDates(p.display_name || '');
    if (!bare) continue;
    if ((counts.get(bare.toLowerCase()) || 0) < 2) continue;
    const dated = p.lifespan ? `${bare} (${p.lifespan})` : bare;
    if (p.display_name !== dated) {
      p.display_name = dated;
      disambiguated++;
    }
  }
  if (disambiguated) {
    console.log(`🔎 Display-name disambiguation: ${disambiguated} namesake row(s) now carry their lifespan`);
  }
}

// Sort by generation, then birth year, then name
publicPeople.sort((a, b) => {
  if (a.generation !== b.generation) return (a.generation || 0) - (b.generation || 0);
  const ay = a.birth_year || 9999;
  const by = b.birth_year || 9999;
  if (ay !== by) return ay - by;
  return (a.display_name || '').localeCompare(b.display_name || '');
});

// ─── Write Output ────────────────────────────────────────────────────────────

fs.writeFileSync(OUTPUT_PATH, JSON.stringify(publicPeople, null, 2));

// Also regenerate meta.json so homepage stats stay in sync
const META_PATH = path.resolve(__dirname, '../src/data/meta.json');
const meta = {
  total_people: publicPeople.length,
  total_trees: new Set(people.map(p => p.branch).filter(Boolean)).size || 1,
  living: publicPeople.filter(p => p.is_living).length,
  deceased: publicPeople.filter(p => !p.is_living).length,
};
fs.writeFileSync(META_PATH, JSON.stringify(meta, null, 2) + '\n');

console.log(`✅ Written ${publicPeople.length} people to ${OUTPUT_PATH}`);
console.log(`   Hidden: ${people.length - publicPeople.length} people`);

// Stats
const genCounts = {};
let bodiesPublished = 0;
for (const p of publicPeople) {
  genCounts[p.generation] = (genCounts[p.generation] || 0) + 1;
  if (p.body_markdown) bodiesPublished++;
}
console.log(`📝 People with biography published: ${bodiesPublished}`);
console.log('\n📊 Public Generation Distribution:');
const maxGen = Math.max(...Object.keys(genCounts).map(Number));
for (let g = 1; g <= maxGen; g++) {
  console.log(`   Gen ${g}: ${genCounts[g] || 0}`);
}

return publicPeople;
}

// ── Export the strip function so it can be unit-tested WITHOUT running the
//    side-effectful build (the write only happens on direct node execution). ──
export { stripLivingPrivateContent, scrubPII };

// ── Run directly (`node scripts/sanitize-people.mjs`) → build + write outputs.
//    Importing the module DOES NOT run the build (script/test-safe).
const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  buildPublicPeople();
}
