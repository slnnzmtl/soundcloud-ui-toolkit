# Roadmap

Drafted 2026-12-20 against v1.6.1, from two reviews: one of new feature ideas,
one of polish to existing features. Direction: a customizable SoundCloud desktop
experience for power listeners and DJs. Polish comes first: the defects below
are verified and cheap, and they sit in the features the store listing leads
with.

## Constraints that shape the order

Today the extension reads SoundCloud's player bar and queue DOM, presses native
controls, and stores only preferences. Feature ideas fall into four groups with
very different costs:

- **Fits as is** — presets, layouts, sleep timer, lyrics tweaks, command
  palette, mini player.
- **Needs a local data store** — resume, bookmarks, notes, history, stats,
  colour search. `PRIVACY.md` currently promises the extension does not store
  track information, listening history or playback position, so the first of
  these needs an opt-in, a delete-all control and a rewritten policy and store
  disclosure.
- **Needs track data the player bar doesn't expose** — Mix Mode chapters, Track
  ID, real waveform, BPM, most feed filters. Descriptions, comments and
  waveforms would have to come from fetching track pages or SoundCloud's
  unofficial API. Unproven here and fragile.
- **Changes the audio** — EQ, speed, A–B loop. The page-world tap in
  `content/player/audio-tap.js` can reach the audio element, but the privacy
  policy says the sound is never changed.

Other gaps:

- The feed snapshot in `snapshots/dom/` was captured logged out (it is the
  sign-in page), so there are no selectors or fixtures for feed or library work.
- The queue is virtual: `content/player/queue.js` only sees rendered rows, and
  there is no way to add an arbitrary track to the queue through the DOM.

## Releases

| Release | Theme | Contents | Gate |
|---|---|---|---|
| **1.6.2** | Correctness | Publish 1.6.1 to the store first. Then: theme contrast fixes with a regression test, lyric whitespace between timed parts, live fullscreen volume (plus wheel), safer queue Clear, neutral-cover glow fix | None |
| **1.6.3** | Player feel | Seek hover-time tooltip and Shift fine-seek, lyrics timing offset (session-only), "keep controls visible" toggle, audio-reactive / ambient status line | None |
| **1.7** | Share and polish | Preset export/import codes and "update preset" (merged), dominant-hue cover colour (merged), lyrics from an `.lrc` file (merged), sleep timer and stop-after-track (merged) | None; no new data or permissions |
| **1.8** | Mini player | Document Picture-in-Picture with Minimal and Artwork layouts; lyrics layout if cheap | One-day spike on PiP from the content script |
| **1.9** | Your data, locally | Opt-in local store, resume for long tracks, timestamp bookmarks with notes, "bookmark now" shortcut, per-track lyrics offset, delete-all | Privacy policy and store disclosure rewrite |
| **2.0** | Mix Mode | Auto-offer on long tracks, cue list in the player, tracklist parsed from the description, search links for unknown IDs, wanted list, real waveform | Spike: can track description and waveform be fetched reliably |
| **2.1** | History | Opt-in listening log with source page, stats, colour search, command palette over bookmarks and history | 1.9 store in use |

### Verified defects (1.6.2)

Checked against the code on 2026-12-20.

| Defect | Cause | Where |
|---|---|---|
| Grey, black-and-white or complementary-colour covers all glow the same muted red | The pixel mean comes out grey; `glowColor` then forces saturation to at least 0.35 at hue 0 | `averageRgbFromCoverPixels` in `shared/settings/apply.js`, `glowColor` in `content/player/visuals.js` |
| Muted text below 4.5:1 on the standard surface in Blood (2.85), Purple (3.15), Matrix (3.68), Fallout (3.76) | Token values | `shared/tokens.css` |
| Muted text below 4.5:1 on the raised surface in Carbon, Espresso, Azure, Flamingo, Sand, Blurple, Harbor | Token values | `shared/tokens.css` |
| Syllable-stamped lyrics render with spaces inside words ("moon light") | Timed parts are trimmed, then joined with a space | `wordParts` in `content/player/lyrics.js`, word nodes in `content/player/lyrics-view.js` |
| Fullscreen volume changes only on release; the bar slider is live | `input` previews, `change` dispatches | `content/player/view.js` |
| Clear skips the undo offer, without warning, in the last 9 seconds of a track | `canQueueWait` margin | `clearUpcoming` in `content/player/queue-view.js`, `QUEUE_UNDO_MARGIN_S` in `content/player/controller.js` |

Fix notes:

- Contrast: the muted colour is part of each theme's identity, so check the
  replacements by eye, and add a contrast test over every built-in theme to
  `scripts/settings.test.mjs`.
- Clear: show the track count on the button and ask for confirmation when undo
  is unavailable.
- Cover colour: 1.6.2 only stops neutral covers turning red (stay grey or use
  the theme accent). Picking the dominant hue instead of the mean came with 1.7. A
  five-colour palette is not planned; nothing would consume it.

### Open spikes

- **Document PiP (before 1.8)** — does `documentPictureInPicture` work from the
  content script, and do position updates and animation keep running while the
  SoundCloud tab is hidden?
- **Track data (before 2.0)** — can a track's description and waveform be
  fetched reliably without the unofficial API?

## Parked

Revisit when the gate clears or demand shows up.

New features:

- Feed filters — needs a logged-in DOM capture first; hiding rows in an infinite
  list can trigger endless loading.
- Private tags and notes beyond bookmarks — needs a browsing surface.
- Lyrics-first player layout (large lyrics, small cover) — designed for 1.7, then
  deferred.
- Projector and Cinematic player layouts.
- Shareable listening cards.
- A–B loop — whole-second seek precision makes short loops rough.
- Sidebar/navigation — extend the existing hide toggles only.

Polish:

- Audio-reactive Glow and Horizon — the backgrounds would move even with Still
  and Drift, the motions `PRIVACY.md` promises never read the sound. Contours
  already follow the beat.
- Custom image position and blur.
- Theme hover preview — needs a non-persisted preview path to the page.
- Track-change transition polish.
- Lyrics: text size, edit artist/title and search again, choose among matches.
- Queue: "Move up / Move down" in the row menu, resizable native queue,
  return-to-current-track button.
- Popup: hide settings that don't apply, restore defaults, hold to compare with
  stock SoundCloud.

## Cut

New features:

- Save/restore queues, true shuffle — not possible through the DOM.
- Audio equalizer and playback speed — rerouting SoundCloud's audio graph risks
  playback and reverses a privacy promise.
- BPM and key detection — live-only analysis, heavy for a dependency-free
  codebase; a manual BPM field in notes covers the need.
- Playlist folders, compact table view — rebuilding SoundCloud's library UI on
  unknown DOM.
- Community preset gallery — needs a backend and moderation.
- Global shortcuts beyond "bookmark now" and "open player" — SoundCloud's own
  shortcuts and media keys already cover the rest.
- Vinyl, CD and cassette layouts — novelty with a maintenance cost each.

Polish:

- Per-visualizer controls, rendering quality profiles, advanced theme editor,
  font picker rework, interactive popup preview — settings sprawl in a popup
  that is already dense.
- Queue density settings — row height is tied to native scroll sync in
  `content/player/queue-view.js`.
- Idle mode picker and timeout options, two-point lyrics sync, language-aware
  lyric segmentation, drag thumbnails — more surface than the problem warrants.
