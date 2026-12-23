# Privacy Policy — SoundCloud UI Toolkit

**Last updated:** 2026-12-21

SoundCloud UI Toolkit (“the extension”) is a Chrome browser extension that
customizes SoundCloud’s layout, queue, appearance, and rounding on
`https://soundcloud.com/`.

## Data we collect

The extension does **not** collect personal information, browsing history,
audio recordings, account credentials, or analytics.

The only data stored are preferences chosen in the toolbar popup:

- Enabled (master on/off for all styles)
- Enlarged layout (on/off)
- Enlarged queue (on/off)
- Rounding scale (`default`, `none`, `sm`, `md`, `lg`, or `xl`)
- Appearance preset id (`default`, `midnight`, `oled`, `slate`, `matrix`, `fallout`, `cyberpunk`, `purple`, `tide`, `blood`, `minimal`, `frost`, `grove`, or `blush`)

These values are saved with Chrome’s `chrome.storage.sync` API so they can sync
across Chrome browsers signed into the same Google account. Chrome manages that
sync; the extension authors do not operate a backend that receives this data.

Separately, `chrome.storage.local` may hold a short-lived native light/dark flag
(`scxNativeScheme`) so the toolbar popup’s Default chrome can match SoundCloud’s
current `body.theme-light` / `body.theme-dark`. It may also hold review-prompt
state (`scxReviewPrompt`: open count for the current version, last prompted
version, whether the user rated, and the chosen star count) used only to decide
when to show an optional Chrome Web Store review dialog in the toolbar popup,
and the last version whose What’s new dialog was handled (`scxWhatsNewSeen`).
While a tab sits in the window the player opened for itself (Open the player
when idle), it also holds where that tab came from (`scxPlayerTabs`: Chrome’s
ids of the tab, its original window and its tab group, its position, whether
it was pinned, and that window’s size, place and state), so the tab can be put
back even if its page was reloaded or the extension was updated meanwhile. It
holds no address, title or content of any tab; an entry is removed when its
tab goes back, and all of them when the browser starts.
While you change the colours of a saved preset, `chrome.storage.session` (memory
only, gone when the browser closes) holds that preset's id and the new colours
(`scxPresetEdit`), so the popup can still offer to update it when reopened.
These values do not sync and are not personal data.

Standalone player: its on/off switch, whether its queue or its lyrics are shown, and visual
choices (background, motion, speed, intensity and dimming) are stored with the other preferences in
`chrome.storage.sync`, as is whether it opens on its own when you are idle (and after how
many minutes). Idle time is measured in the SoundCloud tab, from whether you moved the
mouse or pressed a key, and from whether its window has the focus; nothing about that is kept or sent anywhere. If you choose your own background
image in the player's Visuals panel,
the extension stores a resized JPEG copy (`scxPlayerImage`: image data,
width, height, format) in `chrome.storage.local` on this device only. The file
name, path and original file are not kept, and the image is never synced,
sent to SoundCloud, written to the page’s storage or transmitted anywhere.
Removing it in the player's Visuals panel deletes it.

The player reads the currently playing track’s title, artist, links, artwork
URL, position and volume from SoundCloud’s own player bar to display them, and
the same track details from SoundCloud’s Next up list while its queue is on. It
does not store track information, listening history, playback position or
whether the player was open. To tint the background it may read the colours of
the cover image from SoundCloud’s image CDN (`i1.sndcdn.com`) in the page; the
optional `https://*.sndcdn.com/*` permission, if you granted it for Cover
matching, may also be used for this in the background worker. The player never
requests that permission itself.

Lyrics in the standalone player are off until you press its lyrics button.
While they are on, the extension sends the playing track's title, artist name
and length in seconds to LRCLIB (`https://lrclib.net`), a free public lyrics
database, to look up the words, once per track. The request carries no cookies,
no referrer, no account or device identifier and nothing else from the page;
like any web request it reaches LRCLIB from your IP address. The answer is kept
in memory while the player is open and is not stored. With lyrics off, nothing
is sent. LRCLIB is not operated by the extension's authors.

You can open a lyrics file from your computer for the playing track instead.
The extension reads the file you choose, keeps its text and name in the
SoundCloud tab's memory until the page is reloaded, and never stores or sends
them. While a track has such a file, it is not looked up on LRCLIB.

While the standalone player is open and one of the visuals that follow the beat
(Contours, Spectrum, Scope or Warp) is running, the extension reads the momentary
sound levels and waveform of the track playing in that tab, so the visual can
follow the beat. Contours is the motion the player starts with. This happens on your device, frame by frame: the audio is not
recorded, stored, changed or transmitted. With the Still or Drift motion, while playback is paused, while your system
asks for reduced motion, or with the player closed, the sound is not read.

The sleep timer is off until you set it. It runs in the page, is not stored and ends
with the page. For "End of this track" the extension reads the playing track's
position and length in that tab, not its sound.

## Data we do not collect

- No analytics or telemetry
- No remote configuration or remotely hosted code
- No cookies set by the extension
- No transmission of SoundCloud page content to third parties, except the
  track title, artist and length sent to LRCLIB while the player's lyrics are on

## Permissions

| Permission / host          | Purpose |
| -------------------------- | ------- |
| `storage`                  | Persist the master enable toggle, layout toggles, rounding scale, and the appearance preset id; also a local native light/dark flag for Default popup chrome, local review-prompt state, and What’s new seen-version |
| `scripting`                | Inject layout and theme styles into SoundCloud’s same-origin player iframe |
| `webNavigation`            | Detect when that iframe is created or navigated |
| `https://soundcloud.com/*` | Apply CSS only on SoundCloud |
| `https://*.sndcdn.com/*` (optional) | Only if granted for Cover matching: read artwork colours for the hero and the standalone player |

## Sharing and sale of data

We do not sell, rent, or share user data. The only data that leaves your
browser is the lyrics lookup described above, and only while lyrics are on. The extension has no advertising SDK
and no third-party trackers.

## Changes

If this policy changes, the “Last updated” date will be revised and the new
text will be published in this repository file.

## Contact

Questions about privacy: open an issue on the project repository at
https://github.com/slnnzmtl/soundcloud-ui-toolkit
