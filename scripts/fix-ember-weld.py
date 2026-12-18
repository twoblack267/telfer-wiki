#!/usr/bin/env python3
"""Repair 'em-dash welds': a lost newline that glued the next markdown item
onto the end of the previous line as ` —<item>`.

Detection: an em-dash immediately followed (no space) by a markdown block
opener that cannot legally continue a line:
  - '—- **'   -> bulleted source
  - '—**'     -> bold line
  - '—##', '—###' -> heading
  - '—N. '    -> numbered item
  - '—- '     -> bullet
The dash itself is dropped and a newline + blank line is restored.

Usage:
  fix-ember-weld.py --dry      report only
  fix-ember-weld.py            apply to all notes in People dir
  fix-ember-weld.py FILE...    apply to listed files
"""
import sys, re, glob, os

VAULT_PEOPLE = os.path.expanduser("~/ObsidianVault/Family History/People")

WELD = re.compile(
    r'(?<![\n])—'                # em-dash, not at line start
    r'(?=(- \*\*|\*\*|#{2,3} |- |\d+\. ))'  # next markdown opener
)

def fix(text):
    n = [0]
    def repl(m):
        n[0] += 1
        return "\n\n"
    new = WELD.sub(repl, text)
    # collapse any accidental triple newlines to a clean para break
    new = re.sub(r'\n{4,}', '\n\n\n', new)
    return new, n[0]

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    dry = '--dry' in sys.argv
    files = args if args else sorted(glob.glob(os.path.join(VAULT_PEOPLE, '*.md')))
    total_files = total_fixes = 0
    for f in files:
        t = open(f, encoding='utf-8').read()
        new, n = fix(t)
        if n:
            total_files += 1
            total_fixes += n
            print(f'{n:3d}  {os.path.basename(f)}')
            if not dry:
                with open(f, 'w', encoding='utf-8') as fh:
                    fh.write(new)
    print(f'--- files touched: {total_files}, welds repaired: {total_fixes}' + ('  (DRY RUN, nothing written)' if dry else ''))

if __name__ == '__main__':
    main()
