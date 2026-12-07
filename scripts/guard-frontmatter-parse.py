#!/usr/bin/env python3
"""
guard-frontmatter-parse.py — tw-2026-12-01-001

THE FAULT (measured 2026-12-01)
  Effie Telfer (1914-1994).md had `provisional_why:` written as an UNQUOTED YAML
  scalar containing a colon:

      provisional_why: Her own vital events are not on a civil register. What is
          still uncorroborated is Effie herself: no SA birth, death or marriage...

  PyYAML reads that inner ": " as a nested mapping delimiter and refuses the whole
  document: "mapping values are not allowed here". validate-children-reconcile.py
  parses every profile, so it reported the failure and regenerate-data.sh exited 1
  BEFORE writing anything.

  That part was correct and loud in the log. The damage was the CLASS of failure:
  the regen died, and NOTHING in the monitoring surface distinguished "regen refused
  to run because a note is malformed" from "nobody pressed the button". The site then
  served an 11-hour-old menu while the vault already carried the correction, and the
  drift report read it as commit-then-walk-away laziness. A silent abort is worse than
  a skipped step, because a skipped step is visible as an absence and a blocked step
  is visible as nothing.

WHAT THIS ENFORCES
  Reads every vault profile (or just the files given), extracts frontmatter with the
  SAME regex the pipeline uses, and loads it with the SAME parser (PyYAML safe_load).
  A profile whose frontmatter does not parse is a HARD FAIL with file, line, column
  and the offending line's text — so the fix is obvious from the message alone.

  Also fails when frontmatter parses but is not a mapping (a bare list or string is
  not a profile and would silently produce an empty record downstream).

Exit codes:
  0 = every profile parses
  1 = at least one profile does not parse (BLOCKED, not clean)
  2 = could not run at all (missing vault, missing PyYAML) — also a refusal

Fails CLOSED on an unreadable vault: an empty scan is not a pass.

USAGE
  guard-frontmatter-parse.py                       # scan the whole vault
  guard-frontmatter-parse.py --files a.md b.md      # scan exactly these
  guard-frontmatter-parse.py --quiet                # only print problems
"""
import argparse
import glob
import os
import re
import sys
import subprocess

DEFAULT_VAULT = os.path.expanduser("~/ObsidianVault/Family History/People")

# Same pattern the pipeline uses (validate-children-reconcile.py, convert-markdown).
FM = re.compile(r"^---\n(.*?)\n---", re.S)

# PyYAML lives in the Hermes venv, which is only on sys.path when the calling
# shell has PYTHONPATH exported. Cron runs with a clean env, so `import yaml`
# failed there and the guard refused with exit 2 on every night that had
# hermes-run — a refusal indistinguishable from a real parse failure. Resolve
# yaml once, at startup, probing interpreters that actually have it.
_YAML = None


def load_yaml():
    """Return a usable yaml module, or None if genuinely unavailable."""
    global _YAML
    if _YAML is not None:
        return _YAML
    try:
        import yaml as _y
        _YAML = _y
        return _YAML
    except ImportError:
        pass
    for cand in ("/usr/bin/python3", "/opt/homebrew/bin/python3"):
        if not os.path.exists(cand) or os.path.realpath(cand) == os.path.realpath(sys.executable):
            continue
        try:
            out = subprocess.run(
                [cand, "-c", "import yaml,sys;sys.stdout.write(yaml.__file__)"],
                capture_output=True, text=True, timeout=15,
            )
        except (OSError, subprocess.SubprocessError):
            continue
        if out.returncode == 0 and out.stdout.strip():
            ydir = os.path.dirname(os.path.dirname(out.stdout.strip()))
            if ydir not in sys.path:
                sys.path.append(ydir)
            try:
                import yaml as _y
                _YAML = _y
                return _YAML
            except ImportError:
                continue
    return None


