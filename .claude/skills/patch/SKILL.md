---
name: patch
description: Small fix or tweak with a clear cause, from fresh main to merged PR.
disable-model-invocation: true
argument-hint: what to change
---

Follow [PIPELINE.md](../../factory/PIPELINE.md) from Start to Land, on a `fix/` branch. Its Build step is this:

1. Find the line that causes it. If one read of the code doesn't explain the symptom fully, it is not a patch: say so and continue with [debug](../debug/SKILL.md) in the same worktree.
2. Make the smallest change that meets the brief, with its test.
3. Look for the same cause elsewhere: sibling tiles, the other panel, every theme, narrow windows. Fix those that share it, and list the others in the PR.

If it turns into new behaviour, or needs a design choice, stop and suggest `/feature`.
