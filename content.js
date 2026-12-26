(function () {
  // The mini player's own window is a blank page: the SoundCloud tab draws it.
  if (window === window.top && location.protocol === "about:") {
    return;
  }
  const {
    HERO_BACKGROUND_STYLES,
    HERO_WAVEFORM_STYLES,
    DEFAULTS,
    NATIVE_SCHEME_KEY,
    applyDocumentTheme,
    applyDocumentFeatureClasses,
    featureClassesNeedPaint,
    applyDocumentRadius,
    applyDocumentHero,
    paintDocumentFont,
    loadDocumentFont,
    resolveCustomPalette,
    applyCustomThemeVariables,
    clearCustomThemeVariables,
    desiredHeroClasses,
    heroBackgroundClass,
    heroWaveformClass,
    isCustomThemeId,
    getSettings,
    mergeWithDefaults,
    readPageCache,
    writePageCache,
    onSettingsChanged,
  } = ScxSettings;

  const SETTINGS_MESSAGE = "scx-settings";
  const LIVE_SETTINGS_MESSAGE = "scx-settings-live";
  const STYLE_ID = "scx-extension-css";
  const STYLE_FILES = [
    "styles.css",
    "iframe-player.css",
    "shared/tokens.css",
    "themes.css",
  ];
  const FRAME_PAINT_DELAYS_MS = [0, 50, 150, 400, 800, 1600, 3200];
  /** A frame leaves a change to the page around it, which eases both as one; by then it paints itself. */
  const FRAME_WAIT_MS = 1000;
  /** A new font's files may hold its fade back this long. */
  const FONT_WAIT_MS = 500;
  /** This long after the last step of a colour drag, the open player eases again. */
  const DRAG_REST_MS = 500;
  /** Every setting that shows on the page itself. */
  const LOOK_KEYS = [
    "fullWidth",
    "enlargedQueue",
    "hideArtistTools",
    "hideAvatarPlaceholder",
    "heroBackgroundStyle",
    "heroWaveformStyle",
    "theme",
    "radius",
    "font",
    "enhancedPlayerBar",
    "playerEnabled",
    "miniPlayer",
  ];
  let latestSettings = null;
  let paintingRoot = false;
  let framePaintTimer = 0; // in a frame: its own paint, in case the page's never comes
  let fontTurns = 0;
  let fontPending = 0; // the font wait that may still paint, 0 for none
  let easeLateFont = false; // the font was changed here, not found on page load
  let stillTimer = 0;

  function readStyleText() {
    return (
      globalThis.__scxStyleText ||
      (document.getElementById(STYLE_ID) &&
        document.getElementById(STYLE_ID).textContent) ||
      ""
    );
  }

  function installStyle(doc, css) {
    if (!doc || !doc.documentElement || !css) {
      return false;
    }
    let el = doc.getElementById(STYLE_ID);
    if (!el) {
      el = doc.createElement("style");
      el.id = STYLE_ID;
      doc.documentElement.appendChild(el);
    }
    if (el.textContent !== css) {
      el.textContent = css;
    }
    return true;
  }

  function inheritStyleFromParent() {
    if (window === window.top) {
      return false;
    }
    try {
      const parentEl = window.top.document.getElementById(STYLE_ID);
      const css = parentEl && parentEl.textContent;
      if (!css) {
        return false;
      }
      globalThis.__scxStyleText = css;
      return installStyle(document, css);
    } catch {
      return false;
    }
  }

  function persistExtensionStyles() {
    const root = document.documentElement;
    if (!root) {
      return;
    }
    new MutationObserver(() => {
      const css = readStyleText();
      if (css && !document.getElementById(STYLE_ID)) {
        installStyle(document, css);
      }
    }).observe(root, { childList: true, subtree: true });
  }

  function ensureExtensionStyles() {
    inheritStyleFromParent();
    if (document.getElementById(STYLE_ID) && globalThis.__scxStyleText) {
      return Promise.resolve();
    }
    if (globalThis.__scxStylesLoading) {
      return globalThis.__scxStylesLoading;
    }
    globalThis.__scxStylesLoading = Promise.all(
      STYLE_FILES.map((file) =>
        fetch(chrome.runtime.getURL(file)).then((response) => {
          if (!response.ok) {
            throw new Error(`Failed to load ${file}`);
          }
          return response.text();
        })
      )
    )
      .then((chunks) => {
        const css = chunks.join("\n");
        globalThis.__scxStyleText = css;
        installStyle(document, css);
        if (latestSettings && window === window.top) {
          paintSameOriginFrames(latestSettings);
          broadcastSettings(latestSettings);
        }
      })
      .catch(() => {
        globalThis.__scxStylesLoading = null;
      });
    return globalThis.__scxStylesLoading;
  }

  function rootNeedsPaint(root, settings) {
    if (featureClassesNeedPaint(root, settings)) {
      return true;
    }
    const wantHero = new Set(desiredHeroClasses(settings));
    for (const id of HERO_BACKGROUND_STYLES) {
      if (id === "default") {
        continue;
      }
      const name = heroBackgroundClass(id);
      if (root.classList.contains(name) !== wantHero.has(name)) {
        return true;
      }
    }
    for (const id of HERO_WAVEFORM_STYLES) {
      if (id === "default") {
        continue;
      }
      const name = heroWaveformClass(id);
      if (root.classList.contains(name) !== wantHero.has(name)) {
        return true;
      }
    }
    return false;
  }

  function paintRoot(root, settings) {
    if (!root) {
      return;
    }

    applyDocumentFeatureClasses(settings, { root });
    const active = Boolean(settings.enabled);
    const theme = active ? settings.theme : "default";
    applyDocumentTheme(theme, { root });
    if (active && isCustomThemeId(theme)) {
      applyCustomThemeVariables(root, settings);
    } else {
      clearCustomThemeVariables(root);
    }
    applyDocumentHero(root, settings);
    globalThis.__scxSyncHeroCover(root, settings);
    applyDocumentRadius(settings.radius, { active, root });
    paintDocumentFont(root, settings, {
      getSettings: () => latestSettings,
      onLoaded: (next) => {
        if (window === window.top) {
          paintSameOriginFrames(next);
        }
      },
      ease: (apply) => {
        if (easeLateFont && root === document.documentElement && !playerOpen()) {
          globalThis.__scxPageEase.easePageNext(apply);
        } else {
          apply();
        }
      },
    });
  }

  function paintSameOriginFrames(settings) {
    if (window !== window.top) {
      return;
    }
    const css = readStyleText();
    for (const iframe of document.querySelectorAll("iframe")) {
      globalThis.__scxWatchIframeCoverResize(iframe);
      try {
        const doc = iframe.contentDocument;
        if (doc && doc.documentElement) {
          installStyle(doc, css);
          paintRoot(doc.documentElement, settings);
        }
      } catch {
        /* cross-origin */
      }
    }
  }

  function broadcastSettings(settings) {
    const payload = {
      type: SETTINGS_MESSAGE,
      settings,
      css: readStyleText(),
    };
    for (const iframe of document.querySelectorAll("iframe")) {
      try {
        iframe.contentWindow.postMessage(payload, "*");
      } catch {
        /* frame not ready */
      }
    }
  }

  function scheduleFramePaint() {
    if (window !== window.top) {
      return;
    }
    for (const delay of FRAME_PAINT_DELAYS_MS) {
      setTimeout(() => {
        // A change about to ease paints the frames itself, with the page.
        if (!latestSettings || changeWaiting()) {
          return;
        }
        paintSameOriginFrames(latestSettings);
        broadcastSettings(latestSettings);
      }, delay);
    }
  }

  globalThis.__scxScheduleFramePaint = scheduleFramePaint;

  function watchSpaNavigation() {
    if (window !== window.top) {
      return;
    }
    function onNav() {
      if (!latestSettings) {
        return;
      }
      scheduleFramePaint();
    }
    window.addEventListener("popstate", onNav);
    const historyObj = window.history;
    if (historyObj) {
      for (const method of ["pushState", "replaceState"]) {
        const original = historyObj[method];
        if (typeof original !== "function") {
          continue;
        }
        historyObj[method] = function scxSpaFramePaint() {
          const result = original.apply(this, arguments);
          onNav();
          return result;
        };
      }
    }
  }

  /** Standalone player lives in the top document only (content/player/). */
  function syncPlayer(settings) {
    const player = globalThis.__scxPlayer;
    if (player && typeof player.sync === "function") {
      try {
        player.sync(settings);
      } catch {
        /* the player must never break theming */
      }
    }
  }

  function playerOpen() {
    const player = globalThis.__scxPlayer;
    return Boolean(player && player.controller && player.controller.isOpen());
  }

  function changeWaiting() {
    return fontPending > 0 || globalThis.__scxPageEase.isWaiting();
  }

  function setLatest(settings) {
    latestSettings = mergeWithDefaults(settings);
    globalThis.__scxLatestSettings = latestSettings;
  }

  /** What the settings make the page look like; equal means nothing to see. */
  function lookOf(settings) {
    if (!settings.enabled) {
      return "off";
    }
    const palette = isCustomThemeId(settings.theme) ? resolveCustomPalette(settings) : null;
    return JSON.stringify([LOOK_KEYS.map((key) => settings[key]), palette]);
  }

  /** While a colour is dragged, the open player follows it without easing. */
  function holdPlayer(dragged) {
    const player = globalThis.__scxPlayer;
    clearTimeout(stillTimer);
    if (player && player.controller) {
      player.controller.setStill(dragged);
      if (dragged) {
        stillTimer = setTimeout(() => player.controller.setStill(false), DRAG_REST_MS);
      }
    }
  }

  /** A setting was changed while this page was open: ease to it. */
  function changeSettings(settings) {
    const before = latestSettings;
    setLatest(settings);
    if (window !== window.top) {
      clearTimeout(framePaintTimer);
      framePaintTimer = setTimeout(() => {
        framePaintTimer = 0;
        paintLatest();
      }, FRAME_WAIT_MS);
      return;
    }
    if (lookOf(before) === lookOf(latestSettings)) {
      if (!changeWaiting()) {
        paintLatest();
      }
      return;
    }
    // Only the custom colours differ: a drag. Another window hears of one only
    // through what the popup saves on the way, so any such change counts.
    const { theme, customPalette } = latestSettings;
    const dragged =
      theme === "custom" &&
      isCustomThemeId(before.theme) &&
      lookOf({ ...before, theme, customPalette }) === lookOf(latestSettings);
    holdPlayer(dragged);
    // Over the open player the page can't be seen, and the player eases itself.
    if (dragged || playerOpen()) {
      paintLatest();
      return;
    }
    const stays = before.enabled && latestSettings.enabled;
    const moves = {
      layout: stays && before.fullWidth !== latestSettings.fullWidth,
      queue: stays && before.enlargedQueue !== latestSettings.enlargedQueue,
    };
    easeLateFont = true;
    const ease = () => globalThis.__scxPageEase.easePage(paintLatest, moves);
    const font = globalThis.__scxPageEase.isCalm() ? null : loadDocumentFont(latestSettings);
    if (!font) {
      fontPending = 0;
      ease();
      return;
    }
    const turn = (fontPending = ++fontTurns);
    Promise.race([font, new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS))]).then(() => {
      if (turn === fontPending) {
        fontPending = 0;
        ease();
      }
    });
  }

  function applySettings(settings) {
    setLatest(settings);
    paintLatest();
  }

  function paintLatest() {
    paintRoot(document.documentElement, latestSettings);
    if (window !== window.top) {
      return;
    }
    syncPlayer(latestSettings);
    paintSameOriginFrames(latestSettings);
    broadcastSettings(latestSettings);
    scheduleFramePaint();
  }

  function readNativeScheme(body) {
    if (!body || !body.classList) {
      return null;
    }
    if (body.classList.contains("theme-dark")) {
      return "dark";
    }
    if (body.classList.contains("theme-light")) {
      return "light";
    }
    return null;
  }

  function writeNativeScheme(scheme) {
    if (scheme !== "dark" && scheme !== "light") {
      return;
    }
    chrome.storage.local.set({ [NATIVE_SCHEME_KEY]: scheme });
  }

  function watchNativeScheme() {
    if (window !== window.top) {
      return;
    }

    let lastScheme = null;
    let observer = null;

    function publish(body) {
      const scheme = readNativeScheme(body);
      if (!scheme || scheme === lastScheme) {
        return;
      }
      lastScheme = scheme;
      writeNativeScheme(scheme);
    }

    function attach(body) {
      publish(body);
      if (observer) {
        observer.disconnect();
      }
      observer = new MutationObserver(() => publish(body));
      observer.observe(body, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }

    if (document.body) {
      attach(document.body);
      return;
    }

    const rootObserver = new MutationObserver(() => {
      if (!document.body) {
        return;
      }
      rootObserver.disconnect();
      attach(document.body);
    });
    rootObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  function watchChildFrames() {
    if (window !== window.top || !document.documentElement) {
      return;
    }
    document.addEventListener(
      "load",
      (event) => {
        if (event.target && event.target.tagName === "IFRAME" && latestSettings) {
          paintSameOriginFrames(latestSettings);
          broadcastSettings(latestSettings);
        }
      },
      true
    );
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (
            node.nodeName === "IFRAME" ||
            (node.querySelectorAll && node.querySelectorAll("iframe").length)
          ) {
            if (latestSettings) {
              scheduleFramePaint();
            }
            return;
          }
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  function watchOwnRoot() {
    const root = document.documentElement;
    if (!root) {
      return;
    }
    new MutationObserver(() => {
      if (paintingRoot || !latestSettings) {
        return;
      }
      if (!rootNeedsPaint(root, latestSettings)) {
        return;
      }
      paintingRoot = true;
      paintRoot(root, latestSettings);
      paintingRoot = false;
    }).observe(root, { attributes: true, attributeFilter: ["class"] });
  }

  persistExtensionStyles();
  ensureExtensionStyles();

  const alreadyLoaded = Boolean(globalThis.__scxContentLoaded);
  globalThis.__scxWatchHeroCoverArt();
  const cached = readPageCache();
  if (cached) {
    applySettings(cached);
  } else if (!alreadyLoaded) {
    applySettings(window === window.top ? DEFAULTS : mergeWithDefaults(null));
  }

  getSettings().then((settings) => {
    writePageCache(settings);
    applySettings(settings);
  });

  if (alreadyLoaded) {
    return;
  }
  globalThis.__scxContentLoaded = true;

  onSettingsChanged((settings) => {
    writePageCache(settings);
    changeSettings(settings);
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== LIVE_SETTINGS_MESSAGE || !message.settings) {
      return;
    }
    const settings = mergeWithDefaults(message.settings);
    writePageCache(settings);
    changeSettings(settings);
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent && event.source !== window.top) {
      return;
    }
    const data = event.data;
    if (!data || data.type !== SETTINGS_MESSAGE || !data.settings) {
      return;
    }
    if (data.css) {
      globalThis.__scxStyleText = data.css;
      installStyle(document, data.css);
    } else {
      inheritStyleFromParent();
    }
    clearTimeout(framePaintTimer);
    framePaintTimer = 0;
    applySettings(data.settings);
  });

  if (window !== window.top) {
    for (const delay of FRAME_PAINT_DELAYS_MS) {
      setTimeout(() => {
        inheritStyleFromParent();
        if (latestSettings && !framePaintTimer) {
          paintRoot(document.documentElement, latestSettings);
        }
      }, delay);
    }
  }

  watchChildFrames();
  watchOwnRoot();
  watchNativeScheme();
  watchSpaNavigation();
})();
