#!/bin/sh
# install-guards.sh — put the vault guards back after a clone or a hook wipe.
#
# WHY THIS EXISTS: git does not version-control .git/hooks. The guards that stop a
# malformed profile from silently killing the regen (2026-12-01, tw-2026-12-01-001)
# live ONLY in ~/ObsidianVault/.git/hooks, so a fresh clone, a re-init, or a careless
# `rm -rf` of that directory removes the protection with no warning and no error.
# The copies in this directory are the durable ones.
#
#   run:  ./scripts/install-guards.sh
#
# Safe to re-run. Refuses to overwrite a hook that differs from its copy unless
# --force is passed, so a local experiment is never silently discarded.

set -e

SRC="$(cd "$(dirname "$0")" && pwd)/git-hooks"
DEST="${VAULT_GIT_DIR:-$HOME/ObsidianVault/.git}/hooks"
FORCE=0
[ "$1" = "--force" ] && FORCE=1

if [ ! -d "$SRC" ]; then
  echo "FATAL: guard sources not found at $SRC" >&2
  exit 1
fi

if [ ! -d "$DEST" ]; then
  echo "FATAL: no hooks directory at $DEST" >&2
  echo "  Is ~/ObsidianVault a git repo? Set VAULT_GIT_DIR to override." >&2
  exit 1
fi

mkdir -p "$DEST"
installed=0
for hook in pre-commit post-commit; do
  src="$SRC/$hook"
  dst="$DEST/$hook"
  [ -f "$src" ] || continue

  if [ -f "$dst" ] && ! cmp -s "$src" "$dst"; then
    if [ "$FORCE" -ne 1 ]; then
      echo "SKIP  $hook — installed hook differs from the shipped copy."
      echo "      Inspect: diff '$src' '$dst'"
      echo "      To overwrite: $0 --force"
      continue
    fi
    echo "OVERWRITE $hook (--force)"
  fi

  cp "$src" "$dst"
  chmod +x "$dst"
  echo "OK    $hook -> $dst"
  installed=$((installed + 1))
done

echo ""
echo "Installed/refreshed $installed hook(s)."
echo "Verify the parse guard works:  python3 scripts/guard-frontmatter-parse.py"
