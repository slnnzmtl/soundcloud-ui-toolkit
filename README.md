# SoundCloud UI Toolkit

A dependency-free Chromium Manifest V3 extension that customizes SoundCloud's
layout, queue, listen-page hero, appearance, and rounding. Settings live in a
toolbar popup control center; every feature defaults on after install. Supported
browsers: Chrome, Edge, Opera, and Brave (Chrome 121+ or equivalent). Firefox
and Safari are not supported.

### What’s new in 1.6.0

- **Standalone player** — a button in SoundCloud’s bottom bar opens the playing track in true fullscreen with no browser bars, wherever you are browsing. SoundCloud keeps playing the audio; the player forwards play/pause, previous/next, shuffle, repeat, like, seek and volume to the native controls
- **Visuals** — Clear (plain black), Glow, Horizon, Blurred artwork or your own image, in the cover's or your theme's colors, with Still, Drift, Contours or Winamp-style (Spectrum, Scope, Warp) motion, speed, intensity and dimming; edits apply live and sync like other settings
- **Queue and lyrics** — the player lists Next up (play, reorder, like, add to playlist) or shows live lyrics from LRCLIB that follow the vocals; lyrics stay off until you press the button
- **Your own image** — chosen in the player's Visuals panel, stored on this device only
- **Opens when idle** — optional: after 1 to 30 minutes without mouse or keyboard input while music plays, with the SoundCloud tab in the focused window, the player opens fullscreen in a window of its own with no browser bars; closing it moves the tab back

### What’s new in 1.5.4

- **Cover matching** — new Hero background style that tints the hero from the current track

### What’s new in 1.5.2

- **Cover matching** — tints from on-page track artwork, or (after an optional sndcdn permission) playlist/listen-hero CSS artwork fetched in the background worker
- **Theme presets set hero styles** — Classic / Style / Homage use cover matching + accent elements; Accent themes use accent for both
- **SPA and iframe sampling** — cover tint follows the current page on back navigation and when opening a track from a playlist in the iframe player

### What’s new in 1.5.1

- **Hide avatar placeholder** — optional Hero toggle; hides profile header avatars that have no uploaded image (detected via missing inline `background-image`, not placeholder class alone)

### What’s new in 1.5.0

- **Theme catalog** — swatch theme select with more presets (Style + Homage expansions); two-column control center under Chrome’s 800×600 popup cap
- **Hide artist tools** — optional layout toggle to hide credit tracker, alerts, sidebar/header upsells, and quota meter
- **Rounding** — classic select with `small` / `medium` / `large` / `xlarge` (legacy `sm`–`xl` still migrate)
- **Font** — categorized Google Font picker for SoundCloud and popup preview

### What’s new in 1.4.2

- **Hero section** — Background style (Default / Accent / Text / Transparent) replaces the old accent-backdrop toggle
- **Elements style** — tint canvas waveforms, hero title, and player play icon (Default / Accent / Text); bottom progress bar stays theme accent

### What’s new in 1.4.1

- **Player iframe after SPA** — restore layout classes when SoundCloud rewrites `html` on in-app navigation (including Default theme, which has no `scx-theme` class)
- **Statistics unblur** — clears the backdrop blur on track stats cards so plays / likes / reposts stay readable when Enabled is on

### What’s new in 1.4.0

- **Accent hero backdrop** — optional accent gradient and blur on track / listen heroes
- **Enlarged listen hero** — taller artwork band at wide viewports when Enlarged layout is on
- **Master switch hardening** — all SoundCloud overrides require `html.scx-enabled`, so Enabled off restores stock UI even if a feature class leaks
- Feature toggles (Enabled, layout, queue, hero backdrop) default **on** after install

### What’s new in 1.3.0

- **Custom themes** — pick four source colors in the control center; derived tokens apply live on SoundCloud
- **Saved custom presets** — store and rename up to six custom palettes; switch without losing Default / catalog presets
- Live preview in the popup chrome while editing

