#!/usr/bin/env node
// Self-test for check-no-process-talk.mjs.
//
// The gate exists because five live pages published my own working notes
// (14 Dec 2026). A gate that fires on everything is as useless as one that
// fires on nothing — it gets disabled the first time it blocks a clean deploy.
// So this proves BOTH directions, and it must be run after any new pattern:
//
//   node scripts/test-no-process-talk.mjs
//
// Rule under test: a path under `Family History/` cited as provenance is a
// citation and must PASS. Anything that points at Mark's own tooling — his
// sync folder, a data filename, an edit log, an open bug — must FAIL.

import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const gate = join(here, 'check-no-process-talk.mjs');
const dir = mkdtempSync(join(tmpdir(), 'npt-'));

// Each case: [name, markdown, shouldFail]
const CASES = [
  // ---- MUST PASS: real citation and honest prose ----
  ['provenance path', '**Filed in the vault:** `Family History/Records/Armstrong_William_headstone_1869.png`', false],
  ['record held in vault', '*The full packet — nine documents, SRG 76/1/5708 — is held in the vault at `Family History/Records/Stribling/`.*', false],
  ['photo embed', '![[Family History/People/Photos/john-portrait.jpg|350]]', false],
  ['embed with caption', '> ![[Family History/People/Photos/x.jpg|350]]', false],
  ['filed in a year', 'The registration was filed in 1959.', false],
  ['Trove citation', '- **Source:** *The Sydney Morning Herald*, 8 Jul 1953, p.26 — Trove `nla.news-page1061692`', false],
  ['plain record prose', 'He was a shepherd at Eskdalemuir, and the chapel register records the baptism.', false],

  // ---- MUST FAIL: the five live leaks and their relatives ----
  ['google drive', 'Scans filed to the vault; uploads to Google Drive verified the same day.', true],
  ['bare Photos path', 'Also filed to Google Drive: `Photos/John Telfer/`.', true],
  ['people.json by name', 'the spouse edge in `people.json` still pairs Bertha with James', true],
  ['edit log date', '**De-duplicated 2026-08-30:** The Douglas Square narrative was merged.', true],
  ['open bug', 'A known bug, being fixed separately.', true],
  ['awaits a ruling', 'That contradiction is open and awaits a ruling.', true],
  ['filed bare', '**Filed:**', true],
  ['script name', 'Run regenerate-data.sh and rebuild.', true],
  ['mjs file', 'See scripts/convert-markdown.mjs for the merge.', true],
  ['sidebar ui', "his sidebar shows her as spouse while his prose names Rona", true],
  ['site self-reference', 'The relationship is not severed on the site yet.', true],
];

let pass = 0;
const failures = [];

for (const [name, body, shouldFail] of CASES) {
  const file = join(dir, `${name.replace(/\W+/g, '-')}.md`);
  writeFileSync(file, `---\ntitle: Test\n---\n\n${body}\n`);

  let failed = false;
  try {
    execFileSync('node', [gate, file], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    failed = e.status !== 0;
  }

  if (failed === shouldFail) {
    pass++;
  } else {
    failures.push(`  ${failed ? 'OVER-FIRED' : 'MISSED'}  ${name} — expected ${shouldFail ? 'FAIL' : 'PASS'}`);
  }
}

rmSync(dir, { recursive: true, force: true });

console.log(`\nno-process-talk self-test: ${pass}/${CASES.length} passed`);
if (failures.length) {
  console.log('\nFailures:');
  failures.forEach(f => console.log(f));
  console.log('\nThe gate is wrong. Fix the pattern, not the test.');
  process.exit(1);
}
console.log('Both directions hold: citations pass, working notes fail.');
