# SoundCloud CSS selector map

Parsed from `https://soundcloud.com/` and its production assets on
2026-09-23. SoundCloud is client-rendered, so markup returned without running
JavaScript contains only the shell. The semantic class names below also occur
in the current JavaScript bundles.

Normalized browser-rendered trees for representative routes are stored in
`snapshots/dom/`; see `snapshots/README.md` for coverage and capture status.

## Best override surface

SoundCloud already maps most colors to CSS custom properties. Overriding these
on both `body.theme-light` and `body.theme-dark` is more resilient than
redeclaring every component rule.

| Area         | Current variables/selectors                                                               |
| ------------ | ----------------------------------------------------------------------------------------- |
| Surfaces     | `--surface-color`, `--background-surface-color`, `--highlight-color`                      |
| Text         | `--primary-color`, `--secondary-color`, `--font-primary-color`, `--font-secondary-color`  |
| Brand/accent | `--special-color`, `--font-special-color`                                                 |
| Links        | `--link-color`, `--link-standard-color`, `--link-primary-color`, `--link-secondary-color` |
| Buttons      | `--button-primary-*`, `--button-secondary-*`, `--button-tertiary-*`, `--button-special-*` |
| Inputs       | `--input-default-*`, `--input-placeholder-*`, `--input-focused-*`                         |
| Overlays     | `--overlay-color`, `--overlay-default-color`, `--imageBorder-color`                       |
| Typography   | `--font-main`, `--typography-*`                                                           |
| Spacing      | `--spacing-0_25x` through `--spacing-8x`                                                  |
| Radius       | `--borderRadiuses-4`, `--borderRadiuses-8`, `--borderRadiuses-10`, etc.                   |

## Stable semantic classes

| Component    | Useful selectors                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| App shell    | `#app`, `.l-container`, `.l-content`                                                                           |
| Header       | `.header`, `.header__inner`, `.header__link`, `.headerSearch__input`, `.header__userNavButton`                 |
| Track cards  | `.soundBadge__content`, `.soundBadge__artwork`, `.soundList__item`, `.soundTitle__title`                       |
| Tiles        | `.playableTile__artwork`, `.playableTile__image`, `.playableTile__descriptionContainer`                        |
| Track page   | `.sound__content`, `.sound__waveform`, `.sound__footer`, `.listenContent__inner`                               |
| Lists        | `.trackList__item`, `.searchList__item`, `.userSuggestionList__item`                                           |
| Waveform     | `.fullHero__waveform` / `.sound__waveform`: canvas tint via `--scx-waveform-filter` on `.sceneLayer:not(.waveformCommentsNode)` when `scx-hero-waveform-*` |
| Progress bar | `.playbackTimeline__progressBar`, `.playbackTimeline__progressHandle` — always `--scx-accent` when Enabled |
| Player       | `.playControls__wrapper`, `.playControls__inner`, `.playControls__play`, `.playControls__timeline`             |
| Timeline     | `.playbackTimeline__progressBackground`, `.playbackTimeline__progressBar`, `.playbackTimeline__progressHandle` |
| Volume       | `.volume__sliderBackground`, `.volume__sliderProgress`, `.volume__sliderHandle`                                |
| Queue        | `.queue__panel`, `.queue__itemWrapper`, `.queueItemView__artworkImage`, `.queueItemView__title`                |
| Buttons      | `.sc-button`, `.sc-button-primary`, `.sc-button-secondary`, `.sc-button-tertiary`, `.sc-button-cta`            |
| Artwork      | `.sc-artwork`, `.sc-artwork-*`                                                                                 |
| Text helpers | `.sc-text-primary`, `.sc-text-secondary`, `.sc-text-special`, `.sc-text-link`                                  |

## Bottom player bar (standalone player adapter)

Inspected live on 2026-12-18 in a clean, logged-out Chromium session on a
public track page, and mirrored by `scripts/fixtures/player-sim.js`. All of
these selectors live in `content/player/adapter.js` only (Next up: `queue.js`).