def explain(err, fm_text, path):
    """Turn a PyYAML exception into file:line:col plus the offending source line."""
    out = []
    mark = getattr(err, "problem_mark", None)
    problem = getattr(err, "problem", None) or str(err).split("\n")[0]
    if mark is not None:
        # mark.line is 0-based within the frontmatter block; +2 for the leading ---
        # and to make it 1-based against the file.
        file_line = mark.line + 2
        out.append(f"  line {file_line}, column {mark.column + 1}: {problem}")
        fm_lines = fm_text.split("\n")
        if 0 <= mark.line < len(fm_lines):
            bad = fm_lines[mark.line]
            out.append("    > {bad}".format(bad=bad))
            if mark.column <= len(bad):
                out.append(f"      {' ' * mark.column}^")
        # The usual culprit: an unquoted scalar with ": " inside it.
        if "mapping values" in str(problem):
            out.append(
                "    Likely cause: a value contains ': ' and is not quoted."
            )
            out.append(
                "    Fix: wrap the whole value in double quotes, e.g."
            )
            out.append(
                "      provisional_why: \"... Effie herself: no SA birth ...\""
            )
    else:
        out.append(f"  {problem}")
    return out


def check(path):
    """Return list of problem lines; empty means this profile is fine."""
    try:
        txt = open(path, "r", encoding="utf-8").read()
    except OSError as e:
        return [f"  unreadable: {e}"]

    m = FM.match(txt)
    if not m:
        return []                                  # no frontmatter; out of scope

    yaml = load_yaml()
    if yaml is None:
        print("FATAL: PyYAML is not importable from this interpreter — refusing "
              "to guess whether the vault parses.", file=sys.stderr)
        sys.exit(2)

    try:
        data = yaml.safe_load(m.group(1))
    except Exception as e:                         # noqa: BLE001
        return explain(e, m.group(1), path)

    if data is not None and not isinstance(data, dict):
        return [f"  frontmatter parses as {type(data).__name__}, not a mapping"
                " — a profile must be key: value pairs"]

    return []


def main():
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument("--vault", default=DEFAULT_VAULT)
    ap.add_argument("--files", nargs="*", default=None,
                    help="exact files to check; default is every profile in the vault")
    ap.add_argument("--file-list", default=None,
                    help="NUL-separated file listing paths to check (for hooks; "
                         "survives spaces and metacharacters in filenames)")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()

    if args.file_list is not None:
        try:
            raw = open(args.file_list, "rb").read()
        except OSError as e:
            print(f"FATAL: cannot read --file-list {args.file_list}: {e}",
                  file=sys.stderr)
            sys.exit(2)
        files = [p.decode("utf-8", "surrogateescape")
                 for p in raw.split(b"\x00") if p.strip()]
        files = [f for f in files if f.endswith(".md")]
    elif args.files is not None:
        files = [f for f in args.files if f.endswith(".md")]
    else:
        if not os.path.isdir(args.vault):
            print(f"FATAL: vault directory not found: {args.vault}", file=sys.stderr)
            print("An empty scan is not a pass — failing closed.", file=sys.stderr)
            sys.exit(2)
        files = sorted(glob.glob(os.path.join(args.vault, "*.md")))

    if not files:
        print("FATAL: no profile files found — refusing to report clean on an "
              "empty scan.", file=sys.stderr)
        sys.exit(2)

    broken = {}
    for f in files:
        problems = check(f)
        if problems:
            broken[os.path.basename(f)] = problems

    if broken:
        print("FRONTMATTER PARSE FAILED — the pipeline will refuse to run:")
        print()
        for name in sorted(broken):
            print(f"BROKEN {name}")
            for line in broken[name]:
                print(line)
            print()
        print(f"{len(broken)} of {len(files)} profile(s) unparseable.")
        print("NOTHING will regenerate until this is fixed. That is why the site")
        print("goes stale with no other warning.")
        return 1

    if not args.quiet:
        print(f"OK — {len(files)} profile(s) parse cleanly (PyYAML, same rules as "
              f"the pipeline)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
