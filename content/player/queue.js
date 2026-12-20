/**
 * Standalone player — SoundCloud queue ("Next up") adapter.
 *
 * Companion of adapter.js: reads the native queue into plain data and forwards
 * one action to the matching native control. See SELECTORS.md ("Next up").
 *
 * Two live behaviours shape this module (verified 2026-12-18):
 * - SoundCloud renders and updates queue rows only while its own queue panel is
 *   open, so the panel is opened underneath the player and closed again after.
 * - The list is virtual. Only rows inside the native scroll window have a
 *   reliable position, so the player mirrors that window. That window is as
 *   tall as SoundCloud's own panel, also when CSS makes the panel taller
 *   (2026-12-20): rows further down keep stale positions for good.
 *
 * Scroll rule: the player's list moves SoundCloud's once per user scroll, and
 * follows every move SoundCloud makes itself. Never reapply an offset: near
 * either end SoundCloud loads more tracks and moves its list, so holding it in
 * place makes it load without end.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const SEL = Object.freeze({
    root: ".playControls__queue .queue",
    toggle: ".playbackSoundBadge__showQueue",
    panel: ".queue__scrollable",
    scroll: ".queue__scrollableInner",
    height: ".queue__itemsHeight",
    container: ".queue__itemsContainer",
    wrapper: ".queue__itemWrapper",
    fallback: ".queue__fallback",
    clear: ".queue__clear",
    item: ".queueItemView",
    title: ".queueItemView__title a",
    artist: ".queueItemView__username",
    artwork: ".queueItemView__artworkImage .image__full",
    duration: ".queueItemView__duration",
    play: ".queueItemView__playButton",
    like: ".queueItemView__like",
    remove: ".queueItemView__remove",
    more: ".queueItemView__more",
  });
  /** Player action → button inside the row's native "More" menu. */
  const MENU_SEL = Object.freeze({
    repost: ".sc-button-repost",
    share: ".sc-button-share",
    "add-next": ".addToNextUp",
    "add-playlist": ".sc-button-addtoset",
    station: ".sc-button-startstation",
  });

  /** On the page while the player reads the queue: styles.css then leaves the native panel's height alone. */
  const READING_CLASS = "scx-player-queue";
  const ROW_HEIGHT = 56;
  /** Native "Autoplay station" block after the last row. */
  const FALLBACK_HEIGHT = 80;
  const MENU_WAIT_MS = 1500;
  const REOPEN_MS = 1000;
  /** SoundCloud redraws its list about 300 ms after a change. */
  const MOVE_WAIT_MS = 2500;
  /** Within this distance of its edges the native list scrolls during a drag. */
  const DRAG_EDGE = 140;
  /** The native drop index covers a 56px band; stay inside half of it. */
  const DRAG_SLACK = 26;

  /** "translate(0px, 112px)" or "translateY(112px)" → 112, else null. */
  function rowOffset(transform) {
    const match = String(transform || "").match(/translate(?:Y\(|(?:3d)?\([^,]+,)\s*(-?[\d.]+)px/);
    return match ? Number(match[1]) : null;
  }

  /** Where the row at `index` ends up when the row at `from` moves to `to`. */
  function movedIndex(index, { from, to }) {
    if (index === from) {
      return to;
    }
    if (index > from && index <= to) {
      return index - 1;
    }
    return index >= to && index < from ? index + 1 : index;
  }

  /** Number of rows in a list of the given pixel height, with or without the fallback block. */
  function rowCount(height, fallbackHeight) {
    if (!Number.isFinite(height) || height <= 0) {
      return 0;
    }
    const rest = height % ROW_HEIGHT === 0 ? height : height - (fallbackHeight || FALLBACK_HEIGHT);
    return Math.max(0, Math.round(rest / ROW_HEIGHT));
  }

  /**
   * @param {{ document: Document, onChange: (state: object) => void }} options
   */
  function createQueue(options) {
    const doc = options.document;
    const view = doc.defaultView;
    const util = NS.util;
    /** @type {WeakMap<Element, string>} */
    const ids = new WeakMap();
    /** Rows removed from here: SoundCloud animates them out for a moment. */
    const removed = new WeakSet();
    /** @type {Map<string, { node: Element, url: string|null }>} */
    let rowNodes = new Map();
    const timers = new Set();
    let nextId = 1;
    let root = null;
    let scroller = null;
    let observer = null;
    let frame = null;
    let last = "";
    /** Scroll offset of the player's list; null until the native one is known. */
    let wanted = null;
    /** Native offset last seen or set here, to notice SoundCloud moving it. */
    let seen = 0;
    /** Pixels of earlier tracks SoundCloud has loaded above its first row. */
    let base = 0;
    /** Rows of earlier tracks loaded since opening (base also drops on removals). */
    let origin = 0;
    /** Rows taken out from here that SoundCloud has not redrawn yet. */
    let takenOut = 0;
    /** Moves sent to SoundCloud that its list does not show yet, oldest first. */
    let moves = [];
    /**
     * Rows sent to a place outside the drawn window. SoundCloud leaves such a
     * row's node where it was, on top of the track that took its place, until
     * it is scrolled to: node → { transform, to }.
     */
    const strays = new Map();
    /** The playing row's place after a move, while its undrawn node still shows the old one. */
    let activeHint = null;
    /** The scroll area's own height while it is held at the panel's: { node, own, held }. */
    let fitted = null;
    /** The native list is scrolled away to fetch a row; do not read it. */
    let fetching = false;
    let active = false;
    let openedHere = false;
    let lastToggle = -Infinity;

    const isOpen = () => Boolean(root && root.isConnected && root.classList.contains("m-visible"));

    function wait(ms) {
      return new Promise((resolve) => {
        const id = view.setTimeout(() => {
          timers.delete(id);
          resolve();
        }, ms);
        timers.add(id);
      });
    }

    function idFor(node) {
      if (!ids.has(node)) {
        ids.set(node, `q${nextId}`);
        nextId += 1;
      }
      return ids.get(node);
    }

    /** SoundCloud recreates row elements, so the playing track is known by its link. */
    function trackKey(node) {
      const link = node.querySelector(SEL.title);
      return link ? link.getAttribute("href") || link.textContent : null;
    }

    function readRow(node, index) {
      const title = node.querySelector(SEL.title);
      const artist = node.querySelector(SEL.artist);
      const art = node.querySelector(SEL.artwork);
      const duration = node.querySelector(SEL.duration);
      const like = node.querySelector(SEL.like);
      return {
        id: idFor(node),
        key: trackKey(node),
        index,
        title: title ? title.textContent.trim() : "",
        artist: artist ? artist.textContent.trim() : "",
        url: util.normalizeSoundCloudUrl(title && title.getAttribute("href")),
        artworkUrl: art ? util.artworkUrlFromStyle(art.style.backgroundImage) : null,
        duration: duration ? duration.textContent.trim() : "",
        active: node.classList.contains("m-active"),
        played: node.classList.contains("m-dimmed"),
        liked: Boolean(like && like.classList.contains("sc-button-selected")),
        canLike: Boolean(like),
        canRemove: Boolean(node.querySelector(SEL.remove)),
        canMore: Boolean(node.querySelector(SEL.more)),
      };
    }

    /**
     * SoundCloud sizes its scroll area once and keeps that size. Measured while
     * the panel was enlarged, it is taller than the panel is now: the list then
     * can't scroll to its end, and SoundCloud never places the last rows (it
     * places about ten from the scroll offset). Hold it at the panel's height.
     */
    function fitScroller() {
      const panel = root.querySelector(SEL.panel);
      const own = parseFloat(scroller.style.height);
      const height = panel ? panel.clientHeight : 0;
      if (!own || !height || Math.abs(own - height) < 1) {
        return;
      }
      fitted = { node: scroller, own: scroller.style.height, held: `${height}px` };
      scroller.style.height = fitted.held;
    }

    /**
     * Leaving: the page's own styling is back (see close), so the panel may be
     * taller again, or was measured short while the player read it. Give the
     * scroll area the panel's height as it is now; with the panel shut, what
     * was found.
     */
    function releaseScroller() {
      const panel = root && root.isConnected && isOpen() ? root.querySelector(SEL.panel) : null;
      const height = panel ? panel.clientHeight : 0;
      const own = scroller && scroller.isConnected ? parseFloat(scroller.style.height) : 0;
      if (own && height) {
        if (Math.abs(own - height) >= 1) {
          scroller.style.height = `${height}px`;
        }
      } else if (fitted && fitted.node.isConnected && fitted.node.style.height === fitted.held) {
        fitted.node.style.height = fitted.own;
      }
      fitted = null;
    }

    function read() {
      const state = { ready: false, total: 0, scrollTop: 0, base: 0, activeKey: null, activeIndex: null, rows: [] };
      const heightNode = root && root.querySelector(SEL.height);
      if (!isOpen() || !scroller || !heightNode || !scroller.clientHeight) {
        return state;
      }
      fitScroller();
      const height = parseFloat(heightNode.style.height);
      if (!Number.isFinite(height)) {
        return state;
      }
      follow();
      // One row of slack: the player's list may be clamped a little earlier.
      const from = scroller.scrollTop - ROW_HEIGHT;
      const to = scroller.scrollTop + scroller.clientHeight + ROW_HEIGHT;
      const byIndex = new Map();
      let total = null;
      let fallbackHeight = 0;
      let activeNode = null;
      for (const wrapper of heightNode.querySelectorAll(SEL.wrapper)) {
        const offset = rowOffset(wrapper.style.transform);
        const y = offset == null ? null : base + offset;
        const isFallback = wrapper.matches(SEL.fallback);
        if (isFallback) {
          fallbackHeight = wrapper.offsetHeight;
        }
        const node = isFallback ? null : wrapper.querySelector(SEL.item);
        if (node && node.classList.contains("m-active") && y != null && wrapper.style.opacity !== "0" && !removed.has(node)) {
          // Outside the window this is only a hint: scrolling there corrects it.
          state.activeKey = trackKey(node);
          if (activeHint && (activeHint.node !== node || activeHint.transform !== wrapper.style.transform)) {
            activeHint = null; // SoundCloud has drawn the row again
          }
          state.activeIndex = activeHint ? activeHint.index : Math.round(y / ROW_HEIGHT);
          activeNode = node;
        }
        // Leaving rows fade out in place; rows outside the window keep stale positions.
        if (y == null || wrapper.style.opacity === "0" || y + ROW_HEIGHT <= from || y >= to) {
          continue;
        }
        const index = Math.round(y / ROW_HEIGHT);
        if (isFallback) {
          total = index;
          continue;
        }
        if (!node || removed.has(node)) {
          continue;
        }
        let stray = strays.get(node);
        if (stray && (wrapper.style.transform !== stray.transform || index === stray.to)) {
          strays.delete(node); // drawn again, or back where it belongs
          stray = null;
        }
        if (stray) {
          // Still waited for: it stands in for itself until the track that took
          // its place is drawn. Afterwards it is only a leftover.
          if (!byIndex.has(index) && moves.some((move) => move.key === trackKey(node))) {
            byIndex.set(index, node);
          }
          continue;
        }
        byIndex.set(index, node);
      }
      for (const node of strays.keys()) {
        if (!node.isConnected) {
          strays.delete(node);
        }
      }
      const settled = settleMoves(byIndex);
      if (settled.length && activeNode && state.activeIndex != null && ![...byIndex.values()].includes(activeNode)) {
        const wrapper = activeNode.closest(SEL.wrapper);
        activeHint = { node: activeNode, transform: wrapper.style.transform, index: settled.reduce(movedIndex, state.activeIndex) };
        state.activeIndex = activeHint.index;
      }
      if (state.activeIndex != null) {
        state.activeIndex = moves.reduce(movedIndex, state.activeIndex);
      }
      state.ready = true;
      state.total = total == null ? rowCount(height, fallbackHeight) : total;
      state.scrollTop = wanted;
      state.base = origin;
      rowNodes = new Map();
      for (const [place, node] of [...byIndex].sort((a, b) => a[0] - b[0])) {
        const index = moves.reduce(movedIndex, place);
        if (index >= state.total) {
          continue;
        }
        const row = readRow(node, index);
        if (moves.some((move) => move.key === row.key)) {
          row.moving = true; // its played / upcoming look is still the old place's
        }
        rowNodes.set(row.id, { node, url: row.url });
        state.rows.push(row);
        if (row.active) {
          state.activeKey = trackKey(node);
          state.activeIndex = index;
        }
      }
      return state;
    }

    function emit() {
      const state = read();
      const key = JSON.stringify([
        state.ready,
        state.total,
        state.activeKey,
        state.activeIndex,
        state.scrollTop,
        state.rows,
      ]);
      if (key !== last) {
        last = key;
        options.onChange(state);
      }
    }

    /**
     * Take over whatever SoundCloud did to its list: earlier tracks loaded on
     * top shift everything down, and it scrolls by itself (to the playing row
     * on opening, to keep its place after loading). It also scrolls up one row
     * per row taken out, which would nudge the list on every move: undone once.
     */
    function follow() {
      const nudged = absorbShift();
      const now = scroller.scrollTop;
      if (wanted == null || Math.abs(now - seen) >= 1) {
        wanted = now;
      } else if (nudged) {
        scroller.scrollTop = wanted;
      }
      seen = scroller.scrollTop;
    }

    /** @returns {boolean} whether part of the shift was for rows taken out here */
    function absorbShift() {
      const container = root.querySelector(SEL.container);
      const shifted = (container && rowOffset(container.style.transform)) || 0;
      const change = shifted - base;
      if (!change) {
        return false;
      }
      const own = wanted == null ? 0 : Math.min(takenOut * ROW_HEIGHT, base);
      const loaded = change + own;
      takenOut = 0;
      base = shifted;
      if (wanted != null) {
        wanted += loaded;
        seen += change;
        const rows = Math.round(loaded / ROW_HEIGHT);
        origin += rows;
        for (const move of moves) {
          move.from += rows;
          move.to += rows;
        }
        for (const stray of strays.values()) {
          stray.to += rows;
        }
        if (activeHint) {
          activeHint.index += rows;
        }
      }
      return own > 0;
    }

    /** The track that takes a moved row's place: the one next to it, towards its target. */
    function keyBeside(node, { from, to }) {
      const wrapper = node.closest(SEL.wrapper);
      const y = wrapper && rowOffset(wrapper.style.transform);
      if (y == null || to === from) {
        return null;
      }
      const beside = y + (to < from ? -ROW_HEIGHT : ROW_HEIGHT);
      for (const other of root.querySelectorAll(SEL.wrapper)) {
        const item = other.matches(SEL.fallback) ? null : other.querySelector(SEL.item);
        if (item && item !== node && other.style.opacity !== "0" && rowOffset(other.style.transform) === beside) {
          return trackKey(item);
        }
      }
      return null;
    }

    function noteTakenOut() {
      takenOut += base > 0 ? 1 : 0;
    }

    /**
     * Forget moves the native list shows by now. A row sent outside the drawn
     * window (a played track set to play next, far above the playing one) can't
     * be seen arriving, so there the move shows by its neighbour having taken
     * its old place.
     */
    function settleMoves(byIndex) {
      const shows = (move) => {
        const node = byIndex.get(move.to);
        if (node) {
          return trackKey(node) === move.key;
        }
        // Its neighbour, where that is known: any other change of the queue
        // also puts another track there.
        const left = byIndex.get(move.from);
        return Boolean(left) && (move.beside ? trackKey(left) === move.beside : trackKey(left) !== move.key);
      };
      let done = 0;
      if (moves.length && shows(moves[moves.length - 1])) {
        done = moves.length;
      } else {
        while (done < moves.length && shows(moves[done])) {
          done += 1;
        }
      }
      const settled = moves.splice(0, done);
      for (const move of settled) {
        move.finish("dispatched");
      }
      return settled;
    }

    function schedule() {
      if (frame == null && active) {
        frame = view.requestAnimationFrame(() => {
          frame = null;
          if (active) {
            check();
            if (!fetching) {
              emit();
            }
          }
        });
      }
    }

    function unbind() {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (scroller) {
        scroller.removeEventListener("scroll", schedule);
      }
      root = null;
      scroller = null;
    }

    function bind() {
      unbind();
      root = doc.querySelector(SEL.root);
      if (!root) {
        return;
      }
      scroller = root.querySelector(SEL.scroll);
      if (scroller) {
        scroller.addEventListener("scroll", schedule, { passive: true });
      }
      observer = new view.MutationObserver(schedule);
      observer.observe(root, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["class", "style", "href"],
      });
    }

    function clickToggle() {
      const toggle = doc.querySelector(SEL.toggle);
      if (!toggle) {
        return false;
      }
      toggle.click();
      return true;
    }

    /** Re-find a replaced queue and reopen it if SoundCloud closed it. */
    function check() {
      if (!active) {
        return;
      }
      if (!root || !root.isConnected || !scroller || !scroller.isConnected) {
        bind();
      }
      const now = view.performance.now();
      if (root && !isOpen() && now - lastToggle > REOPEN_MS) {
        lastToggle = now;
        openedHere = clickToggle() || openedHere;
      }
    }

    function open() {
      if (active) {
        return;
      }
      active = true;
      doc.documentElement.classList.add(READING_CLASS);
      last = "";
      wanted = null;
      base = 0;
      origin = 0;
      takenOut = 0;
      moves = [];
      strays.clear();
      activeHint = null;
      fetching = false;
      lastToggle = -Infinity;
      openedHere = false;
      check();
      emit();
      schedule();
    }

    /** @param {boolean} [keepOpen] leave the native panel up (it hosts a native popup) */
    function close(keepOpen) {
      if (!active) {
        return;
      }
      active = false;
      if (frame != null) {
        view.cancelAnimationFrame(frame);
        frame = null;
      }
      const restore = openedHere && isOpen() && !keepOpen;
      doc.documentElement.classList.remove(READING_CLASS);
      releaseScroller();
      unbind();
      rowNodes = new Map();
      for (const id of timers) {
        view.clearTimeout(id);
      }
      timers.clear();
      if (restore) {
        clickToggle();
      }
    }

    /** The live popup a native button owns, if it is on the page. */
    function ownedBy(button) {
      const id = button && button.getAttribute("aria-owns");
      return id ? doc.getElementById(id) : null;
    }

    async function clickInMenu(node, selector) {
      const more = node.querySelector(SEL.more);
      if (!more) {
        return "unavailable";
      }
      if (!ownedBy(more)) {
        more.click();
      }
      const started = view.performance.now();
      while (active && !ownedBy(more) && view.performance.now() - started < MENU_WAIT_MS) {
        await wait(25);
      }
      if (!active) {
        return "cancelled";
      }
      const menu = ownedBy(more);
      const button = menu && menu.querySelector(selector);
      if (!button || button.disabled) {
        if (menu) {
          more.click();
        }
        return "unavailable";
      }
      button.click();
      // Reposting opens a second native popup (caption, undo) that needs the user.
      if (ownedBy(button)) {
        return "popup";
      }
      if (ownedBy(more)) {
        more.click();
      }
      return "dispatched";
    }

    /**
     * Forward one action on a row to SoundCloud.
     * @returns {Promise<"dispatched"|"unavailable"|"failed"|"popup"|"cancelled">}
     */
    async function dispatch(action, id) {
      const entry = rowNodes.get(id);
      if (!active || !entry || !entry.node.isConnected) {
        return "unavailable";
      }
      const { node, url } = entry;
      const link = node.querySelector(SEL.title);
      if (util.normalizeSoundCloudUrl(link && link.getAttribute("href")) !== url) {
        return "unavailable"; // the row now shows another track
      }
      try {
        if (MENU_SEL[action]) {
          return await clickInMenu(node, MENU_SEL[action]);
        }
        const direct = action === "play" || action === "like" || action === "remove" ? SEL[action] : null;
        const control = direct && node.querySelector(direct);
        if (!control) {
          return "unavailable";
        }
        control.click();
        if (action === "remove") {
          removed.add(node);
          noteTakenOut();
          schedule();
        }
        return "dispatched";
      } catch {
        return "failed";
      }
    }

    /** The row's native node, also when it is outside the visible window. */
    function findNode(row) {
      const entry = rowNodes.get(row.id);
      if (entry && entry.node.isConnected) {
        return entry.node;
      }
      return [...root.querySelectorAll(SEL.item)].find((node) => ids.get(node) === row.id) || null;
    }

    /** SoundCloud drops rows far from its scroll window: scroll back to one. */
    async function fetchNode(move) {
      const started = view.performance.now();
      scroller.scrollTop = move.from * ROW_HEIGHT - scroller.clientHeight / 2;
      while (active && view.performance.now() - started < MOVE_WAIT_MS) {
        await wait(25);
        if (!active) {
          return null;
        }
        absorbShift();
        const top = move.from * ROW_HEIGHT;
        const found = [...root.querySelectorAll(SEL.wrapper)].find((wrapper) => {
          const offset = rowOffset(wrapper.style.transform);
          const node = wrapper.querySelector(SEL.item);
          return node && offset != null && Math.abs(base + offset - top) < 1 && trackKey(node) === move.key;
        });
        if (found) {
          return found.querySelector(SEL.item);
        }
      }
      return null;
    }

    /**
     * Replay a drag on SoundCloud's own list, start to end in one go. Starting
     * takes the row out of the queue and ending puts it back at the index under
     * the pointer, so the end event must always follow the start.
     */
    function dragNative(node, to) {
      const panel = root.querySelector(SEL.panel);
      if (!panel || !node.draggable) {
        return false;
      }
      const dataTransfer = new view.DataTransfer();
      const fire = (target, type, clientY) =>
        target.dispatchEvent(
          new view.DragEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            // Without a view, pageY leaves out the page's scroll and SoundCloud
            // reads a point far above its list.
            view,
            dataTransfer,
            clientY: clientY || 0,
          })
        );
      const before = scroller.scrollTop;
      noteTakenOut();
      fire(node, "dragstart");
      try {
        const box = panel.getBoundingClientRect();
        scroller.scrollTop = to * ROW_HEIGHT - box.height / 2;
        let y = to * ROW_HEIGHT - scroller.scrollTop;
        // Away from the edges, where the native list would start scrolling.
        y += Math.max(0, Math.min(DRAG_SLACK, DRAG_EDGE - y));
        y -= Math.max(0, Math.min(DRAG_SLACK, y - (box.height - DRAG_EDGE)));
        fire(panel, "dragover", box.top + y);
        fire(panel, "drop", box.top + y);
      } finally {
        fire(node, "dragend");
        scroller.scrollTop = before;
      }
      return true;
    }

    /**
     * Move a row to another place in the queue. The new order is reported at
     * once and taken back if SoundCloud's list does not follow.
     * @param {{ id: string, key: string, index: number }} row as reported by onChange
     * @returns {Promise<"dispatched"|"unavailable"|"failed"|"cancelled">}
     */
    async function move(row, to) {
      if (!active || !scroller || fetching || wanted == null) {
        return "unavailable";
      }
      let node = findNode(row);
      if (!node && moves.length) {
        return "unavailable";
      }
      let finish;
      const finished = new Promise((resolve) => (finish = resolve));
      const entry = { key: row.key, from: row.index, to, finish, beside: null };
      const giveUp = (result) => {
        if (node) {
          strays.delete(node); // not moved after all: it is where it shows
        }
        moves = [];
        emit();
        return result;
      };
      try {
        if (!node) {
          fetching = true;
          moves.push(entry);
          node = await fetchNode(entry);
          if (!active) {
            return "cancelled";
          }
        }
        const wrapper = node && node.closest(SEL.wrapper);
        const sent = Boolean(node) && trackKey(node) === row.key && dragNative(node, entry.to);
        if (sent && !moves.length) {
          entry.beside = keyBeside(node, entry);
        }
        if (sent && wrapper && entry.to !== entry.from) {
          strays.set(node, { transform: wrapper.style.transform, to: entry.to });
        }
        if (fetching) {
          fetching = false;
          scroller.scrollTop = wanted;
          seen = scroller.scrollTop;
          schedule();
        }
        if (!sent) {
          return giveUp("unavailable");
        }
      } catch {
        fetching = false;
        return giveUp("failed");
      }
      if (!moves.includes(entry)) {
        moves.push(entry);
      }
      emit();
      const result = await Promise.race([finished, wait(MOVE_WAIT_MS).then(() => null)]);
      if (result || !active) {
        return result || "cancelled";
      }
      return moves.includes(entry) ? giveUp("failed") : "dispatched";
    }

    function clear() {
      const button = active && root && root.querySelector(SEL.clear);
      if (!button) {
        return "unavailable";
      }
      button.click();
      return "dispatched";
    }

    return {
      open,
      close,
      /** Cheap periodic upkeep: reopen or rebind a queue SoundCloud replaced. */
      check() {
        check();
        schedule();
      },
      dispatch,
      move,
      clear,
      /** The player's list moved: the native list renders around this offset. */
      scrollTo(top) {
        if (active && scroller && wanted != null && Math.abs(top - wanted) >= 1) {
          wanted = top;
          if (fetching) {
            return;
          }
          scroller.scrollTop = top;
          seen = scroller.scrollTop; // clamped near the end; still covers the player's window
          schedule();
        }
      },
      isActive: () => active,
    };
  }

  NS.createQueue = createQueue;
  NS.queueUtil = Object.freeze({ rowOffset, rowCount, movedIndex, ROW_HEIGHT });
})(typeof globalThis !== "undefined" ? globalThis : self);