| Purpose | Selector / signal | Status |
| ------- | ----------------- | ------ |
| Bar root (same node across SPA navigation) | `.playControls__elements` | Confirmed |
| Play state | `.playControls__play.playing`; `.playbackSoundBadge.paused` | Confirmed |
| No track | empty `.playbackSoundBadge`; `.disabled` + `tabindex="-1"` on play/next; `.playbackTimeline` lacks `has-sound` | Confirmed |
| Prev / next | `.playControls__prev`, `.playControls__next` (untrusted `click()` works) | Confirmed |
| Shuffle | `.playControls__shuffle button` (`.m-shuffling`); an inner `svg` also has class `shuffleControl` | Confirmed |
| Repeat | `.playControls__repeat button` with `m-none` / `m-one` / `m-all` | Confirmed |
| Clock | `.playbackTimeline__progressWrapper[role=progressbar]` `aria-valuenow` / `aria-valuemax`, integer seconds, ~1 Hz | Confirmed |
| Clock text fallback | `.playbackTimeline__timePassed`, `.playbackTimeline__duration` (`[aria-hidden]` child) | Confirmed |
| Seek | `mousedown` on the progress wrapper, `mousemove` + `mouseup` on `document` | Confirmed (also while paused) |
| Volume read | `.volume[data-level]`, `.volume.muted`, `.volume__sliderWrapper[aria-valuenow]` (0–1) | Confirmed |
| Volume write | drag on `.volume__sliderBackground`: it keeps layout while the wrapper is collapsed (height 0). ±0.03 of target observed | Confirmed |
| Mute | `.volume__button` | Inferred (fixture only) |
| Title / track URL | `.playbackSoundBadge__titleLink[href][title]` | Confirmed |
| Artist / URL | `.playbackSoundBadge__lightLink[href][title]` | Confirmed |
| Artwork | `.playbackSoundBadge__avatar .image__full` inline `background-image` (`…-t50x50`), upgraded to `t500x500` / `t1080x1080` | Confirmed |
| Like | `.playbackSoundBadge__like`, liked = `.sc-button-selected` | Inferred (needs login; not verified) |
| Native dialogs | visible `.modal` other than `.uploadTarget` (sign-in: `.modal.auth-modal`) | Confirmed (sign-in) |

There is no `<audio>`/`<video>` element in the document; `navigator.mediaSession`
metadata is readable and is used only as an artwork fallback. Playback uses a
detached `<audio>` (MSE blob) routed through `createMediaElementSource` → gain
nodes → destination, with a new source per track (confirmed 2026-12-18);
`content/player/audio-tap.js` relies on that call. Not verified:
ads, geo-blocked or errored tracks, playlist context, automatic end-of-track
advance, logged-in states.

### Next up (player queue, `content/player/queue.js`)

Inspected live on 2026-12-18, logged out.

| Purpose | Selector / signal | Status |
| ------- | ----------------- | ------ |
| Open / close | `.playbackSoundBadge__showQueue` (an `<a>`); open = `.queue.m-visible` | Confirmed |
| Rows | `.queue__itemWrapper` > `.queueItemView`, 56px apart by inline `translate(…, Ypx)`; DOM order is **not** list order | Confirmed |
| List length | inline height of `.queue__itemsHeight`: 56px per row, plus 80px when the `.queue__fallback` autoplay block is shown | Confirmed |
| Row state | `.m-active` (playing), `.m-dimmed` (history), `.m-upcoming` | Confirmed |
| Play / remove / clear | `.queueItemView__playButton`, `.queueItemView__remove`, `.queue__clear` | Confirmed |
| Reorder | `dragstart` / `dragend` on `.queueItemView[draggable="true"]` (the playing row is `false`), `dragover` / `drop` on `.queue__scrollable` | See below |
| Row menu | `.queueItemView__more[aria-owns]` → a `.dropdownMenu` with that id in `<body>`, which takes focus | Confirmed |
| Menu actions | `.addToNextUp`, `.sc-button-startstation` (navigates), `.sc-button-share` (modal) | Confirmed |
| Like / repost / add to playlist | `.queueItemView__like`, `.sc-button-repost[aria-owns]`, `.sc-button-addtoset` | Present; effect inferred (needs login) |

Rows are neither created nor updated while the panel is closed, and only rows in
or near the scroll window have a current position. The player therefore opens
the native panel underneath itself and mirrors its window. Earlier tracks load
above the first row by shifting `.queue__itemsContainer` (`translateY`), which
leaves rows with negative offsets: a row's place is container plus row offset.
Near either end SoundCloud loads more and moves its own list, so the player
follows those moves and never forces an offset back (that loads without end).

Reordering replays SoundCloud's own drag in one go. `dragstart` takes the row
out of the queue, `dragover` picks the index from the pointer height plus the
scroll offset, and `dragend` puts the row back, so it must always follow. Within
140px of its edges the native list scrolls by itself during a drag; the player
aims for the middle. The list redraws about 250 ms later; until then the player
shows the new order itself, and takes it back if SoundCloud's list disagrees.

## Maintenance notes

- Prefer design tokens first, semantic classes second, and structural selectors
  such as `div > div:nth-child(...)` only as a last resort.
- Avoid asset hashes (`app-b80189d4c410fafce6d8.css`); SoundCloud changes them
  on each deployment.
- Chrome content styles are author-origin CSS. `!important` is used on theme
  tokens where SoundCloud may inject later rules with equal specificity.
- Color presets ship in `themes.css` as `html.scx-theme-*` overrides of the
  tokens above — not as selector rewrites in `styles.css` (layout only).
- Re-check selectors after a SoundCloud redesign. The date above identifies
  the snapshot this map was based on.
