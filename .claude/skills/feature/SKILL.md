---
name: feature
description: New behaviour or a roadmap item, from agreed criteria and design to merged PR.
disable-model-invocation: true
argument-hint: the feature, or its name in ROADMAP.md
---

Follow [PIPELINE.md](../../factory/PIPELINE.md) from Start to Land, on a `feat/` branch, with two stops for the user before Build.

**Stop 1: the brief.** Besides the criteria, it says what is left out, the default for people who already have the extension, how it is switched off, and what it stores, reads or sends. If the roadmap puts a gate or spike in front of it, do that first and report. Put open choices as questions with your recommendation, and end the turn. Start the worktree once the brief is agreed.

**Stop 2: the design**, when anything visible is new or changes. Work on the project's one canvas, titled "SoundCloud UI Toolkit design" (its link is in the memory notes; otherwise find it by title in the artifact list). Draft on its "In progress" page beside a copy of the current screen, with real markup and theme tokens, including narrow and off states. Link it and end the turn. Build what was approved.

Build:

1. In slices that each work on their own, one commit each, test first where the fixture allows.
2. For a setting, check each of these: `shared/settings/catalogs.js`, `shared/settings.js`, `shared/settings/apply.js`, the popup or the Visuals panel, and `README.md`. Test that missing, old and invalid saved values fall back safely.
3. Check it with the toolkit off, with reduced motion, and in a pale and a dark theme.

After landing, update the screen on its canvas page and remove the draft. If it was on the roadmap, its entry changes in the same PR.