## Install locally

1. Open the extensions page for your browser:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
   - Opera: `opera://extensions`
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this directory.
5. Open or reload `https://soundcloud.com/`.

## Control center

Click the extension icon in the toolbar to open the **Control center**.

| Setting              | Default | Effect |
| -------------------- | ------- | ------ |
| Enabled              | On      | Master switch — clears all toolkit classes to restore stock SoundCloud (extension stays installed for instant re-enable) |
| Enlarged layout      | On      | Widens the main layout (`.l-container`, player UI) and enlarges listen-page hero at wide viewports (≥1200px) |
| Enlarged queue       | On      | Makes the play-queue panel larger |
| Hide artist tools    | Off     | Hides credit tracker, upgrade alerts (including the "Reactivate Artist Pro" bar), sidebar/header upsells, and quota meter |
| Hide avatar placeholder | On      | Hides a profile header avatar that is still the default placeholder |
| Hero background      | Accent  | Listen/track hero: Default (stock), Accent / Text gradient + blur, or Transparent |
| Elements style       | Accent  | Canvas waveforms, hero title, and player play icon: Default (stock orange), Accent, or Text (progress bar stays accent) |
| Font                 | Default | Optional Google Font override for SoundCloud; the font menu shows the chosen font |
| Rounding             | Medium  | Corner radius for artwork, buttons, and play (`default` = native; `none` / `small` / `medium` / `large` / `xlarge`; play is circular at `xlarge`) |
| Appearance           | Default | Classic, Accent, Style, and Homage catalog themes as a swatch grid, followed by saved custom presets and Custom (pencil), which starts from the current colors. **Copy code** turns a saved preset into a short text with its four colors and its name; the + tile adds a preset from such a code, on any computer. After you change the colors of a saved preset, **Update preset** saves them to it and **Save as new** makes another one (six at most) |
| Standalone player    | On      | Adds the standalone player button to the bottom bar (off removes it and closes an open player, unless Open the player when idle is on: that works with or without the button) |
| Mini player buttons  | On      | Adds the mini player buttons to the bottom bar and to the standalone player (off removes them and closes an open mini player); works with or without the standalone player |
| Open the player when idle | Off | Opens the standalone player after the chosen time (1, 2, 5, 10, 15 or 30 min; 5 min by default) with no mouse or keyboard input, while music plays. It opens only when SoundCloud is what you used last: its tab must be the one its window shows, and that window must have the focus (a click in the address bar or side panel counts too). It stays closed behind another tab, from a window that is minimized, covered or on another desktop, and while another window or program has the focus, also when SoundCloud is in sight beside it or on a second screen. Input is noticed in the SoundCloud tab only, so moving the mouse over another window without clicking there does not count. If you turn out to be there after all (the mouse, a click or a key on the player in the first 5 seconds), it closes at once and does not open on its own again for at least the chosen time. Later, the first key only shows the controls (Esc still closes). A page can't go fullscreen without a click, so the extension moves the SoundCloud tab into a fullscreen window of its own with no tab strip or toolbar (the tab is moved, not reloaded, so the music keeps playing) and moves it back to its place when the player closes (also if the page is reloaded in that window, or the extension is updated while the player is up: the extension keeps a note of where the tab came from, on this device, until it is back). A window's only tab moves too; it comes back to a new window of the same size and place. Where the browser does not make the new window fullscreen, the tab goes back and its own window goes fullscreen instead, with whatever bars the browser keeps there; until the browser is restarted the extension then no longer tries the new window |

### How changes appear

Changing a setting eases the page instead of switching it at once. Colors, fonts
and rounding fade over about 0.3 seconds. With **Enlarged layout** the main blocks
also glide to their new place, and with **Enlarged queue** the open panel grows or
shrinks. Clicks on the page don't register during that moment. Dragging a custom
color shows at once. In the open standalone player, the background, text, accents and
moving visuals change color together, and panels, menus and messages fade out as
well as in. With the system's reduced motion setting on, or in a hidden tab, every
change is instant.

