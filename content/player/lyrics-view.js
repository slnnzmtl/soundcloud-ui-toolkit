/**
 * Standalone player — lyrics below the player: a few bare lines around the
 * one being sung, no card and no scrolling.
 *
 * Renders the plain state lyrics.js reports. Lyric text is only ever written
 * with textContent.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  /** Lines kept in view: this many already sung, the current one, and these upcoming. */
  const BEFORE = 1;
  const AFTER = 3;
  const GAP_MARK = "\u266A";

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
   * }} options
   */
  function createLyricsPanel(options) {
    const { document: doc, player } = options;
    const { el } = NS.dom;
    const { lineAt } = NS.lyricsUtil;

    /** @type {Map<number, HTMLLIElement>} line index → node */
    const shown = new Map();
    let state = { status: "idle", lines: [] };
    let open = false;
    let active = -2;
    let time = 0;

    const list = el(doc, "ol", { className: "lyrics-lines" });
    const message = el(doc, "p", { className: "lyrics-message", role: "status", hidden: true });
    const retry = el(doc, "button", { type: "button", className: "lyrics-retry", text: "Try again", hidden: true });
    const note = el(doc, "span", { className: "lyrics-note" });
    const foot = el(doc, "p", { className: "lyrics-foot" }, [el(doc, "span", { text: "Lyrics from LRCLIB" }), note]);
    const panel = el(doc, "section", { className: "lyrics", id: "scx-lyrics", "aria-label": "Lyrics" }, [
      list,
      message,
      retry,
      foot,
    ]);
    const node = el(doc, "div", { className: "lyrics-zone", hidden: true }, [panel]);
    const motion = NS.panelMotion({ node, panel, onGone: () => reset() });

    retry.addEventListener("click", () => options.onRetry());

    function createLine(index) {
      const line = state.lines[index];
      const button = el(doc, "button", { type: "button", className: "lyrics-line", text: line.text || GAP_MARK });
      if (typeof line.timeSec === "number") {
        button.addEventListener("click", () => options.onSeek(line.timeSec));
      } else {
        button.disabled = true;
      }
      return el(doc, "li", {}, [button]);
    }

    /** Show lines first..last, keeping the nodes that stay so they can ease. */
    function draw(first, last) {
      const hadFocus = panel.contains(panel.getRootNode().activeElement);
      for (const [index, item] of shown) {
        if (index < first || index > last) {
          item.remove();
          shown.delete(index);
        }
      }
      for (let index = first; index <= last; index += 1) {
        let item = shown.get(index);
        if (!item) {
          item = createLine(index);
          shown.set(index, item);
        }
        const button = item.firstChild;
        const current = index === active;
        item.classList.toggle("sung", active >= 0 && index < active);
        item.classList.toggle("current", current);
        if (current) {
          button.setAttribute("aria-current", "true");
        } else {
          button.removeAttribute("aria-current");
        }
        if (list.children[index - first] !== item) {
          list.insertBefore(item, list.children[index - first] || null);
        }
      }
      if (hadFocus && !panel.contains(panel.getRootNode().activeElement)) {
        const target = shown.get(active) || shown.get(first);
        if (target) {
          target.firstChild.focus({ preventScroll: true });
        }
      }
    }

    function follow() {
      const count = state.lines.length;
      const first = Math.max(0, active - BEFORE);
      // Before the first line there is no sung line to show.
      draw(first, Math.min(count - 1, Math.max(active, 0) + AFTER));
    }

    /** @param {number} seconds playback position */
    function setTime(seconds) {
      time = seconds;
      if (!open || state.status !== "synced") {
        return;
      }
      const index = lineAt(state.lines, seconds);
      if (index !== active) {
        active = index;
        follow();
      }
    }

    function clearLines() {
      shown.clear();
      list.replaceChildren();
      active = -2;
    }

    /** @param {{ status: string, lines: { timeSec: number | null, text: string }[] }} next */
    function render(next) {
      state = next;
      clearLines();
      const text = MESSAGES[state.status] || "";
      message.textContent = text;
      message.hidden = !text;
      retry.hidden = state.status !== "error";
      list.hidden = Boolean(text);
      note.textContent = state.status === "plain" ? " \u00B7 not time-synced" : "";
      panel.dataset.status = state.status;
      if (state.status === "synced") {
        setTime(time);
      } else if (state.status === "plain") {
        draw(0, Math.min(state.lines.length - 1, BEFORE + AFTER));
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
