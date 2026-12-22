# Promo pack

Scripts that make the images and the video in `store/promo-pack/`. They are for
maintenance only and are not part of the store package.

```bash
./scripts/promo/build.sh
```

The result is in `dist/promo/pack/`. Look at it, then copy it over the pack in
the repository (`store/` is git-ignored, so a new file there needs `git add -f`):

```bash
cp dist/promo/pack/* store/promo-pack/
```

`build.sh screenshots` or `build.sh video` makes only that part. The video takes
several minutes and about 2.5 GB in `dist/promo/`.

Needs Node 20+ with Playwright (`npm install --include=dev`), Python 3 with
`scripts/promo/requirements.txt`, `ffmpeg`, and the Inter and Inter Display
fonts installed. The first run needs access to soundcloud.com.

## How it works

SoundCloud plays nothing without an account, so nothing here is a recording of
the live site. It is a stage: SoundCloud's own playlist page, saved, filled with
an invented playlist, with the extension's content scripts from this checkout
running on it.

| Step | Script             | Does                                              |
| ---- | ------------------ | ------------------------------------------------- |
| 1    | `capture-page.mjs` | Saves a public playlist page's markup and styles  |
| 2    | `build-stage.mjs`  | Puts the invented playlist (`tracks.mjs`) into it |
| 3    | `covers.mjs`       | Draws the covers                                  |
| 4    | `song.py`          | Synthesizes the song and writes its timed lyrics  |
| 5    | `screenshots.mjs`  | Takes the three screenshots                       |
| 6    | `captions.mjs`     | Draws the captions and the end card               |
| 7    | `record.mjs`       | Records the scenes, frame by frame                |
| 8    | `compose.py`       | Adds window, pointer, captions and transitions    |

- `stage.mjs` opens the stage with the test suite's stubs and simulated player
  bar (`scripts/fixtures/`). The scripts in `page/` run inside it:
  `virtual-time.js` stops time between frames, `song.js` feeds the song to the
  visuals, `boot.js` dresses the simulated bar in SoundCloud's classes.
- The saved page is SoundCloud's code. It stays in `dist/`: don't commit it.
- `page/virtual-time.js` also sets the time that the clock scene shows.

## Changing things

- **Another look in a scene:** the settings in `record.mjs` or `screenshots.mjs`.
- **Timing:** `scenes.json` has the scene ranges, `record.mjs` the clicks and
  `compose.py` the captions and transitions. All use seconds of the song.
- **Words:** `captions.mjs`. The numbers of themes, fonts, backgrounds and
  motions are written there by hand: check them after adding one.
- **One scene again:** `node scripts/promo/record.mjs lyrics`, then
  `python3 scripts/promo/compose.py --at 27,30` for a look at two moments.
- **SoundCloud changed its page:** delete `dist/promo/page/` and build again.
  `build-stage.mjs` names the class it can no longer find.
