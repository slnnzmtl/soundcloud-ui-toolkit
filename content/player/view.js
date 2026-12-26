/**
 * Standalone player — view.
 *
 * Owns the host element, its closed shadow root, every player node, focus
 * containment, the idle fade, the seek/volume sliders and the Visuals panel.
 * It only receives plain snapshots and settings; it never touches SoundCloud
 * nodes. Page text is only ever written with textContent / attributes.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const SVG_NS = "http://www.w3.org/2000/svg";
  const HOST_ID = "scx-player-host";
  const IDLE_MS = 3000;
  const SEEK_STEP_SEC = 5;
  const SEEK_PAGE_SEC = 30;
  /** With Shift held: one second a key press, and a tenth of the pointer's travel. */
  const SEEK_FINE_SEC = 1;
  const SEEK_FINE_RATIO = 0.1;
  const AUDIO_HINT_MS = 500;
  const AUDIO_HINTS = Object.freeze({
    live: "Moving with this track's sound.",
    synthetic: "This track's sound can't be read here, so the motion keeps its own beat.",
  });
  const WAVE_BARS = 88;
  const VOLUME_WHEEL_PX = 20; // wheel travel per 1% of volume
  const VOLUME_WHEEL_LINE_PX = 33;
  const VOLUME_WHEEL_IDLE_MS = 300;
  const LEAVE = Object.freeze({ duration: 220, easing: "cubic-bezier(.4, 0, .6, 1)", fill: "forwards" });
  /** A track change: the old cover leaves the way the track went, the next one follows. */
  const COVER_OUT = Object.freeze({ duration: 300, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" });
  const COVER_IN = Object.freeze({ duration: 700, easing: "cubic-bezier(.22, 1, .36, 1)" });
  const TEXT_IN = Object.freeze({ duration: 600, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "backwards" });
  const HEART = Object.freeze({ duration: 500, easing: "cubic-bezier(.3, 1.7, .5, 1)" });
  const RING = Object.freeze({ duration: 600, easing: "ease-out", pseudoElement: "::after" });
  /** Going to the previous track counts as backwards for this long. */
  const BACK_MS = 4000;
  const TILT_DEG = 3.5;
  const GROW_STEP_MS = 5;
  const GROW_BAR_MS = 400;
  const GROW_FRAMES = 12;
  const GLIDE = Object.freeze({ duration: 420, easing: "cubic-bezier(.22, 1, .36, 1)" });

  /**
   * Bar heights (0–1) for the seek waveform. SoundCloud's bottom bar exposes no
   * waveform data, so this is a decorative pattern: stable for a given track,
   * different between tracks, and not a picture of the audio.
   * @param {string|null} seed the track identity
   * @returns {number[]}
   */
  function waveBars(seed) {
    let hash = 2166136261;
    for (const ch of String(seed || "")) {
      hash = Math.imul(hash ^ ch.codePointAt(0), 16777619) >>> 0;
    }
    const phase = (shift) => (((hash >>> shift) & 255) / 255) * Math.PI * 2;
    const [a, b, c] = [phase(0), phase(8), phase(16)];
    return Array.from({ length: WAVE_BARS }, (_, i) => {
      const swell = Math.abs(Math.sin(i * 0.37 + a) * Math.sin(i * 0.11 + b));
      const detail = Math.abs(Math.sin(i * 1.7 + c));
      return 0.14 + 0.86 * (swell * 0.7 + detail * 0.3);
    });
  }

  /** The bars as one path in a 1×1 box, centred vertically. */
  function wavePath(bars) {
    const step = 1 / bars.length;
    const width = (step * 0.7).toFixed(5);
    return bars
      .map((h, i) => `M${(i * step).toFixed(5)} ${((1 - h) / 2).toFixed(4)}h${width}v${h.toFixed(4)}h-${width}z`)
      .join("");
  }

  /** Original line icons (24×24). Each entry: [d, fill?] */
  const ICONS = Object.freeze({
    collapse: [["M6 9.5l6 6 6-6"]],
    sleep: [["M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1z"]],
    visuals: [["M4 7h9M17 7h3M4 17h3M11 17h9"], ["M15 9.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM9 19.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z"]],
    play: [["M8.5 5.6v12.8a1 1 0 0 0 1.52.85l10.2-6.4a1 1 0 0 0 0-1.7L10.02 4.75A1 1 0 0 0 8.5 5.6z", true]],
    pause: [["M7 5.5A1.5 1.5 0 0 1 8.5 4h1A1.5 1.5 0 0 1 11 5.5v13A1.5 1.5 0 0 1 9.5 20h-1A1.5 1.5 0 0 1 7 18.5zM13 5.5A1.5 1.5 0 0 1 14.5 4h1A1.5 1.5 0 0 1 17 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-1a1.5 1.5 0 0 1-1.5-1.5z", true]],
    prev: [["M18.5 6.4v11.2a.9.9 0 0 1-1.4.74L9.4 12.74a.9.9 0 0 1 0-1.48l7.7-5.6a.9.9 0 0 1 1.4.74z", true], ["M6 5.5v13"]],
    next: [["M5.5 6.4v11.2a.9.9 0 0 0 1.4.74l7.7-5.6a.9.9 0 0 0 0-1.48l-7.7-5.6a.9.9 0 0 0-1.4.74z", true], ["M18 5.5v13"]],
    shuffle: [["M3.5 17h2.7c1.3 0 2.5-.6 3.3-1.7l5-6.6c.8-1.1 2-1.7 3.3-1.7h2.7M17.5 4.5l3 2.5-3 2.5M3.5 7h2.7c1.3 0 2.5.6 3.3 1.7l.9 1.2M13.6 14.1l.9 1.2c.8 1.1 2 1.7 3.3 1.7h2.7M17.5 14.5l3 2.5-3 2.5"]],
    repeat: [["M17 3.5l3 3-3 3M4 12v-1.5a4 4 0 0 1 4-4h12M7 20.5l-3-3 3-3M20 12v1.5a4 4 0 0 1-4 4H4"]],
    heart: [["M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10z"]],
    heartFilled: [["M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10z", true]],
    volume: [["M4 9.5h3.2L12 5.8v12.4l-4.8-3.7H4z", true], ["M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"]],
    muted: [["M4 9.5h3.2L12 5.8v12.4l-4.8-3.7H4z", true], ["M16 9.5l5 5M21 9.5l-5 5"]],
    note: [["M9 18.5V6.2l10-2.2v12.3"], ["M6.6 21a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8zM16.6 18.8a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z"]],
    check: [["M5 12.5l4.2 4.2L19 7"]],
    close: [["M6 6l12 12M18 6L6 18"]],
    still: [["M4 12h16"]],
    drift: [["M9 6.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM15 8.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10z"]],
    contours: [["M3 8c3-3 6 3 9 0s6-3 9 0M3 12c3-3 6 3 9 0s6-3 9 0M3 16c3-3 6 3 9 0s6-3 9 0"]],
    spectrum: [["M5 20V8M9.700 20v-6M14.300 20v-6M19 20V8"], ["M5 4.500h.01M9.700 10.500h.01M14.300 10.500h.01M19 4.500h.01"]],
    scope: [["M3 12h2.5l2-6 3.5 13 3-10 2 5 1.5-2H21"]],
    warp: [["M12 12a1.6 1.6 0 0 1 2.6 1.3c0 2-2.4 3-4.3 2.2-2.6-1-3.1-4.400-1.500-6.500 2.100-2.800 6.400-2.800 8.700-.5 3 3 2.500 8-.600 10.500"]],
    lyrics: [["M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"]],
    queue: [["M4 6h16M4 12h9M4 18h9"], ["M17 13.2v6.6a.5.5 0 0 0 .77.42l5-3.3a.5.5 0 0 0 0-.84l-5-3.3a.5.5 0 0 0-.77.42z", true]],
    grip: [["M5 9h14M5 15h14"]],
    more: [["M5 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM12 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM19 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z", true]],
    nowPlaying: [["M4 11h3v9H4zM10.5 4h3v16h-3zM17 8h3v12h-3z", true]],
    repost: [["M7 17.5V7M3.5 10.5L7 7l3.5 3.5M11 6.5h6V17M13.5 13.5L17 17l3.5-3.5"]],
    share: [["M12 15V3.5M8 7.2l4-4 4 4M5 11v8.5h14V11"]],
    add: [["M12 6v12M6 12h12"]],
    addNext: [["M4 19h16M4 14h16M4 9.5V8a2.5 2.5 0 0 1 2.5-2.5H11M8.5 3L11 5.5 8.5 8M15 9h5"]],
    playNext: [["M5 4.5h14M12 20V9.5M7 14l5-5 5 5"]],
    addPlaylist: [["M4 19h16M4 14h16M6.5 4v6M3.5 7h6M13 9h7"]],
    station: [["M12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z", true], ["M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 6a8.5 8.5 0 0 0 0 12M18.5 6a8.5 8.5 0 0 1 0 12"]],
    mini: [["M5.5 5h13A2.5 2.5 0 0 1 21 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5v-9A2.5 2.5 0 0 1 5.5 5z"], ["M12.5 11.5h5a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1z", true]],
    layout: [["M6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-9A2.5 2.5 0 0 1 6.5 5zM4 10h16"]],
    // The mini player's layout button draws the layout it switches to.
    "layout-minimal": [["M6 8.5h12a2.5 2.5 0 0 1 2.5 2.5v2a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 13v-2A2.5 2.5 0 0 1 6 8.5z"]],
    "layout-artwork": [
      ["M7.5 4.5h9a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3zM5 16.5l4.2-4.2 3.3 3.3 2.3-2.3 4.2 4.2"],
      ["M15.9 8.9a.9.9 0 1 1-1.8 0 .9.9 0 0 1 1.8 0z", true],
    ],
    "layout-lyrics": [["M5 7.5h14M5 12h14M5 16.5h8.5"]],
    launcher: [["M14 4h6v6M20 4l-6.5 6.5M10 20H4v-6M4 20l6.5-6.5"]],
  });

  function icon(doc, name) {
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.dataset.icon = name;
    for (const [d, filled] of ICONS[name] || []) {
      const path = doc.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      if (filled) {
        path.setAttribute("fill", "currentColor");
      } else {
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "currentColor");
        path.setAttribute("stroke-width", "1.8");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
      }
      svg.appendChild(path);
    }
    return svg;
  }

  /**
   * The player is sized with CSS zoom. Chrome 128 is the first to measure
   * zoomed boxes in viewport pixels, and the first with currentCSSZoom; before
   * it the player keeps its normal size.
   */
  const CAN_SCALE = Boolean(global.Element && "currentCSSZoom" in global.Element.prototype);
  /** Viewport pixels per CSS pixel inside `node`. */
  NS.zoomOf = (node) => node.currentCSSZoom || 1;
  /** One-word names under the background thumbnails; the full name is beside the heading. */
  const BACKGROUND_SHORT = Object.freeze({ clear: "Clear", glow: "Glow", horizon: "Horizon", blur: "Blur", image: "Image" });
  /** Clock positions: id, label under the thumbnail, full name beside the heading. */
  const CLOCK_POSITIONS = Object.freeze([
    ["bar", "Top bar", "In the top bar"],
    ["title", "Title", "Above the title"],
    ["idle", "Idle", "Large when the controls fade"],
  ]);
  /** How long choosing Idle shows the large clock. */
  const CLOCK_PREVIEW_MS = 2400;
  /** A little longer than the size transition in styles.js. */
  const SIZING_MS = 450;
  /** Space the player with open lyrics takes at 100%, beside or above its details, below the top bar. */
  const FIT = Object.freeze({
    top: 66,
    wide: Object.freeze({ width: 676, height: 520 }),
    stacked: Object.freeze({ width: 340, height: 756 }),
  });

  function el(doc, tag, attrs, children) {
    const node = doc.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value == null || value === false) {
          continue;
        }
        if (key === "className") {
          node.className = value;
        } else if (key === "text") {
          node.textContent = value;
        } else {
          node.setAttribute(key, value === true ? "" : String(value));
        }
      }
    }
    for (const child of children || []) {
      if (child) {
        node.appendChild(child);
      }
    }
    return node;
  }

  function iconButton(doc, name, label, className, extraAttrs) {
    const button = el(doc, "button", {
      type: "button",
      className: `btn ${className || ""}`.trim(),
      "aria-label": label,
      title: label,
      ...extraAttrs,
    });
    button.appendChild(icon(doc, name));
    return button;
  }

  function setIcon(button, name) {
    const doc = button.ownerDocument;
    const old = button.querySelector("svg");
    if (old && old.dataset.icon === name) {
      return; // unchanged: an animation on it plays on
    }
    const next = icon(doc, name);
    if (old) {
      old.replaceWith(next);
    } else {
      button.prepend(next);
    }
  }

  const INTERACTIVE_SELECTOR =
    'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"], [role="slider"]';

  /** What Space presses. */
  const SPACE_SELECTOR = 'button, select, input[type="radio"], input[type="checkbox"]';

  function isInteractive(node) {
    return Boolean(
      node &&
        node.nodeType === 1 &&
        (node.matches(INTERACTIVE_SELECTOR) || node.isContentEditable) &&
        !node.classList.contains("player")
    );
  }

  /**
   * @param {{
   *   document?: Document,
   *   labels: { backgrounds: Record<string,string>, motions: Record<string,string> },
   *   onIntent: (action: string, value?: number) => void,
   *   onVisualChange: (partial: object, commit: boolean) => void,
   *   onResetVisuals: () => void,
   *   onClockChange: (partial: object) => void, saves clock settings
   *   clockScaleRange: [number, number], the clock size range in percent
   *   visualDefaults: object, what "Reset" goes back to
   *   onClose: () => void,
   *   onMini: () => void, opens or closes the mini player
   *   onEnterFullscreen: () => void,
   *   onImageFile: (file: File) => Promise<void>,
   *   onFileChoosing: () => void,
   *   onFileDialogClosed: () => void,
   *   onImageRemove: () => Promise<void>,
   *   onNavigate: (target: "track" | "artist") => void,
   *   onLyricsToggle: (open: boolean) => void,
   *   onLyricsRetry: () => void,
   *   onQueueToggle: (open: boolean) => void,
   *   onQueueAction: (action: string, id: string) => Promise<boolean>,
   *   onQueueMove: (row: object, to: number) => Promise<boolean>,
   *   onQueueClear: () => boolean,
   *   canQueueWait: () => boolean,
   *   onQueueScroll: (top: number) => void,
   * }} options
   */
  function createView(options) {
    const doc = options.document || global.document;
    const view = doc.defaultView;
    const util = NS.util;
    const timers = new Set();
    let destroyed = false;
    let snapshot = null;
    let visual = null;
    let idleTimer = null;
    let lastActivity = 0;
    let keyboardMode = false;
    let pointerOverChrome = false;
    let scrub = null; // { value }
    let seekHold = null; // { value, until, identity }
    let volumePreview = null;
    let noticeTimer = null;
    let imageAvailable = false;
    /** Loaded and known to be absent (not merely still loading). */
    let imageMissing = false;
    let editorOpen = false;
    /** [min, max] of the clock size in percent. */
    const CLOCK_RANGE = options.clockScaleRange || [75, 150];

    const host = el(doc, "div", { id: HOST_ID, "data-scx-player": "" });
    // Closed in the extension. Only the development test harness, which runs
    // these modules in a page world, can ask for an open root.
    const root = host.attachShadow({ mode: NS.testShadowMode === "open" ? "open" : "closed" });
    const style = el(doc, "style", { text: NS.PLAYER_CSS || "" });

    // --- Layers -----------------------------------------------------------
    const bg = el(doc, "div", { className: "bg", "aria-hidden": "true" });
    const base = el(doc, "div", { className: "base" });
    bg.append(base);

    // --- Top bar -------------------------------------------------------------
    const closeBtn = iconButton(doc, "collapse", "Close standalone player", "sm");
    const visualsBtn = iconButton(doc, "visuals", "Visuals", "sm", {
      "aria-expanded": "false",
      "aria-controls": "scx-visuals",
    });
    const miniBtn = iconButton(doc, "mini", "Open mini player", "sm mini-toggle", { "aria-pressed": "false", hidden: true });
    const topTools = el(doc, "div", { className: "top-group chrome" }, [miniBtn, visualsBtn]);
    const top = el(doc, "header", { className: "top" }, [
      el(doc, "div", { className: "top-group chrome" }, [closeBtn]),
      topTools,
    ]);

    // --- Clock -------------------------------------------------------------------
    // One button, moved to the top bar or above the title; a large copy is
    // shown over the stage while the controls are faded ("idle" position).
    const clockTime = el(doc, "span", { className: "clock-time" });
    const clockMarker = el(doc, "span", { className: "clock-marker", hidden: true });
    const clockBtn = el(doc, "button", { type: "button", className: "clock", hidden: true }, [clockTime, clockMarker]);
    const bigTime = el(doc, "span", { className: "clock-time" });
    const bigMarker = el(doc, "span", { className: "clock-marker", hidden: true });
    const bigTitle = el(doc, "span", { className: "clock-track-title" });
    const bigArtist = el(doc, "span", { className: "clock-track-artist" });
    // The cover, small, beside the track's name; a note stands in without one.
    const bigArt = el(doc, "span", { className: "clock-art" }, [icon(doc, "note")]);
    const bigClock = el(doc, "div", { className: "clock-big", "aria-hidden": "true" }, [
      el(doc, "span", { className: "clock-face" }, [bigTime, bigMarker]),
      el(doc, "span", { className: "clock-track" }, [
        bigArt,
        el(doc, "span", { className: "clock-caption" }, [bigTitle, bigArtist]),
      ]),
    ]);

    // --- Artwork ---------------------------------------------------------------
    const artFallback = el(doc, "div", { className: "art-fallback" }, [icon(doc, "note")]);
    const art = el(doc, "div", { className: "art" }, [artFallback]);
    const artWrap = el(doc, "div", { className: "art-wrap" }, [art]);
    /** @type {HTMLImageElement[]} at most two live images */
    let artImages = [];
    let artKey = null;

    // --- Metadata --------------------------------------------------------------
    const titleLink = el(doc, "a", { className: "title-link" });
    const title = el(doc, "h2", { className: "title", id: "scx-player-title" }, [titleLink]);
    const artist = el(doc, "a", { className: "artist" });
    const titleRow = el(doc, "div", { className: "title-row" }, [title]);

    // --- Seek ----------------------------------------------------------------
    const fill = el(doc, "div", { className: "fill" });
    const peek = el(doc, "div", { className: "peek" });
    const wave = el(doc, "div", { className: "wave" }, [peek, fill]);
    // The same bars a fifth taller, showing only the one at the playhead.
    const headWave = el(doc, "div", { className: "wave tall" }, [el(doc, "div", { className: "head" })]);
    // Both colours are clipped to the bars, so progress stays one transform.
    const wavePathNode = doc.createElementNS(SVG_NS, "path");
    const waveClip = doc.createElementNS(SVG_NS, "clipPath");
    waveClip.setAttribute("id", "scx-wave");
    waveClip.setAttribute("clipPathUnits", "objectBoundingBox");
    waveClip.appendChild(wavePathNode);
    const waveSvg = doc.createElementNS(SVG_NS, "svg");
    waveSvg.setAttribute("class", "wave-defs");
    waveSvg.setAttribute("aria-hidden", "true");
    waveSvg.appendChild(waveClip);
    const rail = el(
      doc,
      "div",
      {
        className: "rail",
        role: "slider",
        tabindex: "0",
        "aria-label": "Seek",
        "aria-valuemin": "0",
      },
      [waveSvg, wave, headWave]
    );
    /** The time under the pointer, or the one being dragged to. */
    const railTip = el(doc, "span", { className: "rail-tip", "aria-hidden": "true", hidden: true });
    rail.appendChild(railTip);
    const elapsedText = el(doc, "span", { className: "elapsed", "aria-hidden": "true" });
    const durationText = el(doc, "span", { className: "duration", "aria-hidden": "true" });
    const seek = el(doc, "div", { className: "seek" }, [
      rail,
      el(doc, "div", { className: "times" }, [elapsedText, durationText]),
    ]);

    // --- Transport -------------------------------------------------------------
    const shuffleBtn = iconButton(doc, "shuffle", "Shuffle", "sm", { "aria-pressed": "false" });
    const prevBtn = iconButton(doc, "prev", "Previous track", "");
    const playBtn = iconButton(doc, "play", "Play", "play");
    const nextBtn = iconButton(doc, "next", "Next track", "");
    const repeatBtn = iconButton(doc, "repeat", "Repeat: off", "sm", { "aria-pressed": "false" });
    const repeatBadge = el(doc, "span", { className: "badge", "aria-hidden": "true" });
    repeatBtn.appendChild(repeatBadge);
    const transport = el(doc, "div", { className: "transport" }, [prevBtn, playBtn, nextBtn]);

    const likeBtn = iconButton(doc, "heart", "Like", "sm like", { "aria-pressed": "false" });
    const muteBtn = iconButton(doc, "volume", "Mute", "sm");
    const volumeInput = el(doc, "input", {
      type: "range",
      min: "0",
      max: "100",
      step: "1",
      "aria-label": "Volume",
    });
    const volumeGroup = el(doc, "div", { className: "volume chrome" }, [muteBtn, volumeInput]);
    const queueBtn = iconButton(doc, "queue", "Show queue", "sm queue-toggle chrome", {
      "aria-expanded": "false",
      "aria-controls": "scx-queue",
    });
    const lyricsBtn = iconButton(doc, "lyrics", "Show lyrics", "sm lyrics-toggle chrome", {
      "aria-expanded": "false",
      "aria-controls": "scx-lyrics",
    });
    const controls = el(doc, "div", { className: "controls" }, [volumeGroup, lyricsBtn, queueBtn]);
    const modes = el(doc, "div", { className: "modes" }, [likeBtn, shuffleBtn, repeatBtn]);
    // Shown over the artwork on hover or keyboard focus (always on touch).
    const cover = el(doc, "div", { className: "cover chrome" }, [transport, modes]);
    art.appendChild(cover);

    const meta = el(doc, "div", { className: "meta" }, [titleRow, artist, seek, controls]);
    const stage = el(doc, "main", { className: "stage" }, [artWrap, meta]);
    const notice = el(doc, "div", { className: "notice", role: "status", "aria-live": "polite", hidden: true });
    const live = el(doc, "div", {
      className: "sr",
      "aria-live": "polite",
      style: "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)",
    });

    // --- Visuals editor ------------------------------------------------------
    const editor = buildEditor();

    const fg = el(doc, "div", { className: "fg" }, [top, stage]);
    const player = el(
      doc,
      "div",
      {
        className: "player",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "scx-player-title",
        "aria-describedby": "scx-player-artist",
        tabindex: "-1",
      },
      [bg, fg, bigClock, editor.node, notice, live]
    );
    artist.id = "scx-player-artist";
    root.append(style, player);
    const editorFade = NS.vanishing(editor.node, { opacity: 0, transform: "translateY(-10px) scale(.95)" });
    const noticeFade = NS.vanishing(notice, { opacity: 0 }, () => {
      notice.textContent = "";
    });

    // --- Sleep timer -----------------------------------------------------------
    const sleep = NS.createSleepControl({
      document: doc,
      player,
      root,
      onPick: options.onSleepPick,
      onMenuChange: () => {
        wakeCursor();
        scheduleIdle();
      },
    });
    topTools.insertBefore(sleep.button, visualsBtn);
    player.insertBefore(sleep.menu, notice);

    // --- Queue -----------------------------------------------------------------
    const queue = NS.createQueuePanel({
      document: doc,
      player,
      root,
      onAction: options.onQueueAction,
      onMove: options.onQueueMove,
      onClear: options.onQueueClear,
      canWait: options.canQueueWait,
      onScroll: options.onQueueScroll,
      onKeyboardMove: () => {
        focusByPointer = false;
      },
      onMenuChange: () => {
        wakeCursor();
        scheduleIdle();
      },
    });
    fg.appendChild(queue.node);
    player.insertBefore(queue.menu, notice);
    queueBtn.addEventListener("click", () => options.onQueueToggle(!queue.isOpen()));

    // --- Lyrics ----------------------------------------------------------------
    const lyrics = NS.createLyricsPanel({
      document: doc,
      player,
      onSeek: (seconds) => options.onIntent("seek", seconds),
      onRetry: options.onLyricsRetry,
      onFileChoosing: () => options.onLyricsFileChoosing(),
      onFileChosen: options.onLyricsFile,
      onFileDrop: options.onLyricsFileDrop,
    });
    fg.appendChild(lyrics.node);
    lyricsBtn.addEventListener("click", () => options.onLyricsToggle(!lyrics.isOpen()));

    let stageGlide = null;

    /** The stage glides to its new place when a panel below it appears or leaves. */
    function setPanelOpen(panel, button, name, open, animate) {
      const other = panel === queue ? lyrics : queue;
      const from = artWrap.getBoundingClientRect().top;
      if (stageGlide) {
        stageGlide.cancel();
        stageGlide = null;
      }
      panel.setOpen(open, animate);
      if (animate && !player.classList.contains("reduced")) {
        const shift = from - artWrap.getBoundingClientRect().top;
        if (Math.abs(shift) >= 1) {
          stageGlide = stage.animate([{ transform: `translateY(${shift / NS.zoomOf(stage)}px)` }, { transform: "none" }], GLIDE);
          panel.travel(shift);
        } else if (open) {
          other.travel(0); // one panel replaces the other: the stage stays, so it fades in place
        }
      }
      const label = `${open ? "Hide" : "Show"} ${name}`;
      button.setAttribute("aria-expanded", String(open));
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
    }

    const setQueueOpen = (open, animate) => setPanelOpen(queue, queueBtn, "queue", open, animate);
    const setLyricsOpen = (open, animate) => setPanelOpen(lyrics, lyricsBtn, "lyrics", open, animate);

    function buildEditor() {
      const closeEditor = iconButton(doc, "close", "Close visuals");
      const reset = el(doc, "button", { type: "button", className: "reset", "aria-label": "Reset visuals", text: "Reset" });
      const head = el(doc, "div", { className: "editor-head" }, [
        el(doc, "h2", { id: "scx-visuals-title", text: "Visuals" }),
        reset,
        closeEditor,
      ]);

      const colorInputs = new Map();
      const palette = el(doc, "div", { className: "palette", role: "radiogroup", "aria-labelledby": "scx-colors-title" }, [
        el(doc, "span", { id: "scx-colors-title", text: "Colors" }),
      ]);
      for (const [id, label] of Object.entries(options.labels.colors)) {
        const input = el(doc, "input", { type: "radio", name: "scx-colors", value: id });
        const card = el(doc, "span", { className: "card" }, [
          el(doc, "span", { className: `swatch swatch-${id}` }),
          el(doc, "span", { className: "label", text: label }),
        ]);
        const title = id === "theme" ? "Use your Toolkit theme's colors" : "Use the track cover's colors";
        palette.appendChild(el(doc, "label", { className: "choice", title }, [input, card]));
        colorInputs.set(id, input);
      }

      const bgInputs = new Map();
      const bgThumbs = {};
      const bgName = el(doc, "span", { className: "current", "aria-hidden": "true" });
      const bgChoices = el(doc, "div", { className: "choices backgrounds" });
      for (const id of Object.keys(BACKGROUND_SHORT)) {
        const name = options.labels.backgrounds[id] || id;
        const input = el(doc, "input", { type: "radio", name: "scx-bg", value: id, "aria-label": name });
        const thumbNode = el(doc, "div", { className: `thumbnail thumb-${id}` });
        bgThumbs[id] = thumbNode;
        const card = el(doc, "span", { className: "card" }, [
          thumbNode,
          el(doc, "span", { className: "label", text: BACKGROUND_SHORT[id] }),
        ]);
        bgChoices.appendChild(el(doc, "label", { className: "choice", title: name }, [input, card]));
        bgInputs.set(id, input);
      }
      const imageHint = el(doc, "p", { className: "hint" });
      const imageFile = el(doc, "input", {
        type: "file",
        accept: "image/jpeg,image/png,image/webp",
        hidden: true,
        tabindex: "-1",
      });
      const imageChoose = el(doc, "button", { type: "button", className: "image-btn", text: "Choose image" });
      const imageRemove = el(doc, "button", { type: "button", className: "image-btn", text: "Remove", hidden: true });
      const imageStatus = el(doc, "p", { className: "hint image-status", role: "status", "aria-live": "polite" });
      const imageRow = el(doc, "div", { className: "image-row", hidden: true }, [
        imageHint,
        el(doc, "div", { className: "image-actions" }, [imageChoose, imageRemove]),
        imageStatus,
        imageFile,
      ]);

      const motionInputs = new Map();
      const motionChoices = el(doc, "div", { className: "choices motion" });
      for (const id of Object.keys(options.labels.motions)) {
        const input = el(doc, "input", { type: "radio", name: "scx-motion", value: id });
        const glyph = icon(doc, id);
        glyph.classList.add("glyph");
        const card = el(doc, "span", { className: "card" }, [
          glyph,
          el(doc, "span", { className: "label", text: options.labels.motions[id] || id }),
        ]);
        motionChoices.appendChild(el(doc, "label", { className: "choice" }, [input, card]));
        motionInputs.set(id, input);
      }

      function slider(key, label, min, max, step, format, name) {
        const id = `scx-${key}`;
        const input = el(doc, "input", { type: "range", id, min, max, step, "aria-label": name });
        const rest = options.visualDefaults[key] * (key === "playerSpeed" ? 100 : 1);
        input.style.setProperty("--rest", String((rest - min) / (max - min)));
        const output = el(doc, "output", { for: id });
        const field = el(doc, "div", { className: "field" }, [
          el(doc, "label", { for: id, text: label }),
          input,
          output,
        ]);
        return { key, input, output, field, format };
      }
      const speed = slider("playerSpeed", "Speed", "50", "150", "5", (v) => `${Number((v / 100).toFixed(2))}×`);
      const intensity = slider("playerIntensity", "Intensity", "0", "100", "1", (v) => `${v}%`);
      const dim = slider("playerDim", "Dimming", "0", "100", "1", (v) => `${v}%`, "Background dimming");
      const size = slider("playerScale", "Player size", "75", "200", "5", (v) => `${v}%`);
      size.field.hidden = !CAN_SCALE;
      const sizeHint = el(doc, "p", { className: "hint", hidden: true });
      const audioHint = el(doc, "p", { className: "hint audio-hint", hidden: true });
      const keepInput = el(doc, "input", { type: "checkbox", id: "scx-keep-controls" });
      const keepField = el(doc, "div", { className: "field check" }, [
        keepInput,
        el(doc, "label", { for: "scx-keep-controls", text: "Keep controls visible" }),
      ]);

      // Clock: its own section, saved apart from the visuals.
      const clockInput = el(doc, "input", { type: "checkbox", id: "scx-clock" });
      const clockName = el(doc, "span", { className: "current", "aria-hidden": "true" });
      function clockChoices(key, title, labels) {
        const titleId = `scx-${key}-title`;
        const group = el(doc, "div", { className: "palette three", role: "radiogroup", "aria-labelledby": titleId }, [
          el(doc, "span", { id: titleId, text: title }),
        ]);
        const inputs = new Map();
        for (const [id, label, hint] of labels) {
          const input = el(doc, "input", { type: "radio", name: `scx-${key}`, value: id });
          const card = el(doc, "span", { className: "card" }, [el(doc, "span", { className: "label", text: label })]);
          group.appendChild(el(doc, "label", { className: "choice", title: hint || null }, [input, card]));
          inputs.set(id, input);
        }
        return { group, inputs };
      }
      const clockFormat = clockChoices("playerClockFormat", "Format", [
        ["auto", "Auto", "Follow your system clock"],
        ["12", "12-hour"],
        ["24", "24-hour"],
      ]);
      // Position: thumbnails like Background's, each a small drawing of the player.
      const clockPositionName = el(doc, "span", { className: "current", "aria-hidden": "true" });
      const clockPositionInputs = new Map();
      const clockPositionChoices = el(doc, "div", { className: "choices clock-positions" });
      for (const [id, label, name] of CLOCK_POSITIONS) {
        const input = el(doc, "input", { type: "radio", name: "scx-playerClockPosition", value: id, "aria-label": name });
        const parts = id === "idle" ? ["mini-clock", "mini-line"] : ["mini-clock", "mini-art", "mini-line", "mini-line short"];
        const thumb = el(doc, "div", { className: `thumbnail thumb-clock-${id}`, "aria-hidden": "true" },
          parts.map((part) => el(doc, "span", { className: part }))
        );
        const card = el(doc, "span", { className: "card" }, [thumb, el(doc, "span", { className: "label", text: label })]);
        clockPositionChoices.appendChild(el(doc, "label", { className: "choice", title: name }, [input, card]));
        clockPositionInputs.set(id, input);
      }
      const clockPosition = {
        group: el(doc, "div", { className: "clock-position", role: "radiogroup", "aria-labelledby": "scx-clock-position-title" }, [
          el(doc, "span", { className: "sub", id: "scx-clock-position-title", text: "Position" }),
          clockPositionName,
          clockPositionChoices,
        ]),
        inputs: clockPositionInputs,
        name: clockPositionName,
      };
      const clockScaleInput = el(doc, "input", {
        type: "range",
        id: "scx-clock-size",
        min: String(CLOCK_RANGE[0]),
        max: String(CLOCK_RANGE[1]),
        step: "5",
      });
      clockScaleInput.style.setProperty("--rest", String((100 - CLOCK_RANGE[0]) / (CLOCK_RANGE[1] - CLOCK_RANGE[0])));
      const clockScaleOutput = el(doc, "output", { for: "scx-clock-size" });
      const clockSecondsInput = el(doc, "input", { type: "checkbox", id: "scx-clock-seconds" });
      const clockHint = el(doc, "p", { className: "hint", hidden: true });
      const clockOptions = el(doc, "div", { className: "clock-options" }, [
        clockFormat.group,
        clockPosition.group,
        el(doc, "div", { className: "field" }, [
          el(doc, "label", { for: "scx-clock-size", text: "Clock size" }),
          clockScaleInput,
          clockScaleOutput,
        ]),
        el(doc, "div", { className: "field check flat" }, [
          clockSecondsInput,
          el(doc, "label", { for: "scx-clock-seconds", text: "Show seconds" }),
        ]),
        clockHint,
      ]);
      const clockSet = el(doc, "fieldset", { className: "clock-set" }, [
        el(doc, "legend", { text: "Clock" }),
        clockName,
        el(doc, "div", { className: "field check flat" }, [
          clockInput,
          el(doc, "label", { for: "scx-clock", text: "Show clock" }),
        ]),
        clockOptions,
      ]);

      const node = el(
        doc,
        "section",
        { className: "editor", id: "scx-visuals", "aria-labelledby": "scx-visuals-title", hidden: true },
        [
          head,
          palette,
          el(doc, "fieldset", {}, [el(doc, "legend", { text: "Background" }), bgName, bgChoices]),
          imageRow,
          dim.field,
          el(doc, "fieldset", {}, [el(doc, "legend", { text: "Motion" }), motionChoices]),
          audioHint,
          speed.field,
          intensity.field,
          size.field,
          sizeHint,
          keepField,
          clockSet,
        ]
      );

      return {
        node,
        closeEditor,
        colorInputs,
        bgInputs,
        bgThumbs,
        bgName,
        motionInputs,
        imageHint,
        imageRow,
        imageFile,
        imageChoose,
        imageRemove,
        imageStatus,
        audioHint,
        keepInput,
        clock: {
          input: clockInput,
          name: clockName,
          options: clockOptions,
          format: clockFormat.inputs,
          position: clockPosition.inputs,
          positionName: clockPosition.name,
          scaleInput: clockScaleInput,
          scaleOutput: clockScaleOutput,
          secondsInput: clockSecondsInput,
          hint: clockHint,
        },
        sliders: [speed, intensity, dim, size],
        sizeHint,
        speed,
        intensity,
        dim,
        reset,
      };
    }

    // ------------------------------------------------------------------------
    // Rendering

    function later(fn, ms) {
      const id = view.setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    }

    function clearLater(id) {
      if (id != null) {
        view.clearTimeout(id);
        timers.delete(id);
      }
    }

    function setButton(button, enabled, present) {
      button.hidden = present === false;
      button.disabled = !enabled;
    }

    function setLink(node, url, text, fallbackText) {
      const value = text || fallbackText;
      node.textContent = value;
      if (url) {
        node.setAttribute("href", url);
        node.removeAttribute("aria-disabled");
      } else {
        node.removeAttribute("href");
        node.setAttribute("aria-disabled", "true");
      }
      node.setAttribute("title", value);
    }

    function displayedElapsed() {
      if (scrub) {
        return scrub.value;
      }
      if (seekHold && snapshot && seekHold.identity === snapshot.identity && view.performance.now() < seekHold.until) {
        return seekHold.value;
      }
      return snapshot ? snapshot.elapsedSec : null;
    }

    function renderTime() {
      if (!snapshot) {
        return;
      }
      const duration = snapshot.durationSec;
      const elapsed = displayedElapsed();
      const known = typeof duration === "number" && duration > 0;
      const playingSmooth =
        !scrub && !seekHold && snapshot.playbackState === "playing" && known && !player.classList.contains("reduced");
      let fraction = known && typeof elapsed === "number" ? elapsed / duration : 0;
      if (playingSmooth) {
        // Bounded interpolation: animate toward the next expected tick only.
        fraction = Math.min(1, (elapsed + 1) / duration);
      }
      player.classList.toggle("ticking", playingSmooth);
      player.style.setProperty("--p", String(Math.min(1, Math.max(0, fraction))));
      elapsedText.textContent = util.formatClock(typeof elapsed === "number" ? elapsed : 0);
      durationText.textContent = util.formatClock(known ? duration : null);
      rail.setAttribute("aria-disabled", String(!snapshot.capabilities.seek));
      rail.setAttribute("aria-valuemax", String(known ? Math.round(duration) : 0));
      rail.setAttribute("aria-valuenow", String(Math.round(typeof elapsed === "number" ? elapsed : 0)));
      rail.setAttribute(
        "aria-valuetext",
        known
          ? `${util.spokenClock(elapsed || 0)} of ${util.spokenClock(duration)}`
          : `${util.spokenClock(elapsed || 0)}, duration unknown`
      );
    }

    function renderVolume() {
      if (!snapshot) {
        return;
      }
      const caps = snapshot.capabilities;
      volumeGroup.hidden = !caps.volume && !caps.mute;
      muteBtn.disabled = !caps.mute;
      const muted = snapshot.muted;
      setIcon(muteBtn, muted ? "muted" : "volume");
      muteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
      muteBtn.setAttribute("title", muted ? "Unmute" : "Mute");
      volumeInput.disabled = !caps.volume;
      volumeInput.hidden = !caps.volume;
      if (volumePreview == null) {
        const value = muted ? 0 : Math.round((snapshot.volume == null ? 1 : snapshot.volume) * 100);
        volumeInput.value = String(value);
        volumeInput.style.setProperty("--fill", `${value}%`);
      }
    }

    const moves = () => !player.classList.contains("reduced") && doc.visibilityState !== "hidden";

    /** Where the next cover comes from: 1 right, -1 left, 0 it only fades in. */
    let coverFrom = 0;
    let backUntil = 0;

    /** The waveform's bars grow back from left to right, each a little after the last. */
    function growWave(bars) {
      const total = bars.length * GROW_STEP_MS + GROW_BAR_MS;
      const frames = Array.from({ length: GROW_FRAMES + 1 }, (_, f) => {
        const at = (total * f) / GROW_FRAMES;
        const grown = bars.map((h, i) => {
          const part = Math.min(1, Math.max(0, (at - i * GROW_STEP_MS) / GROW_BAR_MS));
          return h * (0.06 + 0.94 * (1 - (1 - part) ** 3));
        });
        return { d: `path("${wavePath(grown)}")` };
      });
      wavePathNode.animate(frames, { duration: total });
    }

    /** The title and artist roll up and the waveform grows back; the cover follows in setArt. */
    function turnTrack() {
      coverFrom = view.performance.now() < backUntil ? -1 : 1;
      backUntil = 0;
      if (!moves()) {
        return;
      }
      const roll = [{ opacity: 0, transform: "translateY(110%)" }, { opacity: 1, transform: "none" }];
      title.animate(roll, TEXT_IN);
      artist.animate(roll, { ...TEXT_IN, delay: 70 });
      growWave(waveBars(snapshot.identity));
    }

    function render(next) {
      const prev = snapshot;
      snapshot = next;
      if (!next) {
        return;
      }
      if (!prev || prev.identity !== next.identity) {
        cancelScrub();
        seekHold = null;
        wavePathNode.setAttribute("d", wavePath(waveBars(next.identity)));
        if (prev) {
          turnTrack();
        }
        if (prev && next.title) {
          live.textContent = `Now playing: ${next.title}${next.artist ? ` by ${next.artist}` : ""}`;
        }
      }
      setLink(titleLink, next.trackUrl, next.title, "Untitled track");
      setLink(artist, next.artistUrl, next.artist, "Unknown artist");
      bigTitle.textContent = next.title || "Untitled track";
      bigArtist.textContent = next.artist || "Unknown artist";

      const caps = next.capabilities;
      const playing = next.playbackState === "playing";
      player.classList.toggle("paused", !playing);
      setIcon(playBtn, playing ? "pause" : "play");
      playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
      playBtn.setAttribute("title", playing ? "Pause" : "Play");
      playBtn.disabled = !caps.toggle;
      setButton(prevBtn, caps.prev);
      setButton(nextBtn, caps.next);
      setButton(shuffleBtn, caps.shuffle, next.shuffled != null);
      shuffleBtn.setAttribute("aria-pressed", String(Boolean(next.shuffled)));
      setButton(repeatBtn, caps.repeat, next.repeatMode != null);
      const mode = next.repeatMode || "none";
      repeatBtn.setAttribute("aria-pressed", String(mode !== "none"));
      repeatBtn.setAttribute("aria-label", `Repeat: ${mode === "none" ? "off" : mode === "one" ? "one track" : "all"}`);
      repeatBtn.setAttribute("title", repeatBtn.getAttribute("aria-label"));
      repeatBadge.textContent = mode === "one" ? "1" : "";
      setButton(likeBtn, caps.like, next.liked != null);
      likeBtn.setAttribute("aria-pressed", String(Boolean(next.liked)));
      setIcon(likeBtn, next.liked ? "heartFilled" : "heart");
      if (next.liked && prev && prev.identity === next.identity && prev.liked === false && moves()) {
        likeBtn.querySelector("svg").animate([{ transform: "scale(.3)" }, { transform: "none" }], HEART);
        likeBtn.animate([{ opacity: 0.9, transform: "scale(.4)" }, { opacity: 0, transform: "scale(1.7)" }], RING);
      }
      renderTime();
      renderVolume();
      if (!playing) {
        reveal(false);
      } else {
        scheduleIdle();
      }
    }

    // --- Artwork crossfade ------------------------------------------------------

    /**
     * Show an already decoded image (or null for the placeholder).
     * @param {HTMLImageElement|null} img
     * @param {string|null} key
     */
    function setArt(img, key) {
      if (destroyed) {
        return;
      }
      if (key && key === artKey) {
        return;
      }
      artKey = key || null;
      const slide = moves() ? coverFrom * 18 : 0;
      for (const old of artImages) {
        old.classList.remove("on");
        if (slide) {
          old.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${-slide}%) scale(.9)` }], COVER_OUT);
        }
      }
      const outgoing = artImages;
      artImages = [];
      // The Idle clock's cover: the same, already loaded, picture.
      const bigImg = bigArt.querySelector("img");
      if (bigImg) {
        bigImg.remove();
      }
      if (img && img.src) {
        bigArt.appendChild(el(doc, "img", { alt: "", src: img.src, draggable: false }));
      }
      if (img) {
        img.className = "art-img";
        img.alt = "";
        img.draggable = false;
        art.insertBefore(img, cover);
        artImages.push(img);
        if (slide) {
          img.animate([{ transform: `translateX(${slide}%) scale(.9)`, filter: "blur(8px)" }, { transform: "none", filter: "blur(0)" }], COVER_IN);
        }
        coverFrom = 0;
        // Next frame so the transition runs from opacity 0.
        view.requestAnimationFrame(() => {
          if (!destroyed && artImages.includes(img)) {
            img.classList.add("on");
          }
        });
      }
      later(() => {
        for (const old of outgoing) {
          old.remove();
          old.removeAttribute("src");
        }
      }, 320);
    }

    let artSource = null;
    function renderBlurThumb() {
      const thumbBlur = editor.bgThumbs.blur;
      const current = thumbBlur.firstElementChild;
      if (!editorOpen || (current && current.dataset.src === artSource)) {
        return;
      }
      thumbBlur.replaceChildren();
      if (artSource) {
        const img = el(doc, "img", { alt: "", "data-src": artSource });
        img.crossOrigin = "anonymous";
        img.src = artSource;
        thumbBlur.appendChild(img);
      }
    }

    function setArtSource(url) {
      artSource = url || null;
      renderBlurThumb();
    }

    // --- Visual settings ---------------------------------------------------------

    /**
     * Size the stage and the panel below it together. Enlarging stops where
     * the player with its lyrics still fits the window; the same limit holds
     * with the panels closed, so opening one never changes the size.
     * @param {boolean} [smooth] ease to the new size; a window resize does not
     */
    let sizingTimer = null;
    function applyScale(smooth) {
      const wanted = CAN_SCALE && visual ? (visual.playerScale || 100) / 100 : 1;
      const width = player.clientWidth;
      const height = player.clientHeight;
      if (!width || !height) {
        return; // not laid out yet; the observer calls again
      }
      const wide = width >= FIT.wide.width;
      const fit = wide ? FIT.wide : FIT.stacked;
      const limit = Math.max(1, Math.min(width / fit.width, (height - FIT.top) / fit.height));
      const scale = Math.min(wanted, limit);
      const before = player.style.getPropertyValue("--scale");
      if (smooth && before && before !== scale.toFixed(3) && !player.classList.contains("reduced")) {
        player.classList.add("sizing");
        clearLater(sizingTimer);
        sizingTimer = later(() => player.classList.remove("sizing"), SIZING_MS);
      }
      player.style.setProperty("--scale", scale.toFixed(3));
      player.classList.toggle("stacked", width / scale < FIT.wide.width);
      const capped = wanted > scale + 0.005;
      editor.sizeHint.hidden = !capped;
      editor.sizeHint.textContent = capped ? `This window has room for ${Math.floor(scale * 100)}%.` : "";
    }
    const sizeObserver = new view.ResizeObserver(() => applyScale(false));
    sizeObserver.observe(player);

    function setVisualSettings(next, extra) {
      visual = { ...next };
      applyScale(true);
      imageAvailable = Boolean(extra && extra.imageAvailable);
      imageMissing = Boolean(extra && extra.imageMissing);
      for (const [id, input] of editor.bgInputs) {
        input.checked = id === next.playerBackground;
      }
      for (const [id, input] of editor.colorInputs) {
        input.checked = id === next.playerColors;
      }
      editor.node.dataset.colors = next.playerColors; // recolours the thumbnails
      for (const [id, input] of editor.motionInputs) {
        input.checked = id === next.playerMotion;
      }
      editor.bgName.textContent = options.labels.backgrounds[next.playerBackground] || "";
      renderEditorState();
      for (const s of editor.sliders) {
        const raw = s.key === "playerSpeed" ? Math.round(next[s.key] * 100) : next[s.key];
        if (doc.activeElement !== host || root.activeElement !== s.input) {
          s.input.value = String(raw);
        }
        s.output.textContent = s.format(raw);
        const min = Number(s.input.min);
        const max = Number(s.input.max);
        s.input.style.setProperty("--at", String((raw - min) / (max - min)));
      }
      const imageSelected = next.playerBackground === "image";
      editor.imageRow.hidden = !imageSelected;
      editor.imageHint.textContent = imageAvailable
        ? "Your image stays on this device."
        : "No image yet, so Glow is shown. JPEG, PNG or WebP, up to 10 MB; it stays on this device.";
      editor.imageChoose.textContent = imageAvailable ? "Replace" : "Choose image";
      editor.imageRemove.hidden = !imageAvailable;
      const thumbImage = editor.bgThumbs.image;
      if (!imageAvailable) {
        thumbImage.classList.add("empty");
        thumbImage.replaceChildren(icon(doc, "add"));
      }
    }

    function setImagePreview(canvas) {
      const thumbImage = editor.bgThumbs.image;
      thumbImage.classList.toggle("empty", !canvas);
      thumbImage.replaceChildren();
      if (canvas) {
        thumbImage.appendChild(canvas);
      } else {
        thumbImage.appendChild(icon(doc, "add"));
      }
    }

    function setGlowColor(rgb) {
      const value = rgb ? `${rgb.r} ${rgb.g} ${rgb.b}` : "255 85 0";
      editor.node.style.setProperty("--c", value);
      player.style.setProperty("--halo", value);
    }

    /**
     * The playing row's bars keep the motion's beat.
     * @param {number|null} kick 0–1, null when nothing moves
     */
    function pulse(kick) {
      const bars = queue.isOpen() ? root.querySelector(".queue-row.active .queue-bars") : null;
      if (bars) {
        bars.style.transform = kick == null ? "" : `scaleY(${(0.5 + 0.5 * kick).toFixed(3)})`;
      }
    }

    artWrap.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse" || !moves()) {
        return;
      }
      const box = artWrap.getBoundingClientRect();
      const at = (value, from, size) => ((value - from) / size - 0.5) * 2 * TILT_DEG;
      art.style.setProperty("--tilt-y", `${at(event.clientX, box.left, box.width).toFixed(2)}deg`);
      art.style.setProperty("--tilt-x", `${(-at(event.clientY, box.top, box.height)).toFixed(2)}deg`);
    });
    artWrap.addEventListener("pointerleave", () => {
      art.style.removeProperty("--tilt-x");
      art.style.removeProperty("--tilt-y");
    });

    /** Still has no speed or intensity, and Reset only works once something differs. */
    function renderEditorState() {
      const still = visual.playerMotion === "still";
      for (const s of [editor.speed, editor.intensity]) {
        s.input.disabled = still;
        s.field.classList.toggle("off", still);
      }
      const defaults = options.visualDefaults;
      editor.reset.disabled = Object.keys(defaults).every((key) => visual[key] === defaults[key]);
    }

    function emitVisual(partial, commit) {
      visual = { ...visual, ...partial };
      renderEditorState();
      if ("playerScale" in partial) {
        applyScale(true);
      }
      options.onVisualChange(partial, commit);
    }

    for (const [id, input] of editor.bgInputs) {
      input.addEventListener("change", () => {
        if (!input.checked) {
          return;
        }
        emitVisual({ playerBackground: id }, true);
        // Picking Image with none saved goes straight to choosing one.
        if (id === "image" && imageMissing) {
          chooseImage();
        }
      });
    }

    // --- Device-local image: chosen and removed here, kept by the controller ---
    let imageBusy = false;
    function setImageStatus(message, tone) {
      editor.imageStatus.textContent = message || "";
      if (tone) {
        editor.imageStatus.dataset.tone = tone;
      } else {
        delete editor.imageStatus.dataset.tone;
      }
    }
    function chooseImage() {
      if (!imageBusy) {
        options.onFileChoosing();
        editor.imageFile.click();
      }
    }
    editor.imageFile.addEventListener("cancel", () => options.onFileDialogClosed());
    editor.imageChoose.addEventListener("click", chooseImage);
    editor.imageFile.addEventListener("change", () => {
      const file = editor.imageFile.files && editor.imageFile.files[0];
      editor.imageFile.value = "";
      options.onFileDialogClosed();
      if (!file || imageBusy) {
        return;
      }
      imageBusy = true;
      editor.imageChoose.disabled = true;
      setImageStatus("Preparing image…");
      Promise.resolve()
        .then(() => options.onImageFile(file))
        .then(
          () => setImageStatus("Saved."),
          (error) => setImageStatus((error && error.message) || "This image could not be used.", "error")
        )
        .finally(() => {
          imageBusy = false;
          editor.imageChoose.disabled = false;
        });
    });
    editor.imageRemove.addEventListener("click", () => {
      Promise.resolve()
        .then(() => options.onImageRemove())
        .then(
          () => {
            setImageStatus("Image removed.");
            editor.imageChoose.focus();
          },
          (error) => setImageStatus((error && error.message) || "The image could not be removed.", "error")
        );
    });
    for (const [id, input] of editor.colorInputs) {
      input.addEventListener("change", () => input.checked && emitVisual({ playerColors: id }, true));
    }
    for (const [id, input] of editor.motionInputs) {
      input.addEventListener("change", () => {
        if (input.checked) {
          emitVisual({ playerMotion: id }, true);
        }
      });
    }
    for (const s of editor.sliders) {
      const read = () => {
        const raw = Number(s.input.value);
        s.output.textContent = s.format(raw);
        const min = Number(s.input.min);
        const max = Number(s.input.max);
        s.input.style.setProperty("--at", String((raw - min) / (max - min)));
        return s.key === "playerSpeed" ? raw / 100 : raw;
      };
      s.input.addEventListener("input", () => emitVisual({ [s.key]: read() }, false));
      s.input.addEventListener("change", () => emitVisual({ [s.key]: read() }, true));
    }
    editor.reset.addEventListener("click", () => {
      options.onResetVisuals();
      focusBackground(); // Reset is disabled now and would drop the focus
    });

    function focusBackground() {
      const checked = [...editor.bgInputs.values()].find((input) => input.checked);
      (checked || editor.closeEditor).focus();
    }

    // Every motion follows the sound where the page lets it be read,
    // and keeps a beat of its own where it doesn't. Say which, while it plays.
    let audioHintTimer = null;
    let audioHintWas = null;
    function renderAudioHint() {
      clearLater(audioHintTimer);
      audioHintTimer = null;
      const status = editorOpen && options.audioStatus ? options.audioStatus() : null;
      // The first frames have no sound yet: believe "can't be read" the second time.
      const shown = status === "synthetic" && audioHintWas !== "synthetic" ? null : status;
      audioHintWas = status;
      editor.audioHint.hidden = !shown;
      editor.audioHint.textContent = shown ? AUDIO_HINTS[shown] : "";
      if (editorOpen) {
        audioHintTimer = later(renderAudioHint, AUDIO_HINT_MS);
      }
    }

    let keepControls = false;
    function setKeepControls(keep) {
      keepControls = keep === true;
      editor.keepInput.checked = keepControls;
      if (clock) {
        renderClockEditor();
      }
      scheduleIdle();
    }
    editor.keepInput.addEventListener("change", () => {
      setKeepControls(editor.keepInput.checked);
      options.onKeepControls(keepControls);
    });

    // --- Clock ---------------------------------------------------------------------

    let clock = null; // the clock settings, sanitized
    let clockTimer = null;

    /** True when the clock shows 24-hour time: its own choice, or the system's. */
    function clockIs24() {
      if (clock.playerClockFormat !== "auto") {
        return clock.playerClockFormat === "24";
      }
      try {
        const resolved = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions();
        return resolved.hourCycle ? resolved.hourCycle === "h23" || resolved.hourCycle === "h24" : resolved.hour12 === false;
      } catch {
        return true;
      }
    }

    function renderClock() {
      clearLater(clockTimer);
      clockTimer = null;
      if (!clock || !clock.playerClock || destroyed) {
        return;
      }
      const now = new Date();
      const is24 = clockIs24();
      const pad = (n) => String(n).padStart(2, "0");
      const hours = now.getHours();
      const hh = is24 ? pad(hours) : String(hours % 12 || 12);
      const time = `${hh}:${pad(now.getMinutes())}${clock.playerClockSeconds ? `:${pad(now.getSeconds())}` : ""}`;
      const marker = is24 ? "" : hours < 12 ? "AM" : "PM";
      for (const [timeNode, markerNode] of [[clockTime, clockMarker], [bigTime, bigMarker]]) {
        timeNode.textContent = time;
        markerNode.textContent = marker;
        markerNode.hidden = !marker;
      }
      const label = `${hh}:${pad(now.getMinutes())}${marker ? ` ${marker}` : ""}. Switch to ${is24 ? "12" : "24"}-hour`;
      if (clockBtn.getAttribute("aria-label") !== label) {
        clockBtn.setAttribute("aria-label", label);
        clockBtn.setAttribute("title", `Switch to ${is24 ? "12" : "24"}-hour`);
      }
      // The next second, or the next minute; a little late rather than early.
      const wait = clock.playerClockSeconds
        ? 1000 - now.getMilliseconds()
        : 60000 - now.getSeconds() * 1000 - now.getMilliseconds();
      clockTimer = later(renderClock, wait + 20);
    }

    function renderClockEditor() {
      const c = editor.clock;
      const on = clock.playerClock;
      c.input.checked = on;
      c.options.hidden = !on; // the panel stays short until the clock is wanted
      for (const [id, input] of c.format) {
        input.checked = id === clock.playerClockFormat;
        input.disabled = !on;
      }
      for (const [id, input] of c.position) {
        input.checked = id === clock.playerClockPosition;
        input.disabled = !on;
      }
      if (doc.activeElement !== host || root.activeElement !== c.scaleInput) {
        c.scaleInput.value = String(clock.playerClockScale);
      }
      renderClockScale(clock.playerClockScale);
      c.scaleInput.disabled = !on;
      c.secondsInput.checked = clock.playerClockSeconds;
      c.secondsInput.disabled = !on;
      c.name.textContent = on ? `${clockIs24() ? "24" : "12"}-hour` : "Off";
      c.positionName.textContent = (CLOCK_POSITIONS.find(([id]) => id === clock.playerClockPosition) || [])[2] || "";
      const idleHint = on && clock.playerClockPosition === "idle";
      c.hint.hidden = !idleHint;
      c.hint.textContent = idleHint
        ? keepControls
          ? "Shows large once the controls fade, which Keep controls visible stops. Until then it sits in the top bar."
          : "Shows large once the controls fade while a track plays. Until then it sits in the top bar."
        : "";
    }

    function renderClockScale(value) {
      const c = editor.clock;
      c.scaleOutput.textContent = `${value}%`;
      c.scaleInput.style.setProperty("--at", String((value - CLOCK_RANGE[0]) / (CLOCK_RANGE[1] - CLOCK_RANGE[0])));
      if (player.style.getPropertyValue("--clock-scale") !== String(value / 100)) {
        player.style.setProperty("--clock-scale", String(value / 100));
      }
    }

    /** Apply clock settings from storage or from the panel. */
    function setClock(next) {
      if (clock && Object.keys(next).every((key) => next[key] === clock[key])) {
        return; // an echo of our own save, or another setting changed
      }
      const first = !clock;
      clock = { ...next };
      const on = clock.playerClock;
      const inTitle = on && clock.playerClockPosition === "title";
      const home = inTitle ? meta : top;
      const arrive = !first && moves() && (clockBtn.hidden === on || (on && clockBtn.parentNode !== home)) ? leaveClock() : null;
      clockBtn.hidden = !on;
      clockBtn.classList.toggle("in-title", inTitle);
      if (clockBtn.parentNode !== home) {
        home.insertBefore(clockBtn, inTitle ? meta.firstChild : top.lastChild);
      }
      player.classList.toggle("clock-on", on);
      player.classList.toggle("clock-idle", on && clock.playerClockPosition === "idle");
      renderClockEditor();
      renderClock();
      if (arrive) {
        arrive();
      }
    }

    let clockAnimations = [];

    /**
     * The clock is about to move, come or go. A copy of it fades out where it
     * stood; the returned function, called once it has moved, fades the clock
     * in and lets what it pushed aside glide to its new place.
     */
    function leaveClock() {
      const blocks = [artWrap, ...meta.children].filter((node) => node !== clockBtn);
      const topOf = (node) => node.getBoundingClientRect().top;
      const before = blocks.map(topOf);
      const box = clockBtn.getBoundingClientRect();
      if (box.width > 0) {
        fadeClockCopy(box);
      }
      for (const anim of clockAnimations) {
        anim.cancel();
      }
      return () => {
        clockAnimations = [];
        blocks.forEach((node, i) => {
          const shift = (before[i] - topOf(node)) / NS.zoomOf(node);
          if (Math.abs(shift) >= 1 && node.getClientRects().length) {
            clockAnimations.push(node.animate([{ translate: `0 ${shift}px` }, { translate: "none" }], GLIDE));
          }
        });
        clockAnimations.push(clockBtn.animate([{ opacity: 0 }, {}], { duration: 250, delay: 120, fill: "backwards" }));
      };
    }

    function fadeClockCopy(box) {
      const zoom = NS.zoomOf(clockBtn);
      const frame = player.getBoundingClientRect();
      const copy = clockBtn.cloneNode(true);
      copy.className = "clock-copy";
      copy.inert = true;
      copy.setAttribute("aria-hidden", "true");
      for (const [from, to] of [[clockBtn, copy], [clockBtn.lastChild, copy.lastChild]]) {
        const look = view.getComputedStyle(from);
        for (const key of ["fontSize", "fontWeight", "letterSpacing", "lineHeight", "padding", "gap"]) {
          to.style[key] = look[key];
        }
      }
      copy.style.zoom = String(zoom);
      copy.style.left = `${(box.left - frame.left) / zoom}px`;
      copy.style.top = `${(box.top - frame.top) / zoom}px`;
      player.insertBefore(copy, editor.node);
      const opacity = view.getComputedStyle(clockBtn).opacity;
      copy.animate({ opacity: [opacity, 0] }, { duration: 180, easing: "ease-in", fill: "forwards" }).onfinish = () => copy.remove();
    }

    /** Choosing Idle shows the large clock for a moment, open panel or not. */
    let clockPreviewTimer = null;
    function previewIdleClock(show) {
      clearLater(clockPreviewTimer);
      clockPreviewTimer = null;
      player.classList.toggle("clock-preview", show);
      if (show) {
        clockPreviewTimer = later(() => previewIdleClock(false), CLOCK_PREVIEW_MS);
      }
    }

    function emitClock(partial, commit) {
      if ("playerClockPosition" in partial || partial.playerClock === false) {
        previewIdleClock(partial.playerClockPosition === "idle");
      }
      setClock({ ...clock, ...partial });
      if (commit) {
        options.onClockChange(partial);
      }
    }

    clockBtn.addEventListener("click", () => emitClock({ playerClockFormat: clockIs24() ? "12" : "24" }, true));
    editor.clock.input.addEventListener("change", () => emitClock({ playerClock: editor.clock.input.checked }, true));
    editor.clock.secondsInput.addEventListener("change", () =>
      emitClock({ playerClockSeconds: editor.clock.secondsInput.checked }, true)
    );
    for (const [key, inputs] of [["playerClockFormat", editor.clock.format], ["playerClockPosition", editor.clock.position]]) {
      for (const [id, input] of inputs) {
        input.addEventListener("change", () => input.checked && emitClock({ [key]: id }, true));
      }
    }
    // Live while dragging, saved on release.
    editor.clock.scaleInput.addEventListener("input", () => renderClockScale(Number(editor.clock.scaleInput.value)));
    editor.clock.scaleInput.addEventListener("change", () =>
      emitClock({ playerClockScale: Number(editor.clock.scaleInput.value) }, true)
    );

    function setEditorOpen(open, focusTarget) {
      editorOpen = Boolean(open);
      audioHintWas = null;
      renderAudioHint();
      if (editorOpen) {
        editorFade.show();
      } else {
        editorFade.hide(moves());
      }
      visualsBtn.setAttribute("aria-expanded", String(editorOpen));
      wakeCursor();
      if (editorOpen) {
        renderBlurThumb();
        reveal(true);
        focusBackground();
      } else if (focusTarget !== false) {
        const back = root.activeElement !== visualsBtn;
        visualsBtn.focus();
        // Keys used in the panel don't make its button one the keyboard reached.
        focusByPointer = focusByPointer || (back && visualsByPointer);
      }
      scheduleIdle();
    }
    visualsBtn.addEventListener("click", () => setEditorOpen(!editorOpen));
    editor.closeEditor.addEventListener("click", () => setEditorOpen(false));

    // ------------------------------------------------------------------------
    // Transport + navigation events

    closeBtn.addEventListener("click", () => options.onClose());
    miniBtn.addEventListener("click", () => options.onMini());
    // The player is a fullscreen view. If the browser kept it out of fullscreen
    // (it opened without a click), a double-click on empty background enters
    // it. Only the background and the empty layout boxes count: never text,
    // the cover, controls or any panel.
    const emptyAreas = new Set([player, fg, top, stage, bigClock]);
    player.addEventListener("dblclick", (event) => {
      const target = event.composedPath()[0];
      if (!(emptyAreas.has(target) || bg.contains(target) || target.classList?.contains("top-group"))) {
        return;
      }
      event.preventDefault();
      options.onEnterFullscreen();
    });
    playBtn.addEventListener("click", () => options.onIntent("toggle"));
    prevBtn.addEventListener("click", () => {
      backUntil = view.performance.now() + BACK_MS;
      options.onIntent("prev");
    });
    nextBtn.addEventListener("click", () => options.onIntent("next"));
    shuffleBtn.addEventListener("click", () => options.onIntent("shuffle"));
    repeatBtn.addEventListener("click", () => options.onIntent("repeat"));
    likeBtn.addEventListener("click", () => options.onIntent("like"));
    muteBtn.addEventListener("click", () => options.onIntent("mute"));

    function onLinkClick(target) {
      return (event) => {
        const node = event.currentTarget;
        if (!node.hasAttribute("href")) {
          event.preventDefault();
          return;
        }
        // Modified / middle clicks keep the browser's own behaviour (new tab).
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
          return;
        }
        event.preventDefault();
        options.onNavigate(target);
      };
    }
    titleLink.addEventListener("click", onLinkClick("track"));
    artist.addEventListener("click", onLinkClick("artist"));

    // Volume follows the slider while it moves, like the slider in SoundCloud's
    // bar. `volumePreview` keeps a late snapshot from moving the thumb mid-drag.
    let volumeSent = null;
    function sendVolume(percent) {
      if (percent !== volumeSent) {
        volumeSent = percent;
        options.onIntent("volume", percent / 100);
      }
    }
    volumeInput.addEventListener("input", () => {
      volumePreview = Number(volumeInput.value);
      volumeInput.style.setProperty("--fill", `${volumePreview}%`);
      sendVolume(volumePreview);
    });
    volumeInput.addEventListener("change", () => {
      sendVolume(Number(volumeInput.value));
      volumePreview = null;
      volumeSent = null;
    });
    // The wheel follows how far it turned, not how many events it sent: a
    // trackpad sends dozens for one gesture. One mouse notch is about 5%.
    let wheelSum = 0;
    let wheelTimer = null;
    volumeGroup.addEventListener(
      "wheel",
      (event) => {
        if (volumeInput.disabled || volumeInput.hidden || !event.deltaY) {
          return;
        }
        event.preventDefault();
        wheelSum -= event.deltaY * (event.deltaMode === 1 ? VOLUME_WHEEL_LINE_PX : 1);
        const steps = Math.trunc(wheelSum / VOLUME_WHEEL_PX);
        view.clearTimeout(wheelTimer);
        wheelTimer = view.setTimeout(() => {
          wheelTimer = null;
          wheelSum = 0;
          volumePreview = null;
          volumeSent = null;
        }, VOLUME_WHEEL_IDLE_MS);
        if (!steps) {
          return;
        }
        const from = volumePreview == null ? Number(volumeInput.value) : volumePreview;
        const next = Math.min(100, Math.max(0, from + steps));
        // Against the stop nothing is saved up: turning back answers at once.
        wheelSum = next === from + steps ? wheelSum - steps * VOLUME_WHEEL_PX : 0;
        volumePreview = next;
        volumeInput.value = String(next);
        volumeInput.style.setProperty("--fill", `${next}%`);
        sendVolume(next);
      },
      { passive: false }
    );

    // --- Seek rail (pointer + keyboard) -------------------------------------------

    function railValueAt(clientX) {
      const rect = rail.getBoundingClientRect();
      const duration = snapshot && snapshot.durationSec;
      if (!rect.width || !duration) {
        return null;
      }
      return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * duration;
    }

    /** Where the mouse rests over the rail (clientX), for the time shown above it. */
    let hoverX = null;
    function renderTip() {
      const duration = snapshot && snapshot.durationSec;
      const value = scrub ? scrub.value : hoverX == null ? null : railValueAt(hoverX);
      const shown = value != null && duration > 0 && snapshot.capabilities.seek;
      railTip.hidden = !shown;
      rail.classList.toggle("peeking", Boolean(shown && !scrub));
      if (shown) {
        railTip.textContent = util.formatClock(value);
        for (const node of [railTip, peek]) {
          node.style.setProperty("--at", String(Math.min(1, Math.max(0, value / duration))));
        }
      }
    }

    function beginScrub(value) {
      scrub = { value, identity: snapshot && snapshot.identity };
      rail.classList.add("scrubbing");
      reveal(true);
      renderTime();
      renderTip();
    }

    function cancelScrub() {
      if (!scrub) {
        return;
      }
      scrub = null;
      rail.classList.remove("scrubbing");
      renderTime();
      renderTip();
    }

    function commitScrub() {
      if (!scrub) {
        return;
      }
      const { value, identity } = scrub;
      scrub = null;
      rail.classList.remove("scrubbing");
      renderTip();
      if (!snapshot || snapshot.identity !== identity) {
        renderTime();
        return;
      }
      seekHold = { value, identity, until: view.performance.now() + 1500 };
      renderTime();
      options.onIntent("seek", value);
    }

    rail.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !snapshot || !snapshot.capabilities.seek) {
        return;
      }
      const value = railValueAt(event.clientX);
      if (value == null) {
        return;
      }
      event.preventDefault();
      rail.setPointerCapture(event.pointerId);
      rail.focus({ preventScroll: true });
      beginScrub(value);
      scrub.x = event.clientX;
    });
    rail.addEventListener("pointermove", (event) => {
      if (event.pointerType === "mouse") {
        hoverX = event.clientX;
      }
      if (!scrub || !rail.hasPointerCapture(event.pointerId)) {
        renderTip();
        return;
      }
      // Shift slows the drag down: the position moves a tenth as far as the pointer.
      const rect = rail.getBoundingClientRect();
      const duration = snapshot && snapshot.durationSec;
      const value =
        event.shiftKey && rect.width && duration
          ? Math.min(duration, Math.max(0, scrub.value + ((event.clientX - scrub.x) / rect.width) * duration * SEEK_FINE_RATIO))
          : railValueAt(event.clientX);
      scrub.x = event.clientX;
      if (value != null) {
        scrub.value = value;
        renderTime();
      }
      renderTip();
    });
    rail.addEventListener("pointerleave", () => {
      hoverX = null;
      renderTip();
    });
    rail.addEventListener("pointerup", (event) => {
      if (rail.hasPointerCapture(event.pointerId)) {
        rail.releasePointerCapture(event.pointerId);
      }
      commitScrub();
    });
    rail.addEventListener("pointercancel", cancelScrub);
    rail.addEventListener("lostpointercapture", () => scrub && !scrub.keyboard && commitScrub());

    rail.addEventListener("keydown", (event) => {
      if (!snapshot || !snapshot.capabilities.seek || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      const duration = snapshot.durationSec;
      const current = scrub ? scrub.value : displayedElapsed() || 0;
      const step = event.shiftKey ? SEEK_FINE_SEC : SEEK_STEP_SEC;
      let value = null;
      switch (event.key) {
        case "ArrowLeft":
        case "ArrowDown":
          value = current - step;
          break;
        case "ArrowRight":
        case "ArrowUp":
          value = current + step;
          break;
        case "PageDown":
          value = current - SEEK_PAGE_SEC;
          break;
        case "PageUp":
          value = current + SEEK_PAGE_SEC;
          break;
        case "Home":
          value = 0;
          break;
        case "End":
          value = duration - 1;
          break;
        default:
          return;
      }
      event.preventDefault();
      value = Math.min(Math.max(0, duration - 1), Math.max(0, value));
      if (!scrub) {
        beginScrub(value);
        scrub.keyboard = true;
      } else {
        scrub.value = value;
        renderTime();
        renderTip();
      }
    });
    rail.addEventListener("keyup", (event) => {
      if (scrub && scrub.keyboard && /^(Arrow|Page|Home|End)/.test(event.key)) {
        commitScrub();
      }
    });
    rail.addEventListener("blur", () => scrub && scrub.keyboard && commitScrub());

    // ------------------------------------------------------------------------
    // Idle fade

    function idleBlocked() {
      return (
        !snapshot ||
        snapshot.playbackState !== "playing" ||
        keepControls ||
        keyboardMode ||
        pointerOverChrome ||
        editorOpen ||
        queue.isBusy() ||
        sleep.isOpen() ||
        Boolean(scrub) ||
        volumePreview != null
      );
    }

    function scheduleIdle() {
      clearLater(idleTimer);
      idleTimer = null;
      if (idleBlocked()) {
        player.classList.remove("idle");
        return;
      }
      const wait = Math.max(50, IDLE_MS - (view.performance.now() - lastActivity));
      idleTimer = later(() => {
        idleTimer = null;
        if (destroyed) {
          return;
        }
        if (idleBlocked()) {
          player.classList.remove("idle");
          return;
        }
        if (view.performance.now() - lastActivity >= IDLE_MS - 20) {
          player.classList.add("idle");
        } else {
          scheduleIdle();
        }
      }, wait);
    }

    function reveal(fromInput) {
      if (fromInput) {
        lastActivity = view.performance.now();
      }
      player.classList.remove("idle");
      scheduleIdle();
    }

    // Cursor: hidden once the mouse rests, whatever is under it and also while
    // paused. Independent of the chrome fade; the open Visuals panel keeps it.
    let cursorTimer = null;
    let cursorMovedAt = 0;
    let cursorAt = null;

    function hideCursorLater(wait) {
      cursorTimer = later(() => {
        cursorTimer = null;
        const left = IDLE_MS - (view.performance.now() - cursorMovedAt);
        if (left > 20) {
          hideCursorLater(left);
        } else if (!editorOpen && !queue.isBusy() && !sleep.isOpen()) {
          player.classList.add("still");
        }
      }, wait);
    }

    function wakeCursor() {
      cursorMovedAt = view.performance.now();
      player.classList.remove("still");
      if (cursorTimer == null) {
        hideCursorLater(IDLE_MS);
      }
    }

    player.addEventListener("pointermove", (event) => {
      // Browsers also send moves without movement when content changes below.
      if (!cursorAt || cursorAt.x !== event.clientX || cursorAt.y !== event.clientY) {
        cursorAt = { x: event.clientX, y: event.clientY };
        wakeCursor();
      }
      keyboardMode = false;
      const now = view.performance.now();
      if (player.classList.contains("idle") || now - lastActivity > 250) {
        lastActivity = now;
        if (player.classList.contains("idle")) {
          reveal(true);
        } else if (!idleTimer) {
          scheduleIdle();
        }
      } else {
        lastActivity = now;
      }
      if (event.pointerType === "touch") {
        reveal(true);
      }
    });
    player.addEventListener("pointerdown", (event) => {
      wakeCursor();
      keyboardMode = false;
      reveal(true);
      const path = event.composedPath();
      // A press anywhere outside the Visuals panel closes it (its own button toggles it).
      if (editorOpen && !path.includes(editor.node) && !path.includes(visualsBtn)) {
        setEditorOpen(false, false);
      }
      // Clicks on empty space keep focus inside the dialog.
      if (!path.some((node) => isInteractive(node))) {
        player.focus({ preventScroll: true });
      }
    });
    // How the focused element got the focus; see ownsSpace.
    // Only a key that moves the focus, while it does, makes it the keyboard's:
    // the browser also gives focus anew after a window switch, and code puts it
    // back after a menu or a redrawn row, and neither changes whose it is.
    let focusByPointer = false;
    let keyMoves = false;
    root.addEventListener("pointerdown", () => {
      focusByPointer = true;
      keyMoves = false; // a busy page can run the timer below late
    }, true);
    root.addEventListener("keydown", (event) => {
      keyMoves = /^(Tab|Arrow|Home$|End$|Page)/.test(event.key);
      if (keyMoves) {
        view.setTimeout(() => (keyMoves = false), 0);
      }
    }, true);
    // Not in a menu: its arrows don't make the button it goes back to the keyboard's.
    root.addEventListener("focusin", (event) => {
      if (keyMoves && !event.target.closest(".menu")) {
        focusByPointer = false;
      }
    }, true);
    // The same for the Visuals panel, whose controls do have a focus of their
    // own: its button is again what it was when the focus left it.
    let visualsByPointer = false;
    visualsBtn.addEventListener("focusout", () => (visualsByPointer = focusByPointer));
    for (const zone of [top, cover, controls, editor.node]) {
      zone.addEventListener("pointerenter", () => {
        pointerOverChrome = true;
        reveal(true);
      });
      zone.addEventListener("pointerleave", () => {
        pointerOverChrome = false;
        scheduleIdle();
      });
    }
    let lastFocused = null;
    player.addEventListener("focusin", (event) => {
      lastFocused = event.target;
      reveal(true);
    });
    wakeCursor();

    // ------------------------------------------------------------------------
    // Focus containment and keyboard routing (scoped to the open player)

    function focusables() {
      const list = [...root.querySelectorAll(INTERACTIVE_SELECTOR)].filter((node) => {
        if (node === player || node.disabled || node.hidden || node.closest("[hidden], [inert]")) {
          return false;
        }
        if (node.getAttribute("tabindex") === "-1") {
          return false;
        }
        if (node.matches('input[type="radio"]') && !node.checked) {
          const group = root.querySelectorAll(`input[name="${node.name}"]`);
          if ([...group].some((other) => other.checked)) {
            return false;
          }
        }
        return node.getClientRects().length > 0;
      });
      return list;
    }

    function trapTab(event) {
      const list = focusables();
      if (!list.length) {
        event.preventDefault();
        player.focus({ preventScroll: true });
        return;
      }
      const active = root.activeElement;
      const index = list.indexOf(active);
      let next;
      if (event.shiftKey) {
        next = index <= 0 ? list[list.length - 1] : list[index - 1];
      } else {
        next = index === -1 || index === list.length - 1 ? list[0] : list[index + 1];
      }
      event.preventDefault();
      next.focus();
    }

    function focusInitial() {
      if (!playBtn.disabled) {
        playBtn.focus({ preventScroll: true });
      } else {
        player.focus({ preventScroll: true });
      }
    }

    /** Back to where focus was after SoundCloud took it, else the start. */
    function restoreFocus() {
      if (lastFocused && lastFocused.isConnected && !lastFocused.disabled && lastFocused.getClientRects().length) {
        lastFocused.focus({ preventScroll: true });
      } else {
        focusInitial();
      }
    }

    function containsFocus() {
      return doc.activeElement === host;
    }

    function noteKeyboard() {
      keyboardMode = true;
      reveal(true);
    }

    // ------------------------------------------------------------------------
    // Notices

    function showNotice(text, ms) {
      noticeFade.show();
      notice.textContent = text;
      clearLater(noticeTimer);
      noticeTimer = later(() => {
        noticeFade.hide(moves());
      }, ms || 4500);
    }

    /**
     * Fade out, already out of reach of pointer and focus. The caller destroys
     * the view after the returned time.
     * @returns {number} ms, 0 when there is nothing to show
     */
    function leave() {
      if (!moves()) {
        return 0;
      }
      // Losing hover and focus must not uncover the artwork during the fade.
      cover.style.opacity = view.getComputedStyle(cover).opacity;
      host.inert = true;
      // No start keyframe: an unfinished entrance continues from where it is.
      player.animate({ opacity: 0 }, LEAVE);
      fg.animate({ transform: "translateY(16px)" }, LEAVE);
      return LEAVE.duration;
    }

    function destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      for (const id of timers) {
        view.clearTimeout(id);
      }
      timers.clear();
      for (const img of artImages) {
        img.removeAttribute("src");
      }
      artImages = [];
      sizeObserver.disconnect();
      queue.destroy();
      host.remove();
    }

    return {
      host,
      root,
      player,
      layers: bg,
      base,
      render,
      renderTime,
      setArt,
      setArtSource,
      setVisualSettings,
      setImagePreview,
      setGlowColor,
      pulse,
      setEditorOpen,
      isEditorOpen: () => editorOpen,
      setQueueOpen,
      setLyricsOpen,
      renderLyrics: lyrics.render,
      setKeepControls,
      setClock,
      setLyricsTime: lyrics.setTime,
      lyricsSynced: lyrics.isSynced,
      renderQueue: queue.render,
      showQueueUnavailable: queue.showUnavailable,
      settleQueue: queue.settle,
      renderSleep: sleep.render,
      /** @param {{ shown: boolean, open: boolean, label: string }} state */
      renderMini({ shown, open, label }) {
        miniBtn.hidden = !shown;
        miniBtn.setAttribute("aria-pressed", String(open));
        miniBtn.setAttribute("aria-label", label);
        miniBtn.title = label;
      },
      isMenuOpen: () => queue.isBusy() || sleep.isOpen(),
      closeMenus: () => queue.cancelDrag() || queue.closeMenu(true) || sleep.close(true),
      showNotice,
      focusInitial,
      restoreFocus,
      containsFocus,
      trapTab,
      noteKeyboard,
      cancelScrub,
      /**
       * Whether Space belongs to a control: one reached by keyboard, or in an
       * open menu. A button that a click left focused leaves it to play and
       * pause, and so do sliders and links, which have no use for it. Asked here
       * because the closed shadow root hides the event's real target from
       * listeners on the host and the window.
       * @param {boolean} [modified] with Shift or the like, which the browser
       *   presses any focused button with: that is left to it
       */
      ownsSpace: (modified = false) => {
        const focused = root.activeElement;
        return (
          Boolean(focused?.matches(SPACE_SELECTOR)) &&
          (modified || !focusByPointer || Boolean(focused.closest(".menu")))
        );
      },
      setReducedMotion(reduced) {
        player.classList.toggle("reduced", Boolean(reduced));
        renderTime();
      },
      setIdleSuspended(suspended) {
        if (suspended) {
          clearLater(idleTimer);
          idleTimer = null;
          player.classList.remove("idle");
        } else {
          scheduleIdle();
        }
      },
      leave,
      destroy,
      /** For tests and diagnostics only. */
      debug: () => ({ timers: timers.size, artImages: artImages.length, idle: player.classList.contains("idle") }),
    };
  }

  NS.createView = createView;
  NS.waveBars = waveBars;
  NS.wavePath = wavePath;
  NS.icon = icon;
  NS.dom = Object.freeze({ el, icon, iconButton, setIcon });
  NS.GLIDE = GLIDE;
  NS.LEAVE = LEAVE;
  NS.HOST_ID = HOST_ID;
})(typeof globalThis !== "undefined" ? globalThis : self);