### Standalone player

Open it from the button at the right of SoundCloud’s bottom bar. It shows the
track that is **playing**, not the page you are on, and follows track changes.

The artwork sits left, the title, seek waveform and volume right. The volume
follows the slider while you drag it, and the mouse wheel over it. The seek bar
shows the time under the pointer; hold Shift while dragging to move a tenth as
fast. Play,
previous/next, like, shuffle and repeat appear over the artwork on hover or
keyboard focus (always on touch screens). SoundCloud's bar exposes no waveform
data, so the bars are a decorative pattern, stable per track, not the audio.

**Queue** (list icon, right of the volume) lists the tracks after the playing one
below the player; the choice is remembered and starts off. "Show … played" folds
the earlier tracks out. Click a row to play it, drag it to reorder (on touch, by
its number); the playing track stays put. "…" or a right-click opens a menu: play
next, like, repost, share, add to Next up, add to playlist, station, remove. Each
action presses SoundCloud's own control; when that needs a SoundCloud dialog or
page, the player closes to show it. Play next, remove and Clear can be undone for
7 seconds. SoundCloud has no undo, so removing and clearing only reach it after
that time, or earlier when you make another change, skip, seek or close the
player. Near the end of a track they take effect at once; Clear then asks for
a second press first, because it can't be undone.

**Lyrics** (microphone icon, next to the queue button) shows the song's words
below the player, five lines at a time: the line being sung is large with its
current word lit, the one before is dimmed and the three after get darker one by one. The list glides
along with the song; scroll it yourself to read ahead and it follows again a few
seconds later. Click a line to jump there. If the words run
early or late, the − and + under the list shift them a quarter of a second at a
time (press the amount to reset); the shift lasts until the page is reloaded.
**Open file**, under the lyrics, opens
an `.lrc` file (up to 100 KB) for the playing track instead; it is remembered for
that track until the page is reloaded and never leaves your computer, and "Use
LRCLIB" goes back. A file that can't be read or has no timed lines is refused and
the lyrics stay as they were. Otherwise lyrics come from
[LRCLIB](https://lrclib.net). Word timing uses the lyrics' own word stamps when
they have them and is otherwise estimated from each line's length. When LRCLIB
only has unsynced text, it is shown as a plain scrolling list without
highlighting. Lyrics and the queue take each other's
place; the choice is remembered and starts off. While lyrics are on, the track's
title, artist and length are sent to LRCLIB, unless you opened a file for it (see PRIVACY.md).

Chrome ends fullscreen while it shows a file window (for a lyrics file or a background
image) and lets a page go back only after a click or key press: the next one in the
player returns it to fullscreen.

**Sleep timer** (moon icon, at the top right) pauses the music after 15, 30, 45 or
60 minutes, or at the end of the playing track. The button shows the time left;
its menu also turns the timer off. The timer goes on with the player closed and
in a background tab, and is cleared when the page is reloaded or the player is
switched off (both its button and Open the player when idle). End of this track stops a moment before the track is over, so the
next one isn't heard; skip to another track and it waits for the end of that one.
In a background tab, or one opened before the extension was installed or updated,
that moment is about a second.

| Key | In the player |
| --- | ------------- |
| Space | Play / pause (on a button or option reached by keyboard, or in an open menu, presses it). Shift + Space does the same, and presses a focused button however it got the focus |
| ← / → on the seek bar | Seek 5 s (with Shift: 1 s; PageUp / PageDown: 30 s; Home / End) — committed on key release |
| ↑ / ↓ in the queue | Move between tracks (Home / End: first / last); in an open menu, between its items |
| Alt + ↑ / ↓ in the queue | Move the focused track up or down |
| Escape | Cancel a drag, close the track or sleep timer menu, then the Visuals panel, then the player. In fullscreen the browser takes Escape itself: it leaves fullscreen, which closes the player |
| Tab | Moves between player controls only |

**Visuals** (sliders icon): colors (Cover or Theme), background (Glow,
Horizon, Blurred artwork, My image, or Clear for a plain black ground), motion (Still, Drift, Contours, Spectrum, Scope, Warp), speed, intensity,
background dimming and player size (75–200%). Colors applies to the background
and the motion together: Cover takes them from the playing track's artwork, Theme
from the toolkit theme, which then also sets the text; your own image is never
tinted, only the motion over it. Choose, replace or remove that image under
Background when My image is picked (picking it with none saved opens the file
chooser); JPEG, PNG or WebP up to 10 MB, resized to 2048 px and kept in local
storage on this device only. The size applies to the artwork, details,
lyrics and queue together, and stops growing where the player with its lyrics
would no longer fit the window (needs Chrome 128 or newer). Drift's pools of
light float and breathe at their own pace and never read the sound. Contours,
Spectrum, Scope and Warp follow the playing sound: Contours keep the last few
seconds in view as ridges that travel from the top and bottom edges to the
middle, each lit by its bass, mids and treble, and Spectrum, Scope and Warp are Winamp-style
visuals drawn from it. Horizon is a dark curve with a thin rim of light. If it can't be read (protected tracks, or a tab
opened before the extension was installed or updated) a simulated beat stands
in, and the panel says which of the two is running. Speed sets
the pace of a motion, Intensity how bright it is and how far it moves, and one
motion fades into the next. "Keep controls visible" stops the controls from
fading while a track plays; it is remembered. Motion pauses while playback is paused, while the tab is hidden and when
the system asks for reduced motion. The cover color
is the strongest color of the artwork (black-and-white covers stay grey). Cover colors are
sampled from artwork on `i1.sndcdn.com`, which allows cross-origin reads, so
no extra permission is requested; if a cover cannot be read the player falls
back to a neutral glow. The player never shows a permission prompt.

