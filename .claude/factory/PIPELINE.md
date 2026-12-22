# Pipeline

The shared path of `/patch`, `/debug`, `/feature`, `/release` and `/land`. The skill that sent you here says what happens in Build; everything else is the same for all of them. Scripts explain themselves in their header.

## 1. Start

Write the **brief** in the conversation: what changes, for whom, and numbered acceptance criteria, each one observable. Read what bears on it: `ROADMAP.md` (Constraints, Parked and Cut), `SELECTORS.md` and `snapshots/` for SoundCloud's own page, `PRIVACY.md` for anything stored, read or sent. If the request contradicts one of them, ask before building.

Then `.claude/factory/start.sh <fix|feat|release>/<name>` and work only in the worktree it prints, by absolute path. The main checkout belongs to the user.

Done when: every criterion could be checked by someone who has only the brief, and the worktree sits on the latest `origin/main`.

## 2. Build

As the skill says. For every change:

- A behaviour change gets a test that is red without it. Unit tests are in `scripts/*.test.mjs`, browser tests in `scripts/player.browser.test.mjs` on the fixture. Where the fixture can't show it, say so in the PR.
- `README.md` documents every setting, shortcut and behaviour; `PRIVACY.md` and `store/LISTING.md` everything stored, read, sent or permitted. Update them in the same change. `store` is git-ignored although its files are tracked: stage it with `git add -f`.
- New permissions are optional ones. An install-time permission disables the extension for every user on update.
- Version, What's new and the zip change only in `/release`.

While working: `node .claude/factory/test.mjs --only "<pattern>"`.

## 3. Test

Commit, then `node .claude/factory/test.mjs` in the background; it takes about 6 minutes. It covers unit and browser tests and records the commit, which landing requires. Use this runner for every browser run: it keeps parallel sessions from colliding, and the bundled Chromium is the only browser to test with on this Mac.

For a failure that looks unrelated, run that test alone with `--only`, then the full run again. To see whether it is yours, run it on main in a throwaway checkout: `git worktree add --detach .claude/worktrees/main-for-<name> origin/main`, `--only` the failing test there, and remove it. Red there too: tell the user and stop. Red only sometimes is a flaky test: name it in the PR.

Done when: the full run says PASS and Recorded.

## 4. Review

Start a fresh general-purpose agent (never a fork, which would inherit your reasoning) with [REVIEW.md](REVIEW.md) as its instructions, plus the brief, the worktree path and the commit. Give it no explanation of your approach and no list of what you already checked. A diff over about 800 changed lines, tests aside, gets two agents with the files split between them.

Verify each finding yourself against the code. Fix the blocking ones that hold, with a test; for one you reject, keep the reason for the PR. Commit, test again, and send the same reviewer the new commits. After two rounds with a blocking finding still open, stop and take it to the user.

Done when: the verdict on the current diff is APPROVE. Note that commit for landing.

## 5. Land

1. Push the branch and open a PR against `main`: what changed for the user, how it was tested, what the review found and what became of it, and what no test covers. The repository is public: keep private links, names and local paths out.
2. **Try gate.** A change the user has to see or feel waits for them: motion, visual design, fullscreen, windows, idle opening, or anything only live SoundCloud shows. Run `.claude/factory/try.sh on`; if it refuses, because another session is showing its branch or the main checkout has changes, tell the user what is in the way and wait. Then tell them exactly what to do and what they should see, and end the turn. Passing tests have been wrong here before. Everything else goes straight on, unless the user asked to hold the merge.
   - "Works": continue.
   - Anything else: back to Build. The report is a new criterion, and the next diff is tested and reviewed again.
3. `.claude/factory/land.sh <pr> <reviewed commit>`. Typing the skill's command was the user's go-ahead for this merge and its cleanup, for this PR only. When it refuses, do what it says; merging another way skips the checks. If it says to run it again for the cleanup, do.

Done when: `land.sh` says Merged and the worktree is gone. Report the PR link, what changed, and anything left unverified.

If the work is abandoned, run `try.sh off` and ask before removing the worktree.
