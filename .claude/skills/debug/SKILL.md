---
name: debug
description: Bug with an unknown cause; reproduce it first, then fix, review and merge.
disable-model-invocation: true
argument-hint: what happens, and what should happen
---

Follow [PIPELINE.md](../../factory/PIPELINE.md) from Start to Land, on a `fix/` branch. The brief's first criterion is the bug itself, gone. Build is a **red loop**:

1. **Red.** Get one command that shows the bug as the user described it, and run it. Climb only as far as needed:
   - a unit test;
   - a browser test on the fixture;
   - the real extension in headed bundled Chromium (`launchPersistentContext` with `--load-extension`), for windows, tabs, focus and the service worker;
   - the user's own SoundCloud, for its DOM or audio: give them one snippet to paste in the console, or ask one precise question about what they see and where the window was.

   For window, fullscreen, desktop or visibility bugs, first read the memory notes on macOS window bugs: Playwright reports every page as visible, and `focused` doesn't mean on screen.

   If it won't go red, stop and tell the user what you tried and which detail would help. No fix ships on reasoning alone.
2. **Cause.** List the hypotheses, then have the loop rule them out one at a time. Done when you can say why it happens and why it didn't before, and turning the cause off and on turns the loop green and red.
3. **Green.** Fix the cause. Run the same loop, unchanged.
4. Keep the loop as a regression test if the fixture can hold it. If not, the PR says how it was reproduced, and the try gate applies.

Remove every probe before committing.