**Clock** (in the Visuals panel, off by default): Show clock, Format (Auto
follows the system's 12 or 24-hour setting), Position, Clock size (75–150%) and
Show seconds. Top bar centres it between the buttons, where it stays while
they fade; Title puts it above the track title; Idle keeps it small in the top
bar and, while a track plays and the controls are faded, shows it large over
the stage with the track's cover and name below (not while the queue or lyrics are open,
and never with Keep controls visible on); choosing Idle in the panel shows it
large for a moment. Clicking the clock switches between
12 and 24-hour. The clock settings sync like the others and are not part of
the panel's Reset.

The player closes by itself when SoundCloud shows its own dialog (for example
sign-in), when the bottom bar disappears, or when the toolkit is switched off.

### Mini player

A small window with the playing track that stays on top of other tabs and apps.
Open it from the button left of the standalone player's in SoundCloud's bottom
bar (left out in windows under 640 px wide, unless Standalone player is off), or from the one at the top right of the
standalone player, which closes to make place for it. The same button, or the window's own ×, closes it.
In Chrome 130 or later, and browsers based on it, it always opens at its layout's own
size and in the browser's usual corner, not where it was last moved or resized to.

While a track plays the window shows only the track. Like, previous, play, next
and the layout button show under the pointer, on keyboard focus and while paused
(Lyrics has no previous button).
The layout button draws the layout it switches to; it goes through three, and the
choice is remembered:

- **Minimal** (at first) — one row: the cover on the window's edge, then title and artist. In a narrow window like and previous are left out; from 600 px wide the controls stay in sight and the time joins them. Where the browser does not let the window be that low, the cover fills the space above the row
- **Artwork** — the cover fills the window, with title and artist over its lower edge
- **Lyrics** — the line being sung, large, between the one before and the one after, under one line with the track. Tracks without timed lyrics say so. A lyrics file you opened in the standalone player is used here too

In Minimal and Lyrics the cover, blurred, colors the background under the theme's own.

