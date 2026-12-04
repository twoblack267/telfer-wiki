#!/usr/bin/env bash
# ============================================================
# seo-schema-check.sh — SEO schema integrity gate for the Telfer Wiki.
#
# Born 2026-12-04 after realising the SEO checklist had ONE unchecked
# item that no watchdog owned: structured data at the ROOT of the site.
# Person pages had carried Person schema for ages, but the homepage had
# zero JSON-LD — so Google had no idea this is a family-history archive
# with a working search box. Every other row on that checklist had a
# script checking it. This row had ME, once, by hand. Hand-checked
# things decay. Now the SEO crew checks it every morning.
#
# What it verifies in the CURRENT build (dist/):
#   1. Homepage emits JSON-LD at all (regression: it used to emit none)
#   2. A WebSite node exists, with url == https://telferwiki.com/
#   3. WebSite carries a SearchAction whose target points at a real
#      search page — a SearchAction pointing at a 404 is worse than none
#   4. A CollectionPage node describes the archive
#   5. Every JSON-LD block on the homepage PARSES (malformed JSON-LD is
#      silently ignored by crawlers — invisible failure, worst kind)
#   6. Sitewide sample: person pages still carry Person schema
#   7. Sitemap + robots sane as the minimum a crawler needs
#   8. Live check (network permitting): the deployed homepage really
#      serves the WebSite node, not just the local build
#
# Exits 1 with an ISSUES line if anything fails, so the cron job that
# runs it reports RED rather than quietly passing.
#
# Usage: ./scripts/seo-schema-check.sh [--no-live]
# ============================================================
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

LIVE_CHECK=1
[ "${1:-}" = "--no-live" ] && LIVE_CHECK=0

PASS=0; FAIL=0
declare -a ISSUES=()
say() { printf '%s\n' "$*"; }
ok()  { say "  ✅ $*"; PASS=$((PASS+1)); }
bad() { say "  ❌ $*"; FAIL=$((FAIL+1)); ISSUES+=("$*"); }

say "=== SEO schema check $(date '+%Y-%m-%d %H:%M') ==="

if [ ! -f dist/index.html ]; then
  bad "dist/index.html missing — nothing to check (run npm run build)"
  say "=== RESULT: $PASS passed, $FAIL failed ==="
  say "ISSUES: ${ISSUES[*]}"
  exit 1
fi

