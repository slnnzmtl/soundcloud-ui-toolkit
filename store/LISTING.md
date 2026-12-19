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

Upload: `dist/soundcloud-ui-toolkit-1.6.1.zip` (or the zip name printed by `pack.sh`)

Runtime-only zip (no README, THEME.md, SELECTORS.md, store docs, or LICENSE).

## What’s new in 1.6.0

- Standalone player — open the playing track full-tab from the bottom bar; controls appear over the cover on hover
- Visuals — cover glow, horizon, blurred artwork or your own image, in the cover’s or your theme’s colors, with Still, Drift, Contours, Spectrum, Scope or Warp motion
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
| **Short description** (manifest / store summary, ≤132 chars) | Themes, fonts, rounding, hero styles, and an enlarged queue for SoundCloud. Toolbar toggles; master switch restores stock UI. |
| **Category** | Productivity |
| **Language** | English |

### Detailed description

```
SoundCloud UI Toolkit customizes soundcloud.com for larger screens and personal taste.

Features
• Master enable switch — turn all styles off to restore stock SoundCloud without clearing your other settings
• Enlarged queue — make the play queue panel larger and easier to browse
• Hide artist tools — optionally hide credit tracker, alerts, sidebar/header upsells, and quota meter
• Hero section — background and elements styles for listen/track heroes and waveforms
• Appearance presets — Classic, Accent, Style, and Homage color groups (Default keeps native SoundCloud colors); save custom presets
• Font — categorized Google Font picker applied on SoundCloud and in the popup preview
• Rounding scale — adjust corner radius for artwork, buttons, and the play control
• Standalone player — open the playing track full-tab from the bottom bar, with cover-tinted or blurred-artwork backgrounds, gentle motion and your own image; SoundCloud keeps playing the audio
• Toolbar control center — turn each feature on or off; preferences sync via Chrome sync

Layout and appearance toggles default on after install (Hide artist tools defaults off). The extension only runs on https://soundcloud.com/. It is not affiliated with SoundCloud. It does not play, stream or modify audio itself (the standalone player only presses SoundCloud's own controls), does not inject ads, and does not collect personal data.

Open the extension icon while on SoundCloud to adjust settings.
```

### Single purpose

Customize SoundCloud’s web UI with layout, queue, hero, appearance, and rounding controls.

## Permission justifications (Privacy practices)

Use these answers in the dashboard Privacy tab.

| Permission / host | Justification |
| ----------------- | ------------- |
| `storage` | Stores the master enable toggle, layout toggles (enlarged layout, enlarged queue, hide artist tools), hero/font/rounding choices, and an appearance preset id so preferences persist and sync with Chrome sync. |
| `scripting` | Injects layout/theme CSS/JS into SoundCloud’s same-origin player iframe (`/n/*`) when that frame is created after the parent page loads (SPA navigation). |
| `webNavigation` | Detects committed/completed navigations and history updates for SoundCloud frames so the player iframe can receive layout and theme styles. |
| Host: `https://soundcloud.com/*` | Content scripts and injection run only on SoundCloud. |

### Remote code / user data

- **Does this extension collect user data?** No personal data. Only local/sync preferences (booleans + appearance preset id).
- **Does it read audio?** Only while a Spectrum, Scope or Warp visual is running: momentary levels of the track playing in that tab are analysed on the device to draw it. Nothing is recorded, stored, changed or sent.
- **Does it send anything to a third party?** Only for lyrics in the standalone player, which are off until the user presses the lyrics button: the playing track's title, artist and length go to LRCLIB (`https://lrclib.net`) to look up the words. No cookies, referrer or identifiers; nothing is stored. In the store form this may count as "website content" used for a user-facing feature — review the data-use answers before submitting.
- **Does this extension sell user data?** No.
- **Does this extension use remote code?** No. All scripts ship inside the extension package.
- **Privacy policy URL** (after `PRIVACY.md` is on the default branch):  
  `https://github.com/slnnzmtl/soundcloud-wide/blob/main/PRIVACY.md`

## Images

| Asset | Path | Size | Required |
| ----- | ---- | ---- | -------- |
| Extension icons | `icons/icon-{16,32,48,128}.png` | 16 / 32 / 48 / 128 | Yes (in zip) |
| Small promo tile | `store/promo-small.png` | 440×280 | Yes (upload in dashboard) |
| Marquee promo | `store/promo-marquee.png` | 1400×560 | Optional |
| Screenshots | `store/screenshots/*.png` | 1280×800 | Yes (≥1) |

Sources: `store/promo-small.svg`, `store/promo-marquee.svg` (regenerate PNGs with `rsvg-convert`).

### Screenshots (upload in this order)

| # | File | Shows |
| - | ---- | ----- |
| 1 | [`store/screenshots/01-before.png`](screenshots/01-before.png) | **Before** — default SoundCloud width (comparison) |
| 2 | [`store/screenshots/02-enlarged.png`](screenshots/02-enlarged.png) | **After** — enlarged layout + queue |
| 3 | [`store/screenshots/03-purple.png`](screenshots/03-purple.png) | Appearance preset (Accent / Purple) |
| 4 | [`store/screenshots/04-control-panel.png`](screenshots/04-control-panel.png) | Control panel with live preview (Purple theme) |
| 5 | [`store/screenshots/07-player.png`](screenshots/07-player.png) | Standalone player — Matrix theme, Scope visual |
| 6 | [`store/screenshots/08-player-controls.png`](screenshots/08-player-controls.png) | Standalone player — controls over the cover, Cover glow |

These are full-bleed 1280×800 PNGs ready for the dashboard. They are **not** included in the store zip (upload separately).
The player and control panel shots use invented tracks and generated artwork.

Screenshots may show enlarged layout/queue; optional color presets are controlled from the popup and default to native SoundCloud colors.

## Local smoke-test (before upload)

Load unpacked from this repo (or from the unzipped store package):

- [ ] Enabled off restores stock SoundCloud UI
- [ ] Enlarged layout, enlarged queue, and accent hero backdrop toggles work
- [ ] Default appearance leaves native colors
- [ ] At least one Classic, Accent (including Blood), and Homage preset apply
- [ ] Player iframe (`/n/*`) still gets wide layout / theme after in-app navigation
- [ ] Standalone player: opens while browsing another page; one play/pause per click and per Space; next/previous; seek; volume; Escape closes; real fullscreen enter/exit; no permission prompt on open or track change
- [ ] Standalone player queue: toggle remembered; long queue scrolls; row play, drag to reorder, "…" and right-click menu; SoundCloud's own queue closes again with the player
- [ ] Standalone player lyrics: button next to the queue button; a known song shows lines that follow the vocals; click a line to seek; a track without lyrics says so; lyrics and queue replace each other; no request to lrclib.net while lyrics are off (check the service worker's Network tab)
- [ ] Standalone player with a logged-in account: like state and toggle; queue like, repost and add to playlist (use a test account)
- [ ] Popup background image: choose, replace, remove; file picker on macOS (popup may close — use “Choose in a tab”)

## Pre-submit checklist

- [ ] `./scripts/pack.sh` succeeds and zip opens cleanly; it contains `content/player/*.js` and `popup/player-image.js`, and no `scripts/`, fixtures or screenshots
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