Click or drag the line at the bottom to seek. With the window focused, Space plays
and pauses (on a button reached with Tab, it presses that), arrows move 5 s,
PageUp / PageDown 30 s, Home and End to the ends. The window takes the toolkit's
theme colors and font and follows their changes. It goes on while the SoundCloud
tab is hidden, and closes when that tab is reloaded or closed. While the Lyrics
layout shows, the track's title, artist and length are sent to LRCLIB, as with
the standalone player's lyrics (see PRIVACY.md); the other layouts send nothing.
Browsers without Document Picture-in-Picture show no mini player buttons.

Preferences sync via `chrome.storage.sync` and apply immediately on open
SoundCloud tabs. The control center itself stays neutral; its **Live preview**
is a small schematic SoundCloud page that shows the theme, rounding, layout,
queue, hero and player-button settings, and outlines the part a change affects.

## Permissions

| Permission / host              | Why it is needed                                                                 |
| ------------------------------ | -------------------------------------------------------------------------------- |
| `storage`                      | Save control-center settings and sync them across browser profiles               |
| `scripting`                    | Inject layout CSS/JS into SoundCloud's same-origin player iframe after SPA loads |
| `webNavigation`                | Detect when that player iframe is created or navigated in-app                    |
| `https://soundcloud.com/*`     | Run only on SoundCloud                                                           |

## Scope

- Runs only on `https://soundcloud.com/*`.
- Layout CSS for the main app shell lives in `styles.css` (features also require
  `html.scx-enabled`).
- Appearance presets live in `shared/tokens.css` (gated by `html.scx-theme-*`).
- Rounding scale lives in `shared/tokens.css` (gated by `html.scx-radius-*`);
  SoundCloud mapping for theme and radius lives in `themes.css` under
  `html.scx-enabled`.
- Player iframe layout lives in `iframe-player.css` (also injected by
  `background.js` when frames appear after the parent page has loaded).
- Uses semantic class names where possible to reduce breakage when SoundCloud
  deploys new asset hashes.

Standalone player code lives in `content/player/`: `adapter.js` (player bar)
and `queue.js` (Next up) are the only modules with SoundCloud selectors;
`lyrics.js` (LRC parsing and the lyrics request, answered by `background.js`); `sleep.js` and
`sleep-view.js` (sleep timer and its menu);
`view.js`, `queue-view.js`, `lyrics-view.js` + `styles.js` (closed shadow root),
`visuals.js`, `winamp.js` and `controller.js`; `mini.js` (the mini player's window)
and `mini-view.js` (what it draws). `audio-tap.js` runs in the page
world and hangs a silent analyser off SoundCloud's own Web Audio source while a
moving visual is running. The image pipeline for your own background is
`content/player/image-file.js`. Tests: `npm test` (Node unit tests) and
`npm run test:browser` (Playwright against the bottom-bar fixture in
`scripts/fixtures/`; uses the preinstalled Playwright, no account, no live
site). `npm run screens:player` writes review screenshots with synthetic
artwork to `dist/player-screens/`. `npm run promo` builds the store's promo
screenshots and video: see [`scripts/promo/README.md`](scripts/promo/README.md).

Developer notes: `SELECTORS.md` (selector map) and `snapshots/` (normalized
browser-rendered DOM trees) are for maintenance only and are excluded from the
store package. Refresh route snapshots with `npm install --include=dev` and
`npm run snapshot:dom`. Preset catalog lives in `shared/tokens.css`
and `THEME_GROUPS` / `RADII` in `shared/settings/catalogs.js`. SoundCloud token mapping
lives in `themes.css`.

## Publishing

See [`store/LISTING.md`](store/LISTING.md) for Chrome Web Store listing copy,
privacy answers, screenshots, and packaging steps. Build a store zip with:

```bash
./scripts/pack.sh
```

Privacy policy: [`PRIVACY.md`](PRIVACY.md).
