# Chrome Web Store listing — SoundCloud UI Toolkit

Paste these fields into the [Chrome Developer Dashboard](https://chrome.google.com/webstore/devconsole).
Do not upload until icons, promo tile, screenshots, and privacy URL are ready.

The same zip loads unpacked on other Chromium browsers (Edge, Opera, Brave;
requires Chrome 121+ / equivalent via `minimum_chrome_version`). Store publish
here remains Chrome Web Store only.

## Package

```bash
./scripts/pack.sh
```

Upload: `dist/soundcloud-ui-toolkit-1.8.2.zip` (or the zip name printed by `pack.sh`)

Runtime-only zip (no README, THEME.md, SELECTORS.md, store docs, or LICENSE).

## What’s new in 1.8.2

- Player queue: letting go of a drag cancelled with Esc no longer plays the track

## What’s new in 1.8.1

- Mini player: always opens at its layout’s own size and in the browser’s usual corner, not where it was last moved or resized to (Chrome 130 or later)
- Mini player, one-row layout: in a window much taller than the row, the cover fills the space above it

## What’s new in 1.8.0

- Mini player: a small always-on-top window with the playing track; open it from the new button in SoundCloud’s bottom bar or from the player
- Three layouts: one row, the cover, or the lyrics line being sung; the cover colors the window under your theme
- Controls (like, play, next; previous too in the row and cover layouts) show when you point at the window, and while paused; Space and the arrow keys work in it
- “Mini player buttons” in the popup turns it off
- Player: Space plays and pauses more reliably after keyboard use of menus, panels and the queue; Shift+Space where no button has the focus

## What’s new in 1.7.0

- Sleep timer in the player: pause after 15, 30, 45 or 60 minutes, or at the end of the track; it keeps running with the player closed
- Open your own .lrc lyrics file for the playing track; it stays on your computer
- Share a saved preset as a short code and add one from a code; Update preset saves changed colors to it
- Smooth changes: themes, fonts, Enlarged layout, Enlarged queue and the player’s colors, panels and menus (instant with reduced motion)
- Cover colors use the artwork’s strongest color instead of a blend
- Open the player when idle: only while SoundCloud is the window you used last, after 1 minute or more
- Fixes: lyrics land on their line after a jump; artist tile rows are no longer cut off with Enlarged layout

## What’s new in 1.6.5

- Clock in the player: 12 or 24-hour, in the top bar, above the title, or large while the controls are faded
- Open the player when idle (optional): opens fullscreen on its own after 1 to 30 min without input while music plays, only when the SoundCloud window has the focus; closes at once if you are still there; works with or without the bar button; the tab moves back on close
- The player opens straight in fullscreen with no browser bars; Esc closes it
- Choose your own background image in the player’s Visuals panel
- Contours is the motion the player starts with, lit by frequency; it starts empty and clears on pause
- Enlarged layout grows on very wide screens (up to 2,000 px)
- Hide artist tools also hides the “Reactivate Artist Pro” / upgrade bar

## What’s new in 1.6.4

- Horizon redrawn as a dark curve with a thin rim of light
- Contours rebuilt: the last few seconds of sound as ridges moving inward, each beat lit
- Drift floats at its own pace and no longer reads the sound
- Smoother Spectrum, Scope and Warp; motion eases to rest on pause
- Cover tilts towards the mouse and slides with track changes; like button pops
- Motion intensity defaults to 60%; a click outside the Visuals panel closes it

## What’s new in 1.6.3

- Seek bar shows the time under the pointer; hold Shift to seek finely
- Shift lyrics earlier or later when they run out of step with the song
- Keep controls visible — optional toggle that stops the player’s controls from fading
- The Visuals panel says whether a motion follows the track’s sound

## What’s new in 1.6.2

- Player volume follows the slider as you drag, and the mouse wheel
- Play next works for tracks that already played, also with Enlarged queue on
- Readable grey text in 11 themes; lyrics no longer split words; Clear asks first when it can't be undone

## What’s new in 1.6.0

- Standalone player — open the playing track full-tab from the bottom bar; controls appear over the cover on hover
- Visuals — cover glow, horizon, blurred artwork, plain black or your own image, in the cover’s or your theme’s colors, with Still, Drift, Contours, Spectrum, Scope or Warp motion
- Queue and lyrics in the player — reorder and play from Next up, or follow live lyrics (off until you turn them on) and click a line to jump there
- Redesigned control panel with a live preview

## What’s new in 1.5.0

- Theme catalog — swatch theme select with more Style and Homage presets; two-column control center under Chrome’s popup size cap
- Hide artist tools — optional toggle for credit tracker, alerts, sidebar/header upsells, and quota meter
- Font — Google Font picker

## What’s new in 1.4.2

- Hero section — Background style (Default / Accent / Text / Transparent) replaces the accent-backdrop toggle
- Elements style — tint waveforms, hero title, and play icon (Default / Accent / Text); progress bar stays accent

## What’s new in 1.4.1

- Fix layout/theme styles missing on the player iframe after in-app navigation when Default theme is selected
- **Statistics unblur** — clears the backdrop blur on track stats cards so plays / likes / reposts stay readable when Enabled is on

## What’s new in 1.4.0

- Accent hero backdrop — accent gradient and blur on track / listen heroes (toggle, default on)
- Enlarged listen hero — taller artwork band at wide viewports with Enlarged layout
- Master switch restores stock SoundCloud by clearing toolkit classes; all styles also require Enabled
- Feature toggles default on after install

## What’s new in 1.3.0

- Custom themes — four source colors in the control center; derived tokens apply live on SoundCloud
- Saved custom presets — store and rename up to six custom palettes alongside catalog themes
- Live preview in the popup chrome while editing

## Store listing

| Field | Value |
| ----- | ----- |
| **Name** | SoundCloud UI Toolkit |
| **Short description** (manifest / store summary, ≤132 chars) | Standalone and mini player with karaoke lyrics, custom themes and fonts, a wider layout and a larger queue for SoundCloud. |
| **Category** | Productivity |
| **Language** | English |

### Detailed description

```
SoundCloud UI Toolkit gives SoundCloud more space, a look that suits you, and a player worth leaving on screen. Open the playing track in a standalone player, keep it in a mini player on top of your other apps, sing along in karaoke mode, expand the desktop layout, and restyle everything with built-in themes or your own.

Standalone player

• Fullscreen player: open the playing track from a button in SoundCloud’s bottom bar, with no browser bars around it. SoundCloud keeps playing while you watch.
• Karaoke mode: press the microphone button to see live lyrics. The current line is large, the word being sung lights up, and you can click any line to jump to it. Have your own .lrc file? Open it for the playing track.
• Moving visuals: choose a glow, horizon, blurred artwork or plain black background, or use your own image. Add one of five motions, including Winamp-style Spectrum, Scope and Warp visuals that react to the music.
• Colors that match: take them from the track’s cover or from your theme.
• Queue in the player: see what’s next, play any track, drag to reorder, and like or add tracks to playlists.
• Sleep timer: pause the music after 15 to 60 minutes, or at the end of the track.
• Clock: show the time in the player, in 12 or 24-hour format, small or large.
• Mini player: keep the playing track in a small window on top of your other tabs and apps, as one row, as the cover, or with the current lyrics line. It shows the track while it plays, and its controls when you point at it.
• Opens when idle: optionally let the player open by itself after a while without the mouse or keyboard while music plays.

SoundCloud, your way

• Wider layout: expand the main content area up to 1,800 px, or 2,000 px on very wide screens, to make better use of your screen.
• Larger play queue: give long track names, remix titles and DJ mix names more room. Hover over a title to see all of it.
• Built-in themes: pick from 22 Classic, Accent, Style and Homage themes, or keep SoundCloud’s native colors with Default.
• Custom themes: create your own colors, save up to six presets and share them as short codes.
• Fonts: choose from 38 Google Fonts.
• Rounded corners: adjust the rounding of artwork, buttons and the play control.
• Hide artist tools and banners: remove interface elements you don’t need.
• Statistics unblur: keep plays, likes and reposts readable on track statistics cards.
• Simple toolbar controls: adjust each feature on its own, or switch everything off at once. Your preferences sync through Chrome sync.

Open SoundCloud, click the extension icon, and choose your layout, theme and font. To open the player, start a track and press the expand button at the right of the bottom bar.

Good to know

• Lyrics are off until you turn them on, in the player or as the mini player’s layout. While they are on, the playing track’s title, artist and length are sent to LRCLIB, a free public lyrics database, to find the words, unless you opened a lyrics file for it. Not every track has lyrics, and some have text without timing. Word highlighting is estimated when a song has no word-by-word timing.
• Fonts come from Google Fonts: choosing one downloads it from Google. Nothing is requested while Font is on Default.
• The extension works only on https://soundcloud.com/. It does not change the audio, inject ads or collect personal data.
• SoundCloud UI Toolkit is an independent extension and is not affiliated with SoundCloud.
```

### Single purpose

Customize SoundCloud’s web UI: its layout, queue and appearance, and how the playing track is displayed.

## Permission justifications (Privacy practices)

Use these answers in the dashboard Privacy tab.

| Permission / host | Justification |
| ----------------- | ------------- |
| `storage` | Stores the master enable toggle, layout toggles (enlarged layout, enlarged queue, hide artist tools), player choices, hero/font/rounding choices, the chosen theme and saved color presets, so preferences persist and sync with Chrome sync. On the device only, and only while a tab sits in the window the idle-opened player made for it: where that tab came from (ids, position, pin, the window's place), so it can be put back. Also on the device only: the user's own background image for the player, and small flags for the What's new and review dialogs, SoundCloud's light or dark mode and the optional artwork permission. A copy of the preferences is kept in soundcloud.com's page storage so pages open in the right colors at once. In memory only, until the browser closes: which saved preset is having its colors changed. |
| `scripting` | Injects layout/theme CSS/JS into SoundCloud’s same-origin player iframe (`/n/*`) when that frame is created after the parent page loads (SPA navigation). |
| `webNavigation` | Detects committed/completed navigations and history updates for SoundCloud frames so the player iframe can receive layout and theme styles. Also notices when a page in the window the idle-opened player made for itself is loaded again, so its tab can be put back. |
| Host: `https://soundcloud.com/*` | Content scripts and injection run only on SoundCloud. |
| Hosts: `https://fonts.googleapis.com/*`, `https://fonts.gstatic.com/*` | Download the Google Font the user picks in the popup (style sheet and font files only, no code). No request while Font is on Default. |
| Host (optional): `https://*.sndcdn.com/*` | Asked for when the user picks the Cover background for the hero, or a theme that comes with it: reads the artwork's colors to tint the hero, and the standalone player when it is open. Artwork is not stored or sent. |

### Remote code / user data

- **Does this extension collect user data?** No personal data. Only preferences (switches, theme, font, saved color presets with their names, player choices), kept on the device or in Chrome sync, and the player's background image if the user chooses one, kept on the device only.
- **Does it read audio?** Only while the standalone player is open and a visual that follows the beat (Contours, Spectrum, Scope or Warp) is running: momentary levels of the track playing in that tab are analysed on the device so the visual follows the beat. Contours is the default motion. Not with the Still or Drift motion. Nothing is recorded, stored, changed or sent.
- **Does it send anything to a third party?** Two requests, each only after the user turns the feature on. A Google Font picked in the popup is downloaded from Google (the request names the font, without cookies). Lyrics are off until the user presses the standalone player's lyrics button or picks the mini player's Lyrics layout: then the playing track's title, artist and length go to LRCLIB (`https://lrclib.net`) to look up the words. No cookies, referrer or identifiers; nothing is stored. A lyrics file the user opens is read in the tab only: not stored, not sent. In the store form this may count as "website content" used for a user-facing feature — review the data-use answers before submitting.
- **Does this extension sell user data?** No.
- **Does this extension use remote code?** No. All scripts ship inside the extension package.
- **Privacy policy URL** (after `PRIVACY.md` is on the default branch):  
  `https://github.com/slnnzmtl/soundcloud-ui-toolkit/blob/main/PRIVACY.md`

## Images

| Asset | Path | Size | Required |
| ----- | ---- | ---- | -------- |
| Extension icons | `icons/icon-{16,32,48,128}.png` | 16 / 32 / 48 / 128 | Yes (in zip) |
| Small promo tile | `store/promo-small.png` | 440×280 | Yes (upload in dashboard) |
| Marquee promo | `store/promo-marquee.png` | 1400×560 | Optional |
| Screenshots | `store/screenshots/*.png` | 1280×800 | Yes (≥1) |
| Promo pack | `store/promo-pack/` | 3 × 1280×800, 1 video | Optional |

Source: the “SoundCloud UI Toolkit promo tiles” design canvas (https://claude.ai/artifact/MCn8TN4HDUSco2Da3wMZFW); export each artboard as PNG. The `.svg` files here are an older design.

### Screenshots (upload in this order)

| # | File | Shows |
| - | ---- | ----- |
| 1 | [`store/screenshots/01-before.png`](screenshots/01-before.png) | **Before** — default SoundCloud width (comparison) |
| 2 | [`store/screenshots/02-enlarged.png`](screenshots/02-enlarged.png) | **After** — enlarged layout + queue |
| 3 | [`store/screenshots/03-purple.png`](screenshots/03-purple.png) | Appearance preset (Accent / Purple) |
| 4 | [`store/screenshots/04-control-panel.png`](screenshots/04-control-panel.png) | Control panel with live preview; a saved preset is selected, with Copy code and the + tile |
| 5 | [`store/screenshots/07-player.png`](screenshots/07-player.png) | Standalone player — Matrix theme, Scope visual, sleep timer running |
| 6 | [`store/screenshots/08-player-controls.png`](screenshots/08-player-controls.png) | Standalone player — controls over the cover, live lyrics with Open file, Cover glow |
| 7 | [`store/screenshots/09-mini-player.png`](screenshots/09-mini-player.png) | Mini player — its three layouts: one row and the cover with the pointer over them, and Lyrics at rest |

These are full-bleed 1280×800 PNGs ready for the dashboard. They are **not** included in the store zip (upload separately).
The player, mini player and control panel shots use invented tracks and generated artwork. To make them again after a UI change: `node scripts/store-screens.mjs`, then copy `dist/store-screens/0*.png` over them.

### Product page pictures

`store/site/site-mini-row.png` and `store/site/site-lyrics.png` are close-ups for the product page on the website, made by the same script (`dist/store-screens/site-*.png`). They are not store screenshots.

### Promo pack

| File | Shows |
| ---- | ----- |
| [`01-playlist-page.png`](promo-pack/01-playlist-page.png) | Playlist page and bottom bar: enlarged layout, Purple theme |
| [`02-standalone-player-contours.png`](promo-pack/02-standalone-player-contours.png) | Standalone player: Contours, Cyberpunk theme |
| [`03-karaoke-lyrics.png`](promo-pack/03-karaoke-lyrics.png) | Karaoke lyrics over Contours, Flamingo theme |
| [`promo-video.mp4`](promo-pack/promo-video.mp4) | 46 s, 1920×1080, 60 fps, with music: layout, queue, themes, fonts, player, Contours and other visuals, karaoke, queue in the player, clock |

The dashboard takes the video as a YouTube link: upload the file there first, then paste its URL under “Promo video”.
The tracks, artwork, lyrics and music are all invented for these assets. The page is SoundCloud’s own markup and styles, saved and filled with those tracks, with the extension’s code running on it.
To make them again after a UI change, see [`scripts/promo/README.md`](../scripts/promo/README.md).

Screenshots may show enlarged layout/queue; optional color presets are controlled from the popup and default to native SoundCloud colors.

## Local smoke-test (before upload)

Load unpacked from this repo (or from the unzipped store package):

- [ ] Enabled off restores stock SoundCloud UI
- [ ] Enlarged layout, enlarged queue, and accent hero backdrop toggles work
- [ ] Default appearance leaves native colors
- [ ] At least one Classic, Accent (including Blood), and Homage preset apply
- [ ] Player iframe (`/n/*`) still gets wide layout / theme after in-app navigation
- [ ] Standalone player: opens while browsing another page; one play/pause per click and per Space; next/previous; seek; volume; Escape closes; no permission prompt on open or track change
- [ ] Standalone player queue: toggle remembered; long queue scrolls; row play, drag to reorder, "…" and right-click menu; SoundCloud's own queue closes again with the player
- [ ] Standalone player lyrics: button next to the queue button; a known song shows lines that follow the vocals; click a line to seek; a track without lyrics says so; lyrics and queue replace each other; no request to lrclib.net while lyrics are off (check the service worker's Network tab)
- [ ] Standalone player lyrics file: Open file with an `.lrc` follows the music, also after the player is reopened; Use LRCLIB goes back; in fullscreen the dialog may end fullscreen, but the player stays open and the next click or key press returns to it; a text file without times is refused and the lyrics stay
- [ ] Mini player: opens from the bar and from the fullscreen player (which closes); stays on top of another app; with the SoundCloud tab hidden the time moves and play, next, like and seek work; while it plays only the track shows, and the controls come with the pointer and while paused; the last button changes layout and size, and draws the next layout; in Minimal and Lyrics the cover tints the background; Lyrics follows a known song; a theme change shows at once; reloading the tab closes it; Mini player buttons off removes both buttons
- [ ] Sleep timer: the moon at the top right; 15 minutes shows the time left and keeps running with the player closed; End of this track pauses before the next one is heard; Turn off clears it
- [ ] Saved preset: Copy code, delete the preset, add it back with the + tile; change its colors, close and reopen the popup, Update preset keeps them
- [ ] Changing the theme, Enlarged layout and Enlarged queue eases the page, also with the player open; with the system's reduced motion on it is instant
- [ ] Standalone player with a logged-in account: like state and toggle; queue like, repost and add to playlist (use a test account)
- [ ] Visuals panel background image: choose, replace, remove; picking My image with none saved opens the file chooser
- [ ] Open the player when idle: opens after the delay only while playing; the tab moves to a bar-less fullscreen window and back to its place (index, pin, group) on close; a window's only tab moves too and returns to a new window of the same size and place
- [ ] Clicking the launcher opens the player straight in fullscreen with no browser bars and without a visible jump (black until the bars are gone); Esc or leaving fullscreen closes the player, never leaving it in the tab; no fullscreen button; if the browser refuses fullscreen the player fills the tab and a double-click on the background enters it
- [ ] Open the player when idle, where it must stay closed: SoundCloud behind another tab; its window minimized, covered or on a desktop not in view; its window in sight, also on a second screen, while another window or program has the focus; the screen locked. Where it opens: its window focused, also after a click in the address bar; switching back to it after a while starts the whole delay over
- [ ] Just after the player opened on its own: moving the mouse, a click or a key within 5 seconds closes it (Space does not pause) and it stays closed for the chosen time; left alone it stays; after 5 seconds the first key only shows the controls, the next one acts
- [ ] Clock: turn it on in the Visuals panel; 12 and 24-hour, each position (top bar, above the title, large while the controls are faded), size; a click on the clock switches the format
- [ ] With the player opened on its own, reload the page (Cmd/Ctrl+R) in its window: the tab goes back to its original window. Reload the extension instead: the same, with the player still showing in the tab
- [ ] macOS: with the SoundCloud window fullscreen in its own Space (or on another desktop) and another app in front, let the player open on its own, then press Esc: the screen slides to the SoundCloud window, with its tab back in place and selected
- [ ] In the fullscreen player, Visuals → Background → Image → choose a file: the file dialog may end fullscreen, but the player stays open, the image is saved, and the next click or key press returns to fullscreen

## Pre-submit checklist

- [ ] `./scripts/pack.sh` succeeds and zip opens cleanly; it contains `content/player/*.js` (with `image-file.js`), and no `scripts/`, fixtures or screenshots
- [ ] `npm test` and `npm run test:browser` pass
- [ ] Icons appear on `chrome://extensions` after Load unpacked
- [ ] Enlarged layout, enlarged queue, and accent hero backdrop work on main SoundCloud UI
- [ ] Appearance presets apply (and Default leaves native colors)
- [ ] Player iframe (`/n/*`) still gets wide layout / theme after in-app navigation
- [ ] `PRIVACY.md` is public on GitHub `main`
- [ ] At least one 1280×800 screenshot uploaded (`store/screenshots/`)
- [ ] `store/promo-small.png` uploaded as small promo tile (optional: `store/promo-marquee.png`)
- [ ] Permission justifications pasted and match the zip
- [ ] Listing name/description say **SoundCloud UI Toolkit** (layout + optional presets; groups only, no third-party brand names)
