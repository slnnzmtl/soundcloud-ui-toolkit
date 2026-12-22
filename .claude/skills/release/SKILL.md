---
name: release
description: Version bump, whole-release review and store zip; you upload the zip.
disable-model-invocation: true
argument-hint: version (optional)
---

Follow [PIPELINE.md](../../factory/PIPELINE.md) from Start to Land, on `release/<version>`.

**Scope.** The last release is the newest commit that changed `"version"` in `manifest.json`. List everything merged since, by what the user notices. The version is the next patch number unless the user names another. The brief is that list, plus: these changes work together, and everything the store says is true. If an unmerged branch or open PR looks meant for this release, ask.

**Build.** Set the version and describe the release in:

- `manifest.json`, and the version asserted in `scripts/settings.test.mjs`
- `popup/whats-new.js`: a new entry on top, for people using the extension: what they can do now and where to find it
- `store/LISTING.md`: the zip name, What's new, and any description, permission or privacy answer that changed
- `README.md` and `PRIVACY.md`, wherever the changes made them untrue

**Review.** Here the reviewed diff is the whole release: give the reviewers `git diff <last release commit>...<commit>` in place of the one in REVIEW.md, and the list as criteria. The individual changes were reviewed alone; this one looks for what they do to each other and to someone updating from the last version. Problems in the code are fixed on this branch.

**Zip.** After the last commit, run `./scripts/pack.sh` in the worktree. Check that the zip's manifest has the new version, that it holds every file the manifest and popup load, and that it holds no tests or scripts.

If main moves after the review, the release has changed: go back to Scope, and redo What's new, the review, the zip and the try gate.

**Try gate.** It always applies. Show the branch, and give the user the lines of "Load unpacked" in `store/LISTING.md` that this release touches, not the whole list.

Before `land.sh`, copy the zip to the main checkout's `dist/`, since landing removes the worktree. If a zip of that version is already there, ask before replacing it.

Finish with the zip's path, the What's new text to paste, and which store fields or screenshots need changing. The user uploads to the store.
