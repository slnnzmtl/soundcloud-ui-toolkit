/**
 * Standalone player — component-scoped CSS for the closed shadow root.
 * Kept as a string so it needs no web-accessible resource and never touches
 * SoundCloud's styles. Toolkit tokens (--scx-*) and the Toolkit font inherit
 * through the host; every token has an explicit fallback.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  NS.PLAYER_CSS = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  display: block;
  font-family: inherit;
  color-scheme: dark;
  contain: layout paint style;
  /* Colours come in two steps, so that a theme change eases as one. --to-* is
     what the theme asks for and jumps; --scx-now-* follows it (registered as
     colours in styles.css, which is what lets them move) and is what is drawn.
     A --scx-now-* must only read --to-*: a chain of easings would lag. */
  --to-bg: var(--scx-background, #111111);
  --to-surface: var(--scx-surface, #181818);
  --to-text: var(--scx-text, #f2f2f2);
  --to-accent: var(--scx-accent, #ff5500);
  --scx-now-ink: #f5f5f7;
  --scx-now-muted: rgb(245 245 247 / 72%);
  --scx-now-faint: rgb(245 245 247 / 22%);
  --scx-now-paper: #0a0a0c;
  --scx-now-focus: #ffffff;
  --scx-now-scrim: #000000;
  --scx-now-bg: var(--to-bg);
  --scx-now-surface: var(--to-surface);
  --scx-now-text: var(--to-text);
  --scx-now-accent: var(--to-accent);
  --ink: var(--scx-now-ink);
  --ink-muted: var(--scx-now-muted);
  --ink-faint: var(--scx-now-faint);
  --paper: var(--scx-now-paper);
  --focus: var(--scx-now-focus);
  --scrim: var(--scx-now-scrim);
  --accent: var(--scx-now-accent);
  --p-bg: var(--scx-now-bg);
  --p-surface: var(--scx-now-surface);
  --p-text: var(--scx-now-text);
  --p-accent: var(--scx-now-accent);
  --tint: 0s;
  transition-property: --scx-now-ink, --scx-now-muted, --scx-now-faint, --scx-now-paper, --scx-now-focus,
    --scx-now-scrim, --scx-now-bg, --scx-now-surface, --scx-now-text, --scx-now-accent;
  transition-duration: var(--tint);
  transition-timing-function: ease;
  --radius: var(--scx-radius-large, 14px);
  --radius-sm: var(--scx-radius-small, 6px);
  --art: 220px;
  --enter: cubic-bezier(.22, 1, .36, 1);
}
:host([data-native="dark"]) {
  --to-bg: #111111;
  --to-surface: #1c1c1c;
  --to-text: #f2f2f2;
}
:host([data-native="light"]) {
  --to-bg: #f2f2f2;
  --to-surface: #ffffff;
  --to-text: #121212;
}
:host([data-eased]) { --tint: .4s; }
:host([data-ink="theme"]) {
  --scx-now-ink: var(--to-text);
  --scx-now-muted: color-mix(in srgb, var(--to-text) 72%, transparent);
  --scx-now-faint: color-mix(in srgb, var(--to-text) 22%, transparent);
  --scx-now-paper: var(--to-bg);
  --scx-now-focus: var(--to-text);
  --scx-now-scrim: var(--to-bg);
  color-scheme: light dark;
}

*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }

.player {
  position: absolute;
  inset: 0;
  overflow: hidden;
  color: var(--ink);
  background: #060608;
  font: 400 15px/1.4 inherit;
  font-family: inherit;
  outline: none;
  -webkit-font-smoothing: antialiased;
  user-select: none;
}
/* Entrance: the player fades in over the page while its content settles. The
   shift stays inside the stage and queue padding, so no scrollbar appears. */
@keyframes fade-in { from { opacity: 0; } }
@keyframes rise-in { from { transform: translateY(var(--rise)); } }
.player { animation: fade-in .32s ease-out; }
/* Opened by a click: the browser is still hiding its bars and resizing the
   page. Until that is over, show plain black and hold the entrance at its
   first frame, so nothing is seen jumping. */
:host([data-fs-wait]) { background: #000; }
:host([data-fs-wait]) .player, :host([data-fs-wait]) .player * { animation-play-state: paused !important; }
.art-wrap, .meta > * { --rise: 24px; animation: rise-in .7s var(--enter) backwards; }
.meta > :nth-child(1) { animation-delay: .06s; }
.meta > :nth-child(2) { animation-delay: .11s; }
.meta > :nth-child(3) { animation-delay: .16s; }
.meta > :nth-child(4) { animation-delay: .22s; }
.queue { --rise: 12px; animation: fade-in .3s ease-out, rise-in .42s var(--enter); }

/* Mouse at rest: hide the cursor everywhere, also over buttons and links. */
.player.still, .player.still * { cursor: none !important; }

/* Layers: background → contrast → motion → foreground */
.bg, .bg > * { position: absolute; inset: 0; pointer-events: none; }
.bg { overflow: hidden; container-type: size; }
/* The ground reads --to-bg and eases by itself; the glow over it fades in and out. */
.base { background-color: #070709; transition: background-color var(--tint) ease; }
.base::after {
  content: "";
  position: absolute;
  inset: 0;
  background: radial-gradient(120% 90% at 18% 10%, color-mix(in srgb, var(--p-surface) 85%, transparent), transparent 62%);
  opacity: 0;
  transition: opacity var(--tint) ease;
}
.player[data-themed] .base { background-color: var(--to-bg); }
.player[data-themed] .base::after { opacity: 1; }
.player[data-bg="clear"]:not([data-themed]) .base { background-color: #000; }
.surface { opacity: 0; transition: opacity .75s ease; }
.surface canvas {
  position: absolute;
  inset: -4%;
  width: 108%;
  height: 108%;
}
.surface.on { opacity: 1; }
.light { opacity: 0; transition: opacity .75s ease; }
.light.on { opacity: 1; }
/* While the colours ease (view.js: tint), whatever has a colour easing of its
   own lets go of it: easing towards a moving colour would trail behind. */
.player.tinting :is(.light, .surface) { transition-duration: var(--tint); }
.player.tinting .btn { transition-property: opacity, transform, scale; }
.player.tinting .lyrics-line { transition-property: height, font-size; }
.player.tinting .lyrics-word { transition: none; }
.light {
  --c: 255 85 0;
  --c2: 90 30 0;
  --c3: 220 60 90;
  --edge: 255 236 220;
  --ground: 0 0 0;
  background:
    radial-gradient(30vmax 24vmax at 68% 14%, rgb(var(--c3) / 30%), transparent 72%),
    radial-gradient(46vmax 40vmax at 34% 30%, rgb(var(--c) / 78%), rgb(var(--c) / 30%) 42%, rgb(var(--c) / 8%) 68%, transparent 82%),
    radial-gradient(54vmax 44vmax at 76% 84%, rgb(var(--c2) / 70%), rgb(var(--c2) / 18%) 55%, transparent 78%);
}
/* Horizon: a dark curve, like a planet seen from space, with one thin bright rim
   and a soft bloom above its top; a faint tint high up, the sides fading to the
   ground: black, or the theme's background. The circle is 150% of the width
   wide, so the curve stays gentle on any window. Tuned under the default 45% dimming. */
.light.horizon {
  --rim: color-mix(in srgb, rgb(var(--edge)) 55%, rgb(var(--c)));
  --top: calc(74cqh + 150cqw);
  background:
    linear-gradient(90deg, rgb(var(--ground) / 90%), transparent 32%, transparent 68%, rgb(var(--ground) / 90%)),
    radial-gradient(30cqw 9cqh at 50% 74cqh, color-mix(in srgb, var(--rim) 62%, transparent), transparent),
    radial-gradient(circle 150cqw at 50% var(--top),
      rgb(var(--ground)) 96.5%, color-mix(in srgb, rgb(var(--c)) 30%, rgb(var(--ground))) 99.6%, var(--rim) 99.93%, var(--rim) 100%,
      rgb(var(--c) / 78%) 100.1%, rgb(var(--c) / 34%) 101.4%, rgb(var(--c2) / 15%) 104.5%, transparent 110%),
    radial-gradient(80cqw 44cqh at 50% -12cqh, rgb(var(--c2) / 22%), transparent),
    rgb(var(--ground));
}
/* On a pale theme: a tinted wash with a fine ink edge, and no bloom. */
.light.horizon.pale {
  background:
    linear-gradient(90deg, rgb(var(--ground) / 90%), transparent 32%, transparent 68%, rgb(var(--ground) / 90%)),
    radial-gradient(circle 150cqw at 50% var(--top),
      color-mix(in srgb, rgb(var(--c)) 12%, rgb(var(--ground))) 96.5%, color-mix(in srgb, rgb(var(--c)) 40%, rgb(var(--ground))) 99.7%,
      rgb(var(--c)) 99.93%, rgb(var(--c)) 100%, rgb(var(--c) / 34%) 100.1%, rgb(var(--c) / 12%) 102.5%, transparent 108%),
    rgb(var(--ground));
}
.motion-layer { opacity: var(--intensity, .6); }
/* Quieter edges hold the picture together; Spectrum also gets a darker floor. */
.vignette { background: radial-gradient(120% 95% at 50% 46%, transparent 45%, var(--scrim, #000)); opacity: .5; }
.ground { background: linear-gradient(transparent 46%, var(--scrim, #000) 84%); opacity: 0; transition: opacity .75s ease; }
.player[data-motion="spectrum"] .ground { opacity: .62; }
.motion-stage, .winamp { position: absolute; inset: 0; width: 100%; height: 100%; }
/* Quieter behind the artwork, title and waveform so they stay readable. */
.winamp {
  --quiet: linear-gradient(90deg, #000 calc(50% - 600px * var(--scale, 1)), rgb(0 0 0 / var(--behind, 30%)) calc(50% - 400px * var(--scale, 1)), rgb(0 0 0 / var(--behind, 30%)) calc(50% + 400px * var(--scale, 1)), #000 calc(50% + 600px * var(--scale, 1)));
  -webkit-mask-image: var(--quiet);
  mask-image: var(--quiet);
}
/* Contours fade towards the middle anyway: quieter all round the player, not in a column. */
.winamp.contours { --quiet: radial-gradient(62% 60% at 50% 50%, rgb(0 0 0 / 40%) 45%, #000); }
/* The bars stay below the player. */
.winamp.spectrum { --behind: 85%; }
@media (max-width: 720px), (max-height: 640px) {
  .winamp { -webkit-mask-image: none; mask-image: none; opacity: .4; }
}
.pool {
  position: absolute;
  width: var(--size);
  height: var(--size);
  left: calc(50% - var(--size) / 2);
  top: calc(50% - var(--size) / 2);
  border-radius: 50%;
  background: radial-gradient(closest-side, rgb(var(--c, 255 255 255)), rgb(var(--c, 255 255 255) / 30%) 55%, transparent);
  will-change: transform, opacity;
}
.scrim { background: var(--scrim, #000); opacity: var(--dim, .45); transition: opacity .3s ease; }
.legible { background: var(--scrim, #000); opacity: var(--legible, 0); transition: opacity .6s ease; }

/* Foreground */
.fg {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.top {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 14px 18px;
  min-height: 64px;
}
.top-group { display: flex; gap: 6px; }
/* Only the buttons fade when idle (a clock in the bar stays). The bar keeps the
   transition it had as .chrome, so nothing else on it eases, even with reduced motion. */
.top { position: relative; transition: opacity .45s ease; }

/* Clock: in the top bar, above the title, or large while the controls are faded.
   --clock-scale is the Clock size setting. */
.clock {
  display: inline-flex;
  align-items: baseline;
  gap: .3em;
  border-radius: var(--radius-sm);
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* What the clock leaves behind for a moment as it moves (view.js: leaveClock). */
.clock-copy {
  position: absolute;
  display: inline-flex;
  align-items: baseline;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
.clock:hover { background: rgb(255 255 255 / 8%); }
:host([data-ink="theme"]) .clock:hover { background: color-mix(in srgb, var(--p-text) 8%, transparent); }
.clock-marker { font-size: .55em; font-weight: 600; letter-spacing: .06em; color: var(--ink-muted); }
.top > .clock {
  position: absolute;
  left: 50%;
  top: 50%;
  translate: -50% -50%;
  min-height: 38px;
  padding: 0 10px;
  font-size: calc(17px * var(--clock-scale, 1));
  font-weight: 600;
  line-height: 38px;
}
.clock.in-title {
  margin: 0 0 6px -6px;
  padding: 0 6px;
  font-size: calc(48px * var(--clock-scale, 1));
  font-weight: 300;
  letter-spacing: -.02em;
  line-height: 1.1;
}
.clock.in-title { gap: .16em; }
/* With the clock above the title, the faded controls row leaves the column
   top-heavy beside the cover: move it down by half that row (38px + 10px). */
@media (min-width: 721px) and (min-height: 641px) {
  .meta { transition: translate .45s ease; }
  .player.idle:not(.queue-on, .lyrics-on) .meta:has(> .clock.in-title:not([hidden])) { translate: 0 24px; }
}
.clock.in-title .clock-marker { font-size: .34em; }
.clock-big {
  position: absolute;
  inset: 0;
  display: none;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  padding: 24px;
  pointer-events: none;
  opacity: 0;
  transition: opacity .6s ease;
}
.clock-face {
  display: flex;
  align-items: baseline;
  gap: .3em;
  font-size: calc(clamp(64px, 13vw, 168px) * var(--clock-scale, 1));
  font-weight: 200;
  letter-spacing: -.03em;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.clock-face .clock-marker { font-size: .2em; letter-spacing: .08em; }
.clock-track { display: flex; align-items: center; gap: 14px; max-width: min(560px, 100%); min-width: 0; }
.clock-art {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  overflow: hidden;
  border-radius: var(--radius-sm);
  color: var(--ink-faint);
  background: rgb(255 255 255 / 8%);
  box-shadow: 0 8px 24px rgb(0 0 0 / 45%), inset 0 0 0 1px rgb(255 255 255 / 12%);
}
.clock-art svg { width: 40%; height: 40%; }
.clock-art img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.clock-caption { display: grid; gap: 3px; min-width: 0; font-size: 14px; line-height: 1.3; }
.clock-caption > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.clock-track-title { font-weight: 600; color: var(--ink); }
.clock-track-artist { color: var(--ink-muted); }
/* "Idle": the large clock takes over from the stage while the controls are
   faded, but never over an open queue or lyrics. Small in the top bar otherwise. */
/* .clock-preview: shown for a moment when Idle is chosen in the panel. */
.player.clock-idle:not(.queue-on, .lyrics-on) .clock-big { display: flex; }
.player.clock-idle:is(.idle, .clock-preview):not(.queue-on, .lyrics-on) .clock-big { opacity: 1; }
.player.clock-idle:is(.idle, .clock-preview):not(.queue-on, .lyrics-on) .stage,
.player.clock-idle:is(.idle, .clock-preview):not(.queue-on, .lyrics-on) .top > .clock { opacity: 0; }
.player.clock-idle .stage, .player.clock-idle .top > .clock { transition: opacity .6s ease; }
/* Artwork left, details right; the details wrap below on narrow windows. */
.stage {
  flex: 1 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  align-content: center;
  justify-content: center;
  gap: 28px 48px;
  padding: 0 24px 56px;
}
.art-wrap {
  position: relative;
  width: var(--art);
  height: var(--art);
  flex: none;
}
/* Leans a little towards the mouse; paused, it settles back and loses some colour. */
.art {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: var(--radius);
  background: rgb(255 255 255 / 6%);
  box-shadow: 0 28px 80px rgb(0 0 0 / 55%), 0 4px 18px rgb(0 0 0 / 35%);
  transform: perspective(900px) rotateX(var(--tilt-x, 0deg)) rotateY(var(--tilt-y, 0deg)) scale(var(--settle, 1));
  transition: transform .5s var(--enter);
}
.player.paused .art { --settle: .94; }
.art-img { filter: saturate(var(--vivid, 1)); }
.player.paused .art-img { --vivid: .7; }
.art::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 12%); pointer-events: none; }
.art-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity .25s ease, filter .6s ease;
  -webkit-user-drag: none;
}
.art-img.on { opacity: 1; }
.art-fallback {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--ink-faint);
  background: linear-gradient(145deg, rgb(255 255 255 / 9%), rgb(255 255 255 / 3%));
}
.art-fallback svg { width: 28%; height: 28%; }

/* Controls over the artwork: hidden until hover or keyboard focus. */
.cover {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  opacity: 0;
  background: color-mix(in srgb, var(--paper) 74%, transparent);
}
.art .cover { transition: opacity .35s ease; }
.art-wrap:hover .cover, .cover:has(:focus-visible) { opacity: 1; transition-duration: .25s; }
@media (hover: none) { .cover { opacity: 1; } }
/* The buttons grow in together. Leaving, they only fade: their size goes back once out of sight. */
/* A layer of its own, always: made only for the animation, it is dropped at the end, and Chrome
   redraws the icon on another part of the pixel grid, which shows as a jump. */
.cover .btn { will-change: transform; scale: .8; transition: background-color .15s ease, opacity .15s ease, transform .15s ease, scale 0s .35s; }
.art-wrap:hover .cover .btn, .cover:has(:focus-visible) .btn { scale: 1; transition: background-color .15s ease, opacity .15s ease, transform .15s ease, scale .45s var(--enter); }
@media (hover: none) { .cover .btn { scale: 1; } }
/* A ring leaves the heart as a track is liked (view.js). */
.btn.like::after { content: ""; position: absolute; inset: 4px; border: 2px solid currentColor; border-radius: 50%; opacity: 0; pointer-events: none; }
.transport, .modes { display: flex; align-items: center; justify-content: center; }
.transport { gap: 8px; }
/* 20px puts the three icons under previous, play and next. */
.modes { position: absolute; left: 0; right: 0; bottom: 8px; gap: 20px; }

/* Positioned so the artwork shadow (a positioned sibling) paints beneath the text. */
.meta { position: relative; flex: 1 1 360px; min-width: 0; max-width: 580px; }
/* The title always takes exactly two lines and the artist one, whatever the
   text or script, so the player never moves between tracks. Short titles sit
   on the baseline; longer ones are cut, with the full text in the tooltip. */
.title-row {
  display: flex;
  align-items: flex-end;
  font-size: 17px;
  height: calc(2 * 1.3em);
  overflow: hidden;
}
.title {
  margin: 0;
  flex: 1;
  min-width: 0;
  font-size: 1em;
  line-height: 1.3;
  font-weight: 600;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  max-height: calc(2 * 1.3em);
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.title a, .artist {
  color: inherit;
  text-decoration: none;
  border-radius: 3px;
}
.title a:hover, .artist:hover { text-decoration: underline; text-underline-offset: 3px; }
.artist {
  display: block;
  width: fit-content;
  max-width: 100%;
  height: 1.4em;
  margin-top: 4px;
  color: var(--ink-muted);
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.seek { margin-top: 20px; }
.rail {
  position: relative;
  height: 56px;
  cursor: pointer;
  touch-action: none;
  border-radius: 4px;
}
.wave-defs { position: absolute; width: 0; height: 0; }
.wave { position: absolute; inset: 0; clip-path: url(#scx-wave); }
.wave::before, .fill, .peek, .head { content: ""; position: absolute; inset: 0; }
.wave::before { background: var(--ink-faint); }
.wave.tall { inset: -10% 0; pointer-events: none; }
.wave.tall::before { display: none; }
.fill {
  background: var(--ink);
  transform-origin: 0 50%;
  transform: scaleX(var(--p, 0));
  will-change: transform;
}
/* The bars up to the pointer. */
.peek { background: var(--ink); opacity: 0; transform-origin: 0 50%; transform: scaleX(var(--at, 0)); transition: opacity .18s ease; }
.rail.peeking .peek { opacity: .4; }
/* The bar at the playhead takes the cover's colour. */
.head { transform: translateX(calc(var(--p, 0) * 100%)); will-change: transform; }
.head::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 1.14%; background: color-mix(in srgb, rgb(var(--halo, 255 85 0)) 72%, #fff); }
.player[data-themed] .head::before { background: var(--p-accent); }
.player.ticking :is(.fill, .head) { transition: transform 1s linear; }
.rail[aria-disabled="true"] { cursor: default; }
.rail-tip {
  position: absolute;
  bottom: calc(100% + 4px);
  left: clamp(22px, calc(var(--at, 0) * 100%), calc(100% - 22px));
  translate: -50% 0;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgb(0 0 0 / 72%);
  color: #fff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
  pointer-events: none;
  white-space: nowrap;
}
.times {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
  font-size: 11px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  letter-spacing: .02em;
}

.controls { display: flex; align-items: center; min-height: 38px; margin: 10px 0 0 -10px; }
.volume { display: flex; align-items: center; gap: 4px; }

button, .btn {
  appearance: none;
  border: 0;
  margin: 0;
  padding: 0;
  font: inherit;
  color: inherit;
  background: transparent;
  cursor: pointer;
}
.btn {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: var(--ink);
  transition: background-color .15s ease, opacity .15s ease, transform .15s ease;
}
.btn svg { width: 22px; height: 22px; }
.btn.sm { width: 38px; height: 38px; }
.btn.sm svg { width: 19px; height: 19px; }
.btn.sleep { display: inline-flex; align-items: center; justify-content: center; gap: 7px; width: auto; min-width: 38px; padding: 0 9px; border-radius: 19px; }
.btn.mini-toggle { color: var(--ink); }
.btn.mini-toggle[aria-pressed="true"] svg { color: var(--accent); }
.btn.sleep.on svg { color: var(--accent); }
.sleep-left { font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.btn:hover:not(:disabled) { background: rgb(255 255 255 / 10%); }
:host([data-ink="theme"]) .btn:hover:not(:disabled) { background: color-mix(in srgb, var(--p-text) 10%, transparent); }
.btn:active:not(:disabled) { transform: scale(.94); }
.btn:disabled { opacity: .32; cursor: default; }
.btn[aria-pressed="true"] { color: var(--ink); }
.btn[aria-pressed="false"] { color: var(--ink-muted); }
.btn .dot {
  position: absolute;
  bottom: 5px;
  left: 50%;
  width: 4px;
  height: 4px;
  margin-left: -2px;
  border-radius: 50%;
  background: currentColor;
}
.btn .badge {
  position: absolute;
  top: 7px;
  right: 6px;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
}
.btn.play {
  width: 56px;
  height: 56px;
  background: var(--ink);
  color: var(--paper);
  box-shadow: 0 6px 24px rgb(0 0 0 / 35%);
}
.btn.play svg { width: 26px; height: 26px; }
.btn.play:hover:not(:disabled) { background: var(--ink); transform: scale(1.04); }
/* A press shows at once, also over the hover above; letting go eases back. */
.btn.play:active:not(:disabled) { transform: scale(.92); }
.btn:active:not(:disabled), .art-wrap:hover .cover .btn:active:not(:disabled) { transition-duration: .06s; }
.btn.like[aria-pressed="true"] { color: var(--accent); }
.btn.lyrics-toggle { margin-left: auto; }
.btn.queue-toggle { margin-left: 8px; }
.btn.lyrics-toggle, .btn.queue-toggle { box-shadow: inset 0 0 0 1px var(--ink-faint); }
.btn.lyrics-toggle[aria-expanded="true"],
.btn.lyrics-toggle[aria-expanded="true"]:hover,
.btn.queue-toggle[aria-expanded="true"],
.btn.queue-toggle[aria-expanded="true"]:hover { background: var(--ink); color: var(--paper); box-shadow: none; }

/* Player size: the stage and the panel below it grow and shrink as one.
   --scale is set by view.js from the Player size setting and the window. */
.stage, .queue-zone, .lyrics-zone { zoom: var(--scale, 1); }
/* Only while the setting changes: opening and window resizes are immediate. */
.player.sizing .stage, .player.sizing .queue-zone, .player.sizing .lyrics-zone { transition: zoom .38s var(--enter); }
.player.sizing .top { transition: margin-bottom .38s var(--enter); }

/* Queue and lyrics: the player moves up and the panel follows below it, centred
   together. Both panels take the same box, so the player stays where it is when
   one replaces the other and when their contents arrive or run out.
   --block is the height of it all (artwork 220, gap 28, panel 460); 64px is the
   top bar. The space sits on the top bar, outside the scaled stage. */
.player:is(.queue-on, .lyrics-on) .fg { display: grid; grid-template: auto auto minmax(280px, 1fr) / minmax(0, 1fr); }
.player:is(.queue-on, .lyrics-on) .top { --block: 708px; align-self: start; margin-bottom: max(8px, calc((100vh - var(--block) * var(--scale, 1)) / 2 - 64px)); }
.player:is(.queue-on, .lyrics-on) .stage { flex: 0 0 auto; padding: 0 24px; }
/* The details wrap below the artwork here. */
.player.stacked:is(.queue-on, .lyrics-on) .top { --block: 940px; }
.queue-zone, .lyrics-zone {
  box-sizing: border-box;
  min-height: 0;
  width: 100%;
  max-width: 896px;
  margin: 0 auto;
  padding: 28px 24px 24px;
  overflow: clip; /* the panel glides in from below without adding scroll area */
}
/* The queue is not taller than SoundCloud's own list, which only draws its visible rows. */
.queue, .lyrics { display: flex; flex-direction: column; height: min(100%, 460px); }
/* Closing: held at its old place (set inline) while it fades. Fixed, so it
   neither takes space nor extends the scroll area. */
.queue-zone.leaving, .lyrics-zone.leaving { position: fixed; max-width: none; margin: 0; overflow: visible; }

/* Lyrics: a short scrolling list halfway between the player and the source at
   the bottom of the box it shares with the queue. --gap is the zone's top
   padding: half of it lifts the list to the middle of the whole space.
   The list shows five lines: four rows and the taller current one. */
.lyrics { --gap: 28px; display: grid; grid-template: 1fr auto / minmax(0, 1fr); --rise: 12px; animation: fade-in .3s ease-out, rise-in .42s var(--enter); text-align: center; }
.lyrics-lines, .lyrics-message, .lyrics-retry { grid-area: 1 / 1; align-self: center; position: relative; top: calc(var(--gap) / -2); }
.lyrics-lines {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  height: 202px;
  margin: 0;
  padding: 0;
  overflow: hidden auto;
  overscroll-behavior: contain;
  /* lyrics-view.js places the scroll. The browser's own correction, as the last
     current line shrinks above, would leave a glide short of its line. */
  overflow-anchor: none;
  scrollbar-width: none;
  list-style: none;
  --end: 0px;
  -webkit-mask-image: linear-gradient(transparent, #000 6px, #000 calc(100% - var(--end) - 6px), transparent calc(100% - var(--end)));
  mask-image: linear-gradient(transparent, #000 6px, #000 calc(100% - var(--end) - 6px), transparent calc(100% - var(--end)));
}
/* Room for the last line to reach its place, second from the top. */
.lyrics-lines::after { content: ""; flex: 0 0 106px; }
/* Without a taller current line a sixth one would show, cut in half. */
.lyrics-lines:not(:has(.current)) { --end: 23px; }
/* The upcoming lines get darker one by one. The fade belongs to the place, not
   the line, so each brightens as it glides up. 112px is the middle of the first
   upcoming line. Unsynced text has no current line and stays even. */
.lyrics[data-status="synced"] .lyrics-lines {
  --fade: linear-gradient(transparent, #000 6px, #000 112px, rgb(0 0 0 / 32%) calc(100% - var(--end) - 12px), transparent calc(100% - var(--end)));
  -webkit-mask-image: var(--fade);
  mask-image: var(--fade);
}
.lyrics-lines li { flex: 0 0 auto; max-width: 100%; }
/* Row heights are fixed: lyrics-view.js counts rows to place the scroll. */
.lyrics-line {
  display: flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  height: 34px;
  padding: 0 16px;
  border-radius: var(--radius-sm);
  font-size: 18px;
  font-weight: 500;
  line-height: 1.25;
  color: var(--ink-muted);
  transition: color .3s ease, height .3s var(--enter), font-size .3s var(--enter);
}
.lyrics-text { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.lyrics-line:disabled { cursor: default; }
.lyrics-line:hover:not(:disabled) { color: var(--ink); }
.sung .lyrics-line { color: color-mix(in srgb, var(--ink) 30%, transparent); }
.current .lyrics-line {
  height: 58px;
  font-size: clamp(20px, 1.7vw, 22px);
  font-weight: 700;
  color: var(--ink);
}
.current .lyrics-text {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  white-space: normal;
  text-wrap: balance;
}
/* The current line's words: the one being sung is lit, sung ones settle. */
.lyrics-word { color: color-mix(in srgb, var(--ink) 46%, transparent); transition: color .18s ease; }
/* Light crosses the word in the time it is sung (--len, from lyrics-view.js). */
@keyframes word-wipe { from { background-position: 100% 0; } }
.lyrics-word.past { transition: none; color: color-mix(in srgb, var(--ink) 80%, transparent); }
.lyrics-word.now {
  color: transparent;
  background: linear-gradient(90deg, var(--ink) 47%, color-mix(in srgb, var(--ink) 46%, transparent) 53%) 0 0 / 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  transition: none;
  animation: word-wipe var(--len, .3s) linear;
}
.player.paused .lyrics-word.now { animation-play-state: paused; }
.lyrics-message { display: grid; place-items: center; height: 202px; margin: 0; font-size: 14px; color: var(--ink-muted); }
.lyrics-retry {
  justify-self: center;
  height: 44px;
  margin-top: 134px; /* below the message, inside its box */
  padding: 0 18px;
  border-radius: 22px;
  box-shadow: inset 0 0 0 1px var(--ink-faint);
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}
.lyrics-retry:hover { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.lyrics-foot { grid-area: 2 / 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 14px; margin: 0; font-size: 12px; color: var(--ink-muted); }
/* Where they come from, and opening a file instead. */
.lyrics-from { display: inline-flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 2px 6px; min-width: 0; max-width: 100%; }
.lyrics-file-name { display: inline-block; max-width: 28ch; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; vertical-align: bottom; color: var(--ink); }
.lyrics-files { display: inline-flex; align-items: center; gap: 2px; }
.lyrics-file { height: 24px; padding: 0 8px; border-radius: 12px; font-size: 12px; font-weight: 600; color: var(--ink); white-space: nowrap; }
.lyrics-file:hover { background: color-mix(in srgb, var(--ink) 8%, transparent); }
/* Timing: earlier, the amount (press to reset), later. */
.lyrics-sync { display: inline-flex; align-items: center; gap: 2px; }
.lyrics-shift, .lyrics-timing { height: 24px; border-radius: 12px; font-size: 12px; color: var(--ink-muted); }
.lyrics-shift { width: 24px; font-size: 14px; }
.lyrics-timing { min-width: 56px; padding: 0 6px; font-variant-numeric: tabular-nums; }
.lyrics-timing:disabled, .lyrics-shift:disabled { cursor: default; }
.lyrics-shift:disabled { opacity: .4; }
.lyrics-shift:hover:not(:disabled), .lyrics-timing:hover:not(:disabled) { color: var(--ink); background: color-mix(in srgb, var(--ink) 8%, transparent); }
@media (hover: none) {
  .lyrics-file, .lyrics-shift, .lyrics-timing { height: 32px; border-radius: 16px; }
  .lyrics-shift { width: 32px; }
}
/* No panel of its own: the rows lie on the backdrop. They reach out past the
   player on both sides (--out), so their contents line up with the artwork. */
.queue {
  --out: 16px;
  position: relative;
  margin: 0 calc(-1 * var(--out));
}
.queue-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  margin-bottom: 8px;
  padding: 0 4px 0 var(--out);
  white-space: nowrap;
}
.queue-head h2 { margin: 0; font-size: 15px; font-weight: 600; }
.queue-count { margin-right: auto; font-size: 13px; color: var(--ink-muted); }
.queue-link {
  height: 44px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-muted);
}
.queue-history + .queue-clear { margin-left: -12px; }
.queue-link:hover { color: var(--ink); }
.queue-clear.confirm { color: var(--ink); font-weight: 700; }
.queue-list { --above: 0px; --below: 0px; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }
.queue-list.more-above { --above: 24px; }
.queue-list.more-below { --below: 48px; }
.queue-list.more-above, .queue-list.more-below {
  -webkit-mask-image: linear-gradient(transparent, #000 var(--above), #000 calc(100% - var(--below)), transparent);
  mask-image: linear-gradient(transparent, #000 var(--above), #000 calc(100% - var(--below)), transparent);
}
.queue-rows { position: relative; margin: 0; padding: 0; list-style: none; }
.queue-row {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 68px; /* ROW in queue-view.js */
  display: flex;
  align-items: center;
  padding: 0 8px 0 0;
  border-radius: 10px;
}
.queue-row:hover, .queue-row.menu-open { background: color-mix(in srgb, var(--ink) 6%, transparent); }
.queue-row.played .queue-art, .queue-row.played .queue-title { opacity: .62; }
.queue-play {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 0 12px 0 var(--out);
  text-align: left;
}
.queue-play:disabled { cursor: default; }
.queue-mark {
  flex: none;
  display: grid;
  place-items: center;
  min-width: 24px;
  font-size: 13px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}
.queue-bars { display: none; width: 18px; height: 18px; color: var(--accent); }
.queue-row.active .queue-bars { display: block; transform-origin: 50% 85%; }
.queue-row.active .queue-number { display: none; }
.queue-grip { display: none; width: 18px; height: 18px; }
/* The number area is the grip: the only part of a row a finger can drag by. */
.queue-row.movable .queue-mark { align-self: stretch; touch-action: none; cursor: grab; }
.queue-row.movable.dragging .queue-grip { display: block; }
.queue-row.movable.dragging .queue-number { display: none; }
@media (hover: hover) {
  .queue-row.movable:hover .queue-grip { display: block; }
  .queue-row.movable:hover .queue-number { display: none; }
}
.queue.reordering .queue-row { transition: transform 150ms ease-out; }
.queue.reordering .queue-row.dragging {
  z-index: 1;
  transition: none;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--ink) 14%, var(--paper));
  box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
}
.queue.reordering .queue-list, .queue.reordering .queue-mark { cursor: grabbing; }
.queue.reordering .queue-row:not(.dragging) { background: none; }
.queue-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.queue-art {
  flex: none;
  width: 44px;
  height: 44px;
  overflow: hidden;
  border-radius: var(--radius-sm);
  background: var(--ink-faint);
}
.queue-art img { display: block; width: 100%; height: 100%; object-fit: cover; }
.queue-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.queue-title, .queue-artist { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 1.3; }
.queue-title { font-size: 14px; font-weight: 600; }
.queue-artist { font-size: 12px; color: var(--ink-muted); }
.queue-row.active .queue-title { color: var(--accent); }
/* An accent on a light theme surface can be too faint for small text. */
:host([data-ink="theme"]) .queue-row.active .queue-title { color: var(--ink); }
.queue-liked { display: none; flex: none; width: 15px; height: 15px; margin-right: 16px; color: var(--accent); }
.queue-row.liked .queue-liked { display: block; }
.queue-time { flex: none; font-size: 13px; color: var(--ink-muted); font-variant-numeric: tabular-nums; }
.btn.queue-more { flex: none; width: 44px; height: 44px; margin-left: 8px; color: var(--ink-muted); }
.queue-row.menu-open .queue-more { color: var(--accent); }
@media (hover: hover) {
  .queue-more { opacity: 0; }
  .queue-row:hover .queue-more, .queue-row:focus-within .queue-more, .queue-row.menu-open .queue-more { opacity: 1; }
}
.queue-play:focus-visible { outline-offset: -3px; border-radius: var(--radius-sm); }
.btn.queue-more:focus-visible { outline-offset: -2px; }
.queue-message {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 24px 60px; /* the undo bar fits below the text */
  text-align: center;
  font-size: 13px;
  color: var(--ink-muted);
}
.queue-message strong { font-size: 15px; font-weight: 600; color: var(--ink); }
.queue-undo {
  position: absolute;
  z-index: 2;
  left: 0;
  right: 0;
  bottom: 12px;
  display: flex;
  align-items: center;
  gap: 12px;
  width: min(440px, calc(100% - 24px));
  height: 48px;
  margin: 0 auto;
  padding: 0 4px 0 18px;
  border-radius: 12px;
  background: var(--ink);
  color: var(--paper);
  font-size: 13px;
  font-weight: 600;
  box-shadow: 0 8px 24px rgb(0 0 0 / 35%);
  animation: fade-in .16s ease-out;
}
.queue-undo-text { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.queue-undo-button { flex: none; height: 40px; padding: 0 14px; border-radius: 10px; color: inherit; font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
.queue-undo-button:focus-visible { outline-color: var(--paper); outline-offset: -3px; }

.menu {
  position: absolute;
  z-index: 4;
  width: 232px;
  max-height: calc(100% - 16px);
  overflow: auto;
  padding: 6px;
  border-radius: var(--radius-sm);
  border: 1px solid rgb(255 255 255 / 16%);
  background: #0b0b0c;
  color: #f5f5f7;
  box-shadow: 0 16px 40px rgb(0 0 0 / 60%);
  --focus: #ffffff;
  animation: fade-in .12s ease-out;
}
.menu-item {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border-radius: 4px;
  font-size: 14px;
  font-weight: 600;
  text-align: left;
}
.menu-item svg { flex: none; width: 20px; height: 20px; }
.menu-item:hover:not(:disabled), .menu-item:focus-visible { background: rgb(255 255 255 / 10%); }
.menu-item:focus-visible { outline-offset: -2px; }
.menu-item:disabled { opacity: .4; cursor: default; }
.menu-item.on { color: var(--accent); }
/* Below its button, at the right edge whatever the button's width. */
.sleep-menu { top: 58px; right: 18px; max-height: calc(100% - 66px); }
.sleep-menu .menu-item { justify-content: space-between; }
.sleep-menu .menu-item:not([aria-checked="true"]) svg { visibility: hidden; }
.menu-title { margin: 0; padding: 8px 12px 6px; font-size: 12px; font-weight: 600; color: rgb(255 255 255 / 66%); }
.menu-rule { height: 1px; margin: 5px 6px; background: rgb(255 255 255 / 14%); }

input[type="range"] {
  appearance: none;
  -webkit-appearance: none;
  width: 100%;
  height: 22px;
  margin: 0;
  background: transparent;
  cursor: pointer;
  --fill: 50%;
}
input[type="range"]::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 2px;
  background:
    linear-gradient(var(--ink), var(--ink)) 0 0 / var(--fill) 100% no-repeat,
    var(--ink-faint);
}
input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -5px;
  border-radius: 50%;
  background: var(--ink);
  border: 0;
}
.volume input { width: 84px; }

:focus { outline: none; }
:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
}
input[type="range"]:focus-visible { outline-offset: 1px; }
/* No ring around the waveform: the unplayed bars brighten instead. */
.rail:focus-visible { outline: none; }
.rail:focus-visible .wave::before { background: var(--ink-muted); opacity: .6; }

/* Idle: fade secondary chrome but keep space reserved. */
.chrome { transition: opacity .45s ease; }
.player.idle .chrome { opacity: 0; pointer-events: none; }

.notice {
  position: absolute;
  left: 50%;
  bottom: 22px;
  transform: translateX(-50%);
  width: max-content;
  max-width: min(520px, calc(100% - 32px));
  pointer-events: none; /* in a narrow window it lies over the lyrics' buttons */
  padding: 9px 14px;
  border-radius: var(--radius-sm);
  background: rgb(20 20 24 / 92%);
  color: #f5f5f7;
  font-size: 13px;
  box-shadow: 0 8px 28px rgb(0 0 0 / 40%);
  animation: fade-in .2s ease-out;
}

/* Visuals editor: grows out of its button. */
@keyframes pop-in { from { opacity: 0; transform: translateY(-10px) scale(.95); } }
.editor {
  transform-origin: calc(100% - 40px) 0;
  animation: pop-in .35s var(--enter);
  position: absolute;
  z-index: 3;
  top: 66px;
  right: 16px;
  width: min(320px, calc(100% - 32px));
  max-height: calc(100% - 82px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 8px 16px;
  border-radius: var(--radius);
  background: rgb(14 14 18 / 92%);
  -webkit-backdrop-filter: blur(24px) saturate(1.4);
  backdrop-filter: blur(24px) saturate(1.4);
  color: #f5f5f7;
  border: 1px solid rgb(255 255 255 / 9%);
  box-shadow: 0 18px 60px rgb(0 0 0 / 50%);
  user-select: none;
  --ink: #f5f5f7;
  --ink-muted: rgb(245 245 247 / 72%);
  --ink-faint: rgb(245 245 247 / 22%);
  --focus: #ffffff;
}
.editor-head { display: flex; align-items: center; gap: 4px; height: 44px; margin: 0 -12px 4px 0; }
.editor h2 { flex: 1; margin: 0; font-size: 16px; font-weight: 700; }
.editor-head .btn svg { width: 20px; height: 20px; }
.editor fieldset { border: 0; margin: 0 0 4px; padding: 0; min-width: 0; }
.editor legend { float: left; padding: 0; font-size: 13px; line-height: 18px; font-weight: 600; }
.editor .current { display: block; text-align: right; font-size: 13px; line-height: 18px; color: var(--ink-muted); }
/* Colors: one choice for the background and the motion together. */
.palette { display: grid; grid-template-columns: 90px 1fr 1fr; align-items: center; gap: 8px; margin-bottom: 14px; font-size: 13px; font-weight: 600; }
.palette .choice .card { flex-direction: row; align-items: center; justify-content: center; height: 36px; border-radius: var(--radius-sm); background: rgb(255 255 255 / 5%); font-weight: 400; }
.palette .choice:hover .card, .palette .choice input:checked + .card { background: rgb(255 255 255 / 10%); }
.palette .choice .label { font-size: 12px; line-height: 15px; }
.swatch { flex: none; width: 14px; height: 14px; border-radius: 50%; box-shadow: 0 0 0 1px rgb(255 255 255 / 28%); }
.swatch-cover { background: linear-gradient(135deg, rgb(var(--c, 255 85 0)) 50%, rgb(var(--c, 255 85 0) / 35%) 50%); }
.swatch-theme { background: linear-gradient(135deg, var(--p-accent) 50%, var(--p-bg) 50%); }
.choices { clear: both; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; padding-top: 10px; }
.choices.motion { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.choices.backgrounds { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
.choice { position: relative; display: block; cursor: pointer; }
.choice input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  pointer-events: none;
}
.choice .card { display: flex; flex-direction: column; gap: 7px; text-align: center; color: var(--ink-muted); }
.choice .label { font-size: 11px; line-height: 14px; }
.choice:hover .card, .choice input:checked + .card { color: var(--ink); }
/* Selected: a white ring on the thumbnail or tile. Keyboard focus adds one outside it. */
.choice input:checked + .card .thumbnail, .palette .choice input:checked + .card, .motion .choice input:checked + .card { box-shadow: 0 0 0 2px var(--ink); }
.choice input:focus-visible + .card .thumbnail, .palette .choice input:focus-visible + .card, .motion .choice input:focus-visible + .card { outline: 2px solid var(--focus); outline-offset: 4px; }
.thumbnail {
  position: relative;
  transition: box-shadow .2s ease;
  height: 48px;
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: #0b0b0e;
}
.thumbnail canvas, .thumbnail img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
/* Clear: the plain ground, black or the theme's background. */
.thumb-clear { background: #000; }
[data-colors="theme"] .thumb-clear { background: var(--p-bg); }
.thumb-glow { background: radial-gradient(70% 90% at 30% 35%, rgb(var(--c, 255 85 0) / 70%), transparent 70%), #08080a; }
.thumb-horizon { background: radial-gradient(150% 120% at 50% 186%, #000 92%, rgb(255 236 220 / 90%) 94%, rgb(var(--c, 255 85 0) / 55%) 96%, transparent 106%), #000; }
.thumb-blur img { filter: blur(6px) brightness(.7); transform: scale(1.25); }
[data-colors="theme"] .thumb-glow { background: radial-gradient(70% 90% at 30% 35%, color-mix(in srgb, var(--p-accent) 70%, transparent), transparent 70%), var(--p-bg); }
[data-colors="theme"] .thumb-horizon { background: radial-gradient(150% 120% at 50% 186%, var(--p-bg) 92%, var(--p-accent) 94%, color-mix(in srgb, var(--p-accent) 45%, transparent) 96%, transparent 106%), var(--p-bg); }
[data-colors="theme"] .thumb-blur { isolation: isolate; background: var(--p-accent); }
[data-colors="theme"] .thumb-blur img { filter: blur(6px) grayscale(1); mix-blend-mode: multiply; }
[data-pale] [data-colors="theme"] .thumb-blur img { mix-blend-mode: screen; }
/* A thin edge, so dark thumbnails stand out from the panel. */
.thumbnail::before { content: ""; position: absolute; z-index: 1; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 12%); }
.thumb-image.empty { display: grid; place-items: center; background: rgb(255 255 255 / 7%); }
.thumb-image.empty svg { width: 18px; height: 18px; }
.motion .card {
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 54px;
  border-radius: var(--radius-sm);
  background: rgb(255 255 255 / 5%);
}
.motion .choice:hover .card, .motion .choice input:checked + .card { background: rgb(255 255 255 / 10%); }
.motion .glyph { width: 22px; height: 22px; }
.motion .label { font-size: 12px; line-height: 15px; }
.field { display: grid; grid-template-columns: 90px minmax(0, 1fr) 46px; align-items: center; gap: 8px; height: 40px; font-size: 13px; }
.field output { font-variant-numeric: tabular-nums; text-align: right; color: var(--ink-muted); font-size: 12px; }
.field.off { opacity: .38; }
/* --at is the value and --rest the default, both 0–1; a tick marks the default. */
.field input {
  --at: .5;
  --rest: .5;
  --fill: calc(8px + (100% - 16px) * var(--at));
  height: 100%;
  background: linear-gradient(rgb(255 255 255 / 45%), rgb(255 255 255 / 45%)) calc(7px + (100% - 14px) * var(--rest)) 50% / 2px 10px no-repeat;
}
.field input::-webkit-slider-thumb { width: 16px; height: 16px; margin-top: -6px; box-shadow: 0 0 0 3px rgb(14 14 18); }
.field input:disabled { cursor: default; }
/* A rule sets Motion apart from Background, and the player size from both. */
.field + fieldset { margin-top: 8px; padding-top: 12px; border-top: 1px solid rgb(255 255 255 / 10%); }
.field:has(#scx-playerScale) { height: 49px; margin-top: 8px; padding-top: 4px; border-top: 1px solid rgb(255 255 255 / 10%); }
.field.check { display: flex; align-items: center; gap: 8px; margin-top: 10px; padding-top: 10px; border-top: 1px solid rgb(255 255 255 / 10%); font-size: 13px; }
.field.check input { width: 16px; height: 16px; margin: 0; background: none; accent-color: var(--ink); }
/* Clock section: three-way choices like Colors, checkboxes without a rule. */
.clock-set { clear: both; }
.field.check.flat { clear: both; height: 32px; margin-top: 6px; padding-top: 0; border-top: 0; }
/* Position thumbnails: the player in miniature, the clock in the ink colour. */
.clock-position { margin: 4px 0 6px; }
.clock-position .sub { float: left; font-size: 13px; line-height: 18px; }
.clock-positions { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.thumbnail[class*="thumb-clock-"] { background: radial-gradient(90% 90% at 30% 30%, rgb(255 255 255 / 9%), transparent 70%), #0b0b0e; }
.thumbnail[class*="thumb-clock-"] > span { position: absolute; border-radius: 1px; background: var(--ink-faint); }
.thumbnail[class*="thumb-clock-"] > .mini-clock { background: var(--ink); }
.thumbnail[class*="thumb-clock-"] > .mini-art { left: 16%; top: 38%; width: 18%; aspect-ratio: 1; border-radius: 2px; }
.thumbnail[class*="thumb-clock-"] > .mini-line { left: 42%; top: 58%; width: 38%; height: 3px; }
.thumbnail[class*="thumb-clock-"] > .mini-line.short { top: 70%; width: 22%; height: 2px; }
.thumb-clock-bar > .mini-clock { left: 50%; top: 12%; width: 18%; height: 4px; translate: -50% 0; }
.thumb-clock-title > .mini-clock { left: 42%; top: 30%; width: 28%; height: 8px; }
.thumb-clock-idle > .mini-clock { left: 50%; top: 30%; width: 52%; height: 14px; translate: -50% 0; border-radius: 2px; }
.thumbnail.thumb-clock-idle > .mini-line { left: 50%; top: 70%; width: 30%; height: 2px; translate: -50% 0; }
.palette.three { grid-template-columns: 90px repeat(3, minmax(0, 1fr)); margin: 6px 0 8px; font-weight: 400; }
.hint { margin: 8px 0 4px; font-size: 12px; line-height: 1.45; color: var(--ink-muted); text-wrap: pretty; }
.field + .hint { margin: 0 0 8px; }
/* Image background: its own file, chosen right here. */
.image-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 12px; margin: 8px 0 4px; }
.image-row[hidden] { display: none; }
.image-row .hint { margin: 0; }
.image-actions { display: flex; gap: 6px; }
.image-btn { height: 30px; padding: 0 12px; border-radius: var(--radius-sm); background: rgb(255 255 255 / 8%); color: var(--ink); font-size: 12px; font-weight: 500; white-space: nowrap; }
.image-btn:hover:not(:disabled) { background: rgb(255 255 255 / 14%); }
.image-btn:disabled { opacity: .5; cursor: default; }
.image-btn[hidden] { display: none; }
.image-status { grid-column: 1 / -1; }
.image-status:empty { display: none; }
.image-status[data-tone="error"] { color: #ff8a80; }
.reset { height: 44px; padding: 0 10px; border-radius: var(--radius-sm); font-size: 13px; color: var(--ink-muted); }
.reset:hover:not(:disabled) { color: var(--ink); }
.reset:disabled { opacity: .4; cursor: default; }

@media (max-height: 640px) {
  .top { min-height: 52px; padding: 8px 14px; }
  .sleep-menu { top: 52px; right: 14px; }
  .stage { padding-bottom: 24px; }
}
@media (max-width: 560px) {
  .top { padding: 8px 10px; min-height: 52px; }
  .sleep-menu { top: 52px; right: 10px; }
  /* A running sleep timer needs the room beside it: the clock moves up to the close button. */
  .top:has(.sleep.on) > .clock { left: 52px; translate: 0 -50%; padding: 0; }
  .stage { padding: 0 20px 24px; }
  .queue-zone, .lyrics-zone { padding: 20px 20px 12px; }
  .lyrics { --gap: 20px; }
  /* Room for the lyrics' foot in two rows: the source with its buttons, and the timing. */
  .player:is(.queue-on, .lyrics-on) .fg { grid-template-rows: auto auto minmax(300px, 1fr); }
  .lyrics-file-name { max-width: 16ch; }
  .editor { top: auto; bottom: 8px; right: 8px; left: 8px; width: auto; max-height: 72%; }
  .field { height: 44px; }
}
@media (max-width: 720px) and (min-width: 561px) {
  .editor { top: auto; bottom: 12px; max-height: 72%; }
}

@media (prefers-reduced-motion: reduce) {
  :host, :host([data-eased]) { --tint: 0s; }
  *, *::before, *::after {
    /* None, not very short: a short one on every element passes a colour on one level a frame. */
    transition-property: none !important;
    animation-duration: 0.01ms !important;
    transition-delay: 0s !important;
    animation-delay: 0s !important;
  }
}
@media (forced-colors: active) {
  .choice input:checked + .card .thumbnail, .palette .choice input:checked + .card, .motion .choice input:checked + .card { outline: 2px solid Highlight; }
  .btn.play { border: 1px solid ButtonText; }
  .wave { forced-color-adjust: none; }
  .wave::before { background: GrayText; }
  .fill, .head::before { background: Highlight; }
}
`;

  /** The mini player's own window (mini-view.js). It lays out by the window's
      real size, not the size asked for. mini-view.js sets --scx-* on the host. */
  NS.MINI_CSS = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  display: block;
  font-family: inherit;
}
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
/* At rest the window shows the track. The controls come with the pointer, with
   keyboard focus, or when paused. The cover, blurred, lies under the theme's colour. */
.mini {
  --ink: var(--scx-text, #f2f2f2);
  --muted: color-mix(in srgb, var(--ink) 74%, transparent);
  --paper: var(--scx-background, #111111);
  --raised: var(--scx-surface-raised, #222222);
  --accent: var(--scx-accent, #ff5500);
  --faint: color-mix(in srgb, var(--ink) 15%, transparent);
  --focus: var(--scx-focus, var(--accent));
  position: absolute;
  inset: 0;
  isolation: isolate;
  overflow: hidden;
  container: mini / size;
  background: var(--paper);
  color: var(--ink);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.3;
  -webkit-font-smoothing: antialiased;
  user-select: none;
}
button { font: inherit; color: inherit; border: 0; background: none; padding: 0; margin: 0; cursor: pointer; }
button:disabled { opacity: .36; cursor: default; }

/* The cover, blurred, under the theme's own background colour */
.m-back { position: absolute; inset: 0; z-index: -1; overflow: hidden; }
.m-back img { position: absolute; left: -25%; top: -25%; width: 150%; height: 150%; object-fit: cover; filter: blur(32px) saturate(1.5); }
.m-back::after { content: ""; position: absolute; inset: 0; background: color-mix(in srgb, var(--paper) 76%, transparent); }

/* Buttons */
.m-btn { width: 36px; height: 36px; flex: none; display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; color: var(--ink); transition: background-color .15s ease, transform .15s ease; }
.m-btn svg { width: 19px; height: 19px; }
.m-btn:hover:not(:disabled) { background: var(--faint); }
.m-btn:active:not(:disabled) { transform: scale(.94); }
.m-btn:focus-visible, .m-progress:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
.m-btn.play { background: var(--ink); color: var(--paper); }
.m-btn.play:hover:not(:disabled) { background: var(--ink); transform: scale(1.05); }
.m-btn.like[aria-pressed="true"] { color: var(--accent); }
/* The layout button stands a little apart from the transport and draws the layout it switches to */
:is(.s-ctl, .l-ctl) .m-btn.switch { margin-left: 4px; }

/* Track text */
.m-title, .m-artist { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.m-title { font-weight: 600; font-size: 14px; color: var(--ink); }
.m-artist { font-size: 12px; color: var(--muted); }
.m-time { flex: none; font-size: 11px; font-variant-numeric: tabular-nums; color: var(--muted); }

/* Controls: hidden at rest; shown with the pointer, keyboard focus, or when paused */
.m-ctl { opacity: 0; transition: opacity .15s ease; }
.mini:is(:hover, :has(:focus-visible), [data-state="paused"]) .m-ctl { opacity: 1; }

/* Progress: a line on the bottom edge, with a taller place to aim at */
.m-progress { touch-action: none; position: absolute; left: 0; right: 0; bottom: 0; height: 12px; display: flex; align-items: flex-end; cursor: pointer; z-index: 2; }
.m-progress .rail { width: 100%; height: 3px; background: var(--faint); transition: height .15s ease; }
.m-progress .fill { display: block; height: 100%; width: calc(var(--p, 0) * 100%); background: var(--accent); }
.m-progress:hover .rail, .m-progress:focus-visible .rail { height: 6px; }

/* ---- Minimal: the cover on the edge, then the track; controls over the end of the text ---- */
.mini[data-layout="minimal"] { display: flex; align-items: stretch; }
/* A square as tall as the window, but never more than a third of its width */
.s-cover { flex: none; align-self: center; width: min(100cqh, 32cqw); height: min(100cqh, 32cqw); object-fit: cover; background: var(--raised); display: flex; align-items: center; justify-content: center; color: var(--muted); }
.s-cover svg { width: 40%; height: 40%; }
.s-text { --ctl: 202px; flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 2px; padding: 0 14px 3px; }
.s-ctl { position: absolute; right: 6px; top: 0; bottom: 3px; display: flex; align-items: center; gap: 2px; }
.s-ctl .m-time { display: none; margin-right: 8px; }
.mini:is(:hover, :has(:focus-visible), [data-state="paused"]) .s-text {
  -webkit-mask-image: linear-gradient(to right, #000 calc(100% - var(--ctl) - 28px), transparent calc(100% - var(--ctl)));
  mask-image: linear-gradient(to right, #000 calc(100% - var(--ctl) - 28px), transparent calc(100% - var(--ctl)));
}
.mini[data-layout="minimal"] .m-progress { left: min(100cqh, 32cqw); }
@container mini (max-width: 330px) {
  .s-text { --ctl: 126px; padding-left: 10px; padding-right: 10px; }
  .s-ctl :is(.like, .roomy) { display: none; }
}
@container mini (max-height: 64px) {
  .s-text { --ctl: 182px; }
  .s-ctl .m-btn { width: 32px; height: 32px; }
  .s-text .m-artist { display: none; }
}
@container mini (max-height: 64px) and (max-width: 330px) {
  .s-text { --ctl: 114px; }
}
/* Some browsers do not let the window be as low as the row: the row keeps to the
   bottom edge and the cover fills what is above it */
@container mini (min-height: 130px) and (max-aspect-ratio: 5/2) {
  .mini[data-layout="minimal"] > :is(.s-cover, .s-text, .s-ctl) { position: absolute; }
  .mini[data-layout="minimal"] > .s-cover { inset: 0 0 56px; width: 100%; height: calc(100cqh - 56px); }
  .mini[data-layout="minimal"] > .s-cover svg { width: 40px; height: 40px; }
  .mini[data-layout="minimal"] > .s-text { left: 0; right: 0; bottom: 0; height: 56px; }
  .mini[data-layout="minimal"] > .s-ctl { top: auto; height: 53px; }
  .mini[data-layout="minimal"] > .m-progress { left: 0; }
}
/* With room to spare the controls stay, beside the text, and the time joins them */
@container mini (min-width: 600px) {
  .s-text { -webkit-mask-image: none !important; mask-image: none !important; }
  .s-ctl { position: static; opacity: 1; align-self: center; margin: 0 6px 3px 0; }
  .s-ctl .m-time { display: block; }
}
@container mini (min-width: 600px) and (min-height: 130px) and (max-aspect-ratio: 5/2) {
  .mini[data-layout="minimal"] > .s-text { right: 300px; }
  .mini[data-layout="minimal"] > .s-ctl { margin: 0; }
}

/* ---- Artwork: the cover fills the window; the title stays, controls come on glass ---- */
.mini[data-layout="artwork"] { --ink: #ffffff; --muted: rgb(255 255 255 / 88%); --paper: #0a0a0c; --faint: rgb(255 255 255 / 24%); --focus: #ffffff; background: var(--raised); }
.a-cover { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.a-none { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: #1b1b1f; color: rgb(255 255 255 / 45%); }
.a-none svg { width: 28%; height: 28%; max-width: 96px; transition: opacity .2s ease; }
.mini:is(:hover, :has(:focus-visible), [data-state="paused"]) .a-none svg { opacity: 0; }
.a-shade { position: absolute; inset: 0; background: linear-gradient(to top, rgb(0 0 0 / 84%), rgb(0 0 0 / 62%) 22%, rgb(0 0 0 / 0) 56%); }
.a-dim { position: absolute; inset: 0; background: rgb(0 0 0 / 28%); }
.a-top { position: absolute; top: 8px; right: 8px; display: flex; gap: 6px; }
.a-mid { position: absolute; left: 0; right: 0; top: 50%; transform: translateY(-50%); display: flex; align-items: center; justify-content: center; gap: 12px; }
:is(.a-top, .a-mid) .m-btn { background: rgb(12 12 14 / 46%); -webkit-backdrop-filter: blur(16px) saturate(1.5); backdrop-filter: blur(16px) saturate(1.5); }
:is(.a-top, .a-mid) .m-btn:hover:not(:disabled) { background: rgb(12 12 14 / 64%); }
.a-top .m-btn { width: 34px; height: 34px; }
.a-top .m-btn svg { width: 18px; height: 18px; }
.a-mid .m-btn { width: 44px; height: 44px; }
.a-mid .m-btn.play, .a-mid .m-btn.play:hover:not(:disabled) { width: 60px; height: 60px; background: #ffffff; color: #0a0a0c; -webkit-backdrop-filter: none; backdrop-filter: none; }
.a-mid .m-btn.play svg { width: 26px; height: 26px; }
.a-cap { position: absolute; left: 14px; right: 14px; bottom: 15px; display: flex; flex-direction: column; gap: 1px; }
.a-cap .m-title { font-size: 15px; }
@container mini (max-height: 150px) {
  :is(.a-cap, .a-shade) { display: none; }
  .a-mid { justify-content: flex-start; gap: 6px; padding-left: 10px; }
  .a-top { top: 50%; transform: translateY(-50%); }
  .a-mid .m-btn { width: 36px; height: 36px; }
  .a-mid .m-btn.play, .a-mid .m-btn.play:hover:not(:disabled) { width: 48px; height: 48px; }
}
@container mini (max-width: 219px) {
  .a-mid { gap: 8px; }
  .a-mid .m-btn:not(.play) { width: 36px; height: 36px; }
}

/* ---- Lyrics: the lines take the window; one quiet line says what is playing ---- */
.mini[data-layout="lyrics"] { display: flex; flex-direction: column; }
.l-head { position: relative; flex: none; height: 40px; display: flex; align-items: center; gap: 8px; padding: 4px 12px 0; }
.l-cover { width: 22px; height: 22px; flex: none; border-radius: 4px; object-fit: cover; background: var(--raised); display: flex; align-items: center; justify-content: center; color: var(--muted); }
.l-cover svg { width: 60%; height: 60%; }
.l-what { --ctl: 136px; flex: 1 1 0; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12px; color: var(--muted); }
.l-what :is(.m-title, .m-artist) { display: inline; font-size: inherit; }
.l-what .m-artist::before { content: "\\00B7"; margin: 0 .35em; }
.l-ctl { position: absolute; right: 6px; top: 4px; height: 36px; display: flex; align-items: center; gap: 2px; }
.l-ctl .m-btn { width: 32px; height: 32px; }
.mini:is(:hover, :has(:focus-visible), [data-state="paused"]) .l-what {
  -webkit-mask-image: linear-gradient(to right, #000 calc(100% - var(--ctl) - 24px), transparent calc(100% - var(--ctl)));
  mask-image: linear-gradient(to right, #000 calc(100% - var(--ctl) - 24px), transparent calc(100% - var(--ctl)));
}
@container mini (max-width: 330px) {
  .l-what { --ctl: 102px; }
  .l-ctl .like { display: none; }
}
.l-lines { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; justify-content: center; gap: 8px; padding: 0 18px 18px; overflow: hidden; }
.l-line { margin: 0; font-size: clamp(12px, 3.8cqw, 18px); line-height: 1.3; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.l-line.now { font-size: clamp(18px, 6.6cqw, 34px); font-weight: 700; letter-spacing: -.01em; line-height: 1.15; color: var(--ink); white-space: normal; text-wrap: balance; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.l-empty { margin: 0; color: var(--muted); font-size: 13px; text-align: center; }
.l-retry { align-self: center; height: 32px; padding: 0 14px; border-radius: 16px; background: var(--faint); font-size: 13px; font-weight: 600; }
.l-retry:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.l-retry:hover { background: color-mix(in srgb, var(--ink) 24%, transparent); }
@container mini (max-height: 170px) {
  .l-line:not(.now) { display: none; }
}
@container mini (max-height: 110px) {
  .l-head { height: 32px; padding-top: 0; }
  .l-ctl { top: 0; height: 32px; }
  .l-lines { padding-bottom: 10px; }
}

@media (forced-colors: active) {
  .m-btn.play { border: 1px solid ButtonText; }
  .m-progress .rail { background: GrayText; forced-color-adjust: none; }
  .m-progress .fill { background: Highlight; }
  .m-back { display: none; }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition: none !important; }
}
`;
})(typeof globalThis !== "undefined" ? globalThis : self);
