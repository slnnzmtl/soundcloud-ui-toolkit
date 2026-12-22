// Page script for the promo recorder. Nothing on the page moves by itself:
// timers, animation frames, dates and CSS animations all advance only in
// __tick(ms), so every frame can take as long as it needs to be captured.
(() => {
  if (window.__tick) {
    return;
  }
  const START = Date.UTC(2026, 11, 22, 22, 46, 40); // the clock reads 22:46
  let now = 0;
  let nextId = 1;
  let frames = [];
  const timers = new Map();

  const RealDate = Date;
  window.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [START + now]));
    }
    static now() {
      return START + now;
    }
  };
  performance.now = () => now;

  window.requestAnimationFrame = (callback) => {
    frames.push([nextId, callback]);
    return nextId++;
  };
  window.cancelAnimationFrame = (id) => {
    frames = frames.filter((frame) => frame[0] !== id);
  };
  window.setTimeout = (callback, ms = 0, ...args) => {
    timers.set(nextId, { at: now + Math.max(0, +ms || 0), callback, args });
    return nextId++;
  };
  window.setInterval = (callback, ms = 0, ...args) => {
    const every = Math.max(4, +ms || 0);
    timers.set(nextId, { at: now + every, callback, args, every });
    return nextId++;
  };
  window.clearTimeout = window.clearInterval = (id) => {
    timers.delete(id);
  };

  // Smooth scrolling runs on the compositor's clock: redo it on this one.
  const SCROLL_MS = 520;
  const scrollTo = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function (options, ...rest) {
    if (!options || options.behavior !== "smooth") {
      this.__scrollStart = null;
      return scrollTo.call(this, options, ...rest);
    }
    const from = this.scrollTop;
    const start = now;
    this.__scrollStart = start;
    const step = () => {
      if (this.__scrollStart !== start) {
        return;
      }
      const u = Math.min(1, (now - start) / SCROLL_MS);
      const top = from + (options.top - from) * (1 - (1 - u) ** 3);
      scrollTo.call(this, { top, behavior: "instant" });
      if (u < 1) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  };

  // CSS animations and transitions: pause each new one, then move it by hand.
  const taken = new WeakSet();
  function advanceAnimations(ms) {
    const host = document.getElementById("scx-player-host");
    const roots = host && host.shadowRoot ? [document, host.shadowRoot] : [document];
    for (const animation of roots.flatMap((root) => root.getAnimations())) {
      if (!taken.has(animation)) {
        if (animation.playState !== "paused") {
          taken.add(animation);
          const time = +animation.currentTime || 0;
          animation.pause();
          animation.currentTime = Math.min(time, 20);
        }
        continue;
      }
      if (animation.playState !== "paused") {
        continue;
      }
      const end = animation.effect.getComputedTiming().endTime;
      const time = (+animation.currentTime || 0) + ms * (animation.playbackRate || 1);
      if (time >= end) {
        animation.finish();
      } else {
        animation.currentTime = time;
      }
    }
  }

  function call(callback, ...args) {
    try {
      if (typeof callback === "function") {
        callback(...args);
      }
    } catch (error) {
      console.error(error);
    }
  }

  const MAX_TIMERS = 3000; // per tick, so that a timer loop cannot hang it
  window.__tick = async (ms) => {
    const target = now + ms;
    for (let n = 0; n < MAX_TIMERS; n += 1) {
      let next = null;
      for (const [id, timer] of timers) {
        if (timer.at <= target && (!next || timer.at < next.timer.at)) {
          next = { id, timer };
        }
      }
      if (!next) {
        break;
      }
      const { id, timer } = next;
      now = Math.max(now, timer.at);
      if (timer.every) {
        timer.at = now + timer.every;
      } else {
        timers.delete(id);
      }
      call(timer.callback, ...timer.args);
      await null;
    }
    now = target;
    advanceAnimations(ms);
    const due = frames;
    frames = [];
    for (const [, callback] of due) {
      call(callback, now);
    }
    await null;
    advanceAnimations(0);
  };

  // Headless fullscreen would shrink the page to an 800×600 screen. The
  // viewport is already the full frame, so only the state has to change.
  let fullscreen = null;
  const setFullscreen = (element) => {
    fullscreen = element;
    document.dispatchEvent(new Event("fullscreenchange"));
    return Promise.resolve();
  };
  Object.defineProperties(Document.prototype, {
    fullscreenElement: { get: () => fullscreen, configurable: true },
    fullscreenEnabled: { get: () => true, configurable: true },
  });
  Element.prototype.requestFullscreen = function () {
    return setFullscreen(this);
  };
  Document.prototype.exitFullscreen = () => setFullscreen(null);
})();
