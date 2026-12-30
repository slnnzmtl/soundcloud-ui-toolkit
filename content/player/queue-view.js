/**
 * Standalone player — queue panel and its per-track context menu.
 *
 * Renders the plain rows queue.js reports. Only what is still to come is listed;
 * played tracks fold out on request. Rows sit at their place in that list in a
 * full-height spacer, so scrolling maps row by row to SoundCloud's virtual list.
 *
 * SoundCloud has no undo, so removing a track or clearing the list is shown at
 * once and only sent after a few seconds.
 * Page text is only ever written with textContent / attributes.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const MENU_GAP = 4;
  const EDGE = 8;
  /** Pointer travel that turns a press on a row into a drag. */
  const DRAG_START = 5;
  /** Distance from the list's edges where a drag scrolls it. */
  const DRAG_EDGE = 44;
  /**
   * Drags scroll in short bursts: SoundCloud only draws new rows when its list
   * rests for 50 ms.
   */
  const BURST_MS = 170;
  const BURST_MOVE_MS = 90;
  const SETTLE_MS = 180;
  /** Height of a row here; SoundCloud's own rows are lower. Matches styles.js. */
  const ROW = 68;
  /** How long a change can be taken back. */
  const UNDO_MS = 7000;
  const CONFIRM_MS = 5000;
  /** SoundCloud's list shows a sent change by then, or it never will. */
  const SENT_MS = 2500;
  /** SoundCloud's list draws enough rows to be this many behind ours. */
  const LAG_ROWS = 2;
  /** Pause after SoundCloud's last own scroll before asking it to catch up. */
  const LAG_MS = 150;

  /** action, label, icon, capability on the row */
  const MENU_ITEMS = Object.freeze([
    ["play-next", "Play next", "playNext", "canNext"],
    ["like", "Like", "heartFilled", "canLike"],
    ["repost", "Repost", "repost", "canMore"],
    ["share", "Share", "share", "canMore"],
    ["add-next", "Add to Next up", "addNext", "canMore"],
    ["add-playlist", "Add to Playlist", "addPlaylist", "canMore"],
    ["station", "Station", "station", "canMore"],
    ["remove", "Remove from Next up", "close", "canRemove"],
  ]);

  /**
   * How a zone below the player leaves and follows the stage. Shared by the
   * queue and the lyrics.
   * @param {{ node: HTMLElement, panel: HTMLElement, onGone: () => void }} options
   */
  function panelMotion({ node, panel, onGone }) {
    const view = node.ownerDocument.defaultView;
    let leaving = null;
    let travelling = null;

    /** Fade the panel out where it stands; the layout closes up at once. */
    function leave() {
      const box = node.getBoundingClientRect();
      const zoom = NS.zoomOf(node);
      for (const side of ["top", "left", "width", "height"]) {
        node.style[side] = `${box[side] / zoom}px`;
      }
      node.classList.add("leaving");
      node.inert = true;
      leaving = panel.animate({ opacity: 0 }, NS.LEAVE);
      leaving.onfinish = end;
    }

    /**
     * Move along with the stage, so the two never cross.
     * @param {number} distance the stage's old place relative to its new one, viewport px
     * @param {boolean} open whether the panel is arriving
     */
    function travel(distance, open) {
      const shift = distance / NS.zoomOf(panel);
      const at = new view.DOMMatrix(view.getComputedStyle(panel).transform).m42;
      if (travelling) {
        travelling.cancel();
      }
      const [from, to] = open ? [shift, 0] : [at, at - shift];
      travelling = panel.animate(
        [{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }],
        NS.GLIDE
      );
    }

    function end() {
      if (!leaving) {
        return;
      }
      node.hidden = true;
      node.inert = false;
      node.classList.remove("leaving");
      node.removeAttribute("style");
      leaving.cancel();
      leaving = null;
      if (travelling) {
        travelling.cancel();
        travelling = null;
      }
      onGone();
    }

    return { leave, travel, end, isLeaving: () => Boolean(leaving) };
  }

  /**
   * How a small panel over the player leaves: out of reach at once, then it
   * fades. Its entrance is a CSS animation, which plays when it is shown.
   * @param {HTMLElement} node hidden while it is away
   * @param {Keyframe} away what it fades to
   * @param {() => void} [onGone]
   */
  function vanishing(node, away, onGone) {
    let leaving = null;

    function gone() {
      const anim = leaving;
      leaving = null;
      node.hidden = true;
      node.inert = false;
      if (anim) {
        anim.cancel();
      }
      if (onGone) {
        onGone();
      }
    }

    return {
      hide(animate) {
        if (node.hidden || leaving) {
          return;
        }
        // A hidden tab draws no frames, so a fade there would wait for its return.
        if (!animate || node.ownerDocument.visibilityState === "hidden") {
          gone();
          return;
        }
        node.inert = true;
        leaving = node.animate(away, { duration: 180, easing: "ease-in", fill: "forwards" });
        leaving.onfinish = gone;
      },
      /** @param {boolean} [anew] enters from the start, for a panel that opens elsewhere */
      show(anew) {
        node.inert = false;
        node.hidden = false;
        if (!leaving) {
          return;
        }
        const anim = leaving;
        leaving = null;
        if (anew) {
          anim.cancel();
          node.hidden = true;
          void node.offsetWidth; // hidden for a moment, so the entrance replays
          node.hidden = false;
          return;
        }
        anim.onfinish = () => anim.cancel();
        anim.reverse(); // back from where it had got to
      },
    };
  }

  const EMPTY = Object.freeze({ ready: false, total: 0, base: 0, first: 0, rows: [] });

  /**
   * SoundCloud's index of the playing track. It is only certain while that row
   * is drawn; otherwise the drawn rows narrow the last known place down.
   * @returns {number|null}
   */
  function locateActive(next, known) {
    if (next.rows.some((row) => row.active)) {
      return next.activeIndex;
    }
    let at = next.activeIndex == null ? known : next.activeIndex;
    // A row on its way to a new place still looks the way it did at the old one.
    const rows = next.rows.filter((row) => !row.moving);
    for (const row of rows) {
      if (row.played && (at == null || at <= row.index)) {
        at = row.index + 1;
      }
    }
    for (const row of rows) {
      if (!row.played && row.title && at != null && at >= row.index) {
        at = row.index - 1;
      }
    }
    return at != null && at < 0 ? null : at;
  }

  /**
   * @param {{
   *   document: Document,
   *   player: HTMLElement,
   *   root: ShadowRoot,
   *   onAction: (action: string, id: string) => Promise<boolean>,
   *   onMove: (row: object, to: number) => Promise<boolean>,
   *   onClear: () => boolean,
   *   canWait: () => boolean,
   *   onScroll: (top: number) => void,
   *   onKeyboardMove: () => void,
   *   onMenuChange: () => void,
   * }} options
   */
  function createQueuePanel(options) {
    const { document: doc, player, root } = options;
    const view = doc.defaultView;
    const { el, icon, iconButton } = NS.dom;
    const { ROW_HEIGHT: NATIVE_ROW, movedIndex } = NS.queueUtil;

    /** @type {Map<string, object>} row id → nodes */
    const items = new Map();
    /** What is listed; row.index counts listed rows, row.at SoundCloud's. */
    let state = EMPTY;
    /** The last report from queue.js. */
    let source = EMPTY;
    let showPlayed = false;
    /** SoundCloud's index of the playing track, also while it is not drawn. */
    let activeAt = null;
    /** Removed rows SoundCloud's list still has: { row, at, total, sent }. */
    let holes = [];
    /** The list is cleared here, but not yet (seen) at SoundCloud. */
    let cleared = null;
    /** The change "Undo" takes back: { send, undo, lapses, timer }. */
    let pending = null;
    let lagTimer = null;
    /** Runs while Clear waits for its second press. */
    let confirmTimer = null;
    let open = false;
    let menuRow = null;
    let menuOpener = null;
    /** List offset when the menu opened: scroll events arrive a frame late. */
    let menuTop = 0;
    let focusIndex = 0;
    let pendingFocus = null;
    /** The row the focus waits on meanwhile; none once that row is gone. */
    let pendingFrom = null;
    /** draw() is moving the focus itself. */
    let drawing = false;
    let activeKey = null;
    let jumpToActive = false;
    /** A press that may become a drag: { item, pointerId, x, y }. */
    let press = null;
    /** The running drag: { item, pointerId, from, to, grab, y, frame, last }. */
    let drag = null;
    let settleTimer = null;
    /** Played tracks sliding in or out: { shift, known, animations, ghosts }. */
    let fold = null;

    const count = el(doc, "span", { className: "queue-count" });
    const playedBtn = el(doc, "button", { type: "button", className: "queue-link queue-history", "aria-expanded": "false", hidden: true });
    const clearBtn = el(doc, "button", { type: "button", className: "queue-link queue-clear", text: "Clear" });
    const spacer = el(doc, "ul", { className: "queue-rows", "aria-labelledby": "scx-queue-title" });
    const list = el(doc, "div", { className: "queue-list" }, [spacer]);
    const message = el(doc, "div", { className: "queue-message" });
    const live = el(doc, "div", { className: "sr queue-live", "aria-live": "polite" });
    const undoText = el(doc, "span", { className: "queue-undo-text" });
    const undoBtn = el(doc, "button", { type: "button", className: "queue-undo-button", text: "Undo" });
    const undoBar = el(doc, "div", { className: "queue-undo", hidden: true }, [undoText, undoBtn]);
    const panel = el(doc, "section", { className: "queue", id: "scx-queue", "aria-labelledby": "scx-queue-title" }, [
      el(doc, "header", { className: "queue-head" }, [
        el(doc, "h2", { id: "scx-queue-title", text: "Next up" }),
        count,
        playedBtn,
        clearBtn,
      ]),
      list,
      message,
      undoBar,
      live,
    ]);
    const node = el(doc, "div", { className: "queue-zone", hidden: true }, [panel]);
    const menu = el(doc, "div", { className: "menu track-menu", role: "menu", hidden: true });
    const menuFade = NS.vanishing(menu, { opacity: 0, transform: "translateY(-6px) scale(.97)" });

    // --- Rows ------------------------------------------------------------------

    function createItem(id) {
      const number = el(doc, "span", { className: "queue-number" });
      const bars = icon(doc, "nowPlaying");
      bars.classList.add("queue-bars");
      const grip = icon(doc, "grip");
      grip.classList.add("queue-grip");
      const art = el(doc, "span", { className: "queue-art" });
      const title = el(doc, "span", { className: "queue-title" });
      const artist = el(doc, "span", { className: "queue-artist" });
      const play = el(doc, "button", { type: "button", className: "queue-play", tabindex: "-1" }, [
        el(doc, "span", { className: "queue-mark" }, [number, bars, grip]),
        art,
        el(doc, "span", { className: "queue-text" }, [title, artist]),
      ]);
      const heart = icon(doc, "heartFilled");
      heart.classList.add("queue-liked");
      const time = el(doc, "span", { className: "queue-time" });
      const more = iconButton(doc, "more", "More", "queue-more", {
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        tabindex: "-1",
      });
      const li = el(doc, "li", { className: "queue-row" }, [play, heart, time, more]);
      const item = { id, li, number, art, title, artist, play, heart, time, more, row: null, artUrl: null };
      play.addEventListener("click", () => act("play", id));
      more.addEventListener("click", () => {
        if (menuRow === id) {
          closeMenu(true);
        } else {
          openMenu(item, more.getBoundingClientRect());
        }
      });
      li.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        const { clientX: x, clientY: y } = event;
        openMenu(item, { left: x, right: x, top: y, bottom: y });
      });
      return item;
    }

    function updateItem(item, row) {
      const label = row.title || "Loading track";
      item.row = row;
      place(item);
      item.li.classList.toggle("active", row.active);
      item.li.classList.toggle("played", row.played && !row.active);
      item.li.classList.toggle("liked", row.liked);
      item.li.setAttribute("aria-posinset", String(row.index + 1));
      item.li.setAttribute("aria-setsize", String(state.total));
      if (row.active) {
        item.li.setAttribute("aria-current", "true");
      } else {
        item.li.removeAttribute("aria-current");
      }
      item.number.textContent = row.number == null ? "" : String(row.number);
      item.title.textContent = label;
      item.artist.textContent = row.artist;
      item.time.textContent = row.duration;
      item.play.disabled = !row.title;
      item.li.classList.toggle("movable", canMove(row));
      if (canMove(row)) {
        item.play.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
      } else {
        item.play.removeAttribute("aria-keyshortcuts");
      }
      item.play.setAttribute(
        "aria-label",
        `${row.active ? "Now playing" : "Play"}: ${label}${row.artist ? ` by ${row.artist}` : ""}${row.liked ? ", liked" : ""}`
      );
      item.play.title = label;
      item.more.disabled = !row.title;
      item.more.setAttribute("aria-label", `More actions for ${label}`);
      if (item.artUrl !== row.artworkUrl) {
        item.artUrl = row.artworkUrl;
        item.art.replaceChildren();
        if (row.artworkUrl) {
          const img = el(doc, "img", { alt: "", draggable: "false", decoding: "async" });
          img.addEventListener("error", () => img.remove());
          img.src = row.artworkUrl;
          item.art.appendChild(img);
        }
      }
    }

    /** SoundCloud keeps the playing track where it is. */
    function canMove(row) {
      return Boolean(row.title && row.key && !row.active && state.total > 1);
    }

    /** Put a row at its place; during a drag the others make room. */
    function place(item) {
      const dragged = drag && drag.item === item;
      const top = dragged ? dragTop() : (drag ? movedIndex(item.row.index, drag) : item.row.index) * ROW;
      item.li.style.transform = `translateY(${top}px)`;
    }

    function itemAt(index) {
      return [...items.values()].find((item) => item.row.index === index) || null;
    }

    /** One row at a time is in the Tab order; arrows move between rows. */
    function syncTabStops() {
      const current = itemAt(focusIndex) || items.values().next().value;
      for (const item of items.values()) {
        const value = item === current ? "0" : "-1";
        item.play.setAttribute("tabindex", value);
        item.more.setAttribute("tabindex", value);
      }
    }

    function showMessage(title, text) {
      message.replaceChildren();
      message.hidden = !title;
      list.hidden = Boolean(title);
      if (title) {
        message.append(el(doc, "strong", { text: title }), el(doc, "span", { text }));
      }
    }

    // --- From SoundCloud's list to the one shown here ------------------------------

    /** Forget removed rows once SoundCloud's list has closed the gap. */
    function settleChanges(next, shift) {
      for (const hole of holes) {
        hole.at += shift;
        hole.total += shift;
        const row =
          next.rows.find((entry) => entry.id === hole.row.id) ||
          next.rows.find((entry) => entry.key === hole.row.key && entry.index === hole.at);
        if (row && !hole.sent) {
          hole.at = row.index;
          hole.row = { ...hole.row, id: row.id }; // SoundCloud recreates its rows
        }
      }
      for (const hole of [...holes]) {
        const replaced = next.rows.some((row) => row.index === hole.at && row.id !== hole.row.id);
        if (hole.sent && (next.total < hole.total || replaced)) {
          holes = holes.filter((entry) => entry !== hole);
          for (const entry of holes) {
            entry.at -= entry.at > hole.at ? 1 : 0;
            entry.total -= 1;
          }
        }
      }
      if (cleared && cleared.sent && next.total <= firstShown(true)) {
        cleared = null;
      }
    }

    /** SoundCloud's index of the first listed row. */
    function firstShown(upcoming) {
      return activeAt == null || (showPlayed && !upcoming) ? 0 : activeAt + 1;
    }

    function listed(next) {
      const first = firstShown();
      const upcoming = firstShown(true);
      const before = (at) => holes.filter((hole) => hole.at < at).length;
      const end = cleared ? Math.min(upcoming, next.total) : next.total;
      const rows = next.rows
        .filter((row) => row.index >= first && row.index < end && !holes.some((hole) => hole.at === row.index))
        .map((row) => {
          const number = row.index >= upcoming ? row.index - upcoming + 1 - before(row.index) + before(upcoming) : null;
          return {
            ...row,
            at: row.index,
            index: row.index - first - before(row.index) + before(first),
            number,
            canNext: Boolean(row.title && row.key && !row.active && activeAt != null && number !== 1),
          };
        });
      const hidden = holes.filter((hole) => hole.at >= first && hole.at < end).length;
      return {
        ready: next.ready,
        total: Math.max(0, end - first - hidden),
        left: Math.max(0, end - upcoming - holes.filter((hole) => hole.at >= upcoming && hole.at < end).length),
        base: next.base,
        first,
        scrollTop: next.ready ? Math.max(0, (next.scrollTop / NATIVE_ROW - first) * ROW) : 0,
        activeKey: next.activeKey,
        rows,
      };
    }

    function sendScroll() {
      options.onScroll((list.scrollTop / ROW + state.first) * NATIVE_ROW);
    }

    /**
     * SoundCloud's list may rest among played tracks, too far up to draw the
     * rows shown here. Ask once it is still, so its own scrolling is left alone.
     */
    function catchUp() {
      view.clearTimeout(lagTimer);
      const behind = () => source.ready && state.first - source.scrollTop / NATIVE_ROW > LAG_ROWS;
      if (behind() && state.total > 0) {
        lagTimer = view.setTimeout(() => {
          if (open && behind()) {
            sendScroll();
          }
        }, LAG_MS);
      }
    }

    /** @param {object} next a report from queue.js */
    function render(next) {
      if (!open) {
        return;
      }
      const shift = source.ready && next.ready ? next.base - source.base : 0;
      source = next;
      if (next.ready) {
        activeAt = locateActive(next, activeAt == null ? null : activeAt + shift);
        settleChanges(next, shift);
        // Far from the playing row SoundCloud keeps no node for it: nothing is known then.
        if (pending && next.activeKey != null && pending.lapses(next.activeKey)) {
          const change = endOffer();
          if (change.send) {
            change.undo(); // it plays already: too late to take it out
          }
        }
      }
      draw(listed(next));
      catchUp();
      if (greet && items.size) {
        greet = false;
        riseRows();
      }
    }

    /** The panel just opened: its rows rise in one after another. */
    let rises = [];
    function riseRows() {
      const box = list.getBoundingClientRect();
      rises = [...items.values()]
        .map((item) => ({ li: item.li, top: item.li.getBoundingClientRect().top }))
        .filter(({ top }) => top > box.top - ROW && top < box.bottom)
        .sort((a, b) => a.top - b.top)
        .map(({ li }, i) =>
          li.animate([{ opacity: 0, translate: "0 24px" }, { opacity: 1, translate: "0 0" }], {
            duration: 500,
            delay: i * 50,
            easing: NS.GLIDE.easing,
            fill: "backwards",
          })
        );
    }

    const redraw = () => render(source);

    function draw(next) {
      // Tracks loaded or finished above: the same rows now have other numbers.
      const moved = state.ready && next.ready ? next.base - state.base - (next.first - state.first) : 0;
      state = next;
      focusIndex = Math.max(0, focusIndex + moved);
      pendingFocus = pendingFocus == null ? null : Math.max(0, pendingFocus + moved);
      const focused = root.activeElement;
      const lost = [...items.values()].find((item) => item.li.contains(focused));
      const lostIndex = lost ? lost.row.index + moved : null;
      if (drag) {
        drag.from += moved;
        const row = next.rows.find((entry) => entry.index === drag.from);
        if (!next.ready || drag.from >= next.total || (row && (row.key !== drag.item.row.key || !canMove(row)))) {
          stopDrag(); // the queue changed under the pointer
        } else {
          drag.item.row = { ...drag.item.row, index: drag.from };
        }
      }
      const keep = new Set(next.rows.map((row) => row.id));
      // SoundCloud recreates a row now and then: its open menu stays with the track.
      const menuWas = menuRow && !keep.has(menuRow) ? items.get(menuRow) : null;
      const menuNow = menuWas && next.rows.find((row) => row.key === menuWas.row.key && row.index === menuWas.row.index + moved);
      const menuFocused = Boolean(menuWas) && root.activeElement === menuOpener;
      if (drag) {
        keep.add(drag.item.id);
      }
      for (const [id, item] of items) {
        if (!keep.has(id)) {
          item.li.remove();
          items.delete(id);
        }
      }
      spacer.style.height = `${next.total * ROW}px`;
      for (const row of next.rows) {
        if (drag && row.index === drag.from && row.id !== drag.item.id) {
          continue; // SoundCloud redrew the dragged row; the held one stands for it
        }
        let item = items.get(row.id);
        if (!item) {
          item = createItem(row.id);
          items.set(row.id, item);
          spacer.appendChild(item.li);
          if (fold) {
            slide(item.li, !fold.known.has(row.key)); // drawn late: join the others
          }
        }
        updateItem(item, row);
      }
      count.textContent = next.ready && next.left ? tracks(next.left) : "";
      clearBtn.hidden = !next.ready || next.left === 0;
      const played = next.ready && activeAt ? activeAt : 0;
      playedBtn.hidden = !played;
      playedBtn.textContent = `${showPlayed ? "Hide" : "Show"} ${played} played`;
      playedBtn.setAttribute("aria-expanded", String(showPlayed));
      if (next.ready) {
        showMessage(
          next.total === 0 ? "Nothing next up" : "",
          "Tracks you add to Next up on SoundCloud show here."
        );
      }
      if (menuNow && items.has(menuNow.id)) {
        const item = items.get(menuNow.id);
        menuRow = item.id;
        menuOpener = item.more;
        item.li.classList.add("menu-open");
        item.more.setAttribute("aria-expanded", "true");
        if (menuFocused) {
          drawing = true;
          item.more.focus({ preventScroll: true });
          drawing = false;
        }
      } else if (menuRow && !items.has(menuRow)) {
        closeMenu(false);
      }
      if (next.ready && Math.abs(list.scrollTop - next.scrollTop) >= 1) {
        list.scrollTop = next.scrollTop;
      }
      markEdges();
      if (confirmTimer !== null) {
        if (state.ready && state.left > 0) {
          askConfirm();
        } else {
          endConfirm();
        }
      }
      if (drag) {
        moveDrag(drag.y);
      } else {
        followActive(next);
      }
      syncTabStops();
      if (lost && !lost.li.isConnected) {
        // The focused row is gone: stay at the same place in the list, as soon
        // as SoundCloud has moved the next row there.
        player.focus({ preventScroll: true });
        pendingFocus = pendingFocus == null ? lostIndex : pendingFocus;
        pendingFrom = null;
      }
      if (pendingFocus != null) {
        pendingFocus = Math.max(0, Math.min(pendingFocus, next.total - 1));
        const at = root.activeElement;
        if (at && at !== player && !spacer.contains(at)) {
          pendingFocus = null; // the user moved on
        } else if (itemAt(pendingFocus)) {
          focusRow(pendingFocus);
        }
      }
    }

    const tracks = (n) => `${n} track${n === 1 ? "" : "s"}`;

    /** Fade the list out only where more rows follow. */
    function markEdges() {
      const rest = list.scrollHeight - list.clientHeight - list.scrollTop;
      list.classList.toggle("more-above", list.scrollTop > 1);
      list.classList.toggle("more-below", rest > 1);
    }

    /**
     * Show the playing row, or the first one after it, once on opening and once
     * per track change. The rest of the time the list stays where the user or
     * SoundCloud put it.
     */
    function followActive(next) {
      if (!next.ready) {
        return;
      }
      const { activeKey: key } = next;
      if (!key || key === activeKey) {
        return;
      }
      const top = Math.max(0, activeAt - next.first) * ROW;
      const hidden = top < list.scrollTop || top + ROW > list.scrollTop + list.clientHeight;
      if (hidden && (activeKey == null || jumpToActive || !list.matches(":hover"))) {
        list.scrollTop = top;
        sendScroll();
      }
      jumpToActive = false;
      activeKey = key;
    }

    // --- Folding played tracks out and in ------------------------------------------

    /** Where the tracks still to come start, from the top of the list as shown. */
    function upcomingTop() {
      return (state.total - state.left) * ROW - list.scrollTop;
    }

    /** Move a row along with the fold; a row drawn late joins where the others are. */
    function slide(li, appear) {
      const animations = [li.animate([{ translate: `0 ${fold.shift}px` }, { translate: "0 0" }], NS.GLIDE)];
      if (appear) {
        animations.push(li.animate([{ opacity: 0 }, { opacity: 1 }], NS.GLIDE));
      }
      // Unset until the first frame: rows added before then start together anyway.
      const start = fold.animations.length ? fold.animations[0].startTime : null;
      if (start != null) {
        for (const animation of animations) {
          animation.startTime = start;
        }
      }
      fold.animations.push(...animations);
    }

    function endFold() {
      if (!fold) {
        return;
      }
      const { animations, ghosts } = fold;
      fold = null;
      for (const animation of animations) {
        animation.cancel();
      }
      for (const ghost of ghosts) {
        ghost.remove();
      }
      markEdges();
    }

    /** Copies of the rows in view that are about to go, to fade out in place. */
    function copyPlayed() {
      const played = state.total - state.left;
      return [...items.values()]
        .filter(({ row }) => {
          const top = row.index * ROW - list.scrollTop;
          return row.index < played && top + ROW > 0 && top < list.clientHeight;
        })
        .map(({ li, row }) => {
          const ghost = li.cloneNode(true);
          ghost.className = `queue-ghost ${li.className}`;
          ghost.inert = true;
          ghost.setAttribute("aria-hidden", "true");
          ghost.style.transform = `translateY(${(row.index - played) * ROW}px)`; // above the first row
          return ghost;
        });
    }

    /**
     * Slide the rows from where they were to their new place.
     * @param {number} from upcomingTop() before the change
     * @param {Set<string>} known keys of the rows that were drawn
     * @param {HTMLElement[]} ghosts
     */
    function startFold(from, known, ghosts) {
      const reach = list.clientHeight;
      const shift = Math.max(-reach, Math.min(reach, from - upcomingTop()));
      if (!shift || player.classList.contains("reduced")) {
        return;
      }
      fold = { shift, known, animations: [], ghosts };
      for (const item of items.values()) {
        slide(item.li, !known.has(item.row.key));
      }
      for (const ghost of ghosts) {
        spacer.appendChild(ghost);
        slide(ghost, false);
        fold.animations.push(ghost.animate([{ opacity: 1 }, { opacity: 0 }], NS.LEAVE));
      }
      const [first] = fold.animations;
      if (first) {
        first.onfinish = endFold;
      } else {
        endFold();
      }
    }

    playedBtn.addEventListener("click", () => {
      endFold();
      const from = upcomingTop();
      const known = new Set([...items.values()].map((item) => item.row.key));
      const ghosts = showPlayed ? copyPlayed() : [];
      showPlayed = !showPlayed;
      closeMenu(false);
      redraw();
      // The last played tracks lead up to the playing one.
      list.scrollTop = showPlayed ? Math.max(0, activeAt - 2) * ROW : 0;
      focusIndex = showPlayed ? activeAt : 0;
      syncTabStops();
      startFold(from, known, ghosts);
      sendScroll();
    });

    // --- Reordering --------------------------------------------------------------

    function dragTop() {
      // Pointer distances are viewport pixels; rows and scrolling are not.
      const top = (drag.y - list.getBoundingClientRect().top - drag.grab) / NS.zoomOf(list) + list.scrollTop;
      return Math.max(0, Math.min(top, (state.total - 1) * ROW));
    }

    function moveDrag(y) {
      drag.y = y;
      drag.to = Math.round(dragTop() / ROW);
      for (const item of items.values()) {
        place(item);
      }
    }

    function startDrag(event) {
      const { item, pointerId, y } = press;
      press = null;
      closeMenu(false);
      view.clearTimeout(settleTimer);
      const box = item.li.getBoundingClientRect();
      const grab = Math.max(0, Math.min(y - box.top, box.height)); // it may have slid since the press
      endFold();
      for (const rise of rises) {
        rise.cancel(); // the held row belongs under the pointer at once
      }
      drag = { item, pointerId, from: item.row.index, to: item.row.index, grab, y, frame: null, last: null };
      item.li.classList.add("dragging");
      panel.classList.add("reordering");
      list.setPointerCapture(pointerId);
      moveDrag(event.clientY);
      drag.frame = view.requestAnimationFrame(scrollDrag);
      options.onMenuChange();
    }

    /** Scroll while the row is held near the top or bottom of the list. */
    function scrollDrag(now) {
      const box = list.getBoundingClientRect();
      const above = box.top + DRAG_EDGE - drag.y;
      const below = drag.y - (box.bottom - DRAG_EDGE);
      const depth = Math.min(1, Math.max(above, below, 0) / DRAG_EDGE);
      const elapsed = drag.last == null ? 0 : Math.min(32, now - drag.last);
      drag.last = now;
      if (depth > 0 && now % BURST_MS < BURST_MOVE_MS) {
        const step = ((ROW * (1 + depth)) / BURST_MOVE_MS) * elapsed;
        const before = list.scrollTop;
        list.scrollTop += above > below ? -step : step;
        if (list.scrollTop !== before) {
          moveDrag(drag.y);
        }
      }
      drag.frame = view.requestAnimationFrame(scrollDrag);
    }

    /** End the drag without redrawing. @returns the ended drag */
    function stopDrag() {
      const ended = drag;
      drag = null;
      view.cancelAnimationFrame(ended.frame);
      // The list keeps the pointer until the button is let go (the browser then
      // frees it): after Escape the release would otherwise click the row below.
      ended.item.li.classList.remove("dragging");
      // Keep the transition on while the rows slide into place.
      settleTimer = view.setTimeout(() => panel.classList.remove("reordering"), SETTLE_MS);
      options.onMenuChange();
      return ended;
    }

    /** @returns {boolean} whether a drag was running */
    function cancelDrag() {
      press = null;
      if (!drag) {
        return false;
      }
      stopDrag();
      redraw();
      return true;
    }

    function dropDrag() {
      const { item, from, to } = stopDrag();
      const row = item.row;
      redraw();
      if (to !== from) {
        focusIndex = to;
        sendMove(row, to);
      }
    }

    function sendMove(row, to) {
      live.textContent = `${row.title} moved to position ${to + 1} of ${state.total}`;
      moveNative(row, to + state.first);
    }

    /** Both places count SoundCloud's rows without those just removed. */
    function moveNative(row, to, from = row.index + state.first) {
      settlePending();
      return sendNative(row, from, to);
    }

    /**
     * While the playing row is not drawn nothing reports its place, so a move
     * across it is counted here, and taken back if SoundCloud refuses it.
     */
    function sendNative(row, from, to) {
      const drawn = () => source.rows.some((entry) => entry.active);
      const before = activeAt;
      if (activeAt != null && !drawn()) {
        activeAt = movedIndex(activeAt, { from, to });
      }
      const sent = options.onMove({ ...row, index: from }, to);
      if (activeAt !== before) {
        Promise.resolve(sent).then((ok) => {
          if (!ok && open && activeAt != null && !drawn()) {
            activeAt = movedIndex(activeAt, { from: to, to: from });
            redraw();
          }
        });
      }
      return sent;
    }

    spacer.addEventListener("pointerdown", (event) => {
      press = null;
      if (event.button !== 0 || !event.isPrimary || event.ctrlKey || drag || event.target.closest(".queue-more")) {
        return;
      }
      // A finger on the row scrolls the list; only the grip area drags.
      if (event.pointerType === "touch" && !event.target.closest(".queue-mark")) {
        return;
      }
      const item = [...items.values()].find((entry) => entry.li.contains(event.target));
      if (item && canMove(item.row)) {
        settlePending(); // SoundCloud's list has caught up once this is a drag
        press = { item, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      }
    });
    player.addEventListener("pointermove", (event) => {
      if (drag && event.pointerId === drag.pointerId) {
        moveDrag(event.clientY);
      } else if (press && event.pointerId === press.pointerId) {
        if (!event.buttons || !items.has(press.item.id)) {
          press = null;
        } else if (Math.hypot(event.clientX - press.x, event.clientY - press.y) >= DRAG_START) {
          startDrag(event);
        }
      }
    });
    player.addEventListener("pointerup", (event) => {
      press = null;
      if (drag && event.pointerId === drag.pointerId) {
        moveDrag(event.clientY);
        dropDrag();
      }
    });
    player.addEventListener("pointercancel", cancelDrag);
    list.addEventListener("lostpointercapture", cancelDrag);

    // --- Focus -----------------------------------------------------------------

    function focusRow(index, part) {
      const item = itemAt(index);
      if (!item) {
        return;
      }
      pendingFocus = null;
      focusIndex = index;
      syncTabStops();
      (part === "more" ? item.more : item.play).focus({ preventScroll: true });
    }

    function moveTo(index, part) {
      const target = Math.min(state.total - 1, Math.max(0, index));
      const top = target * ROW;
      if (top < list.scrollTop) {
        list.scrollTop = top;
      } else if (top + ROW > list.scrollTop + list.clientHeight) {
        list.scrollTop = top + ROW - list.clientHeight;
      }
      if (itemAt(target)) {
        focusRow(target, part);
      } else {
        // Focused once it is drawn, too late to be seen as the key's doing.
        pendingFocus = target;
        pendingFrom = itemAt(focusIndex)?.li ?? null;
        options.onKeyboardMove();
      }
    }

    spacer.addEventListener("focusin", (event) => {
      const item = [...items.values()].find((entry) => entry.li.contains(event.target));
      if (!drawing && item?.li !== pendingFrom) {
        pendingFocus = null; // the listener moved on to another row
      }
      if (item && item.row.index !== focusIndex) {
        focusIndex = item.row.index;
        syncTabStops();
      }
    });
    spacer.addEventListener("keydown", (event) => {
      if (pendingFocus != null && (event.key === " " || event.key === "Enter")) {
        // Meant for a row that is still to be drawn, not for the one left behind.
        event.preventDefault();
        return;
      }
      const part = event.target.closest(".queue-more") ? "more" : "play";
      const moves = {
        ArrowDown: focusIndex + 1,
        ArrowUp: focusIndex - 1,
        Home: 0,
        End: state.total - 1,
      };
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault();
        const item = itemAt(focusIndex);
        const to = focusIndex + step;
        if (!drag && item && canMove(item.row) && to >= 0 && to < state.total) {
          sendMove(item.row, to);
          moveTo(to, part);
        }
        return;
      }
      if (event.key in moves && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        moveTo(moves[event.key], part);
      }
    });

    list.addEventListener(
      "scroll",
      () => {
        if (Math.abs(list.scrollTop - menuTop) >= 1) {
          closeMenu(true);
        }
        markEdges();
        // SoundCloud only takes a row out while it draws it.
        if (holes.some((hole) => !hole.sent && !inView(hole))) {
          settlePending();
        }
        sendScroll();
      },
      { passive: true }
    );
    // Clear can normally be undone. Where it can't (the track is about to end),
    // the first press only asks; the second, within CONFIRM_MS, clears.
    function endConfirm() {
      if (confirmTimer !== null) {
        view.clearTimeout(confirmTimer);
        confirmTimer = null;
        clearBtn.textContent = "Clear";
        clearBtn.classList.remove("confirm");
      }
    }
    /** The question follows the queue: the track may end while it is asked. */
    function askConfirm() {
      clearBtn.textContent = `Clear ${tracks(state.left)}? No undo`;
    }
    clearBtn.addEventListener("click", () => {
      if (confirmTimer === null && !options.canWait()) {
        const what = tracks(state.left);
        askConfirm();
        clearBtn.classList.add("confirm");
        live.textContent = `Clearing can't be undone this close to the end of the track. Press Clear again to remove ${what}.`;
        confirmTimer = view.setTimeout(endConfirm, CONFIRM_MS);
        return;
      }
      endConfirm();
      clearUpcoming();
    });

    // --- Changes that can be taken back --------------------------------------------

    function inView(hole) {
      const top = (hole.at - state.first) * ROW;
      return top + ROW > list.scrollTop - ROW && top < list.scrollTop + list.clientHeight + ROW;
    }

    function offerUndo(text, change) {
      settlePending();
      pending = change;
      pending.timer = view.setTimeout(settlePending, UNDO_MS);
      undoText.textContent = text;
      live.textContent = `${text}. Undo is available for ${UNDO_MS / 1000} seconds.`;
      undoBar.hidden = false;
    }

    /** Take the Undo offer away. @returns the change it was for */
    function endOffer() {
      const change = pending;
      pending = null;
      if (change) {
        view.clearTimeout(change.timer);
        if (undoBar.contains(root.activeElement)) {
          player.focus({ preventScroll: true });
        }
        undoBar.hidden = true;
      }
      return change;
    }

    /** Too late for Undo: let SoundCloud make the change now. */
    function settlePending() {
      const change = endOffer();
      if (change && change.send) {
        change.send();
      }
    }

    undoBtn.addEventListener("click", () => {
      const change = endOffer();
      live.textContent = "Undone";
      change.undo();
    });

    function removeRow(row) {
      const hole = { row, at: row.at, total: source.total, sent: false };
      const restore = () => {
        if (holes.includes(hole)) {
          holes = holes.filter((entry) => entry !== hole);
          redraw();
        }
      };
      const send = async () => {
        hole.sent = true;
        view.setTimeout(restore, SENT_MS);
        if (!(await options.onAction("remove", hole.row.id))) {
          restore();
        }
      };
      const wait = !row.active && options.canWait();
      if (wait) {
        offerUndo(`Removed “${row.title}”`, { send, undo: restore, lapses: (key) => key === row.key });
      } else {
        settlePending();
      }
      holes.push(hole);
      if (!wait) {
        send();
      }
      redraw();
    }

    function clearUpcoming() {
      const change = { sent: false };
      const restore = () => {
        if (cleared === change) {
          cleared = null;
          redraw();
        }
      };
      const send = () => {
        change.sent = true;
        view.setTimeout(restore, SENT_MS);
        if (!options.onClear()) {
          restore();
        }
      };
      const text = `Cleared ${tracks(state.left)}`;
      const wait = options.canWait();
      if (wait) {
        offerUndo(text, { send, undo: restore, lapses: () => false });
      } else {
        settlePending();
      }
      cleared = change;
      if (!wait) {
        send();
      }
      redraw();
      player.focus({ preventScroll: true }); // the button is gone
    }

    async function playNext(row) {
      const upcoming = firstShown(true);
      const from = row.index + state.first;
      // Taking out a played track moves the playing one up.
      const to = from < upcoming ? upcoming - 1 : upcoming;
      const { base, first } = state;
      const sent = moveNative(row, to, from);
      // Not known while the playing row is off the page: the first one seen then.
      let playing = activeKey;
      const change = {
        lapses: (key) => {
          playing = playing == null ? key : playing;
          return key !== playing;
        },
        undo: () => {
          const shift = state.base - base;
          sendNative(row, to + shift, from + shift);
        },
      };
      offerUndo(`“${row.title}” plays next`, change);
      if (first === upcoming) {
        list.scrollTop = 0;
      }
      if (!(await sent) && pending === change) {
        endOffer();
      }
    }

    // --- Context menu ------------------------------------------------------------

    const menuButtons = new Map();
    for (const [action, label, glyph] of MENU_ITEMS) {
      if (action === "remove") {
        menu.appendChild(el(doc, "div", { className: "menu-rule", role: "separator" }));
      }
      const text = el(doc, "span", { text: label });
      const button = el(doc, "button", { type: "button", role: "menuitem", className: "menu-item", tabindex: "-1" }, [
        icon(doc, glyph),
        text,
      ]);
      button.addEventListener("click", () => {
        const id = menuRow;
        closeMenu(true);
        if (id) {
          act(action, id);
        }
      });
      menu.appendChild(button);
      menuButtons.set(action, { button, text });
    }

    function act(action, id) {
      const item = items.get(id);
      if (action === "remove" && item) {
        removeRow(item.row);
        return;
      }
      if (action === "play-next" && item) {
        playNext(item.row);
        return;
      }
      settlePending();
      if (action === "play") {
        jumpToActive = true;
      }
      options.onAction(action, id);
    }

    /** @param {{left:number,right:number,top:number,bottom:number}} anchor viewport box */
    function openMenu(item, anchor) {
      if (!item.row.title) {
        return;
      }
      closeMenu(false);
      menuRow = item.id;
      menuOpener = item.more;
      menuTop = list.scrollTop;
      focusIndex = item.row.index;
      syncTabStops();
      item.li.classList.add("menu-open");
      item.more.setAttribute("aria-expanded", "true");
      for (const [action, , , capability] of MENU_ITEMS) {
        menuButtons.get(action).button.disabled = !item.row[capability];
      }
      const like = menuButtons.get("like");
      like.text.textContent = item.row.liked ? "Unlike" : "Like";
      like.button.classList.toggle("on", item.row.liked);
      menu.setAttribute("aria-label", `Actions for ${item.row.title}`);
      menuFade.show(true);

      const box = player.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = menu;
      const atPointer = anchor.left === anchor.right;
      let left = (atPointer ? anchor.left : anchor.right - w) - box.left;
      let top = anchor.bottom - box.top + MENU_GAP;
      if (top + h > box.height - EDGE) {
        top = anchor.top - box.top - MENU_GAP - h;
      }
      left = Math.max(EDGE, Math.min(left, box.width - w - EDGE));
      top = Math.max(EDGE, Math.min(top, box.height - h - EDGE));
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
      const first = menu.querySelector(".menu-item:not(:disabled)");
      (first || item.more).focus({ preventScroll: true });
      options.onMenuChange();
    }

    /** @returns {boolean} whether a menu was open */
    function closeMenu(refocus) {
      if (!menuRow) {
        return false;
      }
      const item = items.get(menuRow);
      menuRow = null;
      if (item) {
        item.li.classList.remove("menu-open");
        item.more.setAttribute("aria-expanded", "false");
      }
      if (refocus && menuOpener && menuOpener.isConnected) {
        menuOpener.focus({ preventScroll: true });
      }
      menuOpener = null;
      menuFade.hide(!player.classList.contains("reduced"));
      options.onMenuChange();
      return true;
    }

    menu.addEventListener("keydown", (event) => {
      const enabled = [...menu.querySelectorAll(".menu-item:not(:disabled)")];
      const at = enabled.indexOf(root.activeElement);
      const moves = {
        ArrowDown: (at + 1) % enabled.length,
        ArrowUp: (at - 1 + enabled.length) % enabled.length,
        Home: 0,
        End: enabled.length - 1,
      };
      if (event.key in moves) {
        event.preventDefault();
        enabled[moves[event.key]].focus();
      } else if (event.key === "Tab") {
        // Back to the row; the player's own Tab handling then moves on.
        closeMenu(true);
      }
    });
    player.addEventListener("pointerdown", (event) => {
      const path = event.composedPath();
      if (menuRow && !path.includes(menu) && !path.includes(menuOpener)) {
        closeMenu(false);
      }
    });
    view.addEventListener("resize", onResize);
    function onResize() {
      closeMenu(false);
    }

    // --- Panel -------------------------------------------------------------------

    const motion = NS.panelMotion({ node, panel, onGone: () => clear() });
    let greet = false;

    function setOpen(next, animate) {
      if (open === next) {
        return;
      }
      if (drag) {
        stopDrag();
      }
      press = null;
      settlePending();
      closeMenu(false);
      endConfirm();
      open = next;
      if (open) {
        if (motion.isLeaving()) {
          motion.end();
          void node.offsetWidth; // hidden for a moment, so the entrance replays
        }
        clear();
        greet = Boolean(animate) && !player.classList.contains("reduced");
        node.hidden = false;
      } else if (animate && !player.classList.contains("reduced")) {
        motion.leave();
      } else {
        node.hidden = true;
        clear();
      }
      player.classList.toggle("queue-on", open);
    }

    function clear() {
      endFold();
      state = EMPTY;
      source = EMPTY;
      showPlayed = false;
      activeAt = null;
      holes = [];
      cleared = null;
      view.clearTimeout(lagTimer);
      items.clear();
      spacer.replaceChildren();
      count.textContent = "";
      clearBtn.hidden = true;
      playedBtn.hidden = true;
      focusIndex = 0;
      pendingFocus = null;
      activeKey = null;
      jumpToActive = false;
      showMessage("");
    }

    return {
      node,
      menu,
      render,
      setOpen,
      travel: (shift) => motion.travel(shift, open),
      closeMenu,
      isOpen: () => open,
      cancelDrag,
      /** Send a change that could still be undone, before playback or the player moves on. */
      settle: settlePending,
      /** A menu or a drag keeps the controls and the cursor visible. */
      isBusy: () => Boolean(menuRow || drag),
      /** SoundCloud never produced a list. */
      showUnavailable() {
        if (open && !state.ready) {
          showMessage("Queue not available", "SoundCloud's own Next up panel could not be read.");
        }
      },
      destroy() {
        if (drag) {
          stopDrag();
        }
        endOffer();
        endConfirm();
        open = false;
        holes = [];
        cleared = null;
        view.clearTimeout(settleTimer);
        view.clearTimeout(lagTimer);
        view.removeEventListener("resize", onResize);
      },
    };
  }

  NS.panelMotion = panelMotion;
  NS.vanishing = vanishing;
  NS.createQueuePanel = createQueuePanel;
  NS.locateActive = locateActive;
})(typeof globalThis !== "undefined" ? globalThis : self);
