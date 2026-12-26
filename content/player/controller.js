/**
 * Standalone player — controller.
 *
 * Lifecycle (launcher, open/close, teardown), browser fullscreen, keyboard
 * routing, settings sync with coalesced partial writes, artwork decode and
 * sampling with generation tokens, and the device-local still image.
 * Entry point: __scxPlayer.sync(settings), called by content.js applySettings
 * in the top document only.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  // The mini player's window is a blank page of its own to the browser, which
  // runs these scripts in it too. It is drawn from the SoundCloud tab.
  if (global.location && global.location.protocol === "about:") {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  // A previous extension context (reload/update) may have left live nodes and
  // listeners behind: tear that instance down before taking over.
  if (NS.controller && typeof NS.controller.destroy === "function") {
    try {
      NS.controller.destroy();
    } catch {
      /* stale context */
    }
  }

  const LAUNCHER_ATTR = "data-scx-player-launcher";
  /** SoundCloud's own look for a small icon button in its bar. */
  const BAR_BUTTON_CLASS = "sc-button sc-button-secondary sc-button-small sc-button-icon";
  const MINI_ATTR = "data-scx-mini-launcher";
  const BAR_VOLUME_ATTR = "data-scx-bar-volume";
  const BAR_VOLUME_KEY_STEP = 0.05;
  const WRITE_COALESCE_MS = 400;
  const MISSING_TRACK_CLOSE_MS = 4000;
  const STALE_ART_MS = 700;
  const SLEEP_NOTICE_MS = 10000;
  const SEEK_CONFIRM_MS = 2500;
  const QUEUE_READY_MS = 3000;
  /** Longer than queue-view.js holds a removal back for Undo. */
  const QUEUE_UNDO_MARGIN_S = 9;
  const PROMPT_CHECK_DELAYS_MS = [150, 700, 1600];
  /** How far the audio's position may sit from the bar's and still be believed. */
  const AUDIO_CLOCK_SLACK_SEC = 1.5;
  const SAMPLE_SIZE = 24;
  const COLOR_CACHE_LIMIT = 24;
  const IMAGE_MAX_DECODED_PIXELS = 2048 * 2048 * 1.1;

  function settingsApi() {
    return global.ScxSettings;
  }

  function pickVisual(settings) {
    const S = settingsApi();
    const out = {};
    for (const key of S.PLAYER_VISUAL_KEYS) {
      out[key] = settings[key];
    }
    return S.sanitizePlayerSettings(out);
  }

  function pickClock(settings) {
    const S = settingsApi();
    const out = {};
    for (const key of S.PLAYER_CLOCK_KEYS) {
      out[key] = settings[key];
    }
    return S.sanitizeClockSettings(out);
  }

  function sameVisual(a, b) {
    const S = settingsApi();
    return S.PLAYER_VISUAL_KEYS.every((key) => a[key] === b[key]);
  }

  function hasChromeStorage() {
    return Boolean(
      typeof chrome !== "undefined" && chrome.storage && chrome.storage.local && chrome.runtime && chrome.runtime.id
    );
  }

  function base64ToBytes(text) {
    const binary = global.atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function createController() {
    const doc = global.document;
    const view = doc.defaultView;
    let latest = null;
    let adapter = null;
    let adapterOffs = [];
    let launcher = null;
    /** The bar's button for the mini player. */
    let miniButton = null;
    /** Inline volume slider in the native bar; replaces the hover popup. */
    let barVolume = null;
    let barVolumeDragging = false;
    let barVolumeShown = null;
    let session = null;
    /** Removes a closed player that is still fading out. */
    let finishClosing = null;
    let destroyed = false;

    // -------------------------------------------------------------------------
    // Launcher

    function buildLauncher() {
      const button = doc.createElement("button");
      button.type = "button";
      button.className =
        `scx-player-launcher ${BAR_BUTTON_CLASS}`;
      button.setAttribute(LAUNCHER_ATTR, "");
      button.setAttribute("aria-label", "Open standalone player");
      button.setAttribute("title", "Open standalone player");
      button.appendChild(NS.icon(doc, "launcher"));
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openPlayer();
        // Opened by hand: straight into fullscreen, with no browser bars. The
        // click allows it; without one (a scripted click) the player fills the tab.
        const activation = view.navigator.userActivation;
        if (session && (!activation || activation.isActive)) {
          session.enterFullscreen();
        }
      });
      return button;
    }

    function syncLauncherState(snap) {
      if (!launcher) {
        return;
      }
      const available = Boolean(snap && snap.hasTrack);
      launcher.disabled = !available;
      launcher.setAttribute("aria-disabled", String(!available));
    }

    function placeLauncher() {
      // The button is its own setting: idle opening keeps the player without it.
      if (!latest || !latest.playerEnabled) {
        if (launcher) {
          removeLauncher();
        }
        return;
      }
      if (!adapter) {
        return;
      }
      const slot = adapter.launcherSlot();
      if (!slot) {
        return;
      }
      if (!launcher) {
        launcher = buildLauncher();
      }
      const inPlace =
        launcher.isConnected &&
        launcher.parentNode === slot.parent &&
        (!slot.after || launcher.previousElementSibling === slot.after || slot.after.compareDocumentPosition(launcher) & 4);
      if (!inPlace) {
        for (const stray of doc.querySelectorAll(`[${LAUNCHER_ATTR}]`)) {
          if (stray !== launcher) {
            stray.remove();
          }
        }
        if (slot.after && slot.after.parentNode === slot.parent) {
          slot.after.after(launcher);
        } else {
          slot.parent.appendChild(launcher);
        }
      }
      syncLauncherState(adapter.readSnapshot());
    }

    function removeLauncher() {
      if (launcher) {
        launcher.remove();
      }
      for (const stray of doc.querySelectorAll(`[${LAUNCHER_ATTR}]`)) {
        stray.remove();
      }
      launcher = null;
    }

    // -------------------------------------------------------------------------
    // Mini player: the always-on-top window (mini.js) and its button in the bar

    const mini = NS.createMini({
      document: doc,
      read: () => adapter.readSnapshot(),
      dispatch: (action, value) => (adapter ? adapter.dispatch(action, value) : "unavailable"),
      position: (snap) => playPosition(snap),
      promptVisible: () => Boolean(adapter && adapter.blockingPromptVisible()),
      onChange: syncMiniButtons,
    });

    const wantsMini = () => Boolean(!destroyed && latest && latest.enabled && latest.miniPlayer && mini.supported());

    /** A click on either button. Opening it takes the place of the open player. */
    function toggleMini() {
      if (mini.isOpen()) {
        mini.close();
        return;
      }
      if (mini.isOpening()) {
        return;
      }
      const from = session;
      mini.open().then((opened) => {
        if (opened) {
          if (from && from === session) {
            from.close("mini");
          }
        } else if (from && from === session && wantsMini()) {
          from.notice("The browser didn't open the mini player.");
        }
      });
    }

    function syncMiniButtons() {
      const open = mini.isOpen();
      const label = open ? "Close mini player" : "Open mini player";
      if (miniButton) {
        const available = open || Boolean(adapter && adapter.readSnapshot().hasTrack);
        miniButton.disabled = !available;
        miniButton.setAttribute("aria-disabled", String(!available));
        // The bar's observer watches titles: write only changes.
        if (miniButton.title !== label) {
          miniButton.setAttribute("aria-pressed", String(open));
          miniButton.setAttribute("aria-label", label);
          miniButton.title = label;
        }
      }
      if (session) {
        session.renderMini({ shown: wantsMini(), open, label });
      }
    }

    function removeMiniButton() {
      miniButton = null;
      for (const stray of doc.querySelectorAll(`[${MINI_ATTR}]`)) {
        stray.remove();
      }
    }

    function placeMiniButton() {
      if (!wantsMini()) {
        removeMiniButton();
        return;
      }
      const slot = adapter && adapter.launcherSlot();
      if (!slot) {
        return;
      }
      if (!miniButton) {
        removeMiniButton();
        miniButton = doc.createElement("button");
        miniButton.type = "button";
        miniButton.className = `scx-mini-launcher ${BAR_BUTTON_CLASS}`;
        miniButton.setAttribute(MINI_ATTR, "");
        miniButton.appendChild(NS.icon(doc, "mini"));
        miniButton.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          toggleMini();
        });
      }
      // Before the player's own button, which only has to follow the badge.
      if (miniButton.parentNode !== slot.parent || (slot.after && miniButton.previousElementSibling !== slot.after)) {
        if (slot.after && slot.after.parentNode === slot.parent) {
          slot.after.after(miniButton);
        } else {
          slot.parent.appendChild(miniButton);
        }
      }
      syncMiniButtons();
    }

    // -------------------------------------------------------------------------
    // Bar volume: a horizontal slider beside the speaker icon. It writes
    // through the adapter (the native slider stays the source of truth).

    function showBarVolume(level) {
      if (!barVolume) {
        return;
      }
      const percent = Math.round(Math.min(1, Math.max(0, level)) * 100);
      // The bar observer watches style and aria-valuenow: write only changes.
      if (percent === barVolumeShown) {
        return;
      }
      barVolumeShown = percent;
      barVolume.style.setProperty("--scx-bar-volume", `${percent}%`);
      barVolume.setAttribute("aria-valuenow", String(percent));
      barVolume.setAttribute("aria-valuetext", `${percent}%`);
    }

    function writeBarVolume(level) {
      const target = Math.min(1, Math.max(0, level));
      showBarVolume(target);
      if (adapter) {
        adapter.dispatch("volume", target);
      }
    }

    function buildBarVolume() {
      const slider = doc.createElement("div");
      slider.className = "scx-bar-volume";
      slider.setAttribute(BAR_VOLUME_ATTR, "");
      slider.setAttribute("role", "slider");
      slider.setAttribute("tabindex", "0");
      slider.setAttribute("aria-label", "Volume");
      slider.setAttribute("aria-orientation", "horizontal");
      slider.setAttribute("aria-valuemin", "0");
      slider.setAttribute("aria-valuemax", "100");
      const rail = doc.createElement("span");
      rail.className = "scx-bar-volume__rail";
      const fill = doc.createElement("span");
      fill.className = "scx-bar-volume__fill";
      rail.appendChild(fill);
      const knob = doc.createElement("span");
      knob.className = "scx-bar-volume__knob";
      slider.append(rail, knob);

      const levelAt = (event) => {
        const rect = rail.getBoundingClientRect();
        return rect.width ? (event.clientX - rect.left) / rect.width : 0;
      };
      slider.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        barVolumeDragging = true;
        try {
          slider.setPointerCapture(event.pointerId);
        } catch {
          /* synthetic pointers cannot be captured */
        }
        slider.focus({ preventScroll: true });
        writeBarVolume(levelAt(event));
      });
      slider.addEventListener("pointermove", (event) => {
        if (barVolumeDragging) {
          writeBarVolume(levelAt(event));
        }
      });
      const endDrag = () => {
        barVolumeDragging = false;
      };
      slider.addEventListener("pointerup", endDrag);
      slider.addEventListener("pointercancel", endDrag);
      slider.addEventListener("lostpointercapture", endDrag);
      slider.addEventListener("keydown", (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) {
          return;
        }
        const now = (barVolumeShown ?? 0) / 100;
        let next = null;
        if (event.key === "ArrowRight" || event.key === "ArrowUp") {
          next = now + BAR_VOLUME_KEY_STEP;
        } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
          next = now - BAR_VOLUME_KEY_STEP;
        } else if (event.key === "Home") {
          next = 0;
        } else if (event.key === "End") {
          next = 1;
        }
        if (next == null) {
          return;
        }
        // Arrow keys are SoundCloud hotkeys (seek / volume) elsewhere.
        event.preventDefault();
        event.stopPropagation();
        writeBarVolume(next);
      });
      return slider;
    }

    function syncBarVolumeState(snap) {
      if (!barVolume) {
        return;
      }
      const available = Boolean(snap && snap.capabilities.volume && snap.volume != null);
      barVolume.hidden = !available;
      if (available && !barVolumeDragging) {
        showBarVolume(snap.muted ? 0 : snap.volume);
      }
    }

    /** The inline slider is part of the enhanced bar; the default bar keeps its popup. */
    function placeBarVolume() {
      if (!latest || !latest.enhancedPlayerBar || !latest.playerEnabled) {
        removeBarVolume();
        return;
      }
      if (!adapter) {
        return;
      }
      const slot = adapter.barVolumeSlot();
      if (!slot) {
        return;
      }
      if (!barVolume) {
        barVolume = buildBarVolume();
        barVolumeShown = null;
      }
      if (barVolume.parentNode !== slot.parent || barVolume.previousElementSibling !== slot.after) {
        for (const stray of doc.querySelectorAll(`[${BAR_VOLUME_ATTR}]`)) {
          if (stray !== barVolume) {
            stray.remove();
          }
        }
        slot.after.after(barVolume);
      }
      syncBarVolumeState(adapter.readSnapshot());
    }

    function removeBarVolume() {
      if (barVolume) {
        barVolume.remove();
      }
      for (const stray of doc.querySelectorAll(`[${BAR_VOLUME_ATTR}]`)) {
        stray.remove();
      }
      barVolume = null;
      barVolumeDragging = false;
      barVolumeShown = null;
    }

    // -------------------------------------------------------------------------
    // Adapter wiring

    function ensureAdapter() {
      if (adapter || !NS.createAdapter) {
        return;
      }
      adapter = NS.createAdapter({ document: doc });
      adapterOffs = [
        adapter.onBarChange(() => {
          placeLauncher();
          placeMiniButton();
          placeBarVolume();
        }),
        adapter.onFlush(() => {
          if (!launcher || !launcher.isConnected) {
            placeLauncher();
          }
          if (!miniButton || !miniButton.isConnected) {
            placeMiniButton();
          }
          if (!barVolume || !barVolume.isConnected) {
            placeBarVolume();
          }
        }),
        adapter.subscribe((snap, prev) => {
          syncLauncherState(snap);
          syncBarVolumeState(snap);
          syncMiniButtons();
          sleep.onSnapshot(snap);
          mini.onSnapshot(snap);
          if (session) {
            session.onSnapshot(snap, prev);
          }
        }),
      ];
      placeLauncher();
      placeMiniButton();
      placeBarVolume();
    }

    function dropAdapter() {
      for (const off of adapterOffs) {
        off();
      }
      adapterOffs = [];
      if (adapter) {
        adapter.destroy();
      }
      adapter = null;
    }

    // -------------------------------------------------------------------------
    // Sleep timer: outlives the player, so it can be set and the player closed

    const sleep = NS.createSleepTimer({
      setTimeout: (fn, ms) => view.setTimeout(fn, ms),
      clearTimeout: (id) => view.clearTimeout(id),
      // The time of day: it goes on while the computer sleeps.
      now: () => Date.now(),
      read: () => (adapter ? adapter.readSnapshot() : null),
      trackLeft: () =>
        adapter && NS.sleepUtil.trackLeft(adapter.readSnapshot(), askAudio("scx-audio-end", "scx-audio-left")),
      hidden: () => doc.visibilityState === "hidden",
      pause: () => adapter && adapter.dispatch("pause"),
      onChange: (state) => session && session.renderSleep(state),
      onDone: (paused) => session && session.sleepDone(paused),
      /** Tests shorten a minute through __scxPlayer.sleepMinuteMs. */
      minuteMs: () => NS.sleepMinuteMs,
    });

    /** One question to audio-tap.js in the page, answered at once or not at all. */
    function askAudio(question, reply) {
      let detail = null;
      const onReply = (event) => {
        detail = event.detail;
      };
      doc.addEventListener(reply, onReply);
      doc.dispatchEvent(new CustomEvent(question));
      doc.removeEventListener(reply, onReply);
      return detail;
    }

    /** Where the track is now, in seconds. */
    function playPosition(snap) {
      // The bar counts whole seconds and its updates arrive late, so on its
      // own it runs up to a second behind the music. The audio's position is
      // exact; it is used wherever the two roughly agree.
      const fromBar = NS.util.estimateElapsed(snap, view.performance.now()) || 0;
      if (snap.playbackState === "playing") {
        const exact = askAudio("scx-audio-clock", "scx-audio-time");
        if (Number.isFinite(exact) && Math.abs(exact - fromBar) <= AUDIO_CLOCK_SLACK_SEC) {
          return exact;
        }
      }
      return fromBar;
    }

    // -------------------------------------------------------------------------
    // Opening on its own after a while without input, while music plays

    // Not "scroll": pages scroll on their own; a person's scrolling arrives as wheel, keys or a drag.
    const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"];
    const ACTIVITY_OPTIONS = { capture: true, passive: true };
    let idleWatching = false;
    let idleTimer = 0;
    let lastActivity = 0;

    function markActive() {
      lastActivity = view.performance.now();
    }

    // Chrome also sends pointermove for a cursor at rest whenever the page
    // under it changes (SoundCloud's progress bar does every second): only a
    // move to a new place on the screen is the person's.
    let lastPointer = null;
    function onPointerMove(event) {
      const moved = !lastPointer || lastPointer.x !== event.screenX || lastPointer.y !== event.screenY;
      lastPointer = { x: event.screenX, y: event.screenY };
      if (moved) {
        markActive();
      }
    }

    /** One minute; tests shorten it through __scxPlayer.autoOpenMinuteMs. */
    function minuteMs() {
      return NS.autoOpenMinuteMs > 0 ? NS.autoOpenMinuteMs : 60000;
    }

    // An auto-opened player fills the screen. A page can't go fullscreen
    // without a click, so the extension moves the tab into a fullscreen window
    // of its own with no browser bars (or fullscreens the window, for its only
    // tab), and puts everything back when the player closes.
    const PLAYER_WINDOW_MESSAGE = "scx-player-window";
    /** Whether this tab's window is the focused one: { ok, focused }. */
    const WINDOW_FOCUS_MESSAGE = "scx-window-focus";
    const FOCUS_REASK_MS = 30000;
    let focusAsking = false;
    let focusAskAfter = 0;
    /** How to put the window back: { state, left, top, width, height } from the background script. */
    let windowRestore = null;

    const runtimeAtStart = global.chrome && global.chrome.runtime;
    /** Chrome clears runtime.id in a copy the extension has left behind. */
    function orphaned() {
      return Boolean(runtimeAtStart) && !runtimeAtStart.id;
    }

    function askBackground(message) {
      return new Promise((resolve) => {
        const runtime = global.chrome && global.chrome.runtime;
        if (!runtime || !runtime.id || typeof runtime.sendMessage !== "function") {
          resolve(null);
          return;
        }
        try {
          runtime.sendMessage(message, (response) => {
            void runtime.lastError;
            resolve(response && typeof response === "object" ? response : null);
          });
        } catch {
          resolve(null);
        }
      });
    }

    function sendWindow(message) {
      return askBackground({ type: PLAYER_WINDOW_MESSAGE, ...message });
    }

    function fullscreenWindow() {
      return sendWindow({ fullscreen: true }).then((response) => {
        if (!response || !response.ok || !response.previous || typeof response.previous !== "object") {
          return;
        }
        windowRestore = response.previous;
        if (!session) {
          // Closed before the window got there.
          restoreWindow();
        }
      });
    }

    function restoreWindow() {
      if (!windowRestore) {
        return;
      }
      const restore = windowRestore;
      windowRestore = null;
      sendWindow({ fullscreen: false, restore });
    }

    function checkIdle() {
      // The extension was reloaded or updated: Chrome leaves this copy running
      // in the tab, cut off from the extension, so it can't move the tab to a
      // fullscreen window. It never opens on its own again; the tab's next load
      // brings the current copy.
      if (orphaned()) {
        view.clearInterval(idleTimer);
        idleTimer = 0;
        return;
      }
      // Idle time only counts while the player is closed and music plays:
      // pausing or closing the player starts over.
      if (session || !adapter || !latest || adapter.readSnapshot().playbackState !== "playing") {
        markActive();
        return;
      }
      // The rule: SoundCloud is what the person used last, and they stopped. So
      // the tab must be in sight (Chrome calls it hidden behind another tab, or
      // when its window is minimized, completely covered or on a desktop that
      // is not in view) and its window must have the focus. Time spent without
      // either never counts.
      if (doc.visibilityState !== "visible") {
        markActive();
        return;
      }
      const delayMs = latest.playerAutoOpenDelay * minuteMs();
      const now = view.performance.now();
      // The window's focus counts, not the page's: a click in the address bar or
      // a side panel takes only the latter. Just the extension can tell. It is
      // asked before opening, and now and then while the page has no focus, not
      // on every tick, so its worker can sleep.
      if (doc.hasFocus() && now - lastActivity < delayMs) {
        return;
      }
      if (focusAsking || now < focusAskAfter) {
        return;
      }
      focusAsking = true;
      focusAskAfter = now + Math.min(FOCUS_REASK_MS, delayMs / 4);
      askBackground({ type: WINDOW_FOCUS_MESSAGE }).then((answer) => {
        focusAsking = false;
        if (!idleWatching || session || destroyed || doc.visibilityState !== "visible") {
          return;
        }
        if (!answer || !answer.ok || !answer.focused) {
          markActive();
        } else if (view.performance.now() - lastActivity >= delayMs) {
          autoOpen();
        }
      });
    }

    function autoOpen() {
      markActive();
      // Before the player's own listeners, so it hears each key first.
      watchArrival();
      openPlayer();
      if (session) {
        const watch = arrival;
        fullscreenWindow().then(() => startGrace(watch));
      } else {
        endArrival();
      }
    }

    // Nobody's input says whether they are away or only reading. So input just
    // after the player opened on its own means someone was there all along: it
    // closes and gives the screen back. (The idle time then starts over, so it
    // stays closed for at least the chosen delay.) Once it has been up for
    // longer, the first key only shows the controls: it was pressed to wake the
    // screen.
    const ARRIVAL_GRACE_MS = 5000;
    /** A nudged desk moves the mouse a little; a hand moves it further. */
    const ARRIVAL_MOVE_PX = 8;
    /** Keys that follow each other faster than this are one burst of typing. */
    const TYPING_GAP_MS = 600;
    const ARRIVAL_KEYS = ["keydown", "keypress", "keyup"];
    const ARRIVAL_PRESSES = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "touchstart"];
    const ARRIVAL_EVENTS = [...ARRIVAL_KEYS, ...ARRIVAL_PRESSES, "pointermove", "wheel"];
    const ARRIVAL_OPTIONS = { capture: true, passive: false };
    /** { until, from, burst, timer }: until is null while the window is on its way to fullscreen. */
    let arrival = null;

    function watchArrival() {
      endArrival();
      arrival = { until: null, from: null, burst: false, timer: 0 };
      for (const type of ARRIVAL_EVENTS) {
        view.addEventListener(type, onArrivalInput, ARRIVAL_OPTIONS);
      }
    }

    function endArrival() {
      if (!arrival) {
        return;
      }
      view.clearTimeout(arrival.timer);
      arrival = null;
      for (const type of ARRIVAL_EVENTS) {
        view.removeEventListener(type, onArrivalInput, ARRIVAL_OPTIONS);
      }
    }

    /** The window has arrived: the grace period runs from here. */
    function startGrace(watch) {
      if (!watch || watch !== arrival || watch.burst) {
        return;
      }
      const graceMs = NS.autoOpenGraceMs >= 0 ? NS.autoOpenGraceMs : ARRIVAL_GRACE_MS;
      watch.until = view.performance.now() + graceMs;
    }

    /** Swallows what is left of a press or a burst of typing, then stops watching. */
    function swallowBurst(event) {
      // The page's own listeners never hear it, so it is counted here.
      markActive();
      event.stopImmediatePropagation();
      if (event.cancelable && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
      }
      if (!arrival.burst || event.type === "keydown") {
        arrival.burst = true;
        view.clearTimeout(arrival.timer);
        arrival.timer = view.setTimeout(endArrival, TYPING_GAP_MS);
      }
    }

    function onArrivalInput(event) {
      if (!event.isTrusted) {
        return;
      }
      const isKey = ARRIVAL_KEYS.includes(event.type);
      if (arrival.burst) {
        if (session && event.type === "keydown" && event.key === "Escape") {
          endArrival();
        } else if (isKey || (!session && ARRIVAL_PRESSES.includes(event.type))) {
          swallowBurst(event);
        }
        return;
      }
      if (!session) {
        endArrival();
        return;
      }
      if (event.type === "pointermove") {
        // The page moves under a cursor at rest while the window goes
        // fullscreen, and Chrome reports that as a move.
        if (arrival.until === null) {
          return;
        }
        if (!arrival.from) {
          arrival.from = { x: event.screenX, y: event.screenY };
        }
        const far = Math.hypot(event.screenX - arrival.from.x, event.screenY - arrival.from.y);
        if (far < ARRIVAL_MOVE_PX) {
          return;
        }
      } else if (!["keydown", "pointerdown", "touchstart", "wheel"].includes(event.type)) {
        return;
      }
      if (arrival.until === null || view.performance.now() < arrival.until) {
        if (event.type === "pointermove" || event.type === "wheel") {
          endArrival();
        } else {
          swallowBurst(event);
        }
        markActive();
        session.close("someone-here");
      } else if (event.type === "keydown" && event.key !== "Escape") {
        swallowBurst(event);
        session.showControls();
      } else {
        // Esc closes as ever, and a hand on the mouse is awake.
        endArrival();
      }
    }

    function syncIdleWatch() {
      const want = Boolean(
        !destroyed && latest && latest.enabled && latest.playerAutoOpen
      );
      if (want === idleWatching) {
        return;
      }
      idleWatching = want;
      const method = want ? "addEventListener" : "removeEventListener";
      for (const type of ACTIVITY_EVENTS) {
        doc[method](type, markActive, ACTIVITY_OPTIONS);
      }
      doc[method]("pointermove", onPointerMove, ACTIVITY_OPTIONS);
      doc[method]("visibilitychange", markActive);
      // Coming back to the window (or leaving it) is the person's doing.
      view[method]("focus", markActive);
      view[method]("blur", markActive);
      view.clearInterval(idleTimer);
      idleTimer = 0;
      if (want) {
        markActive();
        idleTimer = view.setInterval(checkIdle, Math.min(2000, minuteMs() / 10));
      }
    }

    // -------------------------------------------------------------------------
    // Open / close

    function openPlayer() {
      if (session || !adapter || destroyed || !latest) {
        return;
      }
      const snap = adapter.readSnapshot();
      if (!snap.hasTrack) {
        return;
      }
      if (adapter.blockingPromptVisible()) {
        // SoundCloud needs the user's attention first (sign-in, error…).
        return;
      }
      if (finishClosing) {
        finishClosing();
      }
      session = createSession(snap);
      syncMiniButtons();
    }

    function createSession(initialSnap) {
      const S = settingsApi();
      const root = doc.documentElement;
      const listeners = [];
      const timers = new Set();
      const colorCache = new Map();
      let closed = false;
      let generation = 0;
      let identity = null;
      let artSourceKey = null;
      let shownArtKey = null;
      let staleArtTimer = null;
      let missingTimer = null;
      let pendingSeek = null;
      let fsPending = false;
      let local = pickVisual(latest);
      let pendingPatch = {};
      let flushTimer = null;
      let inflight = 0;
      let imageState = { loaded: false, loading: false, available: null };
      let bodyObserver = null;
      let sampleCanvas = null;

      const restore = {
        focus: doc.activeElement,
        overflowValue: root.style.getPropertyValue("overflow"),
        overflowPriority: root.style.getPropertyPriority("overflow"),
        scrollX: view.scrollX,
        scrollY: view.scrollY,
      };

      function on(target, type, fn, opts) {
        target.addEventListener(type, fn, opts);
        listeners.push(() => target.removeEventListener(type, fn, opts));
      }

      function later(fn, ms) {
        const id = view.setTimeout(() => {
          timers.delete(id);
          if (!closed) {
            fn();
          }
        }, ms);
        timers.add(id);
        return id;
      }

      function cancel(id) {
        if (id != null) {
          view.clearTimeout(id);
          timers.delete(id);
        }
      }

      // --- View + visuals -------------------------------------------------------

      const ui = NS.createView({
        document: doc,
        labels: { backgrounds: S.PLAYER_BACKGROUND_LABELS, colors: S.PLAYER_COLORS_LABELS, motions: S.PLAYER_MOTION_LABELS },
        onIntent: dispatch,
        onVisualChange,
        onImageFile,
        onFileChoosing: () => onFileChoosing(),
        onFileDialogClosed: () => onFileDialogClosed(),
        onLyricsFileChoosing: () => {
          fileTrack = lyricsTrack;
          onFileChoosing();
        },
        onLyricsFile,
        onLyricsFileDrop: () => lyrics.dropFile(lyricsTrack),
        onImageRemove,
        onResetVisuals,
        visualDefaults: pickVisual(S.DEFAULTS),
        onClose: () => close("button"),
        onMini: toggleMini,
        onEnterFullscreen: () => enterFullscreen(false),
        onNavigate: (target) => {
          const result = adapter ? adapter.dispatch(target === "artist" ? "open-artist" : "open-track") : "unavailable";
          if (result === "dispatched") {
            close("navigate");
          }
        },
        onQueueToggle: (open) => {
          if (open) {
            setLyrics(false);
            pendingPatch.playerLyrics = false;
          }
          setQueue(open);
          pendingPatch.playerQueue = open;
          flushWrites();
        },
        onLyricsToggle: (open) => {
          if (open) {
            setQueue(false);
            pendingPatch.playerQueue = false;
          }
          setLyrics(open);
          pendingPatch.playerLyrics = open;
          flushWrites();
        },
        onSleepPick: (choice) => (choice === "off" ? sleep.cancel() : sleep.start(choice)),
        onKeepControls: (keep) => {
          pendingPatch.playerKeepControls = keep;
          flushWrites();
        },
        onClockChange: (partial) => {
          Object.assign(pendingPatch, partial);
          flushWrites();
        },
        clockScaleRange: S.PLAYER_CLOCK_SCALE_RANGE,
        audioStatus: () => (closed || lastSnap.playbackState !== "playing" ? null : visuals.audioStatus()),
        onLyricsRetry: () => lyrics.load(lyricsTrack, true),
        onQueueAction,
        onQueueMove: async (row, to) => {
          const result = await queue.move(row, to);
          if (!closed && (result === "unavailable" || result === "failed")) {
            ui.showNotice("SoundCloud didn't move that track.");
          }
          return result === "dispatched";
        },
        onQueueClear: () => {
          const done = queue.clear() === "dispatched";
          if (!done) {
            ui.showNotice("The queue can't be cleared right now.");
          }
          return done;
        },
        // Near its end the next track would start before a held-back change is sent.
        canQueueWait: () => {
          const { durationSec, elapsedSec } = adapter ? adapter.readSnapshot() : {};
          return Number.isFinite(durationSec) && durationSec - elapsedSec > QUEUE_UNDO_MARGIN_S;
        },
        onQueueScroll: (top) => queue.scrollTo(top),
      });
      const host = ui.host;
      syncThemeAttributes();
      root.style.setProperty("overflow", "hidden");
      (doc.body || root).appendChild(host);

      const visuals = NS.createVisuals({
        layers: ui.layers,
        base: ui.base,
        player: ui.player,
        host,
        onPulse: ui.pulse,
      });
      ui.setReducedMotion(visuals.isReduced());
      applyVisualLocal();
      if (local.playerBackground === "image") {
        loadImage();
      }

      // --- Queue ----------------------------------------------------------------

      const queue = NS.createQueue({ document: doc, onChange: (state) => ui.renderQueue(state) });
      let queueTimer = null;

      function setQueue(open, animate = true) {
        if (open === queue.isActive()) {
          return;
        }
        cancel(queueTimer);
        ui.setQueueOpen(open, animate);
        if (open) {
          queue.open();
          queueTimer = later(ui.showQueueUnavailable, QUEUE_READY_MS);
        } else {
          queue.close();
        }
      }

      async function onQueueAction(action, id) {
        const result = await queue.dispatch(action, id);
        if (closed || result === "cancelled") {
          return result === "dispatched";
        }
        if (result === "popup") {
          // SoundCloud asks something in its own popup: hand the page back.
          close("native-popup");
          return true;
        }
        if (result === "unavailable" || result === "failed") {
          ui.showNotice("SoundCloud didn't accept that action.");
        } else if (action === "station") {
          close("navigate");
          return true;
        } else if (action === "add-next") {
          ui.showNotice("Added to Next up.");
        }
        schedulePromptChecks();
        return result === "dispatched";
      }

      // --- Lyrics ---------------------------------------------------------------

      const lyrics = NS.createLyrics({
        onChange: (state) => {
          ui.renderLyrics(state);
          syncLyricsClock();
        },
      });
      let lyricsOpen = false;
      /** The track the shown lyrics belong to. */
      let lyricsTrack = null;
      /** The track that was playing when the file dialog opened: the song goes on behind it. */
      let fileTrack = null;
      let lyricsFrame = 0;
      let lastSnap = initialSnap;

      function setLyrics(open, animate = true) {
        if (open === lyricsOpen) {
          return;
        }
        lyricsOpen = open;
        ui.setLyricsOpen(open, animate);
        if (open) {
          loadLyrics(lastSnap);
        } else {
          lyricsTrack = null;
          lyrics.stop();
          syncLyricsClock();
        }
      }

      function loadLyrics(snap) {
        if (!lyricsOpen || !snap.hasTrack || (lyricsTrack && lyricsTrack.identity === snap.identity)) {
          return;
        }
        lyricsTrack = {
          identity: snap.identity,
          title: snap.title,
          artist: snap.artist,
          durationSec: snap.durationSec,
        };
        lyrics.load(lyricsTrack);
      }

      /** @param {File | null} file null when the dialog was cancelled */
      async function onLyricsFile(file) {
        const track = fileTrack;
        fileTrack = null;
        if (!file || !track) {
          onFileDialogClosed();
          return;
        }
        // One notice for both: what became of the file, and of fullscreen.
        const lostFullscreen = new Promise((resolve) => onFileDialogClosed(resolve));
        let message;
        try {
          const shown = lyrics.useFile(track, await NS.lyricsUtil.readLyricsFile(file));
          message = `Using this file for ${shown ? "this track" : `"${track.title}"`} until the page reloads. It stays on this device.`;
        } catch (error) {
          message = error instanceof NS.lyricsUtil.LyricsFileError ? error.message : "That file couldn't be read.";
        }
        const lost = await lostFullscreen;
        if (!closed) {
          ui.showNotice(lost ? `${message} ${RETURN_HINT}` : message, lost ? 7000 : undefined);
        }
      }

      /** Frames run only while synced lines are on screen and the track plays. */
      function syncLyricsClock() {
        const run =
          !closed &&
          ui.lyricsSynced() &&
          lastSnap.playbackState === "playing" &&
          doc.visibilityState !== "hidden";
        if (ui.lyricsSynced()) {
          ui.setLyricsTime(lyricsPosition());
        }
        if (run && !lyricsFrame) {
          lyricsFrame = view.requestAnimationFrame(lyricsTick);
        } else if (!run && lyricsFrame) {
          view.cancelAnimationFrame(lyricsFrame);
          lyricsFrame = 0;
        }
      }

      function lyricsPosition() {
        if (pendingSeek && pendingSeek.identity === lastSnap.identity) {
          return pendingSeek.target;
        }
        return playPosition(lastSnap);
      }

      function lyricsTick() {
        lyricsFrame = 0;
        syncLyricsClock();
      }

      // --- Snapshot handling ----------------------------------------------------

      function onSnapshot(snap) {
        if (closed) {
          return;
        }
        if (!snap.present || !snap.hasTrack) {
          if (!missingTimer) {
            missingTimer = later(() => close("no-track"), MISSING_TRACK_CLOSE_MS);
          }
        } else if (missingTimer) {
          cancel(missingTimer);
          missingTimer = null;
        }
        if (snap.hasTrack && snap.identity !== identity) {
          identity = snap.identity;
          generation += 1;
          pendingSeek = null;
          ui.cancelScrub();
          loadArt(snap, generation);
        } else if (snap.hasTrack && artKeyFor(snap) !== artSourceKey) {
          // Same track, artwork arrived late or changed.
          generation += 1;
          loadArt(snap, generation);
        }
        if (snap.hasTrack) {
          ui.render(snap);
        }
        visuals.setPlaying(snap.playbackState === "playing");
        reconcileSeek(snap);
        lastSnap = snap;
        loadLyrics(snap);
        syncLyricsClock();
        queue.check();
        checkPrompt();
      }

      function reconcileSeek(snap) {
        if (!pendingSeek) {
          return;
        }
        if (snap.identity !== pendingSeek.identity) {
          pendingSeek = null;
          return;
        }
        if (typeof snap.elapsedSec === "number" && Math.abs(snap.elapsedSec - pendingSeek.target) <= 3) {
          pendingSeek = null;
        }
      }

      // --- Artwork ----------------------------------------------------------------

      function artKeyFor(snap) {
        return snap.artworkLargeUrl || snap.artworkUrl || null;
      }

      function wantsHiRes() {
        const box = ui.player.clientHeight ? Math.min(ui.player.clientHeight * 0.5, ui.player.clientWidth) : 450;
        return box * (view.devicePixelRatio || 1) > 560;
      }

      function candidatesFor(snap) {
        const large = snap.artworkLargeUrl;
        const list = [];
        if (large && wantsHiRes() && /-t500x500\./.test(large)) {
          list.push(large.replace("-t500x500.", "-t1080x1080."));
        }
        list.push(large, snap.artworkUrl);
        return [...new Set(list.filter(Boolean))];
      }

      function decode(url, cors) {
        return new Promise((resolve) => {
          const img = new view.Image();
          if (cors) {
            img.crossOrigin = "anonymous";
          }
          img.decoding = "async";
          img.referrerPolicy = "origin";
          img.src = url;
          const done = (ok) => {
            if (!ok) {
              img.removeAttribute("src");
            }
            resolve(ok ? img : null);
          };
          if (typeof img.decode === "function") {
            img.decode().then(() => done(true), () => done(false));
          } else {
            img.onload = () => done(true);
            img.onerror = () => done(false);
          }
        });
      }

      async function loadArt(snap, gen) {
        const key = artKeyFor(snap);
        artSourceKey = key;
        if (!key) {
          cancel(staleArtTimer);
          shownArtKey = null;
          ui.setArt(null, null);
          ui.setArtSource(null);
          visuals.setArt(null);
          setColor(null, gen);
          return;
        }
        if (key === shownArtKey) {
          // Shared artwork between tracks: keep image and lighting as they are.
          return;
        }
        cancel(staleArtTimer);
        staleArtTimer = later(() => {
          if (gen === generation && shownArtKey !== key) {
            ui.setArt(null, null);
          }
        }, STALE_ART_MS);
        for (const url of candidatesFor(snap)) {
          let img = await decode(url, true);
          let cors = true;
          if (!img && gen === generation && !closed) {
            img = await decode(url, false);
            cors = false;
          }
          if (closed || gen !== generation) {
            if (img) {
              img.removeAttribute("src");
            }
            return;
          }
          if (img) {
            cancel(staleArtTimer);
            shownArtKey = key;
            ui.setArt(img, key);
            ui.setArtSource(url);
            visuals.setArt(img);
            sample(img, url, cors, gen);
            return;
          }
        }
        if (gen === generation && !closed) {
          cancel(staleArtTimer);
          shownArtKey = null;
          ui.setArt(null, null);
          ui.setArtSource(null);
          visuals.setArt(null);
          setColor(null, gen);
        }
      }

      function sampleInPage(img) {
        if (!sampleCanvas) {
          sampleCanvas = doc.createElement("canvas");
          sampleCanvas.width = SAMPLE_SIZE;
          sampleCanvas.height = SAMPLE_SIZE;
        }
        const ctx = sampleCanvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          return null;
        }
        try {
          ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
          ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
          return S.coverColorFromPixels(ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE));
        } catch {
          // Tainted: discard the surface so it is never reused.
          sampleCanvas.width = 0;
          sampleCanvas = null;
          return null;
        }
      }

      async function sample(img, url, cors, gen) {
        const cacheKey = url.replace(/-(t\d+x\d+|large|original)\./, "-*.");
        if (colorCache.has(cacheKey)) {
          setColor(colorCache.get(cacheKey), gen);
          return;
        }
        let rgb = cors ? sampleInPage(img) : null;
        if (!rgb && global.__scxCover && typeof global.__scxCover.sampleUrlViaBackground === "function") {
          // Worker path: only succeeds if the optional sndcdn grant already
          // exists. It never prompts.
          try {
            rgb = await global.__scxCover.sampleUrlViaBackground(url);
          } catch {
            rgb = null;
          }
        }
        if (closed || gen !== generation) {
          return;
        }
        colorCache.set(cacheKey, rgb || null);
        if (colorCache.size > COLOR_CACHE_LIMIT) {
          colorCache.delete(colorCache.keys().next().value);
        }
        setColor(rgb, gen);
      }

      function setColor(rgb, gen) {
        if (gen !== generation || closed) {
          return;
        }
        visuals.setColor(rgb);
        ui.setGlowColor(rgb);
      }

      // --- Native prompts ---------------------------------------------------------

      function checkPrompt() {
        if (!closed && adapter && adapter.blockingPromptVisible()) {
          close("native-prompt");
        }
      }

      function schedulePromptChecks() {
        for (const delay of PROMPT_CHECK_DELAYS_MS) {
          later(checkPrompt, delay);
        }
      }

      // --- Intents ----------------------------------------------------------------

      function dispatch(action, value) {
        if (!adapter || closed) {
          return;
        }
        const snap = adapter.readSnapshot();
        if (action === "next" || action === "prev" || action === "seek") {
          ui.settleQueue(); // before a removed track can start
        }
        const result = adapter.dispatch(action, value);
        if (action === "seek" && result === "dispatched") {
          pendingSeek = { target: value, identity: snap.identity };
          syncLyricsClock();
          later(() => {
            if (pendingSeek && pendingSeek.target === value) {
              pendingSeek = null;
              ui.showNotice("SoundCloud didn't move to that position.");
              adapter.refresh();
            }
          }, SEEK_CONFIRM_MS);
        }
        if (result === "unavailable") {
          if (action === "volume") {
            ui.showNotice("Volume can't be changed from here right now. SoundCloud's own volume control still works.");
            adapter.refresh();
          } else if (action === "seek") {
            ui.showNotice("Seeking isn't available for this track.");
          }
        } else if (result === "failed") {
          ui.showNotice("SoundCloud didn't accept that action.");
        }
        schedulePromptChecks();
      }

      // --- Visual settings ----------------------------------------------------------

      function applyVisualLocal() {
        ui.setVisualSettings(local, imageFacts());
        visuals.setSettings(local);
      }

      function onVisualChange(partial, commit) {
        const next = S.sanitizePlayerSettings({ ...local, ...partial });
        const changed = {};
        for (const key of S.PLAYER_VISUAL_KEYS) {
          if (next[key] !== local[key]) {
            changed[key] = next[key];
          }
        }
        local = next;
        visuals.setSettings(local);
        if (changed.playerBackground || changed.playerColors || changed.playerMotion) {
          ui.setVisualSettings(local, imageFacts());
        }
        if (changed.playerBackground === "image") {
          loadImage();
        }
        Object.assign(pendingPatch, changed);
        if (commit) {
          flushWrites();
        } else if (!flushTimer) {
          flushTimer = later(() => {
            flushTimer = null;
            flushWrites();
          }, WRITE_COALESCE_MS);
        }
      }

      function onResetVisuals() {
        onVisualChange(pickVisual(S.DEFAULTS), true);
        ui.setVisualSettings(local, imageFacts());
      }

      function flushWrites() {
        if (flushTimer) {
          cancel(flushTimer);
          flushTimer = null;
        }
        const patch = pendingPatch;
        pendingPatch = {};
        if (!Object.keys(patch).length || typeof S.setSettings !== "function") {
          return;
        }
        inflight += 1;
        S.setSettings(patch)
          .catch(() => {
            if (!closed) {
              ui.showNotice("Couldn't save player settings. They apply until you close the player.");
            }
          })
          .finally(() => {
            inflight -= 1;
          });
      }

      function applySettings(settings) {
        syncThemeAttributes();
        visuals.refreshTheme();
        if (inflight > 0 || Object.keys(pendingPatch).length) {
          // Our own write is on its way; its echo must not rewind the view.
          return;
        }
        setLyrics(settings.playerLyrics === true && settings.playerQueue !== true);
        setQueue(settings.playerQueue === true);
        ui.setKeepControls(settings.playerKeepControls === true);
        ui.setClock(pickClock(settings));
        const incoming = pickVisual(settings);
        if (sameVisual(incoming, local)) {
          return;
        }
        const bgChanged = incoming.playerBackground !== local.playerBackground;
        local = incoming;
        applyVisualLocal();
        if (bgChanged && local.playerBackground === "image") {
          loadImage();
        }
      }

      function syncThemeAttributes() {
        const themed = root.classList.contains("scx-theme");
        if (themed) {
          host.removeAttribute("data-native");
        } else {
          const light = doc.body && doc.body.classList.contains("theme-light");
          host.setAttribute("data-native", light ? "light" : "dark");
        }
      }

      // --- Device-local image ---------------------------------------------------------

      /** What the panel knows: an image is shown, or the device is known to have none. */
      function imageFacts() {
        return {
          imageAvailable: imageState.available === true,
          imageMissing: imageState.loaded && imageState.available === false,
        };
      }

      function onImageRecord(record) {
        if (closed) {
          return;
        }
        if (
          !record ||
          typeof record !== "object" ||
          typeof record.data !== "string" ||
          !/^image\/(jpeg|png|webp)$/.test(record.mime || "")
        ) {
          imageState = { loaded: true, loading: false, available: false };
          visuals.setImage(null, null);
          ui.setImagePreview(null);
          applyVisualLocal();
          return;
        }
        let blob;
        try {
          blob = new Blob([base64ToBytes(record.data)], { type: record.mime });
        } catch {
          onImageRecord(null);
          return;
        }
        const token = generation;
        view
          .createImageBitmap(blob)
          .then((bitmap) => {
            if (closed || bitmap.width * bitmap.height > IMAGE_MAX_DECODED_PIXELS) {
              bitmap.close();
              if (!closed) {
                onImageRecord(null);
              }
              return;
            }
            void token;
            // Average colour (local, untainted) for legibility; small preview.
            const probe = doc.createElement("canvas");
            probe.width = 16;
            probe.height = 16;
            let rgb = null;
            const pctx = probe.getContext("2d", { willReadFrequently: true });
            if (pctx) {
              pctx.drawImage(bitmap, 0, 0, 16, 16);
              const data = pctx.getImageData(0, 0, 16, 16).data;
              let r = 0;
              let g = 0;
              let b = 0;
              for (let i = 0; i < data.length; i += 4) {
                r += data[i];
                g += data[i + 1];
                b += data[i + 2];
              }
              const n = data.length / 4;
              rgb = { r: r / n, g: g / n, b: b / n };
            }
            probe.width = 0;
            const preview = doc.createElement("canvas");
            preview.width = 160;
            preview.height = 90;
            const prev = preview.getContext("2d");
            if (prev) {
              const scale = Math.max(160 / bitmap.width, 90 / bitmap.height);
              const w = bitmap.width * scale;
              const h = bitmap.height * scale;
              prev.drawImage(bitmap, (160 - w) / 2, (90 - h) / 2, w, h);
            }
            imageState = { loaded: true, loading: false, available: true };
            visuals.setImage(bitmap, rgb);
            ui.setImagePreview(preview);
            applyVisualLocal();
          })
          .catch(() => {
            if (!closed) {
              onImageRecord(null);
            }
          });
      }

      /** Stores a file chosen in the Visuals panel and shows it; rejects with a message for the panel. */
      function onImageFile(file) {
        const Img = NS.imageFile;
        if (!Img || !hasChromeStorage()) {
          return Promise.reject(new Error("Images can't be saved in this tab."));
        }
        return Img.prepareImage(file)
          .then((record) => Img.saveImage(record))
          .then(
            // The storage change shows the new image; this picks it.
            () => onVisualChange({ playerBackground: "image" }, true),
            (error) => {
              throw new Error(error instanceof Img.ImageError ? error.message : "This image could not be used.");
            }
          );
      }

      function onImageRemove() {
        const Img = NS.imageFile;
        if (!Img || !hasChromeStorage()) {
          return Promise.resolve();
        }
        return Img.removeImage();
      }

      function loadImage() {
        if (imageState.loading || closed) {
          return;
        }
        if (!hasChromeStorage()) {
          onImageRecord(null);
          return;
        }
        imageState.loading = true;
        const key = S.PLAYER_IMAGE_KEY;
        try {
          chrome.storage.local.get(key, (result) => {
            imageState.loading = false;
            if (chrome.runtime.lastError) {
              onImageRecord(null);
              return;
            }
            onImageRecord(result && result[key]);
          });
        } catch {
          imageState.loading = false;
          onImageRecord(null);
        }
      }

      function onStorageChanged(changes, area) {
        if (area !== "local" || !changes[S.PLAYER_IMAGE_KEY] || closed) {
          return;
        }
        if (imageState.loaded || local.playerBackground === "image" || ui.isEditorOpen()) {
          imageState.loading = false;
          onImageRecord(changes[S.PLAYER_IMAGE_KEY].newValue);
        }
      }
      if (hasChromeStorage()) {
        chrome.storage.onChanged.addListener(onStorageChanged);
        listeners.push(() => {
          try {
            chrome.storage.onChanged.removeListener(onStorageChanged);
          } catch {
            /* context gone */
          }
        });
      }

      // Lazily read the image when the editor opens (for its preview card).
      const visualsToggle = ui.root.querySelector('[aria-controls="scx-visuals"]');
      if (visualsToggle) {
        visualsToggle.addEventListener("click", () => {
          if (ui.isEditorOpen() && !imageState.loaded) {
            loadImage();
          }
        });
      }

      // --- Fullscreen -------------------------------------------------------------

      /** Needs transient activation (a click or key press); `quiet` skips the notices; `settled(entered)` is told the outcome. */
      /** Set on close: puts the focus back where closing left it. */
      let refocus = () => {};

      function enterFullscreen(quiet, settled = () => {}) {
        if (closed || doc.fullscreenElement === host) {
          settled(false);
          return;
        }
        if (!host.isConnected || !doc.fullscreenEnabled || typeof host.requestFullscreen !== "function") {
          if (!quiet) {
            ui.showNotice("Fullscreen isn't available in this tab. The player still fills the tab.");
          }
          settled(false);
          return;
        }
        let request;
        try {
          fsPending = true;
          request = host.requestFullscreen({ navigationUI: "hide" });
        } catch {
          fsPending = false;
          if (!quiet) {
            ui.showNotice("The browser blocked fullscreen. The player still fills this tab.");
          }
          settled(false);
          return;
        }
        Promise.resolve(request).then(
          () => {
            fsPending = false;
            if (closed && doc.fullscreenElement === host) {
              // Closed while the request was in flight: fullscreen arrived on
              // the closing player and took the focus off the page. Leave it,
              // then give the focus back to where closing had put it.
              doc
                .exitFullscreen()
                .catch(() => {})
                .then(refocus);
            }
            settled(true);
          },
          () => {
            fsPending = false;
            settled(false);
            if (!closed && !quiet) {
              ui.showNotice("The browser blocked fullscreen. The player still fills this tab.");
            }
          }
        );
      }

      // The player is a fullscreen view: leaving fullscreen (Esc, the
      // browser's own exit) closes it, and never leaves it in the tab under
      // the browser's bars.
      let inFullscreen = false;
      let choosingFile = false;
      let leftForFile = false;
      // Fullscreen ended for a file dialog and the browser wants a click or key
      // press on the page before it comes back: the next one brings it.
      let owesFullscreen = false;
      const RETURN_HINT = "Click anywhere to return to fullscreen.";
      on(doc, "fullscreenchange", () => {
        const active = doc.fullscreenElement === host;
        const left = inFullscreen && !active;
        inFullscreen = active;
        if (active) {
          owesFullscreen = false;
        }
        if (left && !closed) {
          if (choosingFile) {
            // Chrome leaves fullscreen to show its file dialog: not the
            // listener's doing, so the player stays, filling the tab.
            leftForFile = true;
            return;
          }
          close("fullscreen-exit");
        }
      });

      /** The player is about to open the browser's file dialog. */
      function onFileChoosing() {
        choosingFile = true;
        leftForFile = false;
      }

      /**
       * The dialog is gone, with a file or without.
       * @param {(lost: boolean) => void} [report] told whether it ended fullscreen for good, instead of a notice
       */
      function onFileDialogClosed(report = noticeLostFullscreen) {
        const left = leftForFile || owesFullscreen;
        choosingFile = false;
        leftForFile = false;
        if (!left || closed) {
          report(false);
          return;
        }
        // Back to fullscreen if the browser lets a page do that unasked.
        enterFullscreen(true, (entered) => {
          owesFullscreen = !entered && !closed;
          report(!entered);
        });
      }

      function returnToFullscreen() {
        // Not for the click that opens the next file dialog, which would end it
        // again, or a menu, which closes as the window changes size.
        if (owesFullscreen && !choosingFile && !fsPending && !ui.isMenuOpen()) {
          enterFullscreen(true);
        }
      }
      // After the click has done its own work: a radio's change, which may open
      // a file dialog, comes only after its click, and needs the press unspent.
      on(host, "click", () => view.setTimeout(returnToFullscreen, 0));
      // On release, so that the press has done its own work first. Escape closes
      // the player instead, and Space (with Shift or the like, on any button)
      // presses a button only after this: its click comes by above.
      on(view, "keyup", (event) => {
        if (event.key !== "Escape" && !(isSpaceKey(event) && spaceOwnerAt(event) === "control")) {
          returnToFullscreen();
        }
      }, true);

      function noticeLostFullscreen(lost) {
        if (lost && !closed) {
          ui.showNotice(RETURN_HINT, 7000);
        }
      }

      // --- Keyboard (scoped to the open player) --------------------------------------

      function handleEscape(event) {
        event.preventDefault();
        if (ui.closeMenus()) {
          return;
        }
        if (ui.isEditorOpen()) {
          ui.setEditorOpen(false);
          return;
        }
        close("escape");
      }

      const isSpaceKey = (event) => event.key === " " || event.code === "Space";
      /** Space, alone or with Shift: play and pause, unless a control owns it. */
      function isSpace(event) {
        return isSpaceKey(event) && !event.ctrlKey && !event.metaKey && !event.altKey;
      }

      /**
       * Whose a Space press is: the player's (play and pause), a control's (the
       * browser presses it) or nobody's. Settled as the key goes down and kept
       * for its release: by then a modifier may be gone or the focus elsewhere.
       */
      let spaceOwner = null;
      function spaceOwnerNow(event) {
        const modified = event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
        if (isSpace(event) && !ui.ownsSpace(event.shiftKey)) {
          return "player";
        }
        return ui.ownsSpace(modified) ? "control" : "none";
      }
      /** The release of Space: its press's owner, or as it comes if that press never got here. */
      function spaceOwnerAt(event) {
        return spaceOwner || spaceOwnerNow(event);
      }
      // A press the window lost, as to a file dialog, has no release to wait for.
      on(view, "blur", (event) => {
        if (event.target === view) {
          spaceOwner = null;
        }
      });

      function onHostKey(event) {
        // Every keystroke inside the player stops here: SoundCloud's own
        // document/window shortcuts never see it.
        event.stopPropagation();
        if (event.type !== "keydown") {
          if (event.type === "keyup" && isSpaceKey(event)) {
            if (spaceOwnerAt(event) === "player") {
              event.preventDefault();
            }
            spaceOwner = null;
          }
          return;
        }
        if (event.isComposing || event.keyCode === 229) {
          return;
        }
        if (isSpaceKey(event) && !(event.repeat && spaceOwner)) {
          spaceOwner = spaceOwnerNow(event);
        }
        ui.noteKeyboard();
        if (event.key === "Tab") {
          ui.trapTab(event);
          return;
        }
        if (event.key === "Escape") {
          handleEscape(event);
          return;
        }
        if (isSpace(event)) {
          if (spaceOwner !== "player") {
            return; // native activation (button, radio, checkbox) handles it
          }
          event.preventDefault();
          if (!event.repeat) {
            dispatch("toggle");
          }
        }
      }
      for (const type of ["keydown", "keyup", "keypress"]) {
        on(host, type, onHostKey);
      }

      // Backstop for keystrokes whose target is outside the player (focus lost
      // to <body>): consume them while the player is open.
      function onWindowKey(event) {
        if (event.composedPath().includes(host)) {
          return;
        }
        event.stopImmediatePropagation();
        if (event.type !== "keydown") {
          if (isSpaceKey(event)) {
            if (spaceOwnerAt(event) === "player") {
              event.preventDefault();
            }
            spaceOwner = null;
          }
          return;
        }
        if (isSpaceKey(event) && !(event.repeat && spaceOwner)) {
          spaceOwner = spaceOwnerNow(event);
        }
        if (event.key === "Escape") {
          handleEscape(event);
        } else if (event.key === "Tab") {
          event.preventDefault();
          ui.focusInitial();
        } else if (isSpace(event)) {
          event.preventDefault();
          if (!event.repeat && !event.isComposing) {
            dispatch("toggle");
          }
        }
      }
      for (const type of ["keydown", "keyup"]) {
        on(view, type, onWindowKey, true);
      }

      on(doc, "focusin", (event) => {
        if (closed || event.target === host) {
          return;
        }
        if (adapter && adapter.blockingPromptVisible()) {
          close("native-prompt");
          return;
        }
        ui.restoreFocus();
      }, true);

      // --- Visibility, prompts ---------------------------------------------------------

      on(doc, "visibilitychange", () => {
        const visible = doc.visibilityState !== "hidden";
        visuals.setVisible(visible);
        ui.setIdleSuspended(!visible);
        syncLyricsClock();
        if (visible && adapter) {
          adapter.refresh();
        }
      });

      if (doc.body && typeof view.MutationObserver === "function") {
        bodyObserver = new view.MutationObserver(() => {
          if (!host.isConnected && !closed) {
            (doc.body || root).appendChild(host);
          }
          checkPrompt();
        });
        bodyObserver.observe(doc.body, { childList: true });
      }

      const reducedQuery = view.matchMedia ? view.matchMedia("(prefers-reduced-motion: reduce)") : null;
      if (reducedQuery && reducedQuery.addEventListener) {
        on(reducedQuery, "change", (event) => ui.setReducedMotion(event.matches));
      }

      // --- Close ---------------------------------------------------------------------

      function close(reason) {
        if (closed) {
          return;
        }
        flushWrites();
        ui.settleQueue();
        closed = true;
        generation += 1;
        // SoundCloud's own prompts and a switched-off player need the page now;
        // leaving fullscreen is a transition of its own.
        const wasFullscreen = doc.fullscreenElement === host;
        const instant = wasFullscreen || ["native-prompt", "native-popup", "disabled", "fullscreen-exit"].includes(reason);
        if (wasFullscreen) {
          doc.exitFullscreen().catch(() => {});
        }
        for (const off of listeners) {
          off();
        }
        listeners.length = 0;
        for (const id of timers) {
          view.clearTimeout(id);
        }
        timers.clear();
        if (bodyObserver) {
          bodyObserver.disconnect();
          bodyObserver = null;
        }
        if (sampleCanvas) {
          sampleCanvas.width = 0;
          sampleCanvas = null;
        }
        colorCache.clear();
        queue.close(reason === "native-popup");
        lyrics.stop();
        syncLyricsClock();
        const leaveMs = instant ? 0 : ui.leave();
        let removeTimer = null;
        const remove = () => {
          view.clearTimeout(removeTimer);
          finishClosing = null;
          visuals.dispose();
          ui.destroy();
          // Last, so a returning scrollbar does not resize the fading player.
          if (restore.overflowValue) {
            root.style.setProperty("overflow", restore.overflowValue, restore.overflowPriority);
          } else {
            root.style.removeProperty("overflow");
          }
        };
        if (leaveMs) {
          finishClosing = remove;
          removeTimer = view.setTimeout(remove, leaveMs);
        } else {
          remove();
        }
        if (view.scrollX !== restore.scrollX || view.scrollY !== restore.scrollY) {
          view.scrollTo(restore.scrollX, restore.scrollY);
        }
        if (session === api) {
          session = null;
        }
        restoreWindow();
        if (reason !== "navigate" && reason !== "native-prompt" && reason !== "native-popup") {
          const target =
            restore.focus && restore.focus.isConnected && restore.focus !== doc.body
              ? restore.focus
              : launcher && launcher.isConnected
                ? launcher
                : null;
          if (target && typeof target.focus === "function") {
            refocus = () => {
              if (target.isConnected) {
                target.focus({ preventScroll: true });
              }
            };
            refocus();
          }
        }
        void fsPending;
      }

      const api = {
        onSnapshot,
        applySettings,
        setStill: visuals.setStill,
        close,
        renderSleep: ui.renderSleep,
        renderMini: ui.renderMini,
        notice: ui.showNotice,
        sleepDone: (paused) => ui.showNotice(paused ? "Sleep timer ended. Music paused." : "Sleep timer ended.", SLEEP_NOTICE_MS),
        showControls: () => ui.noteKeyboard(),
        /** Enters fullscreen quietly; needs a click or key press behind it. */
        enterFullscreen: () => {
          if (closed || doc.fullscreenElement === host) {
            return;
          }
          // Hold the entrance on black until the browser's bars are gone and
          // the page has its new size (or fullscreen was refused).
          host.setAttribute("data-fs-wait", "");
          let waiting = true;
          const reveal = () => {
            if (waiting) {
              waiting = false;
              host.removeAttribute("data-fs-wait");
            }
          };
          view.setTimeout(reveal, 1500);
          enterFullscreen(true, (entered) => {
            if (!entered) {
              reveal();
              return;
            }
            view.requestAnimationFrame(() => view.requestAnimationFrame(reveal));
          });
        },
        /** Tests/diagnostics only. */
        debug: () => ({
          generation,
          timers: timers.size,
          listeners: listeners.length,
          inflight,
          pending: { ...pendingPatch },
          local: { ...local },
          view: ui.debug(),
          visuals: visuals.debug(),
          image: { ...imageState },
        }),
      };

      onSnapshot(initialSnap);
      // Part of the player's own entrance.
      setQueue(latest.playerQueue === true, false);
      ui.setKeepControls(latest.playerKeepControls === true);
      ui.setClock(pickClock(latest));
      ui.renderSleep(sleep.state());
      setLyrics(latest.playerLyrics === true && latest.playerQueue !== true, false);
      ui.focusInitial();
      return api;
    }

    // -------------------------------------------------------------------------
    // Public

    function sync(settings) {
      if (destroyed || !settings) {
        return;
      }
      latest = settings;
      // The player is wanted for its bar button, or to open on its own when
      // idle; either one alone keeps it.
      const player = Boolean(settings.enabled && (settings.playerEnabled || settings.playerAutoOpen));
      mini.applySettings(settings);
      if (!wantsMini()) {
        mini.close();
      }
      if (!player) {
        disablePlayer();
      }
      if (!player && !wantsMini()) {
        disable();
        return;
      }
      if (!doc.documentElement) {
        return;
      }
      ensureAdapter();
      placeLauncher();
      placeMiniButton();
      placeBarVolume();
      syncIdleWatch();
      syncMiniButtons();
      if (session) {
        session.applySettings(settings);
      }
    }

    function disablePlayer() {
      endArrival();
      sleep.cancel();
      if (session) {
        session.close("disabled");
        session = null;
      }
      if (finishClosing) {
        finishClosing();
      }
      removeLauncher();
      removeBarVolume();
      syncIdleWatch();
    }

    function disable() {
      disablePlayer();
      mini.close();
      removeMiniButton();
      dropAdapter();
    }

    function destroy() {
      destroyed = true;
      disable();
    }

    /** While a theme colour is dragged, the open player follows without easing. */
    function setStill(next) {
      if (session) {
        session.setStill(next);
      }
    }

    return {
      sync,
      setStill,
      open: openPlayer,
      close: () => session && session.close("api"),
      destroy,
      isOpen: () => Boolean(session),
      /** Tests/diagnostics only. */
      debug: () => ({
        open: Boolean(session),
        session: session ? session.debug() : null,
        adapterObservers: adapter ? adapter.observerCount() : 0,
        launcher: Boolean(launcher && launcher.isConnected),
        barVolume: Boolean(barVolume && barVolume.isConnected),
        miniButton: Boolean(miniButton && miniButton.isConnected),
        mini: mini.debug(),
        autoOpen: idleWatching,
        windowRestore,
      }),
    };
  }

  // Remove nodes an orphaned context may have left (no live controller).
  if (global.document) {
    for (const stray of global.document.querySelectorAll(
      "[data-scx-player-launcher], [data-scx-mini-launcher], [data-scx-bar-volume], #scx-player-host"
    )) {
      stray.remove();
    }
  }

  const controller = createController();
  NS.controller = controller;
  NS.sync = (settings) => controller.sync(settings);
})(typeof globalThis !== "undefined" ? globalThis : self);
