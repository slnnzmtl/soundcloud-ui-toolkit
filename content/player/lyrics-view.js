/**
 * Standalone player — lyrics below the player: a short scrolling list, five
 * bare lines in view, that glides to the line being sung and lights its
 * current word. It can be scrolled by hand; it then waits a moment before
 * following the song again. Lyrics that run early or late can be shifted for
 * as long as the page stays open. The foot names the source and opens a file.
 *
 * Renders the plain state lyrics.js reports. Lyric text is only ever written
 * with textContent.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  /** Lines in view: this many already sung, the current one, and three upcoming (styles.js sizes the box). */
  const BEFORE = 1;
  /** A line's row plus the gap below it, in px. Must match .lyrics-line / .lyrics-lines in styles.js. */
  const PITCH = 36;
  /** After the listener scrolls, leave the list alone this long. */
  const HOLD_MS = 3000;
  /** One press shifts the lyrics this far, up to the limit either way. */
  const DELAY_STEP_SEC = 0.25;
  const DELAY_MAX_SEC = 10;
  /** A line takes its place this early: the glide and the growth take a moment to read. */
  const LEAD_SEC = 0.15;
  const GAP_MARK = "\u266A";

  const OPEN_TITLE = "Open an .lrc file for this track. It stays on this device.";

  const MESSAGES = Object.freeze({
    loading: "Looking for lyrics\u2026",
    instrumental: "This track is instrumental.",
    "not-found": "No lyrics found for this track.",
    error: "Lyrics couldn't be loaded.",
  });

  /**
   * @param {{
   *   document: Document,
   *   player: HTMLElement,
   *   onSeek: (seconds: number) => void,
   *   onRetry: () => void,
   *   onFileChoosing: () => void, the browser's file dialog is about to open
   *   onFileChosen: (file: File | null) => void, it is gone; null when nothing was chosen
   *   onFileDrop: () => void, back to LRCLIB's lyrics
   * }} options
   */
  function createLyricsPanel(options) {
    const { document: doc, player } = options;
    const { el } = NS.dom;
    const view = doc.defaultView;
    const { lineAt, wordTimes } = NS.lyricsUtil;
    /** @type {HTMLLIElement[]} one per line */
    let items = [];
    let state = { status: "idle", lines: [] };
    let open = false;
    let active = -2;
    /** The song's position, and the same shifted by the listener's timing. */
    let position = 0;
    let time = 0;
    /** Seconds the lyrics are shown later (negative: earlier), per set of lines. */
    let delay = 0;
    const delays = new WeakMap();
    /** Word starts of the current line, and its word nodes. */
    let words = [];
    let wordNodes = [];
    let word = -2;
    /** The listener scrolled: when the list may follow again, and whether it has fallen behind. */
    let holdUntil = 0;
    let behind = false;

    const list = el(doc, "ol", { className: "lyrics-lines" });
    const message = el(doc, "p", { className: "lyrics-message", role: "status", hidden: true });
    const retry = el(doc, "button", { type: "button", className: "lyrics-retry", text: "Try again", hidden: true });
    const openInstead = el(doc, "button", { type: "button", className: "lyrics-retry lyrics-open", text: "Open lyrics file", title: OPEN_TITLE, hidden: true });
    const fileInput = el(doc, "input", { type: "file", accept: ".lrc", hidden: true, tabindex: "-1" });
    const openFile = el(doc, "button", { type: "button", className: "lyrics-file" });
    const dropFile = el(doc, "button", {
      type: "button",
      className: "lyrics-file",
      text: "Use LRCLIB",
      title: "Stop using this file and show LRCLIB's lyrics",
    });
    const source = el(doc, "span", { className: "lyrics-source" });
    const note = el(doc, "span", { className: "lyrics-note" });
    const earlier = el(doc, "button", { type: "button", className: "lyrics-shift", text: "\u2212", "aria-label": "Show lyrics earlier", title: "Show lyrics earlier" });
    const later = el(doc, "button", { type: "button", className: "lyrics-shift", text: "+", "aria-label": "Show lyrics later", title: "Show lyrics later" });
    const timing = el(doc, "button", { type: "button", className: "lyrics-timing", title: "Reset lyrics timing" });
    const sync = el(doc, "span", { className: "lyrics-sync", role: "group", "aria-label": "Lyrics timing", hidden: true }, [
      earlier,
      timing,
      later,
    ]);
    const foot = el(doc, "div", { className: "lyrics-foot" }, [
      el(doc, "span", { className: "lyrics-from" }, [
        el(doc, "span", {}, [source, note]),
        el(doc, "span", { className: "lyrics-files" }, [openFile, dropFile]),
      ]),
      sync,
      fileInput,
    ]);
    const panel = el(doc, "section", { className: "lyrics", id: "scx-lyrics", "aria-label": "Lyrics" }, [
      list,
      message,
      retry,
      openInstead,
      foot,
    ]);
    const node = el(doc, "div", { className: "lyrics-zone", hidden: true }, [panel]);
    const motion = NS.panelMotion({ node, panel, onGone: () => reset() });

    retry.addEventListener("click", () => options.onRetry());

    for (const button of [openFile, openInstead]) {
      button.addEventListener("click", () => {
        options.onFileChoosing();
        fileInput.click();
      });
    }
    fileInput.addEventListener("cancel", () => options.onFileChosen(null));
    fileInput.addEventListener("change", () => {
      const file = fileInput.files[0] || null;
      fileInput.value = "";
      options.onFileChosen(file);
    });
    dropFile.addEventListener("click", () => {
      openFile.focus(); // this button goes
      options.onFileDrop();
    });

    /** Where the lyrics come from, and what can be done about it. */
    function renderSource() {
      const { file, status } = state;
      source.replaceChildren(doc.createTextNode(file ? "Lyrics from " : "Lyrics from LRCLIB"));
      if (file) {
        source.appendChild(el(doc, "bdi", { className: "lyrics-file-name", text: file, title: file }));
      }
      const focused = panel.getRootNode().activeElement;
      // Without lyrics the offer stands under the message instead.
      openInstead.hidden = status !== "not-found";
      openFile.hidden = !openInstead.hidden;
      openFile.textContent = file ? "Replace" : "Open file";
      openFile.title = file ? "Open a different .lrc file for this track" : OPEN_TITLE;
      dropFile.hidden = !file;
      if (focused === openInstead && openInstead.hidden) {
        openFile.focus();
      } else if (focused === openFile && openFile.hidden) {
        openInstead.focus();
      }
    }

    const hold = () => {
      holdUntil = view.performance.now() + HOLD_MS;
    };

    function renderTiming() {
      const amount = `${Math.abs(delay).toFixed(2).replace(/0$/, "")} s`;
      timing.textContent = delay ? `${amount} ${delay > 0 ? "later" : "earlier"}` : "In time";
      timing.disabled = !delay;
      timing.setAttribute("aria-label", delay ? `Lyrics ${amount} ${delay > 0 ? "later" : "earlier"}. Reset timing` : "Lyrics in time");
      earlier.disabled = delay <= -DELAY_MAX_SEC;
      later.disabled = delay >= DELAY_MAX_SEC;
    }
    function setDelay(next) {
      delay = Math.min(DELAY_MAX_SEC, Math.max(-DELAY_MAX_SEC, Math.round(next / DELAY_STEP_SEC) * DELAY_STEP_SEC));
      delays.set(state.lines, delay);
      renderTiming();
      setTime(position);
    }
    earlier.addEventListener("click", () => setDelay(delay - DELAY_STEP_SEC));
    later.addEventListener("click", () => setDelay(delay + DELAY_STEP_SEC));
    timing.addEventListener("click", () => {
      setDelay(0);
      earlier.focus();
    });
    list.addEventListener("wheel", hold, { passive: true });
    list.addEventListener("touchmove", hold, { passive: true });
    list.addEventListener("keydown", (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step) {
        return;
      }
      // One line is in the tab order; the arrows walk the rest.
      const buttons = [...list.querySelectorAll(".lyrics-line:not(:disabled)")];
      const next = buttons[buttons.indexOf(panel.getRootNode().activeElement) + step];
      if (next) {
        event.preventDefault();
        hold();
        next.focus();
      }
    });

    const textOf = (item) => item.firstChild.firstChild;

    function createLine(line) {
      const button = el(doc, "button", { type: "button", className: "lyrics-line", tabindex: -1 }, [
        el(doc, "span", { className: "lyrics-text", text: line.text || GAP_MARK }),
      ]);
      if (typeof line.timeSec === "number") {
        button.addEventListener("click", () => {
          holdUntil = 0;
          options.onSeek(Math.max(0, line.timeSec + delay));
        });
      } else {
        button.disabled = true;
      }
      return el(doc, "li", {}, [button]);
    }

    /** Bring the current line to its place: second from the top. */
    function follow(smooth) {
      if (view.performance.now() < holdUntil) {
        behind = true;
        return;
      }
      behind = false;
      const still = player.classList.contains("reduced") || view.matchMedia("(prefers-reduced-motion: reduce)").matches;
      // Counted, not measured: rows above the current line all have the same
      // height, while measured positions shift as the last line shrinks.
      list.scrollTo({ top: Math.max(0, active - BEFORE) * PITCH, behavior: smooth && !still ? "smooth" : "instant" });
    }

    function setActive(index) {
      const old = items[active];
      if (old) {
        old.classList.remove("current");
        old.firstChild.removeAttribute("aria-current");
        textOf(old).textContent = state.lines[active].text || GAP_MARK;
      }
      const tabStop = () => items[Math.max(active, 0)] || items[0];
      if (!tabStop()) {
        active = index;
        return;
      }
      tabStop().firstChild.tabIndex = -1;
      active = index;
      words = [];
      wordNodes = [];
      word = -2;
      items.forEach((item, i) => item.classList.toggle("sung", i < active));
      tabStop().firstChild.tabIndex = 0;
      const item = items[active];
      if (!item) {
        return;
      }
      item.classList.add("current");
      item.firstChild.setAttribute("aria-current", "true");
      const line = state.lines[active];
      const next = state.lines[active + 1];
      words = line.text ? wordTimes(line, next ? next.timeSec : null) : [];
      if (words.length) {
        // The same text, one node per word or timed syllable.
        wordNodes = words.map((entry) => el(doc, "span", { className: "lyrics-word", text: entry.text }));
        wordNodes.forEach((span, i) => span.style.setProperty("--len", `${Math.max(0.12, words[i].endSec - words[i].timeSec).toFixed(2)}s`));
        textOf(item).replaceChildren(
          ...wordNodes.flatMap((span, i) => (i && !words[i].glue ? [doc.createTextNode(" "), span] : [span]))
        );
      }
    }

    /** Light the word being sung; the ones before it settle a little dimmer. */
    function markWord() {
      let index = -1;
      while (index + 1 < words.length && words[index + 1].timeSec <= time) {
        index += 1;
      }
      if (index === word) {
        return;
      }
      word = index;
      wordNodes.forEach((span, i) => {
        span.classList.toggle("past", i < index);
        span.classList.toggle("now", i === index);
      });
    }

    /** @param {number} seconds playback position */
    function setTime(seconds) {
      position = seconds;
      time = seconds - delay;
      if (!open || state.status !== "synced") {
        return;
      }
      const index = lineAt(state.lines, time + LEAD_SEC);
      if (index !== active) {
        const first = active === -2;
        setActive(index);
        follow(!first);
      } else if (behind) {
        follow(true);
      }
      markWord();
    }

    /** @param {{ status: string, lines: { timeSec: number | null, text: string }[] }} next */
    function render(next) {
      state = next;
      active = -2;
      words = [];
      wordNodes = [];
      holdUntil = 0;
      behind = false;
      delay = delays.get(state.lines) || 0;
      sync.hidden = state.status !== "synced";
      renderTiming();
      const text = MESSAGES[state.status] || "";
      message.textContent = text;
      message.hidden = !text;
      retry.hidden = state.status !== "error";
      list.hidden = Boolean(text);
      renderSource();
      note.textContent = state.status === "plain" ? " \u00B7 not time-synced" : "";
      panel.dataset.status = state.status;
      items = state.lines.map(createLine);
      list.replaceChildren(...items);
      list.scrollTop = 0;
      if (state.status === "synced") {
        setTime(position);
      }
    }

    function reset() {
      render({ status: "idle", lines: [] });
    }

    function setOpen(next, animate) {
      if (open === next) {
        return;
      }
      open = next;
      if (open) {
        if (motion.isLeaving()) {
          motion.end();
          void node.offsetWidth; // hidden for a moment, so the entrance replays
        }
        node.hidden = false;
      } else if (animate && !player.classList.contains("reduced")) {
        motion.leave();
      } else {
        node.hidden = true;
        reset();
      }
      player.classList.toggle("lyrics-on", open);
    }

    return {
      node,
      render,
      setTime,
      setOpen,
      travel: (shift) => motion.travel(shift, open),
      isOpen: () => open,
      /** Whether the lines follow the playback position. */
      isSynced: () => open && state.status === "synced",
    };
  }

  NS.createLyricsPanel = createLyricsPanel;
})(typeof globalThis !== "undefined" ? globalThis : self);
