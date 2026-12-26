/**
 * Mini player — view.
 *
 * Draws the playing track into the always-on-top window's document, in one of
 * three layouts. Like the player's view it only receives plain snapshots and
 * never touches SoundCloud nodes; page text is only written with textContent.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const SEEK_STEP_SEC = 5;
  const SEEK_PAGE_SEC = 30;
  /** A line lights up this long before it is sung, as in the player. */
  const LEAD_SEC = 0.15;
  const GAP_MARK = "\u266A";
  const NO_LYRICS = "No timed lyrics for this track";
  const NOTHING = "Nothing is playing";
  const LYRICS_MESSAGES = Object.freeze({
    idle: "",
    loading: "Looking for lyrics\u2026",
    instrumental: "This track is instrumental",
    error: "Lyrics couldn't be loaded",
  });

  /**
   * @param {{
   *   document: Document, the window's own
   *   layouts: string[], labels: Record<string, string>,
   *   onIntent: (action: string, value?: number) => void,
   *   onLayout: (next: string) => void,
   *   onLyricsRetry: () => void, look the lyrics up again
   * }} options
   */
  function createMiniView(options) {
    const { document: doc, layouts, labels } = options;
    const { el, icon, setIcon } = NS.dom;
    const { formatClock, spokenClock } = NS.util;
    let snap = null;
    let layout = null;
    let position = 0;
    /** The position under the pointer while the progress line is dragged. */
    let scrub = null;
    let artKey = null;
    let lyrics = { status: "idle", lines: [] };
    let line = null;

    function button(name, label, className) {
      const node = el(doc, "button", { type: "button", className: `m-btn ${className}`.trim(), "aria-label": label, title: label });
      node.appendChild(icon(doc, name));
      return node;
    }

    function setLabel(node, label) {
      if (node.title !== label) {
        node.title = label;
        node.setAttribute("aria-label", label);
      }
    }

    // One set of controls; a layout only decides where they stand.
    const cover = el(doc, "img", { alt: "", hidden: true, draggable: "false" });
    /** The same picture, blurred by the stylesheet, behind Minimal and Lyrics. */
    const backArt = el(doc, "img", { alt: "", draggable: "false" });
    const back = el(doc, "div", { className: "m-back", "aria-hidden": "true", hidden: true }, [backArt]);
    const noCover = el(doc, "span", { "aria-hidden": "true" }, [icon(doc, "note")]);
    const title = el(doc, "span", { className: "m-title" });
    const artist = el(doc, "span", { className: "m-artist" });
    const text = el(doc, "span", {}, [title, artist]);
    const time = el(doc, "span", { className: "m-time" });
    const like = button("heart", "Like", "like");
    const prev = button("prev", "Previous track", "roomy");
    const play = button("play", "Play", "play");
    const next = button("next", "Next track", "");
    const change = button("layout", "Layout", "switch");
    const fill = el(doc, "span", { className: "fill" });
    const progress = el(doc, "div", { className: "m-progress", role: "slider", "aria-label": "Seek", "aria-valuemin": "0" }, [
      el(doc, "span", { className: "rail" }, [fill]),
    ]);
    const before = el(doc, "p", { className: "l-line", dir: "auto" });
    const now = el(doc, "p", { className: "l-line now", dir: "auto" });
    const after = el(doc, "p", { className: "l-line", dir: "auto" });
    const message = el(doc, "p", { className: "l-empty", role: "status", hidden: true });
    const retry = el(doc, "button", { type: "button", className: "l-retry", text: "Try again", hidden: true });

    const mini = el(doc, "div", { className: "mini", role: "group", "aria-label": "Mini player" });
    const host = el(doc, "div", { "data-scx-mini": "" });
    const root = host.attachShadow({ mode: NS.testShadowMode === "open" ? "open" : "closed" });
    root.append(el(doc, "style", { text: NS.MINI_CSS }), mini);

    const box = (className, children) => el(doc, "div", { className }, children);
    const LAYOUTS = {
      minimal: () => [back, cover, noCover, text, box("s-ctl m-ctl", [time, like, prev, play, next, change])],
      artwork: () => [
        cover,
        noCover,
        el(doc, "div", { className: "a-shade", "aria-hidden": "true" }),
        el(doc, "div", { className: "a-dim m-ctl", "aria-hidden": "true" }),
        text,
        box("a-top m-ctl", [like, change]),
        box("a-mid m-ctl", [prev, play, next]),
      ],
      lyrics: () => [
        back,
        box("l-head", [cover, noCover, text, box("l-ctl m-ctl", [like, play, next, change])]),
        box("l-lines", [before, now, after, message, retry]),
      ],
    };
    /** What the cover, its stand-in and the track text are called in each layout. */
    const NAMES = {
      minimal: { cover: "s-cover", text: "s-text" },
      artwork: { cover: "a-cover", none: "a-none", text: "a-cap" },
      lyrics: { cover: "l-cover", text: "l-what" },
    };

    function setLayout(id) {
      if (id === layout) {
        return;
      }
      const focused = root.activeElement;
      layout = id;
      mini.dataset.layout = id;
      const names = NAMES[id];
      cover.className = names.cover;
      noCover.className = names.none || names.cover;
      text.className = names.text;
      mini.replaceChildren(...LAYOUTS[id](), progress);
      const following = layouts[(layouts.indexOf(id) + 1) % layouts.length];
      // The button draws the layout it switches to.
      setIcon(change, `layout-${following}`);
      setLabel(change, `Layout: ${labels[id]}. Switch to ${labels[following]}`);
      // Moving a node drops its focus.
      if (focused && focused.isConnected) {
        focused.focus({ preventScroll: true });
      }
    }

    // --- Track --------------------------------------------------------------

    function setArt(key, urls) {
      if (key === artKey) {
        return;
      }
      artKey = key;
      const left = [...urls];
      const attempt = () => {
        const url = left.shift();
        if (!url) {
          cover.hidden = true;
          cover.removeAttribute("src");
          noCover.hidden = false;
          back.hidden = true;
          backArt.removeAttribute("src");
          return;
        }
        cover.src = url;
      };
      cover.onload = () => {
        cover.hidden = false;
        noCover.hidden = true;
        backArt.src = cover.src;
        back.hidden = false;
      };
      cover.onerror = attempt;
      cover.referrerPolicy = backArt.referrerPolicy = "origin";
      attempt();
    }

    function setText(node, value) {
      if (node.textContent !== value) {
        node.textContent = value;
      }
    }

    /** @param {object} nextSnap @param {number} seconds the position to show */
    function render(nextSnap, seconds) {
      if (snap && snap.identity !== nextSnap.identity) {
        scrub = null; // a drag was aimed at the track before
      }
      snap = nextSnap;
      const { hasTrack, capabilities: can } = snap;
      const playing = snap.playbackState === "playing";
      mini.dataset.state = hasTrack ? snap.playbackState : "none";
      setText(title, hasTrack ? snap.title : NOTHING);
      setText(artist, hasTrack ? snap.artist : "Start a track on SoundCloud");
      title.title = hasTrack ? snap.title : "";
      doc.title = hasTrack ? snap.title : "Mini player";
      const urls = [...new Set([snap.artworkLargeUrl, snap.artworkUrl].filter(Boolean))];
      setArt(urls[0] || null, urls);
      setIcon(play, playing ? "pause" : "play");
      setLabel(play, playing ? "Pause" : "Play");
      play.disabled = !can.toggle;
      prev.disabled = !can.prev;
      next.disabled = !can.next;
      like.disabled = !can.like;
      setIcon(like, snap.liked ? "heartFilled" : "heart");
      like.setAttribute("aria-pressed", String(Boolean(snap.liked)));
      if (can.seek) {
        progress.tabIndex = 0;
        progress.removeAttribute("aria-disabled");
      } else {
        progress.removeAttribute("tabindex");
        progress.setAttribute("aria-disabled", "true");
        scrub = null;
      }
      setPosition(seconds);
      renderLyrics(lyrics);
    }

    function setPosition(seconds) {
      position = seconds || 0;
      const total = (snap && snap.durationSec) || 0;
      const shown = scrub === null ? position : scrub;
      progress.style.setProperty("--p", total ? Math.min(1, shown / total).toFixed(4) : "0");
      progress.setAttribute("aria-valuemax", String(Math.round(total)));
      progress.setAttribute("aria-valuenow", String(Math.round(shown)));
      progress.setAttribute("aria-valuetext", total ? `${spokenClock(shown)} of ${spokenClock(total)}` : "Unavailable");
      setText(time, total ? `${formatClock(shown)} / ${formatClock(total)}` : "");
      if (lyrics.status === "synced") {
        renderLine(false);
      }
    }

    // --- Lyrics ---------------------------------------------------------------

    function renderLine(force) {
      const index = NS.lyricsUtil.lineAt(lyrics.lines, position + LEAD_SEC);
      if (index === line && !force) {
        return;
      }
      line = index;
      const at = (i) => (lyrics.lines[i] ? lyrics.lines[i].text || GAP_MARK : "\u00A0");
      setText(before, at(index - 1));
      setText(now, index < 0 ? GAP_MARK : at(index));
      setText(after, at(index + 1));
    }

    /** @param {{ status: string, lines: { timeSec: number, text: string }[] }} state */
    function renderLyrics(state) {
      const fresh = state !== lyrics;
      lyrics = state;
      const synced = Boolean(snap && snap.hasTrack) && state.status === "synced";
      setText(message, snap && !snap.hasTrack ? NOTHING : LYRICS_MESSAGES[state.status] ?? NO_LYRICS);
      message.hidden = synced;
      retry.hidden = !(snap && snap.hasTrack && state.status === "error");
      before.hidden = now.hidden = after.hidden = !synced;
      if (synced) {
        renderLine(fresh);
      }
    }

    // --- Input ----------------------------------------------------------------

    like.addEventListener("click", () => options.onIntent("like"));
    prev.addEventListener("click", () => options.onIntent("prev"));
    play.addEventListener("click", () => options.onIntent("toggle"));
    next.addEventListener("click", () => options.onIntent("next"));
    change.addEventListener("click", () => options.onLayout(layouts[(layouts.indexOf(layout) + 1) % layouts.length]));

    const canSeek = () => Boolean(snap && snap.capabilities.seek);
    const secondsAt = (event) => {
      const rect = progress.getBoundingClientRect();
      return rect.width ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) * snap.durationSec : 0;
    };
    progress.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !canSeek()) {
        return;
      }
      try {
        progress.setPointerCapture(event.pointerId);
      } catch {
        /* synthetic pointers cannot be captured */
      }
      scrub = secondsAt(event);
      setPosition(position);
    });
    progress.addEventListener("pointermove", (event) => {
      if (scrub !== null) {
        scrub = secondsAt(event);
        setPosition(position);
      }
    });
    progress.addEventListener("pointerup", () => {
      if (scrub !== null) {
        const target = scrub;
        scrub = null;
        options.onIntent("seek", target);
      }
    });
    const drop = () => {
      if (scrub !== null) {
        scrub = null;
        setPosition(position);
      }
    };
    progress.addEventListener("pointercancel", drop);
    progress.addEventListener("lostpointercapture", drop);
    retry.addEventListener("click", () => options.onLyricsRetry());
    // A mouse click leaves the keys to the whole window; a button reached with
    // Tab keeps Space and Enter. (A key's click has no detail.)
    mini.addEventListener("click", (event) => {
      if (event.detail > 0 && root.activeElement) {
        root.activeElement.blur();
      }
    });
    // On the document, as nothing in the window needs to have the focus.
    doc.addEventListener("keydown", (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) {
        return;
      }
      const focused = root.activeElement;
      if (event.key === " ") {
        if (!focused || focused === progress) {
          event.preventDefault();
          if (!event.repeat) {
            options.onIntent("toggle");
          }
        }
        return;
      }
      if (!canSeek()) {
        return;
      }
      const target = {
        ArrowRight: position + SEEK_STEP_SEC,
        ArrowUp: position + SEEK_STEP_SEC,
        ArrowLeft: position - SEEK_STEP_SEC,
        ArrowDown: position - SEEK_STEP_SEC,
        PageUp: position + SEEK_PAGE_SEC,
        PageDown: position - SEEK_PAGE_SEC,
        Home: 0,
        End: snap.durationSec,
      }[event.key];
      if (target === undefined) {
        return;
      }
      event.preventDefault();
      options.onIntent("seek", Math.min(snap.durationSec, Math.max(0, target)));
    });

    return { host, setLayout, render, setPosition, renderLyrics };
  }

  NS.createMiniView = createMiniView;
})(typeof globalThis !== "undefined" ? globalThis : self);
