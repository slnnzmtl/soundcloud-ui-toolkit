#!/usr/bin/env bash
# Create a branch from the latest origin/main in its own worktree.
# Usage: start.sh <type>/<short-name>     type: fix | feat | release
# Prints the worktree path on the last line.
set -euo pipefail

BRANCH="${1:?usage: start.sh <type>/<short-name>}"
[[ "$BRANCH" =~ ^(fix|feat|release)/[a-z0-9][a-z0-9.-]*$ ]] || {
  echo "Branch must look like fix/name, feat/name or release/1.2.3" >&2; exit 1; }

COMMON="$(cd "$(git rev-parse --git-common-dir)" && pwd)"
ROOT="$(dirname "$COMMON")"
# Inside the main checkout, so Node finds its node_modules without an install.
TREE="$ROOT/.claude/worktrees/${BRANCH//\//-}"

git -C "$ROOT" fetch --quiet --prune origin
if git -C "$ROOT" show-ref --quiet "refs/heads/$BRANCH" "refs/remotes/origin/$BRANCH"; then
  echo "Branch $BRANCH already exists; pick another name or continue it with: git worktree list" >&2; exit 1
fi
[[ ! -e "$TREE" ]] || { echo "$TREE already exists; look at what it holds, or pick another name." >&2; exit 1; }
git -C "$ROOT" worktree add --quiet --no-track -b "$BRANCH" "$TREE" origin/main
[[ -d "$ROOT/node_modules/playwright" ]] || echo "Missing node_modules: run 'npm install --include=dev' in $ROOT" >&2
echo "Based on $(git -C "$TREE" log -1 --format='%h %s')" >&2
echo "$TREE"
