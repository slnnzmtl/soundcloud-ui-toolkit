/**
 * Live preview: paints the schematic SoundCloud page in the popup.
 * Colors come from the --scx-* tokens on <html>; this only sets the
 * layout/hero state and briefly outlines the region a setting affects.
 */
(function (global) {
  const HIT_MS = 900;
  const WAVE = [
    8, 12, 17, 10, 20, 24, 16, 21, 26, 18, 12, 16, 22, 25, 17, 10, 14, 21, 18, 24,
    26, 20, 13, 9, 16, 21, 17, 22, 14, 10, 18, 24, 16, 12, 8, 13, 17, 10, 15, 22,
  ];
  const RADIUS_PX = {
    default: 3,
    none: 0,
    small: 2,
    medium: 4,
    large: 7,
    xlarge: 10,
  };
  const FLAGS = [
    "fullWidth",
    "enlargedQueue",
    "hideArtistTools",
    "hideAvatarPlaceholder",
    "enhancedPlayerBar",
    "playerEnabled",
  ];
  const REGION_BY_SETTING = {
    fullWidth: "page",
    enlargedQueue: "queue",
    hideArtistTools: "nav",
    hideAvatarPlaceholder: "hero",
    enhancedPlayerBar: "bar",
    playerEnabled: "bar",
    heroBackgroundStyle: "hero",
    heroWaveformStyle: "hero",
  };

  const root = document.getElementById("live-preview");
  const wave = document.getElementById("live-preview-wave");
  let hitTimer = null;

  WAVE.forEach((height) => {
    const bar = document.createElement("span");
    bar.style.height = `${height}px`;
    wave.appendChild(bar);
  });

  /** Disabled toolkit = stock SoundCloud: no flags, default hero and rounding. */
  function paint(settings) {
    const on = Boolean(settings.enabled);
    FLAGS.forEach((key) => {
      root.toggleAttribute(
        `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
        on && Boolean(settings[key])
      );
    });
    root.dataset.heroBg = on ? settings.heroBackgroundStyle : "default";
    root.dataset.heroElements = on ? settings.heroWaveformStyle : "default";
    const radius = RADIUS_PX[on ? settings.radius : "default"];
    root.style.setProperty("--mini-radius", `${radius}px`);
  }

  function hit(settingKey) {
    const region = REGION_BY_SETTING[settingKey];
    if (!region) {
      return;
    }
    clearTimeout(hitTimer);
    root.querySelectorAll("[data-region]").forEach((el) => {
      el.classList.toggle("is-hit", el.dataset.region === region);
    });
    hitTimer = setTimeout(() => {
      root
        .querySelectorAll(".is-hit")
        .forEach((el) => el.classList.remove("is-hit"));
    }, HIT_MS);
  }

  global.ScxLivePreview = Object.freeze({ paint, hit });
})(typeof globalThis !== "undefined" ? globalThis : self);
