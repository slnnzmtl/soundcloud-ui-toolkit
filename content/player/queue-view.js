/**
 * Standalone player — queue panel and its per-track context menu.
 *
 * Renders the plain rows queue.js reports. Rows sit at their list position in
 * a full-height spacer, so scrolling maps 1:1 to SoundCloud's virtual list.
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

  /** action, label, icon, capability on the row */
  const MENU_ITEMS = Object.freeze([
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
   * @param {{
   *   document: Document,
   *   player: HTMLElement,
   *   root: ShadowRoot,
   *   onAction: (action: string, id: string) => void,
   *   onMove: (row: object, to: number) => void,
   *   onClear: () => void,
   *   onScroll: (top: number) => void,
   *   onMenuChange: () => void,
   * }} options
   */
  function createQueuePanel(options) {
    const { document: doc, player, root } = options;
    const view = doc.defaultView;
    const { el, icon, iconButton } = NS.dom;
    const { ROW_HEIGHT: ROW, movedIndex } = NS.queueUtil;

    /** @type {Map<string, object>} row id → nodes */
    const items = new Map();
    let state = { ready: false, total: 0, base: 0, rows: [] };
    let open = false;
    let menuRow = null;
    let menuOpener = null;
    /** List offset when the menu opened: scroll events arrive a frame late. */
    let menuTop = 0;
    let focusIndex = 0;
    let pendingFocus = null;
    let activeKey = null;
    let jumpToActive = false;
    /** A press that may become a drag: { item, pointerId, x, y }. */
    let press = null;
    /** The running drag: { item, pointerId, from, to, grab, y, frame, last }. */
    let drag = null;
    let settleTimer = null;

    const count = el(doc, "span", { className: "queue-count" });
    const clearBtn = el(doc, "button", { type: "button", className: "queue-clear", text: "Clear" });
    const spacer = el(doc, "ul", { className: "queue-rows", "aria-labelledby": "scx-queue-title" });
    const list = el(doc, "div", { className: "queue-list" }, [spacer]);
    const message = el(doc, "div", { className: "queue-message" });
    const live = el(doc, "div", { className: "sr queue-live", "aria-live": "polite" });
    const panel = el(doc, "section", { className: "queue", id: "scx-queue", "aria-labelledby": "scx-queue-title" }, [
      el(doc, "header", { className: "queue-head" }, [
        el(doc, "h2", { id: "scx-queue-title", text: "Next up" }),
        count,
        clearBtn,
      ]),
      list,
      message,
      live,
    ]);
    const node = el(doc, "div", { className: "queue-zone", hidden: true }, [panel]);
    const menu = el(doc, "div", { className: "menu", role: "menu", hidden: true });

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
      item.number.textContent = String(row.index + 1);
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

    function render(next) {
      if (!open) {
        return;
      }
      // Earlier tracks loaded on top: the same rows now have higher numbers.
      const moved = state.ready && next.ready ? next.base - state.base : 0;
      const revealFrom = !state.ready && next.ready ? panel.offsetHeight : null;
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
        }
        updateItem(item, row);
      }
      count.textContent = next.ready ? `${next.total} track${next.total === 1 ? "" : "s"}` : "";
      clearBtn.disabled = !next.ready || next.total === 0;
      if (next.ready) {
        showMessage(
          next.total === 0 ? "Nothing queued" : "",
          "Tracks you add to Next up on SoundCloud show here."
        );
      }
      if (menuRow && !items.has(menuRow)) {
        closeMenu(false);
      }
      if (next.ready && Math.abs(list.scrollTop - next.scrollTop) >= 1) {
        list.scrollTop = next.scrollTop;
      }
      if (drag) {
        moveDrag(drag.y);
      } else {
        followActive(next);
      }
      if (revealFrom != null) {
        unroll(revealFrom);
      }
      syncTabStops();
      if (lost && !lost.li.isConnected) {
        // The focused row is gone: stay at the same place in the list, as soon
        // as SoundCloud has moved the next row there.
        player.focus({ preventScroll: true });
        pendingFocus = pendingFocus == null ? lostIndex : pendingFocus;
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

    /**
     * The first rows make the panel much taller at once: uncover it from its
     * previous height. Only the clip moves, so list geometry is final already.
     */
    function unroll(fromHeight) {
      const hidden = panel.offsetHeight - fromHeight;
      if (hidden < 1 || player.classList.contains("reduced")) {
        return;
      }
      panel.animate(
        [
          { clipPath: `inset(0 0 ${hidden}px 0 round var(--radius))` },
          { clipPath: "inset(0 0 0 0 round var(--radius))" },
        ],
        NS.GLIDE
      );
    }

    /**
     * Show the playing row once on opening and once per track change. The rest
     * of the time the list stays where the user or SoundCloud put it.
     */
    function followActive(next) {
      if (!next.ready) {
        return;
      }
      const { activeKey: key, activeIndex: index } = next;
      if (!key || key === activeKey) {
        return;
      }
      const top = index * ROW;
      const hidden = top < list.scrollTop || top + ROW > list.scrollTop + list.clientHeight;
      if (hidden && (activeKey == null || jumpToActive || !list.matches(":hover"))) {
        list.scrollTop = top;
        options.onScroll(list.scrollTop);
      }
      jumpToActive = false;
      activeKey = key;
    }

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
      const grab = y - item.li.getBoundingClientRect().top;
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
      if (list.hasPointerCapture(ended.pointerId)) {
        list.releasePointerCapture(ended.pointerId);
      }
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
      render(state);
      return true;
    }

    function dropDrag() {
      const { item, from, to } = stopDrag();
      const row = item.row;
      render(state);
      if (to !== from) {
        focusIndex = to;
        sendMove(row, to);
      }
    }

    function sendMove(row, to) {
      live.textContent = `${row.title} moved to position ${to + 1} of ${state.total}`;
      options.onMove(row, to);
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
        pendingFocus = target;
      }
    }

    spacer.addEventListener("focusin", (event) => {
      const item = [...items.values()].find((entry) => entry.li.contains(event.target));
      if (item && item.row.index !== focusIndex) {
        focusIndex = item.row.index;
        syncTabStops();
      }
    });
    spacer.addEventListener("keydown", (event) => {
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
        options.onScroll(list.scrollTop);
      },
      { passive: true }
    );
    clearBtn.addEventListener("click", () => options.onClear());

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
      menu.hidden = false;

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
      menu.hidden = true;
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

    function setOpen(next, animate) {
      if (open === next) {
        return;
      }
      if (drag) {
        stopDrag();
      }
      press = null;
      closeMenu(false);
      open = next;
      if (open) {
        if (motion.isLeaving()) {
          motion.end();
          void node.offsetWidth; // hidden for a moment, so the entrance replays
        }
        clear();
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
      state = { ready: false, total: 0, base: 0, rows: [] };
      items.clear();
      spacer.replaceChildren();
      count.textContent = "";
      clearBtn.disabled = true;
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
        view.clearTimeout(settleTimer);
        view.removeEventListener("resize", onResize);
      },
    };
  }

  NS.panelMotion = panelMotion;
  NS.createQueuePanel = createQueuePanel;
})(typeof globalThis !== "undefined" ? globalThis : self);
