(function () {
  const {
    THEME_GROUPS,
    RADII,
    RADIUS_LABELS,
    HERO_BACKGROUND_STYLES,
    HERO_WAVEFORM_STYLES,
    FONTS,
    FONT_CATEGORIES,
    CUSTOM_PALETTE_KEYS,
    DEFAULT_CUSTOM_PALETTE,
    MAX_CUSTOM_PRESETS,
    CUSTOM_PRESET_LABEL_MAX_LENGTH,
    resolveCustomPalette,
    NATIVE_SCHEME_KEY,
    getSettings,
    setSettings,
    sanitizeTheme,
    sanitizeRadius,
    normalizeHexColor,
    customPalettesEqual,
    isCompleteCustomPaletteInput,
    sanitizeCustomPalette,
    createCustomPreset,
    findCatalogTheme,
    findCustomPreset,
    isCustomThemeId,
    isSavedCustomThemeId,
    applyDocumentTheme,
    applyDocumentRadius,
    paintDocumentFont,
    applyCustomThemeVariables,
    clearCustomThemeVariables,
    readPresetSourcePalette,
    sanitizeHeroBackgroundStyle,
    sanitizeHeroWaveformStyle,
    heroStylesForTheme,
    sanitizeFont,
    onSettingsChanged,
  } = ScxSettings;
  const LivePreview = globalThis.ScxLivePreview;

  const COVER_PERMISSION_PENDING_KEY = "scxCoverPermissionPending";
  const COVER_HOST_DECLINED_KEY = "scxCoverHostDeclined";
  const COVER_HOST_PERMISSION = "https://*.sndcdn.com/*";
  const COVER_HOST_SETTLED_MESSAGE = "scx-cover-host-settled";

  const switches = [
    { id: "full-width", key: "fullWidth" },
    { id: "enlarged-queue", key: "enlargedQueue" },
    { id: "hide-artist-tools", key: "hideArtistTools" },
    { id: "hide-avatar-placeholder", key: "hideAvatarPlaceholder" },
    { id: "enhanced-player-bar", key: "enhancedPlayerBar" },
    { id: "player-enabled", key: "playerEnabled" },
    { id: "player-auto-open", key: "playerAutoOpen" },
  ];

  const appearanceSelects = [
    {
      id: "hero-background-style",
      key: "heroBackgroundStyle",
      sanitize: sanitizeHeroBackgroundStyle,
    },
    {
      id: "hero-waveform-style",
      key: "heroWaveformStyle",
      sanitize: sanitizeHeroWaveformStyle,
    },
    {
      id: "ui-font",
      key: "font",
      sanitize: sanitizeFont,
    },
    {
      id: "ui-radius",
      key: "radius",
      sanitize: sanitizeRadius,
    },
  ];

  const HERO_STYLE_LABELS = {
    default: "Default",
    accent: "Accent",
    text: "Text",
    transparent: "Transparent",
    cover: "Cover",
  };

  /** Exaggerated so neighbouring steps read as different 10px corner icons. */
  const RADIUS_ICON_PX = { none: 0, small: 3, medium: 5, large: 7.5, xlarge: 10 };

  /** Panel chrome colors the theme accent must stay readable against. */
  const CHROME_CARD = "#131519";
  const CHROME_TEXT = "#f1f3f5";
  const CHROME_INK = "#0d0e11";
  const MIN_ACCENT_CONTRAST = 3;

  const COLOR_FIELD_LABELS = {
    background: "Background",
    surface: "Surface",
    text: "Text",
    accent: "Accent",
  };

  const body = document.getElementById("control-center-body");
  const enabledInput = document.getElementById("extension-enabled");
  const themeList = document.getElementById("theme-list");
  const customPanel = document.getElementById("custom-theme-panel");
  const customReset = document.getElementById("custom-reset");
  const customSave = document.getElementById("custom-save");
  const customActions = document.getElementById("custom-actions");
  const presetActions = document.getElementById("preset-actions");
  const presetName = document.getElementById("preset-name");
  const presetDelete = document.getElementById("preset-delete");
  const themeName = document.getElementById("theme-name");
  const fontSelect = document.getElementById("ui-font");

  const CUSTOM_PALETTE_PERSIST_MS = 220;
  const LIVE_SETTINGS_MESSAGE = "scx-settings-live";

  let nativeScheme = "light";
  let currentSettings = null;
  let lastPresetTheme = "midnight";
  let customPaletteDraft = null;
  let customPalettePersistTimer = null;
  let customPaletteSaveInFlight = false;
  let initialHeroBackgroundStyle = "default";
  let initialHeroWaveformStyle = "default";

  function rememberInitialHeroStyles(settings) {
    if (!settings) {
      return;
    }
    initialHeroBackgroundStyle = sanitizeHeroBackgroundStyle(
      settings.heroBackgroundStyle
    );
    initialHeroWaveformStyle = sanitizeHeroWaveformStyle(
      settings.heroWaveformStyle
    );
  }

  function isCustomPaletteSyncStale(settings) {
    if (!customPaletteDraft) {
      return false;
    }
    if (customPalettePersistTimer || customPaletteSaveInFlight) {
      return !customPalettesEqual(settings.customPalette, customPaletteDraft);
    }
    return false;
  }

  function luminance(hex) {
    const channel = (offset) => {
      const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  }

  function contrast(a, b) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  /** Borrow the theme accent for "on" states; too-dark accents fall back to text. */
  function applyChromeAccent() {
    const root = document.documentElement;
    const themed = normalizeHexColor(
      getComputedStyle(root).getPropertyValue("--scx-accent")
    );
    const accent =
      themed && contrast(themed, CHROME_CARD) >= MIN_ACCENT_CONTRAST
        ? themed
        : CHROME_TEXT;
    const ink =
      contrast(accent, CHROME_INK) >= contrast(accent, "#ffffff")
        ? CHROME_INK
        : "#ffffff";
    root.style.setProperty("--cp-accent", accent);
    root.style.setProperty("--cp-on-accent", ink);
  }

  /** Theme tokens on <html> drive the live preview; the chrome stays neutral. */
  function applyPopupChrome(settings) {
    const next = settings || currentSettings;
    if (!next) {
      return;
    }
    currentSettings = next;
    const theme = next.enabled ? next.theme : "default";
    applyDocumentTheme(theme, {
      includeDefault: true,
      nativeScheme,
    });
    if (isCustomThemeId(theme)) {
      applyCustomThemeVariables(document.documentElement, next);
    } else {
      clearCustomThemeVariables(document.documentElement);
    }
    applyDocumentRadius(next.radius, { active: true });
    // Loads the face only: <html> has no scx-enabled, so the override rule
    // never matches and just the font select is set in the chosen font.
    paintDocumentFont(document.documentElement, next, {
      preview: true,
      getSettings: () => currentSettings,
    });
    const font = FONTS.find((entry) => entry.id === sanitizeFont(next.font));
    if (font && font.family) {
      fontSelect.style.setProperty("--cp-font-sample", `"${font.family}"`);
    } else {
      fontSelect.style.removeProperty("--cp-font-sample");
    }
    applyChromeAccent();
    LivePreview.paint(next);
  }

  function setBodyActive(active) {
    body.classList.toggle("control-center__body--disabled", !active);
    body.inert = !active;
    body.querySelectorAll("input, button, select").forEach((el) => {
      el.disabled = !active;
    });
    document.getElementById("extension-enabled-label").textContent = active
      ? "Enabled"
      : "Disabled";
    syncSavePresetButton(currentSettings);
  }

  function syncSwitch(input, enabled) {
    input.checked = enabled;
    input.setAttribute("aria-checked", enabled ? "true" : "false");
  }

  /** Last catalog or saved theme: the starting point when Custom is picked. */
  function rememberPresetTheme(themeId) {
    if (themeId !== "custom") {
      lastPresetTheme = sanitizeTheme(themeId, currentPresets());
    }
  }

  function currentPresets() {
    return (currentSettings && currentSettings.customPresets) || [];
  }

  /** Appearance fields are a <select> or a segmented radio group. */
  function readFieldValue(field) {
    if (field.tagName === "SELECT") {
      return field.value;
    }
    const checked = field.querySelector("input:checked");
    return checked ? checked.value : "";
  }

  function writeFieldValue(field, value) {
    if (field.tagName === "SELECT") {
      field.value = value;
      return;
    }
    field.querySelectorAll("input").forEach((input) => {
      input.checked = input.value === value;
    });
  }

  function syncAppearanceSelects(settings) {
    appearanceSelects.forEach(({ id, key, sanitize }) => {
      writeFieldValue(document.getElementById(id), sanitize(settings[key]));
    });
    document.getElementById("hero-cover-hint").hidden =
      settings.heroBackgroundStyle !== "cover";
  }

  function paletteFromLastPreset() {
    const preset = findCustomPreset(currentPresets(), lastPresetTheme);
    if (preset) {
      return { ...preset.palette };
    }
    const catalogId = isSavedCustomThemeId(lastPresetTheme)
      ? "midnight"
      : sanitizeTheme(lastPresetTheme);
    return readPresetSourcePalette(
      catalogId,
      document.documentElement,
      { nativeScheme }
    );
  }

  function clearCustomPaletteTimer() {
    if (customPalettePersistTimer) {
      clearTimeout(customPalettePersistTimer);
      customPalettePersistTimer = null;
    }
  }

  function applyCustomPaletteLocal(palette) {
    customPaletteDraft = palette;
    currentSettings = {
      ...(currentSettings || {}),
      theme: "custom",
      customPalette: palette,
    };
    syncThemeUi(currentSettings);
    applyPopupChrome(currentSettings);
    broadcastLiveSettings();
  }

  function persistCustomPalette(palette) {
    customPaletteSaveInFlight = true;
    return setSettings({
      theme: "custom",
      customPalette: palette,
    })
      .then((settings) => {
        currentSettings = settings;
        if (customPalettesEqual(palette, settings.customPalette)) {
          customPaletteDraft = null;
        }
        applyPopupChrome(settings);
        return settings;
      })
      .finally(() => {
        customPaletteSaveInFlight = false;
      });
  }

  /**
   * @param {object} rawPalette
   * @param {{ immediate?: boolean, syncUi?: boolean }} [options]
   */
  function commitCustomPalette(rawPalette, options) {
    if (!isCompleteCustomPaletteInput(rawPalette)) {
      if (currentSettings && currentSettings.customPalette) {
        syncCustomFields(currentSettings.customPalette);
      }
      return Promise.resolve();
    }
    const palette = sanitizeCustomPalette(rawPalette);
    applyCustomPaletteLocal(palette);
    if (options && options.syncUi) {
      syncCustomFields(palette);
    }
    if (options && options.immediate) {
      clearCustomPaletteTimer();
      return persistCustomPalette(palette);
    }
    clearCustomPaletteTimer();
    customPalettePersistTimer = setTimeout(() => {
      customPalettePersistTimer = null;
      persistCustomPalette(customPaletteDraft);
    }, CUSTOM_PALETTE_PERSIST_MS);
    return Promise.resolve();
  }

  function activateCustomFromPreset() {
    return commitCustomPalette(paletteFromLastPreset(), {
      immediate: true,
      syncUi: true,
    }).then(syncAllControls);
  }

  function setSwatchColors(tile, colors) {
    tile.style.setProperty("--swatch-ground", colors.ground);
    tile.style.setProperty("--swatch-ring", colors.ring);
    tile.style.setProperty("--swatch-dot", colors.dot);
  }

  /** Select the active swatch and show the matching name / preset / custom tools. */
  function syncThemeUi(settings) {
    const active =
      settings.theme === "custom"
        ? "custom"
        : sanitizeTheme(settings.theme, settings.customPresets);
    rememberPresetTheme(active);
    themeList.querySelectorAll('input[name="theme"]').forEach((input) => {
      input.checked = input.value === active;
    });

    const preset = findCustomPreset(settings.customPresets, active);
    const catalog = findCatalogTheme(active);
    themeName.hidden = !catalog;
    themeName.textContent = catalog ? catalog.theme.label : "";
    presetActions.hidden = !preset;
    if (preset && document.activeElement !== presetName) {
      presetName.value = preset.label;
    }
    customActions.hidden = active !== "custom";
    customPanel.hidden = Boolean(catalog);
  }

  function readCustomFieldsFromDom() {
    const palette = {};
    for (const key of CUSTOM_PALETTE_KEYS) {
      const colorInput = document.getElementById(`custom-color-${key}`);
      const hexInput = document.getElementById(`custom-hex-${key}`);
      palette[key] =
        normalizeHexColor(hexInput && hexInput.value) ||
        normalizeHexColor(colorInput && colorInput.value);
    }
    return palette;
  }

  function syncCustomFields(palette) {
    for (const key of CUSTOM_PALETTE_KEYS) {
      const colorInput = document.getElementById(`custom-color-${key}`);
      const hexInput = document.getElementById(`custom-hex-${key}`);
      const value = palette[key];
      if (colorInput && value) {
        colorInput.value = value;
      }
      if (hexInput) {
        hexInput.value = value || "";
        hexInput.setAttribute("aria-invalid", value ? "false" : "true");
      }
    }
  }

  function broadcastLiveSettings(settings) {
    const payload = settings || currentSettings;
    if (!payload || typeof chrome === "undefined" || !chrome.tabs) {
      return;
    }
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id || !String(tab.url || "").includes("soundcloud.com")) {
        return;
      }
      chrome.tabs
        .sendMessage(tab.id, {
          type: LIVE_SETTINGS_MESSAGE,
          settings: { ...payload },
        })
        .catch(() => {});
    });
  }

  function flushCustomPalettePersist() {
    clearCustomPaletteTimer();
    if (!customPaletteDraft) {
      return Promise.resolve(currentSettings);
    }
    return persistCustomPalette(customPaletteDraft);
  }

  function createColorField(key) {
    const row = document.createElement("div");
    row.className = "custom-theme__field";

    const label = document.createElement("label");
    label.className = "custom-theme__label";
    label.htmlFor = `custom-color-${key}`;
    label.textContent = COLOR_FIELD_LABELS[key];

    const well = document.createElement("div");
    well.className = "custom-theme__well";

    const colorInput = document.createElement("input");
    colorInput.type = "color";
    colorInput.id = `custom-color-${key}`;
    colorInput.className = "custom-theme__color";
    colorInput.value = DEFAULT_CUSTOM_PALETTE[key];

    const hexInput = document.createElement("input");
    hexInput.type = "text";
    hexInput.id = `custom-hex-${key}`;
    hexInput.className = "custom-theme__hex";
    hexInput.inputMode = "text";
    hexInput.autocomplete = "off";
    hexInput.spellcheck = false;
    hexInput.setAttribute("aria-label", `${COLOR_FIELD_LABELS[key]} hex`);
    hexInput.placeholder = "#rrggbb";

    colorInput.addEventListener("input", () => {
      hexInput.value = colorInput.value;
      commitCustomPalette(readCustomFieldsFromDom());
    });

    hexInput.addEventListener("change", () => {
      const normalized = normalizeHexColor(hexInput.value);
      if (!normalized) {
        hexInput.setAttribute("aria-invalid", "true");
        return;
      }
      colorInput.value = normalized;
      hexInput.value = normalized;
      commitCustomPalette(readCustomFieldsFromDom());
    });

    well.append(colorInput, hexInput);
    row.append(label, well);
    return row;
  }

  function renderCustomFields() {
    const fragment = document.createDocumentFragment();
    CUSTOM_PALETTE_KEYS.forEach((key) => {
      fragment.appendChild(createColorField(key));
    });
    customPanel.replaceChildren(fragment);
  }

  /**
   * One tile of the theme grid: a native radio behind a color swatch.
   * @param {{ id: string, label: string }} theme
   * @param {{ ground: string, ring: string, dot: string } | null} colors
   *   null renders the "Custom" pencil tile.
   */
  function createThemeSwatch(theme, colors) {
    const label = document.createElement("label");
    label.className = "swatch";
    label.title = theme.label;

    const input = document.createElement("input");
    input.className = "swatch__input";
    input.type = "radio";
    input.name = "theme";
    input.id = `theme-${theme.id}`;
    input.value = theme.id;
    input.setAttribute("aria-label", theme.label);

    const tile = document.createElement("span");
    tile.className = "swatch__tile";
    tile.setAttribute("aria-hidden", "true");
    if (colors) {
      setSwatchColors(tile, colors);
      const dot = document.createElement("span");
      dot.className = "swatch__dot";
      tile.appendChild(dot);
    } else {
      label.classList.add("swatch--custom");
      label.title = "Custom: start from the current colors";
      tile.innerHTML =
        '<svg class="swatch__pencil" width="14" height="14" viewBox="0 0 14 14"><path d="M2 12l.6-2.8L9.6 2.2l2.2 2.2-7 7z"/></svg>';
    }

    label.append(input, tile);
    return label;
  }

  function renameCustomPreset(id, label) {
    const nextLabel = String(label || "")
      .trim()
      .slice(0, CUSTOM_PRESET_LABEL_MAX_LENGTH);
    const presets = currentPresets().map((preset) => {
      if (preset.id !== id) {
        return preset;
      }
      return {
        ...preset,
        label: nextLabel || preset.label,
      };
    });
    return setSettings({ customPresets: presets }).then(syncAllControls);
  }

  let coverPermissionSettled = false;
  let coverPermissionRequestInFlight = false;

  function hideCoverPermissionPrompt() {
    const root = document.getElementById("cover-permission-prompt");
    if (root) {
      root.hidden = true;
    }
  }

  function clearCoverPermissionPending() {
    chrome.storage.local.remove(COVER_PERMISSION_PENDING_KEY);
    const root = document.getElementById("cover-permission-prompt");
    if (root && !root.hidden) {
      coverPermissionSettled = true;
      coverPermissionRequestInFlight = false;
      hideCoverPermissionPrompt();
    }
  }

  function showCoverPermissionPrompt() {
    const root = document.getElementById("cover-permission-prompt");
    const allowBtn = document.getElementById("cover-permission-allow");
    const cancelBtn = document.getElementById("cover-permission-cancel");
    if (!root || !allowBtn || !cancelBtn) {
      return;
    }
    coverPermissionSettled = false;
    coverPermissionRequestInFlight = false;
    allowBtn.disabled = false;
    cancelBtn.disabled = false;
    root.hidden = false;
    allowBtn.focus();
  }

  function settleCoverHostPermission(granted) {
    if (coverPermissionSettled) {
      return;
    }
    coverPermissionSettled = true;
    coverPermissionRequestInFlight = false;
    hideCoverPermissionPrompt();
    try {
      chrome.runtime.sendMessage({
        type: COVER_HOST_SETTLED_MESSAGE,
        granted: Boolean(granted),
      });
    } catch {
      /* extension context gone */
    }
  }

  function resumeCoverHostPermission() {
    return new Promise((resolve) => {
      chrome.permissions.contains(
        { origins: [COVER_HOST_PERMISSION] },
        (granted) => {
          if (granted) {
            coverPermissionSettled = false;
            settleCoverHostPermission(true);
            resolve();
            return;
          }
          showCoverPermissionPrompt();
          resolve();
        }
      );
    });
  }

  function beginCoverHostPermission(fallbackStyle, patch) {
    chrome.storage.local.set(
      {
        [COVER_PERMISSION_PENDING_KEY]: {
          fallbackHeroBackgroundStyle: fallbackStyle || null,
          patch: patch || null,
        },
      },
      () => {
        resumeCoverHostPermission();
      }
    );
  }

  function maybeShowPendingCoverPermission() {
    return new Promise((resolve) => {
      chrome.storage.local.get(
        [COVER_PERMISSION_PENDING_KEY, COVER_HOST_DECLINED_KEY],
        (result) => {
          if (!result[COVER_PERMISSION_PENDING_KEY]) {
            resolve();
            return;
          }
          if (result[COVER_HOST_DECLINED_KEY]) {
            clearCoverPermissionPending();
            resolve();
            return;
          }
          resumeCoverHostPermission().then(resolve);
        }
      );
    });
  }

  const IDLE_PERMISSION = { permissions: ["idle"] };
  const IDLE_PERMISSION_ASK = "Allow it to notice when you are busy in other windows.";
  let idleRequestInFlight = false;

  /**
   * Lets the player see whether the computer as a whole is idle, so it never
   * opens while someone works in another window or on another desktop. It
   * needs a click behind it; Chrome shows no prompt for it. Without it the
   * player opens only while its own window has the focus. (With it, a single
   * screen still needs that window in front; several screens do not.)
   */
  function requestIdlePermission() {
    const row = document.getElementById("player-idle-permission");
    const text = document.getElementById("player-idle-permission-text");
    if (!chrome.permissions || typeof chrome.permissions.request !== "function") {
      return;
    }
    // Chrome's own reason, so a refusal can be told from a bug.
    const refused = (reason) => {
      text.textContent = `Chrome did not allow it${reason ? `: ${reason}` : "."}`;
      row.hidden = !idlePermissionWanted(currentSettings);
    };
    try {
      idleRequestInFlight = true;
      chrome.permissions.request(IDLE_PERMISSION, (granted) => {
        const error = chrome.runtime.lastError;
        idleRequestInFlight = false;
        if (granted) {
          row.hidden = true;
        } else {
          refused(error && error.message);
        }
      });
    } catch (error) {
      idleRequestInFlight = false;
      refused(error.message);
    }
  }

  function idlePermissionWanted(settings) {
    return Boolean(settings && settings.playerAutoOpen);
  }

  /** The Allow row shows while idle opening is on and the permission is missing. */
  function syncIdlePermission(settings) {
    const row = document.getElementById("player-idle-permission");
    if (!row) {
      return;
    }
    if (!idlePermissionWanted(settings) || !chrome.permissions || typeof chrome.permissions.contains !== "function") {
      row.hidden = true;
      return;
    }
    chrome.permissions.contains(IDLE_PERMISSION, (granted) => {
      void chrome.runtime.lastError;
      // A request is on its way: its answer decides, not this older look.
      if (idleRequestInFlight) {
        return;
      }
      if (row.hidden !== Boolean(granted)) {
        document.getElementById("player-idle-permission-text").textContent = IDLE_PERMISSION_ASK;
      }
      row.hidden = Boolean(granted);
    });
  }

  function bindCoverPermissionPrompt() {
    const allowBtn = document.getElementById("cover-permission-allow");
    const cancelBtn = document.getElementById("cover-permission-cancel");
    if (!allowBtn || !cancelBtn) {
      return;
    }
    allowBtn.addEventListener("click", () => {
      chrome.permissions.request(
        { origins: [COVER_HOST_PERMISSION] },
        (granted) => {
          settleCoverHostPermission(Boolean(granted));
        }
      );
      coverPermissionRequestInFlight = true;
      allowBtn.disabled = true;
      cancelBtn.disabled = true;
    });
    cancelBtn.addEventListener("click", () => {
      settleCoverHostPermission(false);
    });
  }

  function themeChangePlan(themeId) {
    const next = sanitizeTheme(themeId, currentPresets());
    const hero = heroStylesForTheme(next);
    const persistPatch = { theme: next };
    if (hero && initialHeroWaveformStyle === "default") {
      persistPatch.heroWaveformStyle = hero.heroWaveformStyle;
    }
    let needsCoverGrant = false;
    let clearsPending = false;
    if (hero && initialHeroBackgroundStyle === "default") {
      clearsPending = true;
      if (hero.heroBackgroundStyle === "cover") {
        needsCoverGrant = true;
      } else {
        persistPatch.heroBackgroundStyle = hero.heroBackgroundStyle;
      }
    }
    return { next, persistPatch, needsCoverGrant, clearsPending };
  }

  function applyThemeChoice(themeId) {
    const plan = themeChangePlan(themeId);
    rememberPresetTheme(plan.next);

    function applyThemePatch(patch) {
      if (currentSettings) {
        previewThemePatch(patch);
      }
      setSettings(patch).then(syncAllControls);
      if (plan.clearsPending) {
        clearCoverPermissionPending();
      }
    }

    function previewThemePatch(patch) {
      if (!currentSettings) {
        return;
      }
      currentSettings = { ...currentSettings, ...patch };
      syncAppearanceSelects(currentSettings);
      syncThemeUi(currentSettings);
      syncCustomFields(resolveCustomPalette(currentSettings));
      applyPopupChrome(currentSettings);
      broadcastLiveSettings(currentSettings);
    }

    if (!plan.needsCoverGrant) {
      applyThemePatch(plan.persistPatch);
      return;
    }

    chrome.permissions.contains(
      { origins: [COVER_HOST_PERMISSION] },
      (granted) => {
        if (granted) {
          applyThemePatch({
            ...plan.persistPatch,
            heroBackgroundStyle: "cover",
          });
          return;
        }
        chrome.storage.local.get(COVER_HOST_DECLINED_KEY, (result) => {
          if (result[COVER_HOST_DECLINED_KEY]) {
            applyThemePatch({
              ...plan.persistPatch,
              heroBackgroundStyle: "accent",
            });
            return;
          }
          previewThemePatch(plan.persistPatch);
          beginCoverHostPermission("accent", plan.persistPatch);
        });
      }
    );
  }

  let renderedPresetsKey = null;

  /** Catalog themes, then saved presets, then the Custom tile. */
  function renderThemeList(customPresets) {
    const presets = Array.isArray(customPresets) ? customPresets : [];
    const key = JSON.stringify(presets);
    if (key === renderedPresetsKey) {
      return;
    }
    renderedPresetsKey = key;

    const fragment = document.createDocumentFragment();
    THEME_GROUPS.forEach((group) => {
      group.themes.forEach((theme) => {
        const colors = theme.swatches;
        fragment.appendChild(
          createThemeSwatch(theme, {
            ground: colors[0],
            ring: colors.length > 2 ? colors[1] : "#ffffff",
            dot: colors[colors.length - 1],
          })
        );
      });
    });
    presets.forEach((preset) => {
      fragment.appendChild(
        createThemeSwatch(preset, {
          ground: preset.palette.background,
          ring: preset.palette.text,
          dot: preset.palette.accent,
        })
      );
    });
    fragment.appendChild(
      createThemeSwatch({ id: "custom", label: "Custom" }, null)
    );
    themeList.replaceChildren(fragment);
  }

  function syncSavePresetButton(settings) {
    if (!customSave) {
      return;
    }
    const count = (settings && settings.customPresets
      ? settings.customPresets
      : []
    ).length;
    const atCap = count >= MAX_CUSTOM_PRESETS;
    customSave.disabled =
      !settings || !settings.enabled || atCap;
    customSave.title = atCap
      ? `Maximum of ${MAX_CUSTOM_PRESETS} saved presets`
      : "";
  }

  function deleteCustomPreset(id) {
    const presets = currentPresets().filter((preset) => preset.id !== id);
    const patch = { customPresets: presets };
    if (currentSettings && currentSettings.theme === id) {
      patch.theme = "default";
      lastPresetTheme = "default";
    }
    return setSettings(patch).then(syncAllControls);
  }

  function saveCustomPreset() {
    flushCustomPalettePersist().then((settings) => {
      const current = settings || currentSettings;
      if (!current) {
        return;
      }
      const existing = current.customPresets || [];
      if (existing.length >= MAX_CUSTOM_PRESETS) {
        return;
      }
      const palette = sanitizeCustomPalette(
        customPaletteDraft || current.customPalette
      );
      const preset = createCustomPreset(palette, existing);
      lastPresetTheme = preset.id;
      return setSettings({
        theme: preset.id,
        customPresets: [...existing, preset],
      }).then((saved) => {
        syncAllControls(saved);
        presetName.focus();
        presetName.select();
      });
    });
  }

  /**
   * Fill a role="radiogroup" mount with segmented radio options.
   * @param {string} mountId
   * @param {{ value: string, label: string, content?: Node, wide?: boolean }[]} options
   */
  function renderSegmented(mountId, options) {
    const fragment = document.createDocumentFragment();
    options.forEach(({ value, label, content, wide }) => {
      const option = document.createElement("label");
      option.className = "segmented__option";
      option.classList.toggle("segmented__option--wide", Boolean(wide));

      const input = document.createElement("input");
      input.className = "segmented__input";
      input.type = "radio";
      input.name = mountId;
      input.value = value;

      const chip = document.createElement("span");
      chip.className = "segmented__chip";
      if (content) {
        chip.appendChild(content);
        option.title = label;
        input.setAttribute("aria-label", label);
      } else {
        chip.textContent = label;
      }

      option.append(input, chip);
      fragment.appendChild(option);
    });
    document.getElementById(mountId).replaceChildren(fragment);
  }

  function renderHeroOptions() {
    const toOption = (value) => ({ value, label: HERO_STYLE_LABELS[value] });
    renderSegmented("hero-background-style", HERO_BACKGROUND_STYLES.map(toOption));
    renderSegmented("hero-waveform-style", HERO_WAVEFORM_STYLES.map(toOption));
  }

  function renderRadiusOptions() {
    renderSegmented(
      "ui-radius",
      RADII.map((id) => {
        const label = RADIUS_LABELS[id] || id;
        if (id === "default") {
          return {
            value: id,
            label: `${label} (SoundCloud's own)`,
            content: document.createTextNode("Auto"),
            wide: true,
          };
        }
        const corner = document.createElement("span");
        corner.className = "segmented__corner";
        corner.style.borderTopLeftRadius = `${RADIUS_ICON_PX[id]}px`;
        return { value: id, label, content: corner };
      })
    );
  }

  function renderFontSelect() {
    const select = document.getElementById("ui-font");
    if (!select) {
      return;
    }
    const fragment = document.createDocumentFragment();
    FONT_CATEGORIES.forEach((category) => {
      const fonts = FONTS.filter((font) => font.category === category.id);
      if (!fonts.length) {
        return;
      }
      const group = document.createElement("optgroup");
      group.label = category.label;
      fonts.forEach((font) => {
        const option = document.createElement("option");
        option.value = font.id;
        option.textContent = font.label;
        group.appendChild(option);
      });
      fragment.appendChild(group);
    });
    select.replaceChildren(fragment);
  }

  /** The idle delay picker: shown only while "Open the player when idle" is on. */
  function syncAutoOpenDelay(settings) {
    const select = document.getElementById("player-auto-open-delay");
    if (!select.options.length) {
      for (const minutes of ScxSettings.PLAYER_AUTO_OPEN_DELAYS) {
        const option = document.createElement("option");
        option.value = String(minutes);
        option.textContent = minutes < 1 ? `${Math.round(minutes * 60)} sec` : `${minutes} min`;
        select.appendChild(option);
      }
    }
    select.value = String(settings.playerAutoOpenDelay);
    select.hidden = !settings.playerAutoOpen;
    syncIdlePermission(settings);
  }

  function syncAllControls(settings) {
    currentSettings = settings;
    const active = Boolean(settings.enabled);
    syncSwitch(enabledInput, active);

    switches.forEach(({ id, key }) => {
      syncSwitch(document.getElementById(id), Boolean(settings[key]));
    });

    syncAppearanceSelects(settings);
    syncAutoOpenDelay(settings);
    renderThemeList(settings.customPresets);
    syncThemeUi(settings);
    syncCustomFields(resolveCustomPalette(settings));
    setBodyActive(active);
    applyPopupChrome(settings);
    broadcastLiveSettings();
  }

  function bindControls() {
    enabledInput.addEventListener("change", () => {
      const active = enabledInput.checked;
      syncSwitch(enabledInput, active);
      setBodyActive(active);
      setSettings({ enabled: active }).then(applyPopupChrome);
    });

    switches.forEach(({ id, key }) => {
      const input = document.getElementById(id);
      input.addEventListener("change", () => {
        const enabled = input.checked;
        syncSwitch(input, enabled);
        if (currentSettings) {
          currentSettings = { ...currentSettings, [key]: enabled };
          LivePreview.paint(currentSettings);
          LivePreview.hit(key);
          syncAutoOpenDelay(currentSettings);
        }
        if (key === "playerAutoOpen" && enabled) {
          requestIdlePermission();
        }
        setSettings({ [key]: enabled });
      });
    });

    const autoOpenDelay = document.getElementById("player-auto-open-delay");
    autoOpenDelay.addEventListener("change", () => {
      const minutes = Number(autoOpenDelay.value);
      if (currentSettings) {
        currentSettings = { ...currentSettings, playerAutoOpenDelay: minutes };
      }
      setSettings({ playerAutoOpenDelay: minutes });
    });

    appearanceSelects.forEach(({ id, key, sanitize }) => {
      const field = document.getElementById(id);
      field.addEventListener("change", () => {
        const value = sanitize(readFieldValue(field));
        const previousHero =
          currentSettings && currentSettings.heroBackgroundStyle;
        if (
          key === "heroBackgroundStyle" &&
          value === "cover" &&
          previousHero !== "cover"
        ) {
          writeFieldValue(field, sanitize(previousHero));
          beginCoverHostPermission(null, { heroBackgroundStyle: "cover" });
          return;
        }
        if (currentSettings) {
          currentSettings = { ...currentSettings, [key]: value };
          syncAppearanceSelects(currentSettings);
          applyPopupChrome(currentSettings);
          LivePreview.hit(key);
          broadcastLiveSettings(currentSettings);
        }
        setSettings({ [key]: value }).then(applyPopupChrome);
        if (key === "heroBackgroundStyle" && value !== "cover") {
          clearCoverPermissionPending();
        }
      });
    });

    themeList.addEventListener("change", (event) => {
      const input = event.target;
      if (input.value === "custom") {
        activateCustomFromPreset();
        return;
      }
      applyThemeChoice(input.value);
    });

    presetName.maxLength = CUSTOM_PRESET_LABEL_MAX_LENGTH;
    presetName.addEventListener("change", () => {
      const preset = findCustomPreset(
        currentPresets(),
        currentSettings && currentSettings.theme
      );
      if (!preset) {
        return;
      }
      const label = presetName.value.trim();
      presetName.value = label || preset.label;
      if (label && label !== preset.label) {
        renameCustomPreset(preset.id, label);
      }
    });

    presetDelete.addEventListener("click", () => {
      deleteCustomPreset(currentSettings.theme).then(() => {
        themeList.querySelector("input:checked")?.focus();
      });
    });

    customReset.addEventListener("click", () => {
      flushCustomPalettePersist().then(() =>
        setSettings({
          theme: "custom",
          customPalette: { ...DEFAULT_CUSTOM_PALETTE },
        }).then(syncAllControls)
      );
    });

    customSave.addEventListener("click", () => {
      saveCustomPreset();
    });
  }

  function loadNativeScheme() {
    return new Promise((resolve) => {
      chrome.storage.local.get(NATIVE_SCHEME_KEY, (result) => {
        const value = result[NATIVE_SCHEME_KEY];
        nativeScheme = value === "dark" || value === "light" ? value : "light";
        resolve(nativeScheme);
      });
    });
  }

  function onNativeSchemeChanged() {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes[NATIVE_SCHEME_KEY]) {
        return;
      }
      const value = changes[NATIVE_SCHEME_KEY].newValue;
      nativeScheme = value === "dark" || value === "light" ? value : "light";
      applyPopupChrome();
    });
  }

  renderHeroOptions();
  renderRadiusOptions();
  renderFontSelect();
  renderThemeList([]);
  renderCustomFields();
  // --- Standalone player: local background image -------------------------------

  bindControls();
  bindCoverPermissionPrompt();
  document.getElementById("player-idle-permission-allow").addEventListener("click", requestIdlePermission);
  onNativeSchemeChanged();
  Promise.all([getSettings(), loadNativeScheme()]).then(([settings]) => {
    rememberInitialHeroStyles(settings);
    syncAllControls(settings);
    maybeShowPendingCoverPermission()
      .then(() => globalThis.__scxMaybeShowWhatsNew())
      .then((shown) => {
        if (!shown) {
          globalThis.__scxMaybeShowReviewPrompt();
        }
      });
  });
  onSettingsChanged((settings) => {
    if (isCustomPaletteSyncStale(settings)) {
      return;
    }
    syncAllControls(settings);
  });

  window.addEventListener("pagehide", () => {
    flushCustomPalettePersist();
    const root = document.getElementById("cover-permission-prompt");
    if (
      root &&
      !root.hidden &&
      !coverPermissionSettled &&
      !coverPermissionRequestInFlight
    ) {
      settleCoverHostPermission(false);
    }
  });
})();
