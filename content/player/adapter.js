/**
 * Standalone player — SoundCloud adapter.
 *
 * The only module that knows SoundCloud selectors. It reads the native bottom
 * bar into plain-data snapshots, forwards one intent to the matching native
 * control and reports bar replacement. See SELECTORS.md ("Bottom player bar")
 * for which selectors were confirmed live and which are inferred.
 *
 * No <audio>/<video> element is reachable on soundcloud.com (verified live),
 * so timing comes from the progress bar's aria-valuenow / aria-valuemax.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});
  if (NS.createAdapter) {
    return;
  }

  const SEL = Object.freeze({
    elements: ".playControls__elements",
    root: ".playControls",
    play: ".playControls__play",
    prev: ".playControls__prev",
    next: ".playControls__next",
    shuffle: ".playControls__shuffle button",
    repeat: ".playControls__repeat button",
    timeline: ".playbackTimeline",
    progress: ".playbackTimeline__progressWrapper",
    passed: ".playbackTimeline__timePassed",
    duration: ".playbackTimeline__duration",
    volume: ".playControls__volume .volume",
    volumeSlider: ".volume__sliderWrapper",
    volumeButton: ".volume__button",
    badge: ".playControls__soundBadge .playbackSoundBadge",
    titleLink: ".playbackSoundBadge__titleLink",
    artistLink: ".playbackSoundBadge__lightLink",
    artwork: ".playbackSoundBadge__avatar .image__full",
    like: ".playbackSoundBadge__like",
    modal: ".modal",
  });

  const OBSERVED_ATTRIBUTES = Object.freeze([
    "class",
    "style",
    "href",
    "title",
    "aria-valuenow",
    "aria-valuemax",
    "data-level",
    "tabindex",
  ]);
  const ORIGIN = "https://soundcloud.com";
  const ARTWORK_HOST_RE = /^https:\/\/[a-z0-9-]+\.sndcdn\.com\//i;
  const ARTWORK_SIZE_RE = /-(?:t\d+x\d+|large|small|tiny|badge|crop|original)(\.[a-z]+)(?:\?.*)?$/i;
  const DISCOVERY_DEBOUNCE_MS = 250;
  /** Interpolation never runs further than this past the last observed tick. */
  const MAX_INTERPOLATION_SEC = 1.5;

  // ---------------------------------------------------------------------------
  // Pure helpers (exported for tests)

  /** "1:02:03" / "2:14" / "-0:42" → seconds (sign dropped), else null. */
  function parseClock(text) {
    if (typeof text !== "string") {
      return null;
    }
    const match = text.trim().match(/^-?\s*(\d+)(?::(\d{1,2}))?(?::(\d{1,2}))?$/);
    if (!match) {
      return null;
    }
    const parts = [match[1], match[2], match[3]]
      .filter((part) => part != null)
      .map(Number);
    if (parts.length < 2) {
      return null;
    }
    return parts.reduce((total, part) => total * 60 + part, 0);
  }

  /** Seconds → "M:SS" or "H:MM:SS". Unknown → "--:--". */
  function formatClock(seconds) {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
      return "--:--";
    }
    const total = Math.floor(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const ss = String(s).padStart(2, "0");
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  }

  /** Spoken duration for aria-valuetext, e.g. "1 hour 2 minutes 3 seconds". */
  function spokenClock(seconds) {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
      return "unknown";
    }
    const total = Math.floor(seconds);
    const units = [
      [Math.floor(total / 3600), "hour"],
      [Math.floor((total % 3600) / 60), "minute"],
      [total % 60, "second"],
    ];
    const out = units
      .filter(([value], index) => value > 0 || (index === 2 && total === 0))
      .map(([value, unit]) => `${value} ${unit}${value === 1 ? "" : "s"}`);
    return out.join(" ");
  }

  /**
   * Accept only a same-site path ("/artist/track", or absolute soundcloud.com
   * URL) and return the canonical absolute URL, else null.
   */
  function normalizeSoundCloudUrl(href) {
    if (typeof href !== "string" || !href.trim()) {
      return null;
    }
    let url;
    try {
      url = new URL(href.trim(), ORIGIN);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" || url.hostname !== "soundcloud.com") {
      return null;
    }
    const pathname = url.pathname.replace(/\/+$/, "");
    if (!pathname || pathname === "" || !/^\/[^/]/.test(pathname)) {
      return null;
    }
    return `${ORIGIN}${pathname}`;
  }

  /** CSS background-image → trusted sndcdn artwork URL, else null. */
  function artworkUrlFromStyle(value) {
    if (!value || value === "none") {
      return null;
    }
    let last = null;
    for (const match of String(value).matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
      last = match[1];
    }
    return trustedArtworkUrl(last);
  }

  function trustedArtworkUrl(value) {
    if (typeof value !== "string") {
      return null;
    }
    let next = value.trim();
    if (next.startsWith("//")) {
      next = `https:${next}`;
    }
    return ARTWORK_HOST_RE.test(next) ? next : null;
  }

  /** Thumbnail (t50x50 / large / …) → t500x500 rendition of the same artwork. */
  function largeArtworkUrl(url) {
    const trusted = trustedArtworkUrl(url);
    if (!trusted || !ARTWORK_SIZE_RE.test(trusted)) {
      return trusted;
    }
    return trusted.replace(ARTWORK_SIZE_RE, "-t500x500$1");
  }

  function readNumberAttr(el, name) {
    if (!el) {
      return null;
    }
    const raw = el.getAttribute(name);
    if (raw == null || raw === "") {
      return null;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  function visibleText(el) {
    if (!el) {
      return "";
    }
    const hidden = el.querySelector('[aria-hidden="true"]');
    return ((hidden || el).textContent || "").trim();
  }

  function isEnabledControl(el) {
    return Boolean(
      el &&
        el.isConnected &&
        !el.disabled &&
        !el.classList.contains("disabled") &&
        el.getAttribute("aria-disabled") !== "true"
    );
  }

  /**
   * Estimated playback position: observed seconds plus bounded wall-clock
   * time while playing. Never advances more than MAX_INTERPOLATION_SEC past
   * the last observation and never past the duration.
   */
  function estimateElapsed(snapshot, now) {
    if (!snapshot || typeof snapshot.elapsedSec !== "number") {
      return null;
    }
    let value = snapshot.elapsedSec;
    if (snapshot.playbackState === "playing" && typeof snapshot.observedAt === "number") {
      const drift = Math.max(0, (now - snapshot.observedAt) / 1000);
      value += Math.min(MAX_INTERPOLATION_SEC, drift);
    }
    if (typeof snapshot.durationSec === "number") {
      value = Math.min(snapshot.durationSec, value);
    }
    return Math.max(0, value);
  }

  // ---------------------------------------------------------------------------
  // Reads

  function emptySnapshot(present) {
    return {
      present,
      hasTrack: false,
      identity: null,
      title: "",
      artist: "",
      trackUrl: null,
      artistUrl: null,
      artworkUrl: null,
      artworkLargeUrl: null,
      playbackState: "none",
      elapsedSec: null,
      durationSec: null,
      observedAt: 0,
      volume: null,
      muted: false,
      liked: null,
      repeatMode: null,
      shuffled: null,
      capabilities: {
        toggle: false,
        prev: false,
        next: false,
        seek: false,
        volume: false,
        mute: false,
        like: false,
        repeat: false,
        shuffle: false,
      },
    };
  }

  function readMediaSessionArtwork(nav, title) {
    try {
      const metadata = nav && nav.mediaSession && nav.mediaSession.metadata;
      if (!metadata || !title || metadata.title !== title) {
        return null;
      }
      let best = null;
      let bestSize = -1;
      for (const entry of metadata.artwork || []) {
        const src = trustedArtworkUrl(entry && entry.src);
        const size = Number(String((entry && entry.sizes) || "").replace(/^t?(\d+).*/, "$1")) || 0;
        if (src && size > bestSize) {
          best = src;
          bestSize = size;
        }
      }
      return best;
    } catch {
      return null;
    }
  }

  function readSnapshotFrom(elements, doc, nav, now) {
    if (!elements || !elements.isConnected) {
      return emptySnapshot(false);
    }
    const snap = emptySnapshot(true);
    const q = (selector) => elements.querySelector(selector);
    const badge = q(SEL.badge);
    const titleLink = badge && badge.querySelector(SEL.titleLink);
    const artistLink = badge && badge.querySelector(SEL.artistLink);
    const timeline = q(SEL.timeline);
    const progress = q(SEL.progress);
    const play = q(SEL.play);

    snap.trackUrl = normalizeSoundCloudUrl(titleLink && titleLink.getAttribute("href"));
    snap.title = (
      (titleLink && titleLink.getAttribute("title")) ||
      visibleText(titleLink)
    ).trim();
    snap.artist = (
      (artistLink && artistLink.getAttribute("title")) ||
      visibleText(artistLink)
    ).trim();
    snap.artistUrl = normalizeSoundCloudUrl(artistLink && artistLink.getAttribute("href"));
    const artEl = badge && badge.querySelector(SEL.artwork);
    snap.artworkUrl = artEl
      ? artworkUrlFromStyle(artEl.style && artEl.style.backgroundImage)
      : null;
    if (!snap.artworkUrl && badge) {
      const img = badge.querySelector("img");
      snap.artworkUrl = img ? trustedArtworkUrl(img.currentSrc || img.src) : null;
    }
    snap.artworkLargeUrl = snap.artworkUrl
      ? largeArtworkUrl(snap.artworkUrl)
      : readMediaSessionArtwork(nav, snap.title);

    const hasSound = Boolean(timeline && timeline.classList.contains("has-sound"));
    snap.hasTrack = Boolean(snap.trackUrl || (snap.title && hasSound));
    snap.identity = snap.trackUrl
      ? snap.trackUrl
      : snap.hasTrack
        ? `meta:${snap.title}\u0000${snap.artist}`
        : null;

    if (play && snap.hasTrack) {
      snap.playbackState = play.classList.contains("playing") ? "playing" : "paused";
    }

    let elapsed = readNumberAttr(progress, "aria-valuenow");
    let duration = readNumberAttr(progress, "aria-valuemax");
    if (elapsed == null) {
      elapsed = parseClock(visibleText(q(SEL.passed)));
    }
    if (duration == null || duration <= 0) {
      const durText = visibleText(q(SEL.duration));
      const parsed = parseClock(durText);
      if (parsed != null && /^\s*-/.test(durText) && elapsed != null) {
        duration = elapsed + parsed;
      } else {
        duration = parsed;
      }
    }
    snap.elapsedSec = snap.hasTrack && elapsed != null ? Math.max(0, elapsed) : null;
    snap.durationSec = snap.hasTrack && duration != null && duration > 0 ? duration : null;
    snap.observedAt = now;

    const volume = q(SEL.volume);
    const slider = volume && volume.querySelector(SEL.volumeSlider);
    const muteButton = volume && volume.querySelector(SEL.volumeButton);
    const sliderValue = readNumberAttr(slider, "aria-valuenow");
    const level = readNumberAttr(volume, "data-level");
    snap.muted = Boolean(volume && volume.classList.contains("muted"));
    snap.volume =
      sliderValue != null
        ? Math.min(1, Math.max(0, sliderValue))
        : level != null
          ? Math.min(1, Math.max(0, level / 10))
          : null;

    const like = badge && badge.querySelector(SEL.like);
    snap.liked = like ? like.classList.contains("sc-button-selected") : null;
    const repeat = q(SEL.repeat);
    snap.repeatMode = repeat
      ? repeat.classList.contains("m-one")
        ? "one"
        : repeat.classList.contains("m-all")
          ? "all"
          : "none"
      : null;
    const shuffle = q(SEL.shuffle);
    snap.shuffled = shuffle ? shuffle.classList.contains("m-shuffling") : null;

    const caps = snap.capabilities;
    caps.toggle = snap.hasTrack && isEnabledControl(play);
    caps.prev = snap.hasTrack && isEnabledControl(q(SEL.prev));
    caps.next = snap.hasTrack && isEnabledControl(q(SEL.next));
    caps.seek =
      snap.hasTrack &&
      Boolean(progress && timeline && timeline.classList.contains("is-scrubbable")) &&
      snap.durationSec != null;
    caps.volume = Boolean(slider && volume);
    caps.mute = isEnabledControl(muteButton);
    caps.like = snap.hasTrack && isEnabledControl(like);
    caps.repeat = isEnabledControl(repeat);
    caps.shuffle = isEnabledControl(shuffle);
    return snap;
  }

  function snapshotsEqual(a, b) {
    if (!a || !b) {
      return false;
    }
    for (const key of Object.keys(a)) {
      if (key === "observedAt" || key === "capabilities") {
        continue;
      }
      if (a[key] !== b[key]) {
        return false;
      }
    }
    for (const key of Object.keys(a.capabilities)) {
      if (a.capabilities[key] !== b.capabilities[key]) {
        return false;
      }
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Native interaction

  function mouseInit(view, x, y, buttons) {
    return {
      bubbles: true,
      cancelable: true,
      composed: true,
      view,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      button: 0,
      buttons,
    };
  }

  /** mousedown on the control, then move + up on the document (SoundCloud's drag path). */
  function nativeDrag(el, x, y) {
    const doc = el.ownerDocument;
    const view = doc.defaultView;
    const Mouse = view.MouseEvent;
    el.dispatchEvent(new Mouse("mousedown", mouseInit(view, x, y, 1)));
    doc.dispatchEvent(new Mouse("mousemove", mouseInit(view, x, y, 1)));
    doc.dispatchEvent(new Mouse("mouseup", mouseInit(view, x, y, 0)));
  }

  function hover(el, entering) {
    const view = el.ownerDocument.defaultView;
    const Mouse = view.MouseEvent;
    const rect = el.getBoundingClientRect();
    const init = mouseInit(view, rect.left + rect.width / 2, rect.top + rect.height / 2, 0);
    if (entering) {
      el.dispatchEvent(new Mouse("mouseover", init));
      el.dispatchEvent(new Mouse("mouseenter", { ...init, bubbles: false }));
    } else {
      el.dispatchEvent(new Mouse("mouseout", init));
      el.dispatchEvent(new Mouse("mouseleave", { ...init, bubbles: false }));
    }
  }

  /** True while a native SoundCloud modal (sign-in, error, …) is on screen. */
  function blockingPromptVisible(doc) {
    const view = doc.defaultView;
    for (const modal of doc.querySelectorAll(SEL.modal)) {
      if (modal.classList.contains("uploadTarget")) {
        continue;
      }
      if (!modal.getClientRects().length) {
        continue;
      }
      const style = view.getComputedStyle(modal);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) {
        continue;
      }
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Adapter instance

  /**
   * @param {{ document?: Document, now?: () => number }} [options]
   */
  function createAdapter(options) {
    const doc = (options && options.document) || global.document;
    const view = doc.defaultView || global;
    const now = (options && options.now) || (() => view.performance.now());
    const nav = view.navigator;

    /** @type {Set<(snap: object, prev: object|null) => void>} */
    const listeners = new Set();
    /** @type {Set<(elements: Element|null) => void>} */
    const barListeners = new Set();
    /** @type {Set<() => void>} */
    const flushListeners = new Set();
    let elements = null;
    let last = null;
    let barObserver = null;
    let boundaryObserver = null;
    let discoveryObserver = null;
    let discoveryTimer = null;
    let flushQueued = false;
    let destroyed = false;

    function findElements() {
      return doc.querySelector(SEL.elements);
    }

    function readSnapshot() {
      return readSnapshotFrom(elements, doc, nav, now());
    }

    function emit(force) {
      const snap = readSnapshot();
      const prev = last;
      if (!force && prev && snapshotsEqual(prev, snap)) {
        // Same visible state: keep the original observation time so the
        // interpolated clock does not restart on unrelated mutations.
        return;
      }
      last = snap;
      for (const listener of [...listeners]) {
        try {
          listener(snap, prev);
        } catch {
          /* a broken listener must not stop the others */
        }
      }
    }

    function queueFlush() {
      if (flushQueued || destroyed) {
        return;
      }
      flushQueued = true;
      queueMicrotask(() => {
        flushQueued = false;
        if (destroyed) {
          return;
        }
        if (elements && !elements.isConnected) {
          rebind();
          return;
        }
        for (const listener of [...flushListeners]) {
          try {
            listener();
          } catch {
            /* ignore */
          }
        }
        emit(false);
      });
    }

    function disconnectBar() {
      if (barObserver) {
        barObserver.disconnect();
        barObserver = null;
      }
      if (boundaryObserver) {
        boundaryObserver.disconnect();
        boundaryObserver = null;
      }
    }

    function stopDiscovery() {
      if (discoveryObserver) {
        discoveryObserver.disconnect();
        discoveryObserver = null;
      }
      if (discoveryTimer) {
        view.clearTimeout(discoveryTimer);
        discoveryTimer = null;
      }
    }

    function startDiscovery() {
      if (discoveryObserver || destroyed) {
        return;
      }
      const target = doc.documentElement;
      if (!target) {
        return;
      }
      // Debounced single lookup; disconnects as soon as the bar exists.
      discoveryObserver = new view.MutationObserver(() => {
        if (discoveryTimer) {
          return;
        }
        discoveryTimer = view.setTimeout(() => {
          discoveryTimer = null;
          if (findElements()) {
            rebind();
          }
        }, DISCOVERY_DEBOUNCE_MS);
      });
      discoveryObserver.observe(target, { childList: true, subtree: true });
    }

    function observeBar(next) {
      barObserver = new view.MutationObserver(queueFlush);
      barObserver.observe(next, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: OBSERVED_ATTRIBUTES,
      });
      // Replacement boundary: direct children of each ancestor up to <body>.
      boundaryObserver = new view.MutationObserver(() => {
        if (elements && !elements.isConnected) {
          queueFlush();
        }
      });
      for (
        let node = next.parentElement;
        node && node !== doc.documentElement;
        node = node.parentElement
      ) {
        boundaryObserver.observe(node, { childList: true });
        if (node === doc.body) {
          break;
        }
      }
    }

    function rebind() {
      if (destroyed) {
        return;
      }
      const next = findElements();
      if (next === elements && next && next.isConnected) {
        return;
      }
      disconnectBar();
      elements = next;
      if (elements) {
        stopDiscovery();
        observeBar(elements);
      } else {
        startDiscovery();
      }
      for (const listener of [...barListeners]) {
        try {
          listener(elements);
        } catch {
          /* ignore */
        }
      }
      emit(true);
    }

    function control(selector) {
      return elements ? elements.querySelector(selector) : null;
    }

    function clickControl(selector, isLink) {
      const el = control(selector);
      if (isLink ? !(el && el.isConnected && normalizeSoundCloudUrl(el.getAttribute("href"))) : !isEnabledControl(el)) {
        return "unavailable";
      }
      try {
        el.click();
        return "dispatched";
      } catch {
        return "failed";
      }
    }

    function seekTo(seconds) {
      const snap = readSnapshot();
      const progress = control(SEL.progress);
      if (!snap.capabilities.seek || !progress || !snap.durationSec) {
        return "unavailable";
      }
      if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
        return "failed";
      }
      const rect = progress.getBoundingClientRect();
      if (!rect.width) {
        return "unavailable";
      }
      const fraction = Math.min(1, Math.max(0, seconds / snap.durationSec));
      // Stay a hair inside the edges so the native rounding lands on target.
      const x = rect.left + Math.min(rect.width - 0.5, Math.max(0.5, rect.width * fraction));
      try {
        nativeDrag(progress, x, rect.top + rect.height / 2);
        return "dispatched";
      } catch {
        return "failed";
      }
    }

    function setVolume(value) {
      const volume = control(SEL.volume);
      const slider = volume && volume.querySelector(SEL.volumeSlider);
      if (!volume || !slider) {
        return "unavailable";
      }
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return "failed";
      }
      const target = Math.min(1, Math.max(0, value));
      const wasExpanded = volume.classList.contains("expanded");
      try {
        if (!wasExpanded) {
          hover(volume, true);
        }
        // Live: the wrapper has no height while collapsed, but the slider
        // background keeps its layout and accepts the drag.
        const background = slider.querySelector(".volume__sliderBackground");
        const backgroundRect = background ? background.getBoundingClientRect() : null;
        const track =
          backgroundRect && backgroundRect.height ? backgroundRect : slider.getBoundingClientRect();
        if (!track.height) {
          if (!wasExpanded) {
            hover(volume, false);
          }
          return "unavailable";
        }
        const y = track.bottom - track.height * target;
        nativeDrag(slider, track.left + track.width / 2, y);
        if (!wasExpanded) {
          hover(volume, false);
        }
        return "dispatched";
      } catch {
        return "failed";
      }
    }

    /**
     * Forward one intent to the matching native control.
     * @returns {"dispatched" | "unavailable" | "failed"}
     */
    function dispatch(action, value) {
      if (destroyed || !elements || !elements.isConnected) {
        return "unavailable";
      }
      const snap = readSnapshot();
      switch (action) {
        case "toggle":
          return snap.capabilities.toggle ? clickControl(SEL.play) : "unavailable";
        case "play":
          if (snap.playbackState === "playing") {
            return "dispatched";
          }
          return snap.capabilities.toggle ? clickControl(SEL.play) : "unavailable";
        case "pause":
          if (snap.playbackState !== "playing") {
            return "dispatched";
          }
          return clickControl(SEL.play);
        case "prev":
          return snap.capabilities.prev ? clickControl(SEL.prev) : "unavailable";
        case "next":
          return snap.capabilities.next ? clickControl(SEL.next) : "unavailable";
        case "shuffle":
          return clickControl(SEL.shuffle);
        case "repeat":
          return clickControl(SEL.repeat);
        case "like":
          return snap.capabilities.like ? clickControl(`${SEL.badge} ${SEL.like}`) : "unavailable";
        case "mute":
          return clickControl(`${SEL.volume} ${SEL.volumeButton}`);
        case "open-track":
          return clickControl(`${SEL.badge} ${SEL.titleLink}`, true);
        case "open-artist":
          return clickControl(`${SEL.badge} ${SEL.artistLink}`, true);
        case "seek":
          return seekTo(value);
        case "volume":
          return setVolume(value);
        default:
          return "unavailable";
      }
    }

    function subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }

    /** Called with the bar's `.playControls__elements` (or null) on (re)bind. */
    function onBarChange(listener) {
      barListeners.add(listener);
      listener(elements);
      return () => barListeners.delete(listener);
    }

    function destroy() {
      destroyed = true;
      disconnectBar();
      stopDiscovery();
      listeners.clear();
      barListeners.clear();
      flushListeners.clear();
      elements = null;
      last = null;
    }

    elements = findElements();
    if (elements) {
      observeBar(elements);
    } else {
      startDiscovery();
    }
    last = readSnapshot();

    return {
      readSnapshot,
      subscribe,
      dispatch,
      destroy,
      onBarChange,
      /** Called after each batch of bar mutations (before any snapshot emit). */
      onFlush(listener) {
        flushListeners.add(listener);
        return () => flushListeners.delete(listener);
      },
      /** Force a fresh observation (e.g. after the tab becomes visible). */
      refresh() {
        if (!destroyed) {
          emit(true);
        }
      },
      /** Launcher slot: insert after the sound badge inside the native bar. */
      launcherSlot() {
        if (!elements || !elements.isConnected) {
          return null;
        }
        const badge = elements.querySelector(".playControls__soundBadge");
        return { parent: elements, after: badge || null };
      },
      /** Bar volume slot: insert right after the native volume control. */
      barVolumeSlot() {
        if (!elements || !elements.isConnected) {
          return null;
        }
        const volume = elements.querySelector(".playControls__volume");
        return volume && volume.parentNode === elements ? { parent: elements, after: volume } : null;
      },
      blockingPromptVisible: () => blockingPromptVisible(doc),
      /** Debug/test hook: number of live observers owned by this adapter. */
      observerCount: () =>
        (barObserver ? 1 : 0) + (boundaryObserver ? 1 : 0) + (discoveryObserver ? 1 : 0),
    };
  }

  NS.createAdapter = createAdapter;
  NS.util = Object.freeze({
    parseClock,
    formatClock,
    spokenClock,
    normalizeSoundCloudUrl,
    artworkUrlFromStyle,
    trustedArtworkUrl,
    largeArtworkUrl,
    estimateElapsed,
    snapshotsEqual,
    MAX_INTERPOLATION_SEC,
  });
})(typeof globalThis !== "undefined" ? globalThis : self);
