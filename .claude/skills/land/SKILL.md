---
name: land
description: Test, review and merge work that is already on a branch.
disable-model-invocation: true
argument-hint: branch or PR (optional)
---

Take existing work through [PIPELINE.md](../../factory/PIPELINE.md) from Test to Land.

1. Find the work: the branch or PR named, else the current branch, else the uncommitted changes. If several fit, ask.
2. Put it in a worktree of its own, on a branch other than `main`:
   - A branch already in a worktree: use that one.
   - A branch checked out in the main checkout, with nothing uncommitted: switch the main checkout to `main`, then `git worktree add .claude/worktrees/<name> <branch>`.
   - A branch checked out nowhere, or only on `origin`: `git fetch`, then the same `git worktree add`.
   - Uncommitted changes: they may come from several sessions. Show the user the files, agree which belong, then `start.sh` a branch and carry over only those. Remove them from the main checkout only once they are committed on the branch and the user agrees.
3. Write the brief from the commits, the PR and the conversation. If the intent isn't clear from those, ask, since the reviewer judges against it.
4. Merge `origin/main` in if it moved, then continue at Test.
