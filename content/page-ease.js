/**
 * Eases a settings change on the page: the browser keeps a picture of the page
 * as it was, the change is painted at once underneath, and the picture gives
 * way to it (View Transitions; durations in styles.css). Blocks that change
 * place or size are given a name, which makes them glide.
 *
 * Top window only: a picture of the page includes its frames.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }

  /** html attribute while a change eases; its value is the kind: "fade" or "glide". */
  const EASING_ATTR = "data-scx-easing";
  const NAME_PROP = "view-transition-name";

  /** Blocks that move with Enlarged layout. The first one on screen of each is named. */
  const LAYOUT_BLOCKS = Object.freeze({
    "scx-header": "header.header",
    "scx-header-left": ".header__left",
    "scx-header-middle": ".header__middle",
    "scx-header-right": ".header__right",
    "scx-hero": ".fullHero, .profileHeader",
    "scx-art": ".fullHero__artwork",
    "scx-main": ".l-main, .l-about-main",
    "scx-side": ".l-sidebar-right",
    "scx-bar": ".playControls",
  });
  const QUEUE_BLOCKS = Object.freeze({
    "scx-queue": ".playControls__queue",
  });

  /** These lie over the page. Named blocks are drawn above the rest, so with one open nothing is named. */
  const COVERS = ".modal.showing, #onetrust-banner-sdk, .dropdownMenu";

  let running = null; // the ViewTransition on screen
  let waiting = 0; // changes asked for whose page is not painted yet
  let named = [];

  function calm() {
    return (
      typeof document.startViewTransition !== "function" ||
      document.visibilityState !== "visible" ||
      global.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function onScreen(node) {
    const box = node.getBoundingClientRect();
    return (
      box.width > 0 &&
      box.height > 0 &&
      box.bottom > 0 &&
      box.right > 0 &&
      box.top < global.innerHeight &&
      box.left < global.innerWidth &&
      node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  }

  function nameBlocks(blocks) {
    if ([...document.querySelectorAll(COVERS)].some(onScreen)) {
      return;
    }
    for (const [name, selector] of Object.entries(blocks)) {
      const node = [...document.querySelectorAll(selector)].find(onScreen);
      if (node && !node.style.getPropertyValue(NAME_PROP)) {
        node.style.setProperty(NAME_PROP, name);
        named.push(node);
      }
    }
  }

  function clearNames() {
    for (const node of named) {
      node.style.removeProperty(NAME_PROP);
    }
    named = [];
  }

  /**
   * @param {() => void} paint makes the change; always called, once
   * @param {{ layout?: boolean, queue?: boolean }} [moves] what changes place or size
   */
  function easePage(paint, moves) {
    if (calm()) {
      paint();
      return;
    }
    if (running) {
      running.skipTransition();
    }
    clearNames();
    if (moves && moves.layout) {
      nameBlocks(LAYOUT_BLOCKS);
    }
    if (moves && moves.queue) {
      nameBlocks(QUEUE_BLOCKS);
    }
    const root = document.documentElement;
    root.setAttribute(EASING_ATTR, named.length ? "glide" : "fade");
    let painted = false;
    const paintOnce = () => {
      if (!painted) {
        painted = true;
        waiting -= 1;
        paint();
      }
    };
    waiting += 1;
    let transition;
    try {
      transition = document.startViewTransition(paintOnce);
    } catch {
      root.removeAttribute(EASING_ATTR);
      clearNames();
      paintOnce();
      return;
    }
    running = transition;
    const end = () => {
      if (running === transition) {
        running = null;
        clearNames();
        root.removeAttribute(EASING_ATTR);
      }
    };
    transition.ready.catch(() => {}); // skipped: the page is simply there
    transition.finished.then(end, end);
  }

  /** The same, once the change now on screen has finished. */
  function easePageNext(paint) {
    if (running) {
      running.finished.then(() => easePageNext(paint));
    } else {
      easePage(paint);
    }
  }

  global.__scxPageEase = Object.freeze({
    easePage,
    easePageNext,
    /** Whether changes are instant now: reduced motion, a hidden tab or an old browser. */
    isCalm: calm,
    /** A change is asked for, and the page still shows the old state. */
    isWaiting: () => waiting > 0,
  });
})(typeof globalThis !== "undefined" ? globalThis : self);
