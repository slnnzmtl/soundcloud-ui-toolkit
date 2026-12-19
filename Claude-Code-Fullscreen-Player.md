# Claude Code brief · Fullscreen Player for SoundCloud UI Toolkit

Implement this feature in the existing [slnnzmtl/soundcloud-ui-toolkit](https://github.com/slnnzmtl/soundcloud-ui-toolkit) checkout. Work as the engineer responsible for the interaction design, extension code, tests, and release readiness. The deliverable is a working, locally testable change. Read any applicable repository instructions, inspect the working tree, protect unrelated changes, and compare the checkout with the baseline below. Show a short implementation plan and then proceed through the milestones. If running in Plan Mode, return the plan with the specific risks and tests first, then use this entire brief during implementation once edits are enabled. Leave the changes for review. Do not publish, push, tag, or bump the release version.

## Product goal

While a two-hour mix plays on SoundCloud, I should be able to browse to a different artist, click one button in the bottom player, and see the **playing mix** fill the tab. Its art, title, artist, position and playback state should be right immediately. I can enter browser fullscreen, change the background and motion while listening, and close back to exactly where I was browsing. Audio, volume, queue and playback position stay under SoundCloud’s control throughout.

Use the [Aesthetic Player demo](https://soundcloudplayer.me/) and its [store listing](https://chromewebstore.google.com/detail/soundcloud-aesthetic-play/kpnhiinnhghgjmcpfoinmcojpkdmggee) as behavioral references. Study the unobstructed cover, color continuity between tracks, quiet idle state and reveal of controls. Design original UI, icons, animation curves and compositions. Do not extract their code, media, branding or assets.

Our differentiator is **independent background and motion choices** integrated with the user's existing Toolkit theme. Ship one excellent responsive layout, four backgrounds, three motion options and a small live editor. Include a real user-selected still image. Motion is ambient and follows play/pause. Leave beat detection, audio capture, video imports, user code, alternative layouts, lyrics, a replacement queue and remote preset galleries out of this release.

## Baseline to check

I reviewed [main at eb6c02d](https://github.com/slnnzmtl/soundcloud-ui-toolkit/tree/eb6c02d7302c25665f6674831d43a3d51cdb4160), version 1.5.4. Prefer the current checkout if it has moved. The manifest name already includes “Fullscreen”. Check for any intervening implementation before adding another one.

| Read first | Implication |
| --- | --- |
| `manifest.json`, `background.js`, `content.js` | Chromium MV3, Chrome 121+, classic scripts, all frames at document start. The worker's `PLAYER_FRAME_JS` mirrors the manifest. Content can run more than once. |
| `SELECTORS.md`, `snapshots/dom/track.dom.txt`, `snapshots/README.md` | The old public capture shows a disabled play button and an empty `.playbackSoundBadge`. It proves the shell exists, not the live metadata, media element or seek behavior. |
| `content/hero-cover.js`, `shared/settings/apply.js`, `background.js` | The existing hero follows the browsed page. Reuse the sampling path and optional host grant independently of hero selection. |
| `shared/settings/catalogs.js`, `shared/settings.js`, `shared/tokens.css`, `themes.css` | Settings have defaults, normalization, partial writes, persistence, a page cache and live updates. Theme, font and radius already exist. |
| `popup/popup.html`, `popup/popup.js`, `popup/whats-new.js` | Tight two-column popup, optional cover consent and existing upgrade flow. Keep detailed customization inside the player. |
| `scripts/settings.test.mjs`, `package.json`, `scripts/pack.sh` | Node tests assert script order and CSS lists. Playwright exists for development. Packaging enumerates runtime paths and already includes the content directory. |

Preserve the dependency-free runtime and load-unpacked workflow. Use vanilla JavaScript, CSS and native browser APIs. No new bundler, framework, CDN, analytics, server or manifest permissions.

## 1. Prove the playback integration before polishing visuals

Run the existing tests and record baseline failures. Inspect the real bottom bar in a public, playable SoundCloud tab if accessible. Use a clean browser profile and the unpacked extension. Check a playing track, pause, next, a playlist transition, a route change while audio continues, and an unavailable state. Do not log into accounts, change likes or grant optional permissions on my personal profile for testing. Use isolated fixtures for account-changing actions.

Start with `.playControls__inner`, `.playControls__elements`, `.playControls__soundBadge .playbackSoundBadge`, `.playControls__play`, `.playControls__prev`, `.playControls__next`, `.playbackTimeline__progressWrapper`, `.playbackTimeline__timePassed`, `.playbackTimeline__duration` and `.volume__sliderWrapper`. These are leads. Verify the active descendants, accessible states, nested buttons, disabled classes, artwork format, duration semantics, and which document owns each. Check whether the native media element is actually discoverable and correlated with the current track. Never assume the first audio tag belongs to the miniplayer.

Build a small, sanitized, deterministic player fixture under the development/test tree. Include empty, active, paused, track swap and replaced-root states. Record confirmed selectors and fallback behavior in `SELECTORS.md`. Mark inferred selectors and synthetic fixtures explicitly if live access fails. Continue with offline work and list outstanding live checks at handoff.

Keep all SoundCloud selectors, native reads and actions in one adapter. Use this contract as a starting point.

```js
// A snapshot is plain data. No live DOM references in the view.
readSnapshot() // identity, title, artist, trackUrl, artistUrl, artworkUrl,
               // playbackState, elapsedSec, durationSec, volume, muted,
               // liked, repeatMode, shuffled and per-action capabilities
subscribe(onChange) // returns a disposer
dispatch(action, value) // reports unavailable, dispatched or failed
destroy()
```

- Scope reads to the active native bar. Prefer stable attributes and semantic classes. Avoid generated class names, English-only title matches and global searches for generic play buttons. Use a normalized track link or stable native ID for identity, with a metadata fallback. Handle two tracks sharing artwork and late artwork for one track.
- Treat SoundCloud as authoritative. Forward one intent to the matching enabled native control, then reconcile against observed state. Do not retry toggles blindly. Verify that seeking and volume actually survive closing and opening the view. Use a proven native interaction path, never just change a progress bar's CSS. Avoid unsupported private APIs, page-world patching, synthetic global hotkeys, extra audio elements, audio graph changes and stream requests.
- Prefer a verified media clock for read-only timing. Otherwise use observed timeline values and bounded interpolation while playing. Resync on pause, stalls, seek, source change and tab visibility changes. Never keep advancing indefinitely from a stale timestamp. Handle unknown duration, elapsed versus remaining time, and H:MM:SS. Scrubbing previews locally, commits once on release or keyboard input, and cancels on track change.
- Make unavailable actions visibly disabled or omit them. If a native sign-in prompt, ad, playback error or restriction needs interaction, reveal the native UI. Never cover a blocking prompt indefinitely or bypass native restrictions.

**Gate** — Demonstrate A playing while viewing B, a single play/pause command, and a transition from A to C. If only a fixture passes, explicitly keep live verification open. The rest of the work can proceed.

## 2. Build the launcher, overlay and controls

Add one accessible expand icon next to existing bottom-bar actions. Give it the accessible name “Open fullscreen player” and a tooltip. Preserve artwork links, modified clicks and the queue. Make the launcher unavailable without a current track. Check narrow widths and both enlarged layout states. Avoid adding a global keyboard shortcut.

Open a fixed, full-viewport view in the current tab. Add a separate “Enter fullscreen” button inside it. Call `requestFullscreen()` on the connected top-level player host directly in the click handler, before asynchronous work. Handle rejected promises, unsupported environments, `fullscreenchange` and external exits. Use a normal host element such as a div. Do not request fullscreen on a dialog element. Never exit another element's fullscreen session.

| Event | Expected behavior |
| --- | --- |
| Open or close the tab overlay | No navigation, audio restart, queue change or page jump. Restore focus and exact preexisting scroll styles on close. |
| Enter fullscreen denied | Keep the overlay usable with an unobtrusive explanation. |
| Browser exits fullscreen | Return to the tab overlay. Do not process the same Escape twice. |
| Escape in the tab overlay | Close the visual editor first if open, otherwise close the overlay. |
| Close button, master off, or feature off | Exit owned fullscreen and tear down the view even during an in-flight request. Remove the launcher when disabled. |
| Navigation or bar replacement | Remain bound to the active track. Reconnect without duplicate controls. If playback disappears persistently, return to the page cleanly. |

Use a labelled modal region with contained tab order, visible focus, accessible buttons and keyboard-operable sliders. Keep native controls available to the adapter. Test the interaction with any focus trapping or inertness. Scope listeners to the open player. Space toggles once outside editable or interactive controls. Respect native button activation, keyboard repeats, composition, slider arrows, modifiers and shadow DOM event paths. Verify SoundCloud does not also handle a consumed keystroke.

### Composition

- Start with a centered square cover above a left-aligned title, quieter linked artist, a slim seek rail with tabular times, and a reserved transport row. Aim for a cover around half the viewport height at 1440 × 900. Constrain by both dimensions and actual text height. On short landscape windows switch to artwork left and details right. Keep controls reachable at 200% zoom.
- Use a restrained top bar with collapse, visual settings and fullscreen actions. Keep essential exit affordances discoverable. Center previous, play/pause and next with the primary control visually strongest. Put shuffle, repeat, like and volume in secondary positions when supported. Do not obscure artwork with permanent controls.
- Keep the cover, title, artist and progress visible at rest. Fade secondary chrome after about 3 seconds of playback with no input. Reveal it on pointer movement, touch or keyboard focus. Do not hide controls during keyboard use, pause, scrubbing, hover over controls, or editor use. Reserve space to prevent a layout jump.
- Show complete metadata accessibly. Use up to two title lines, graceful truncation and a way to read the full title. Support long DJ set names, multilingual text, missing art and unknown artist. Open only validated SoundCloud destinations using native navigation where possible. Never interpolate page text into HTML.
- Use the Toolkit font and radius, with explicit fallback values for the default theme. Keep the backdrop dark enough for legible controls even on bright artwork. Target 4.5:1 contrast for ordinary text and 3:1 for controls and focus indicators. Use a local scrim where needed. Avoid decorative panels around every element.

**Gate** — With animation disabled, the player must still feel complete. Verify the primary controls, accessible focus, fullscreen fallback, exit and unchanged native playback before adding effects.

## 3. Make the visuals customizable

Build one compact **Visuals** panel inside the player. Opening it should leave enough of the current artwork visible to judge changes. Offer background thumbnails, motion choices, only the relevant sliders, and Reset visuals. Preview changes immediately without remounting the player or changing playback. Make selection recognizable without color alone. Use one composable background layer, one optional motion layer, a contrast layer and the foreground. Keep a small registry of the built-in effects with a clear update, pause and dispose path. Avoid building a general plugin system.

| Background | Design and fallback |
| --- | --- |
| **Cover glow** · default | Start from near-black. Light the area behind one edge of the cover with a large off-center soft reflection. Derive a dimmer companion tint from the current sample. Fall back to the current Toolkit accent. |
| **Blurred artwork** | Fill the viewport with a cropped, softened copy of the current cover, slightly overscanned to avoid edge seams. Use a bounded-resolution surface, darken it, and keep the foreground art sharp. Fall back to Cover glow. |
| **Toolkit theme** | Use the selected preset or custom palette’s background, surface and accent. React to popup changes live. Keep a stable appearance between tracks and support native light and dark defaults. |
| **My image** | Use one imported local still, cropped to fill with a dimming control. Explain how to choose or replace it in the toolbar popup. Provide Remove there. If absent on this device, fall back to Cover glow without overwriting other devices’ preferences. |

| Motion | Art direction |
| --- | --- |
| **Still** | Static frame. No breathing, drift, particles or automatic marquee. |
| **Drift** · default | Two broad feathered pools of light move on different slow paths behind the cover. Suggested cycles of 28 and 43 seconds with short travel. No pulsing scale on the cover or text. Use transforms and opacity on prepainted gradients. |
| **Contours** | A signature option for electronic sets. Draw a small family of fine, offset topographic lines that bend around an invisible moving center. Keep them near the outer thirds, subtly lit by the accent and fading toward the title. Use a bounded Canvas 2D path or comparably inexpensive implementation. No equalizer bars, flashing or high-frequency motion. |

Offer speed (0.5–1.5×), intensity (0–100%) and background dimming (0–100%, with minimum legibility enforced separately). Start around 1×, 35% intensity and 45% dimming. Avoid unnecessary sliders for Still. Provide a single action to restore visual defaults without deleting the local image or changing general Toolkit settings. A listener should be able to use Contours over their own still, or choose entirely static blurred art.

On a track change, update identity, metadata and timing promptly. Clear stale foreground artwork when necessary. Decode the replacement before showing it, then crossfade the art in roughly 250 ms and its lighting in 600–900 ms. Bound the number of active layers. Discard stale decode, sample and transition callbacks with a generation token. A rapid A → B → C skip must finish on C even if A loads last. Do not reanimate on each time tick or restart motion on ordinary settings updates.

Respect `prefers-reduced-motion` live, freezing decorative animation and suppressing nonessential transitions without destroying the saved preference. Freeze when paused and suspend while the tab is hidden. Resume without a jump. A still background can still show accurate playback progress. Avoid animated filters on full-screen textures. Keep a single active frame scheduler where practical, throttle Contours to about 24–30 fps, cap its backing surface (for example 1280 × 720 equivalent pixels), and avoid layout reads, selector scans and allocations in frame callbacks. If rendering fails, preserve a static background and functional transport.

## 4. Integrate with the existing extension

Suggested file boundaries below are starting points. Keep the implementation small and group closely related code.

- `content/player/adapter.js` owns native selectors, capability checks, actions and subscriptions. `content/player/view.js` owns the DOM, focus and transport. `content/player/visuals.js` owns the renderers. `content/player/controller.js` owns lifecycle, fullscreen, and reconciliation. Use the repo's guarded IIFE pattern and one small isolated-world namespace. Keep player assets under already packaged paths.
- Register scripts in dependency order before `content.js` in both the manifest and `PLAYER_FRAME_JS`. Player-specific modules must be harmless in child frames. Initialize only once in the top document, from the top-level settings path in `applySettings`. Avoid mounting from `paintRoot`, which also paints frames repeatedly. Reuse existing frame and navigation signals when helpful. Handle document start before a body exists and repeat injection after it does.
- Keep only lightweight launcher discovery while closed. Scope observers to the active bar and its replacement boundary, disconnect stale ones, and batch mutation work. Reuse existing discovery hooks if necessary. No full-document polling or new broad observer that rescans the page on every mutation. On close, release all player timers, animation frames, media listeners, pending callbacks, bitmap references and focus/scroll changes. When disabled, remove all player-specific observers and DOM.
- Prefer a top-level host with a shadow root and packaged, component-scoped CSS. A closed root with a retained private reference and a local stylesheet string or constructed stylesheet is suitable. Gate any light DOM launcher styling under `html.scx-enabled` and the player flag in the existing CSS path. Keep global styles single-injected. Existing tests tie `STYLE_FILES`, `LEGACY_CSS_FILES` and web-accessible resources together. Keep these lists intact unless genuinely needed and justify any change. Use inherited tokens or explicitly map them to player-local variables. Do not let player colors bleed into SoundCloud.
- Extract only reusable artwork normalization, drawable sampling and worker request logic from `content/hero-cover.js` if needed. Preserve existing hero selectors, state, retries and tests. Use `ScxSettings.averageRgbFromCoverPixels` and the existing `scx-fetch-cover` RGB response. Do not read the hero's color variable as the current player's color. Sampling must work with the hero feature off. When cross-origin canvas reads fail, discard/reset the tainted canvas before reuse. Accept only trusted artwork URLs through the existing validation path. Prefer a verified larger rendition if available and fall back to the actual thumbnail on error.
- Keep `https://*.sndcdn.com/*` optional. Never trigger a browser permission prompt on player open, track changes or passive theme updates from this feature. Honor decline and revocation. Reconcile on grant via the existing notification. The worker's current pending permission flow can change `heroBackgroundStyle`. Do not use a hero settings patch just to enable the player. Fall back to the Toolkit palette if the host is unavailable. Avoid repeated requests for the same cover per transition.

### Settings and local image handling

Add one “Fullscreen player” toggle in the popup, on by default, subject to the existing master switch. It exposes the launcher only. Never auto-open. Keep import/replace/remove in a compact expandable popup section, with a small preview and a clear “This device only” label. Keep the popup usable within 800 × 600 and preserve the existing What’s new and permission dialogs.

Use these defaults for the small synced fields.

```json
{
  "playerEnabled": true,
  "playerBackground": "glow",
  "playerMotion": "drift",
  "playerSpeed": 1,
  "playerIntensity": 35,
  "playerDim": 45
}
```

Use stable enum IDs for the four backgrounds and three motion choices. Extend `DEFAULTS`, the boolean feature map if using a class, sanitizers, `mergeWithDefaults`, `persistableSettings`, `settingsNeedPersist` and `applySettingsPartial`. Reject invalid types, nonfinite numbers and unknown IDs. Clamp ranges. Use the existing partial settings API, coalesce slider writes, and flush final values on commit/close. Avoid writing entire stale settings from the player. Preserve unrelated theme, preset and hero settings. Confirm a canonical read does not continually rewrite storage. Verify maximum-size supported presets still fit sync quotas. Check live popup preview and changes from other tabs without a write-back loop.

**Local image rule** — `writePageCache` writes settings to SoundCloud origin storage and `broadcastSettings` posts them to frames. Keep image bytes, data URLs, filenames, paths and the original file entirely out of settings, page storage, frame messages, logs and sync. Read the image in the extension popup. Validate size, MIME and actual decodability. Support static JPEG, PNG and WebP only, rejecting SVG and arbitrary URLs. Flatten to a still, resize to at most 2048 px on the long edge and re-encode without metadata. For example, cap input at 10 MiB and stored encoded data at 2 MiB. Reject oversize decoded dimensions and report errors without losing the previous image.

Store a single bounded encoded copy under a separate `chrome.storage.local` key. Keep the existing image until the replacement is saved. Read it only when selected and needed, draw inside the player without putting the encoded string into shared DOM attributes or CSS, and discard decoded resources on close or replacement. React to removal and replacement across open tabs. Never pass personal images to the CDN sampler. Do not store listening history, track metadata, current time or open state. No arbitrary user CSS, JS, shaders or remote image URL input.

## 5. Verify and hand off

Work in small reviewable changes, running checks after each milestone. Add tests that exercise behavior. Preserve existing regression assertions, updating source readers and expected defaults intentionally. The baseline `npm test` invokes only `scripts/settings.test.mjs`. If adding test files, include them in the actual test command. Use the existing package manager and Playwright tooling for a deterministic development-only browser test. Keep fixtures, screenshots and development dependencies out of the store zip.

| Test area | Required evidence |
| --- | --- |
| Settings and upgrade | Migrate a 1.5.4 settings object with saved custom themes. Verify disabled stays disabled, enum/range sanitization, partial writes, reset, clean reread, local image removal, safe failure on quota error and no image payload in page cache or broadcasts. |
| Playback | Play A while browsing B. Change to C automatically and by skipping. Test pause after idle, native control changes, 2:13:40 duration, seeking while paused, disabled next, unknown duration, bar replacement and no accessible media element. Verify one action per click or Space. |
| Visuals | Check the 12 background/motion combinations, bright and black covers, failed art, late sampling, shared art, permission declined or revoked, rapid skips, custom palette changes and live reduced motion. |
| Lifecycle | Top frame plus iframe, double injection, back/forward, settings disabled mid-session, denied fullscreen, browser Escape, close while entering fullscreen, lost launcher, focus return and preserved scroll. Open and close 20 times with no duplicate nodes or accumulating work. |
| Accessibility and performance | Keyboard-only flow through editor and sliders, 200% zoom, 800 × 600, 1440 × 900 and ultrawide. Inspect a performance trace for each moving effect. Check hidden, paused and closed states. No player frame loop or artwork fetching while closed. Distinguish existing hero activity. |
| Regression and packaging | Existing hero cover matching, queue enlargement, themes, font, rounding, popup layout and global off still work. Run the complete test command, browser tests, `git diff --check` and `./scripts/pack.sh`. Inspect the zip for all newly referenced runtime files and absence of fixtures. Preserve any preexisting build artifact by packaging in a temporary copy if needed. |

Capture representative screenshots using synthetic or authorized artwork for Cover glow + Drift, My image + Contours, the open visual editor and the narrow layout. Inspect them and correct clipping, weak contrast, awkward alignment or unnecessary UI. Do not commit private screenshots.

Update `README.md`, `SELECTORS.md`, `PRIVACY.md` and relevant `store/LISTING.md` copy to match shipped behavior, optional artwork access and local image handling. Propose release notes for the next version separately. Do not claim measured frame rates, audio reactivity or verified browser support without evidence.

Return a concise change summary, files touched, exact test commands and results, how to load and use the feature, local screenshot and zip paths, plus any remaining limitations. Separate real SoundCloud observations from fixture results. Identify any unverified native command, browser or permission path as a release check. Do not declare end-to-end success based only on a simulated player.

## Engineering references

- [Fullscreen API requirements and exceptions](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen)
- [Chrome extension storage limits](https://developer.chrome.com/docs/extensions/reference/api/storage)
- [Storage origins for content scripts and extension pages](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)

