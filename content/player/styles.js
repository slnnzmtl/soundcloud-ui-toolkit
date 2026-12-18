/**
 * Fullscreen player — component-scoped CSS for the closed shadow root.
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
  --ink: #f5f5f7;
  --ink-muted: rgb(245 245 247 / 72%);
  --ink-faint: rgb(245 245 247 / 22%);
  --paper: #0a0a0c;
  --focus: #ffffff;
  --accent: var(--scx-accent, #ff5500);
  --radius: var(--scx-radius-large, 14px);
  --radius-sm: var(--scx-radius-small, 6px);
  --p-bg: var(--scx-background, #111111);
  --p-surface: var(--scx-surface, #181818);
  --p-text: var(--scx-text, #f2f2f2);
  --p-accent: var(--scx-accent, #ff5500);
  --art: max(160px, min(50vh, calc(100vh - 400px), calc(100vw - 48px), 720px));
}
:host([data-native="dark"]) {
  --p-bg: #111111;
  --p-surface: #1c1c1c;
  --p-text: #f2f2f2;
}
:host([data-native="light"]) {
  --p-bg: #f2f2f2;
  --p-surface: #ffffff;
  --p-text: #121212;
}
:host([data-ink="theme"]) {
  --ink: var(--p-text);
  --ink-muted: color-mix(in srgb, var(--p-text) 72%, transparent);
  --ink-faint: color-mix(in srgb, var(--p-text) 22%, transparent);
  --paper: var(--p-bg);
  --focus: var(--p-text);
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
.player.idle { cursor: none; }

/* Layers: background → motion → contrast → foreground */
.bg, .bg > * { position: absolute; inset: 0; pointer-events: none; }
.bg { overflow: hidden; }
.base { background: #070709; transition: background-color .6s ease; }
.player[data-bg="theme"] .base {
  background:
    radial-gradient(120% 90% at 18% 10%, color-mix(in srgb, var(--p-surface) 85%, transparent), transparent 62%),
    var(--p-bg);
}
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
.light {
  --c: 255 85 0;
  --c2: 90 30 0;
  background:
    radial-gradient(46vmax 40vmax at 34% 30%, rgb(var(--c) / 78%), rgb(var(--c) / 30%) 42%, rgb(var(--c) / 8%) 68%, transparent 82%),
    radial-gradient(54vmax 44vmax at 76% 84%, rgb(var(--c2) / 70%), rgb(var(--c2) / 18%) 55%, transparent 78%);
}
.motion-layer { opacity: var(--intensity, .35); }
.contours, .winamp { position: absolute; inset: 0; width: 100%; height: 100%; }
/* Quieter behind the title and controls so they stay readable. */
.winamp {
  -webkit-mask-image: linear-gradient(90deg, #000 18%, rgb(0 0 0 / 32%) 34%, rgb(0 0 0 / 32%) 66%, #000 82%);
  mask-image: linear-gradient(90deg, #000 18%, rgb(0 0 0 / 32%) 34%, rgb(0 0 0 / 32%) 66%, #000 82%);
}
@media (max-width: 720px), (max-height: 640px) {
  .winamp { -webkit-mask-image: none; mask-image: none; opacity: .4; }
}
.pool {
  position: absolute;
  width: 78vmax;
  height: 78vmax;
  left: calc(50% - 39vmax);
  top: calc(50% - 39vmax);
  border-radius: 50%;
  will-change: transform, opacity;
}
.pool.a { background: radial-gradient(closest-side, rgb(var(--pa, 255 255 255) / 55%), rgb(var(--pa, 255 255 255) / 18%) 55%, transparent); }
.pool.b { background: radial-gradient(closest-side, rgb(var(--pb, 255 255 255) / 45%), rgb(var(--pb, 255 255 255) / 12%) 55%, transparent); }
.contours {
  width: 100%;
  height: 100%;
  -webkit-mask-image: radial-gradient(70% 70% at 50% 45%, transparent 30%, #000 70%);
  mask-image: radial-gradient(70% 70% at 50% 45%, transparent 30%, #000 70%);
}
.scrim { background: var(--scrim, #000); opacity: var(--dim, .45); transition: opacity .3s ease; }
.legible { background: #000; opacity: var(--legible, 0); transition: opacity .6s ease; }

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
.stage {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(18px, 3.2vh, 32px);
  padding: 0 24px 32px;
}
.art-wrap {
  position: relative;
  width: var(--art);
  height: var(--art);
  flex: none;
  border-radius: var(--radius);
  background: rgb(255 255 255 / 6%);
  box-shadow: 0 28px 80px rgb(0 0 0 / 55%), 0 4px 18px rgb(0 0 0 / 35%);
  overflow: hidden;
}
.art-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity .25s ease;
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

/* Positioned so the artwork shadow (a positioned sibling) paints beneath the text. */
.meta { position: relative; width: max(var(--art), min(420px, 100%)); max-width: 100%; }
/* Two title lines are always reserved so the stage does not jump when a
   one-line title follows a two-line one; short titles sit on the baseline. */
.title-row {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  font-size: clamp(20px, 1rem + 0.9vw, 32px);
  min-height: calc(2 * 1.22em);
}
.title {
  margin: 0;
  flex: 1;
  min-width: 0;
  font-size: 1em;
  line-height: 1.22;
  font-weight: 700;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.title.expanded {
  display: block;
  -webkit-line-clamp: unset;
  max-height: 32vh;
  overflow: auto;
}
.title a, .artist {
  color: inherit;
  text-decoration: none;
  border-radius: 3px;
}
.title a:hover, .artist:hover { text-decoration: underline; text-underline-offset: 3px; }
.artist {
  display: inline-block;
  max-width: 100%;
  margin-top: 6px;
  color: var(--ink-muted);
  font-size: 15px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: top;
}
.more {
  flex: none;
  margin-top: 2px;
}

.seek { margin-top: 18px; }
.rail {
  position: relative;
  height: 20px;
  cursor: pointer;
  touch-action: none;
  border-radius: 10px;
}
.rail::before, .fill {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 8px;
  height: 4px;
  border-radius: 2px;
}
.rail::before { background: var(--ink-faint); }
.fill {
  background: var(--ink);
  transform-origin: 0 50%;
  transform: scaleX(var(--p, 0));
  will-change: transform;
}
.thumb-track {
  position: absolute;
  inset: 0;
  transform: translateX(calc((var(--p, 0) - 1) * 100%));
  pointer-events: none;
}
.thumb {
  position: absolute;
  right: -6px;
  top: 4px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--ink);
  opacity: 0;
  transition: opacity .15s ease;
}
.player.ticking .fill, .player.ticking .thumb-track { transition: transform 1s linear; }
.rail:hover .thumb, .rail:focus-visible .thumb, .rail.scrubbing .thumb { opacity: 1; }
.rail[aria-disabled="true"] { cursor: default; }
.rail[aria-disabled="true"] .thumb { display: none; }
.times {
  display: flex;
  justify-content: space-between;
  margin-top: 2px;
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  letter-spacing: .02em;
}

.transport {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: clamp(6px, 1.6vw, 18px);
  margin-top: 10px;
  min-height: 68px;
}
.secondary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
  min-height: 40px;
}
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
  width: 64px;
  height: 64px;
  background: var(--ink);
  color: var(--paper);
  box-shadow: 0 6px 24px rgb(0 0 0 / 35%);
}
.btn.play svg { width: 28px; height: 28px; }
.btn.play:hover:not(:disabled) { background: var(--ink); transform: scale(1.04); }
.btn.like[aria-pressed="true"] { color: var(--accent); }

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
.volume input { width: 96px; }

:focus { outline: none; }
:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
}
input[type="range"]:focus-visible { outline-offset: 1px; }
.rail:focus-visible { outline-offset: 2px; }

/* Idle: fade secondary chrome but keep space reserved. */
.chrome { transition: opacity .45s ease; }
.player.idle .chrome { opacity: 0; pointer-events: none; }

.notice {
  position: absolute;
  left: 50%;
  bottom: 22px;
  transform: translateX(-50%);
  max-width: min(520px, calc(100% - 32px));
  padding: 9px 14px;
  border-radius: var(--radius-sm);
  background: rgb(20 20 24 / 92%);
  color: #f5f5f7;
  font-size: 13px;
  box-shadow: 0 8px 28px rgb(0 0 0 / 40%);
}

/* Visuals editor */
.editor {
  position: absolute;
  z-index: 3;
  top: 66px;
  right: 16px;
  width: min(320px, calc(100% - 32px));
  max-height: calc(100% - 82px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 14px 16px 16px;
  border-radius: var(--radius);
  background: rgb(14 14 18 / 98%);
  -webkit-backdrop-filter: blur(18px);
  backdrop-filter: blur(18px);
  color: #f5f5f7;
  border: 1px solid rgb(255 255 255 / 9%);
  box-shadow: 0 18px 60px rgb(0 0 0 / 50%);
  user-select: none;
  --ink: #f5f5f7;
  --ink-muted: rgb(245 245 247 / 72%);
  --ink-faint: rgb(245 245 247 / 22%);
  --focus: #ffffff;
}
.editor-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.editor h2 { margin: 0; font-size: 15px; font-weight: 700; }
.editor fieldset { border: 0; margin: 0 0 14px; padding: 0; min-width: 0; }
.editor legend { padding: 0; margin-bottom: 8px; font-size: 12px; font-weight: 600; color: var(--ink-muted); text-transform: uppercase; letter-spacing: .06em; }
.choices { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.choices.motion { grid-template-columns: repeat(3, 1fr); }
.choice { position: relative; display: block; cursor: pointer; }
.choice input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  pointer-events: none;
}
.choice .card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px;
  border-radius: var(--radius-sm);
  border: 1px solid rgb(255 255 255 / 12%);
  background: rgb(255 255 255 / 4%);
}
.choice:hover .card { background: rgb(255 255 255 / 8%); }
.choice input:checked + .card { border-color: #f5f5f7; box-shadow: inset 0 0 0 1px #f5f5f7; }
.choice input:focus-visible + .card { outline: 2px solid var(--focus); outline-offset: 2px; }
.choice .label { display: flex; align-items: center; justify-content: space-between; gap: 4px; font-size: 13px; }
.choice .check { width: 16px; height: 16px; opacity: 0; }
.choice input:checked + .card .check { opacity: 1; }
.thumbnail {
  position: relative;
  height: 54px;
  border-radius: calc(var(--radius-sm) - 2px);
  overflow: hidden;
  background: #0b0b0e;
}
.thumbnail canvas, .thumbnail img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.thumb-glow { background: radial-gradient(70% 90% at 30% 35%, rgb(var(--c, 255 85 0) / 70%), transparent 70%), #08080a; }
.thumb-blur img { filter: blur(6px) brightness(.7); transform: scale(1.25); }
.thumb-theme { background: radial-gradient(90% 90% at 20% 10%, var(--p-surface), transparent 65%), var(--p-bg); }
.thumb-theme::after {
  content: "";
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--p-accent);
}
.thumb-image.empty { display: grid; place-items: center; border: 1px dashed rgb(255 255 255 / 28%); color: var(--ink-muted); font-size: 11px; }
.choices.motion .card { align-items: center; padding: 8px 4px; text-align: center; }
.choices.motion svg.glyph { width: 26px; height: 26px; color: var(--ink-muted); }
.field { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 2px 8px; margin-bottom: 10px; font-size: 13px; }
.field output { font-variant-numeric: tabular-nums; color: var(--ink-muted); font-size: 12px; }
.field input { grid-column: 1 / -1; }
.hint { margin: -4px 0 12px; font-size: 12px; line-height: 1.45; color: var(--ink-muted); }
.reset {
  width: 100%;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid rgb(255 255 255 / 16%);
  font-size: 13px;
  font-weight: 600;
}
.reset:hover { background: rgb(255 255 255 / 8%); }

/* Short landscape windows: artwork left, details right. */
@media (max-height: 640px) and (min-width: 700px) {
  :host { --art: max(140px, min(calc(100vh - 120px), 44vw, 560px)); }
  .top { min-height: 52px; padding: 8px 14px; }
  .stage { flex-direction: row; gap: clamp(24px, 4vw, 56px); padding: 0 28px 24px; }
  .meta { width: min(480px, 46vw); }
}
@media (max-width: 560px) {
  :host { --art: max(140px, min(calc(100vw - 40px), 44vh)); }
  .top { padding: 8px 10px; min-height: 52px; }
  .stage { padding: 0 20px 24px; }
  .editor { top: auto; bottom: 8px; right: 8px; left: 8px; width: auto; max-height: 56%; }
}
@media (max-width: 720px) and (min-width: 561px) {
  .editor { top: auto; bottom: 12px; max-height: 60%; }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
@media (forced-colors: active) {
  .btn.play { border: 1px solid ButtonText; }
  .rail::before, .fill { background: ButtonText; }
}
`;
})(typeof globalThis !== "undefined" ? globalThis : self);