# ── 1–5. Homepage JSON-LD parsed out with node (not grep) ──
# grep cannot tell you whether JSON-LD is VALID — only that the tag is
# there. A trailing comma makes Google throw the whole block away and
# says nothing to anybody. So parse it.
SCHEMA_REPORT=$(node -e '
const fs = require("fs");
const html = fs.readFileSync("dist/index.html", "utf8");
const blocks = [...html.matchAll(/<script[^>]*type=["\x27]application\/ld\+json["\x27][^>]*>([\s\S]*?)<\/script>/g)];
if (blocks.length === 0) { console.log("NO_JSONLD"); process.exit(0); }
const parsed = [];
const badJson = [];
blocks.forEach((m, i) => {
  try { parsed.push(JSON.parse(m[1])); }
  catch (e) { badJson.push("block " + (i + 1) + ": " + e.message.split("\n")[0]); }
});
const flat = parsed.flatMap(p => Array.isArray(p) ? p : [p]);
const byType = t => flat.find(n => n && n["@type"] === t);
const ws = byType("WebSite");
const cp = byType("CollectionPage");
const out = [];
out.push("BLOCKS=" + blocks.length);
out.push("PARSE_FAIL=" + badJson.length + (badJson.length ? " [" + badJson.join("; ") + "]" : ""));
out.push("WEBSITE_URL=" + (ws && ws.url ? ws.url : "MISSING"));
out.push("WEBSITE_NAME=" + (ws && ws.name ? ws.name : "MISSING"));
const sa = ws && ws.potentialAction;
out.push("SEARCHACTION=" + (sa && sa["@type"] === "SearchAction" ? "YES" : "MISSING"));
let tmpl = "";
if (sa && sa.target) tmpl = typeof sa.target === "string" ? sa.target : (sa.target.urlTemplate || "");
out.push("SEARCH_TARGET=" + (tmpl || "MISSING"));
out.push("SEARCH_INPUT=" + (sa && sa["query-input"] ? "YES" : "MISSING"));
out.push("COLLECTIONPAGE=" + (cp ? "YES" : "MISSING"));
console.log(out.join("\n"));
')

get() { printf '%s\n' "$SCHEMA_REPORT" | sed -n "s/^$1=//p"; }

BLOCKS=$(get BLOCKS)
if [ "$BLOCKS" = "NO_JSONLD" ]; then
  bad "homepage emits ZERO JSON-LD blocks (the exact regression this gate exists for)"
else
  ok "homepage emits $BLOCKS JSON-LD block(s)"
  PF=$(get PARSE_FAIL)
  case "$PF" in
    0) ok "every JSON-LD block parses as valid JSON" ;;
    *) bad "malformed JSON-LD on homepage — ${PF#*[} (crawlers discard it silently)" ;;
  esac

  WSU=$(get WEBSITE_URL)
  if [ "$WSU" = "https://telferwiki.com/" ]; then
    ok "WebSite node present, url $WSU"
  elif [ "$WSU" = "MISSING" ]; then
    bad "no WebSite node (or it has no url) — Sitelinks SearchBox cannot work"
  else
    bad "WebSite url is '$WSU', expected https://telferwiki.com/"
  fi

  SA=$(get SEARCHACTION)
  ST=$(get SEARCH_TARGET)
  SI=$(get SEARCH_INPUT)
  if [ "$SA" = "YES" ] && [ "$SI" = "YES" ] && [ -n "$ST" ] && [ "$ST" != "MISSING" ]; then
    ok "SearchAction + query-input present, target $ST"
    # The target must resolve to a page we actually build. A SearchAction
    # aimed at a 404 is the failure mode nobody notices for months.
    SP=$(printf '%s' "$ST" | sed -E 's#^https://telferwiki\.com##; s#\?.*$##; s#\{[^}]*\}##')
    if [ -f "dist${SP}index.html" ]; then
      ok "search target '$SP' exists in dist"
      # And it must actually consume ?q= — otherwise Google drops the
      # reader on the unfiltered list, which looks like a broken link.
      if grep -rq 'URLSearchParams' dist/_astro/*.js dist${SP}index.html 2>/dev/null; then
        ok "search page reads the ?q= parameter"
      else
        bad "search page does not read ?q= — SearchAction sends readers to a dead end"
      fi
    else
      bad "search target '$SP' NOT built — SearchAction points at a 404"
    fi
  else
    bad "WebSite SearchAction incomplete (action=$SA input=$SI target=$ST)"
  fi

  [ "$(get COLLECTIONPAGE)" = "YES" ] && ok "CollectionPage node describes the archive" || bad "CollectionPage node missing"
fi

# ── 6. Person schema must survive on person pages ──
PERSON_SAMPLE=dist/people/elizabeth-beattie-1741/index.html
if [ -f "$PERSON_SAMPLE" ]; then
  grep -q '"@type":"Person"' "$PERSON_SAMPLE" && ok "person sample still carries Person schema" \
    || bad "person sample lost its Person schema"
else
  bad "person sample page missing: $PERSON_SAMPLE"
fi

# ── 7. Crawler minimums ──
for f in sitemap-index.xml robots.txt; do
  [ -f "dist/$f" ] && ok "$f present" || bad "$f missing"
done

# ── 8. Live must match the build (network permitting) ──
if [ "$LIVE_CHECK" -eq 1 ]; then
  LIVE=$(curl -sS --max-time 20 https://telferwiki.com/ 2>/dev/null)
  if [ -z "$LIVE" ]; then
    say "  ⚠️  live fetch failed (network/offline) — live check skipped, not failed"
  else
    if printf '%s' "$LIVE" | grep -q '"@type":"WebSite"'; then
      ok "LIVE homepage serves the WebSite node"
    else
      bad "LIVE homepage has NO WebSite node — build is ahead of deploy (push it)"
    fi
    if printf '%s' "$LIVE" | grep -q 'SearchAction'; then
      ok "LIVE homepage serves the SearchAction"
    else
      bad "LIVE homepage has no SearchAction"
    fi
  fi
fi

say ""
say "=== RESULT: $PASS passed, $FAIL failed ==="
if [ "$FAIL" -gt 0 ]; then
  say "ISSUES: ${ISSUES[*]}"
  exit 1
fi
exit 0
