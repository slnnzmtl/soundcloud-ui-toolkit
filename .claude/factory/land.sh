#!/usr/bin/env bash
# Merge a reviewed, tested pull request and clean up after it.
# Usage: land.sh <pr-number> <reviewed-commit>    (from the branch's worktree)
# Safe to run again: on a merged PR it only finishes the cleanup.
# Refuses unless: the tree is clean and pushed, origin/main is merged in, the
# full test run passed on this exact commit, and the diff is the one reviewed.
set -euo pipefail

PR="${1:?usage: land.sh <pr-number> <reviewed-commit>}"
REVIEWED="$(git rev-parse --verify "${2:?missing the reviewed commit}^{commit}")"
HERE="$(cd "$(dirname "$0")" && pwd)"
COMMON="$(cd "$(git rev-parse --git-common-dir)" && pwd)"
ROOT="$(dirname "$COMMON")"
TREE="$(git rev-parse --show-toplevel)"
BRANCH="$(git symbolic-ref --short HEAD)"
HEAD="$(git rev-parse HEAD)"
fail() { echo "Not merged: $*" >&2; exit 1; }
patch_id() { git diff "$(git merge-base origin/main "$1")" "$1" | git patch-id --stable | cut -d' ' -f1; }

[[ "$TREE" != "$ROOT" && "$BRANCH" != main ]] || fail "run this from the branch's worktree."
[[ -z "$(git status --porcelain)" ]] || fail "the worktree has uncommitted changes."
# Ignored files vanish with the worktree. 'store' is ignored here, so a new
# screenshot shows up only in this list.
LOST="$(git status --porcelain --ignored --untracked-files=all | sed -n 's/^!! //p' | grep -Ev '(^|/)\.DS_Store$|^dist/player-screens/|^dist/[^/]*\.zip$|^node_modules' || true)"
[[ -z "$LOST" ]] || fail "ignored files would be lost; add them with 'git add -f' or move them out: $LOST"
for ZIP in "$TREE"/dist/*.zip; do
  [[ ! -e "$ZIP" ]] || cmp -s "$ZIP" "$ROOT/dist/${ZIP##*/}" || fail "copy ${ZIP##*/} to $ROOT/dist first."
done

# One landing at a time, so main can't move between the checks and the merge.
LOCK="$COMMON/factory-land.lock"
for _ in $(seq 90); do shlock -f "$LOCK" -p $$ && break; sleep 1; done
[[ "$(tr -d '[:space:]' < "$LOCK" 2>/dev/null)" == $$ ]] || fail "another landing is still running; try again."
trap 'rm -f "$LOCK"' EXIT

git fetch --quiet origin
read -r PR_BRANCH PR_HEAD PR_STATE PR_BASE < <(gh pr view "$PR" --json headRefName,headRefOid,state,baseRefName \
  --jq '[.headRefName,.headRefOid,.state,.baseRefName]|join(" ")')
[[ "$PR_BRANCH" == "$BRANCH" && "$PR_BASE" == main ]] || fail "PR $PR is $PR_BRANCH into $PR_BASE, not $BRANCH into main."
[[ "$PR_HEAD" == "$HEAD" ]] || fail "push first: the PR is at ${PR_HEAD:0:7}, the worktree at ${HEAD:0:7}."

if [[ "$PR_STATE" == MERGED ]]; then
  echo "PR $PR is already merged; finishing the cleanup."
else
  [[ "$PR_STATE" == OPEN ]] || fail "PR $PR is $PR_STATE."
  git merge-base --is-ancestor origin/main HEAD || fail "main moved. Run 'git merge origin/main', then the full tests again."
  [[ -f "$COMMON/factory-tests/$HEAD" ]] || fail "no full passing test run for this commit. Run test.mjs."
  if [[ "$BRANCH" == release/* ]]; then
    # A release review covers everything since the last version, main included.
    git merge-base --is-ancestor origin/main "$REVIEWED" || fail "main moved after the release was reviewed. Redo the release from Scope."
  fi
  [[ "$(patch_id "$REVIEWED")" == "$(patch_id HEAD)" ]] || fail "the diff changed since $2 was reviewed. Have the reviewer check the new commits."
  gh pr merge "$PR" --merge --match-head-commit "$HEAD"
  echo "Merged PR $PR."
fi

# The merge is done. Cleanup problems are reported; running this again retries.
cd "$ROOT"
git fetch --quiet origin || echo "Could not fetch after the merge."
if ! git merge-base --is-ancestor "$HEAD" origin/main; then
  echo "origin/main here doesn't show the merge yet. Branch and worktree kept; run this again to clean up." >&2
  exit 0
fi
if [[ -f "$COMMON/factory-try" && "$(cut -d' ' -f1 "$COMMON/factory-try")" == "$BRANCH" ]]; then
  "$HERE/try.sh" off || true
fi
if [[ "$(git symbolic-ref --short -q HEAD || true)" == main && -z "$(git status --porcelain --untracked-files=no)" ]] && git merge --quiet --ff-only origin/main; then
  echo "The main checkout is up to date."
else
  echo "The main checkout was left as it is (not on a clean main)."
fi
git push --quiet origin --delete "$BRANCH" || echo "Could not delete origin/$BRANCH."
git worktree remove "$TREE" && git branch --quiet -D "$BRANCH" && echo "Removed $BRANCH and its worktree."
rm -f "$COMMON/factory-tests/$HEAD"
