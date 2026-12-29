/**
 * Mini player — the always-on-top window (Document Picture-in-Picture).
 *
 * Opens and closes the window, gives it the page's theme colours and font,
 * and passes snapshots in and intents out. The browser closes the window by
 * itself when the SoundCloud tab reloads, navigates or closes.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  /** The size each layout opens at; the browser may give another. */
  const SIZES = Object.freeze({
    minimal: Object.freeze({ width: 400, height: 72 }),
    artwork: Object.freeze({ width: 320, height: 320 }),
    lyrics: Object.freeze({ width: 384, height: 232 }),
  });
  /** The theme tokens the window is drawn with. */
  const TOKENS = Object.freeze([
    "--scx-background",
    "--scx-surface-raised",
    "--scx-text",
    "--scx-text-muted",
    "--scx-accent",
    "--scx-focus",
  ]);
  /** SoundCloud's own light and dark, for the Default theme: the tokens above, in order. */
  const NATIVE = Object.freeze({
    dark: Object.freeze(["#111111", "#222222", "#f2f2f2", "#999999", "#ff5500", "#ff5500"]),
    light: Object.freeze(["#f2f2f2", "#f7f7f7", "#121212", "#666666", "#ff5500", "#ff5500"]),
  });
  /** Often enough that a line is not seen to be late. */
  const LYRICS_TICK_MS = 100;
  const SEEK_CONFIRM_MS = 2500;
  const SEEK_CLOSE_SEC = 3;
  /** SoundCloud loads its dialog after the press: waits between looks for it. */
  const PROMPT_CHECKS_MS = [150, 550, 900];

  /**
   * @param {{
   *   document: Document, the page's
   *   read: () => object, the current snapshot
   *   dispatch: (action: string, value?: number) => string,
   *   position: (snap: object) => number, where the track is now, in seconds
   *   promptVisible: () => boolean, whether SoundCloud asks something in the page
   *   onChange: () => void, the window opened or closed
   * }} options
   */
  function createMini(options) {
    const { document: doc } = options;
    const view = doc.defaultView;
    const S = global.ScxSettings;
    let settings = null;
    /** The open window's session, or null. */
    let current = null;
    /** The request on its way: { cancelled }, or null. */
    let opening = null;

    const api = () => view.documentPictureInPicture;
    const supported = () => Boolean(api() && typeof api().requestWindow === "function");

    function createSession(pip) {
      const pipDoc = pip.document;
      const root = doc.documentElement;
      let closed = false;
      let layout = settings.miniPlayerLayout;
      let writes = 0;
      let snap = options.read();
      let pendingSeek = null;
      let lyricsTrack = null;
      let lyricsTimer = 0;
      let promptTimer = 0;
      let fontSource = null;

      const ui = NS.createMiniView({
        document: pipDoc,
        layouts: S.MINI_PLAYER_LAYOUTS,
        labels: S.MINI_PLAYER_LAYOUT_LABELS,
        onIntent,
        onLayout: chooseLayout,
        onLyricsRetry: () => lyrics.load(lyricsQuery(), true),
      });
      const lyrics = NS.createLyrics({
        onChange: (state) => {
          ui.renderLyrics(state);
          syncLyricsClock();
        },
      });

      // --- Theme and font -------------------------------------------------------

      // @font-face only works from the document, not from inside the shadow root.
      const fontStyle = pipDoc.createElement("style");
      const themeObserver = new view.MutationObserver(syncTheme);
      const fontObserver = new view.MutationObserver(syncTheme);

      function syncTheme() {
        if (closed) {
          return;
        }
        const computed = view.getComputedStyle(root);
        const themed = root.classList.contains("scx-theme");
        const light = Boolean(doc.body && doc.body.classList.contains("theme-light"));
        const native = light ? NATIVE.light : NATIVE.dark;
        TOKENS.forEach((name, i) => {
          ui.host.style.setProperty(name, (themed && computed.getPropertyValue(name).trim()) || native[i]);
        });
        ui.host.style.setProperty("--scx-radius-small", computed.getPropertyValue("--scx-radius-small").trim() || "6px");
        pipDoc.documentElement.style.background = ui.host.style.getPropertyValue("--scx-background");
        pipDoc.body.style.fontFamily = view.getComputedStyle(doc.body || root).fontFamily;
        const source = doc.getElementById(S.FONT_STYLE_ID);
        if (source !== fontSource) {
          fontSource = source;
          fontObserver.disconnect();
          if (source) {
            // A font's files arrive after its name.
            fontObserver.observe(source, { childList: true, characterData: true, subtree: true });
          }
        }
        const css = source ? source.textContent : "";
        if (fontStyle.textContent !== css) {
          fontStyle.textContent = css;
        }
      }

      // --- Track ------------------------------------------------------------------

      function position() {
        if (pendingSeek) {
          const arrived = typeof snap.elapsedSec === "number" && Math.abs(snap.elapsedSec - pendingSeek.target) <= SEEK_CLOSE_SEC;
          if (snap.identity === pendingSeek.identity && !arrived && view.performance.now() < pendingSeek.until) {
            return pendingSeek.target;
          }
          pendingSeek = null;
        }
        return options.position(snap);
      }

      function onSnapshot(next) {
        snap = next;
        ui.render(snap, position());
        syncLyrics();
      }

      function onIntent(action, value) {
        const asked = options.promptVisible();
        const result = options.dispatch(action, value);
        if (action === "seek") {
          if (result === "dispatched") {
            pendingSeek = { target: value, identity: snap.identity, until: view.performance.now() + SEEK_CONFIRM_MS };
          }
          ui.setPosition(position());
        }
        if (action === "like" && !asked) {
          showPrompt(0);
        }
      }

      /** Signed out, Like makes SoundCloud ask in its own page: show that page, once. */
      function showPrompt(attempt) {
        pip.clearTimeout(promptTimer);
        promptTimer = pip.setTimeout(() => {
          if (closed) {
            return;
          }
          if (options.promptVisible()) {
            view.focus();
          } else if (attempt + 1 < PROMPT_CHECKS_MS.length) {
            showPrompt(attempt + 1);
          }
        }, PROMPT_CHECKS_MS[attempt]);
      }

      // --- Layout -----------------------------------------------------------------

      function showLayout(next) {
        layout = next;
        ui.setLayout(next);
        syncLyrics();
      }

      function chooseLayout(next) {
        showLayout(next);
        const { width, height } = SIZES[next];
        try {
          // resizeTo counts the window's own title bar.
          pip.resizeTo(width + Math.max(0, pip.outerWidth - pip.innerWidth), height + Math.max(0, pip.outerHeight - pip.innerHeight));
        } catch {
          /* it keeps its size; every layout fits any */
        }
        writes += 1;
        S.setSettings({ miniPlayerLayout: next })
          .catch(() => {})
          .finally(() => {
            writes -= 1;
          });
      }

      // --- Lyrics -----------------------------------------------------------------

      const lyricsQuery = () => ({ identity: snap.identity, title: snap.title, artist: snap.artist, durationSec: snap.durationSec });

      /** Looked up only while the Lyrics layout shows. */
      function syncLyrics() {
        if (layout !== "lyrics" || !snap.hasTrack) {
          if (lyricsTrack) {
            lyricsTrack = null;
            lyrics.stop();
            ui.renderLyrics(lyrics.state());
          }
        } else if (lyricsTrack !== snap.identity) {
          lyricsTrack = snap.identity;
          lyrics.load(lyricsQuery());
        }
        syncLyricsClock();
      }

      function syncLyricsClock() {
        const run = !closed && layout === "lyrics" && lyrics.state().status === "synced" && snap.playbackState === "playing";
        if (run && !lyricsTimer) {
          // The window's own timer: the tab's are slowed while it is hidden.
          lyricsTimer = pip.setInterval(() => ui.setPosition(position()), LYRICS_TICK_MS);
        } else if (!run && lyricsTimer) {
          pip.clearInterval(lyricsTimer);
          lyricsTimer = 0;
        }
      }

      // --- Life -------------------------------------------------------------------

      function end() {
        if (closed) {
          return;
        }
        closed = true;
        pip.removeEventListener("pagehide", end);
        pip.clearTimeout(promptTimer);
        themeObserver.disconnect();
        fontObserver.disconnect();
        lyrics.stop();
        syncLyricsClock();
        ui.host.remove();
        if (current === session) {
          current = null;
        }
        options.onChange();
      }

      const session = {
        onSnapshot,
        applySettings(next) {
          syncTheme();
          // The echo of an earlier choice must not undo a later one.
          if (!writes && next.miniPlayerLayout !== layout) {
            showLayout(next.miniPlayerLayout);
          }
        },
        close() {
          end();
          pip.close();
        },
        debug: () => ({ layout, lyricsTimer: Boolean(lyricsTimer), lyrics: lyrics.state().status }),
      };

      pipDoc.documentElement.lang = "en";
      pipDoc.head.appendChild(fontStyle);
      pipDoc.body.style.margin = "0";
      syncTheme();
      showLayout(layout);
      onSnapshot(snap);
      pipDoc.body.appendChild(ui.host);
      themeObserver.observe(root, { attributes: true, attributeFilter: ["class", "style"] });
      if (doc.body) {
        themeObserver.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
      }
      pip.addEventListener("pagehide", end);
      return session;
    }

    /** Needs a click or key press behind it. @returns {Promise<boolean>} whether the window is open */
    async function open() {
      if (current || opening) {
        return Boolean(current);
      }
      if (!supported() || !settings) {
        return false;
      }
      const request = { cancelled: false };
      opening = request;
      let pip = null;
      try {
        pip = await api().requestWindow({
          ...SIZES[settings.miniPlayerLayout],
          // Without it the browser reopens at the last window's size, whatever is asked.
          preferInitialWindowPlacement: true,
        });
      } catch {
        /* refused: no click behind it, or the browser's own reasons */
      }
      opening = null;
      if (!pip) {
        return false;
      }
      if (request.cancelled) {
        pip.close();
        return false;
      }
      current = createSession(pip);
      options.onChange();
      return true;
    }

    function close() {
      if (opening) {
        opening.cancelled = true;
      }
      if (current) {
        current.close();
      }
    }

    return {
      supported,
      open,
      close,
      isOpen: () => Boolean(current),
      isOpening: () => Boolean(opening),
      onSnapshot: (snap) => current && current.onSnapshot(snap),
      applySettings(next) {
        settings = next;
        if (current) {
          current.applySettings(next);
        }
      },
      /** Tests/diagnostics only. */
      debug: () => ({ open: Boolean(current), opening: Boolean(opening), ...(current ? current.debug() : {}) }),
    };
  }

  NS.createMini = createMini;
})(typeof globalThis !== "undefined" ? globalThis : self);
