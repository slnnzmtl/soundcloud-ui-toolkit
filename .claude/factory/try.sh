#!/usr/bin/env bash
# Show a branch in the main checkout, where the unpacked extension is loaded.
# Usage: try.sh on      (from the branch's worktree)
#        try.sh off     (back to main)
set -euo pipefail

COMMON="$(cd "$(git rev-parse --git-common-dir)" && pwd)"
ROOT="$(dirname "$COMMON")"
MARK="$COMMON/factory-try"
# Untracked files stay where they are: git refuses a switch that would overwrite one.
[[ -z "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]] || {
  echo "The main checkout has uncommitted changes; leaving it alone." >&2; exit 1; }

case "${1:-}" in
  on)
    BRANCH="$(git symbolic-ref --short HEAD)"
    [[ "$(git rev-parse --show-toplevel)" != "$ROOT" ]] || { echo "Run this from the branch's worktree." >&2; exit 1; }
    [[ -z "$(git status --porcelain)" ]] || { echo "Commit first: only committed work is shown." >&2; exit 1; }
    AT="$(git -C "$ROOT" symbolic-ref --short -q HEAD || true)"
    if [[ "$AT" != main ]]; then
      [[ -z "$AT" && -f "$MARK" && "$(cut -d' ' -f1 "$MARK")" == "$BRANCH" ]] || {
        echo "The main checkout is not on main (${AT:-showing $(cat "$MARK" 2>/dev/null || echo 'a detached commit')}); leaving it alone." >&2; exit 1; }
    fi
    git -C "$ROOT" switch --quiet --detach "$BRANCH"
    echo "$BRANCH $(git rev-parse HEAD)" > "$MARK"
    echo "The main checkout now shows $BRANCH. Reload the extension at chrome://extensions, then the SoundCloud tab."
    ;;
  off)
    [[ -f "$MARK" ]] || { echo "Nothing is being tried."; exit 0; }
    [[ "$(git -C "$ROOT" rev-parse HEAD)" == "$(cut -d' ' -f2 "$MARK")" ]] || {
      echo "The main checkout moved since try.sh on; leaving it alone." >&2; exit 1; }
    git -C "$ROOT" switch --quiet main
    rm -f "$MARK"
    echo "The main checkout is back on main."
    ;;
  *) echo "usage: try.sh on|off" >&2; exit 1 ;;
esac
