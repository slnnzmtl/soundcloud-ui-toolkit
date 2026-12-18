/**
 * Fullscreen player — visuals.
 *
 * One background layer, one optional motion layer and a contrast layer under
 * the foreground. A small registry of built-in effects, each with
 * update / pause / dispose. Drift runs as compositor-only Web Animations on
 * prepainted gradients; only Contours owns a frame loop (throttled, bounded
 * backing store). Nothing animates while paused, hidden or reduced-motion.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const CONTOUR_FPS = 30;
  const CONTOUR_MAX_PIXELS = 1280 * 720;
  const CONTOUR_LINES = 8;
  const CONTOUR_SEGMENTS = 120;
  const BLUR_SURFACE_WIDTH = 112;
  const IMAGE_MAX_EDGE = 2048;
  const TEXT_LUMINANCE = 0.91; // #f5f5f7
  const MIN_TEXT_CONTRAST = 4.5;

  // ---------------------------------------------------------------------------
  // Colour helpers (pure, exported for tests)

  function channel(v) {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }

  function luminance(rgb) {
    return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
  }

  function contrastRatio(l1, l2) {
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  /**
   * Smallest black overlay alpha that keeps light text ≥ 4.5:1 over a
   * background whose brightest areas are approximated from its average.
   */
  function legibilityAlpha(rgb) {
    if (!rgb) {
      return 0;
    }
    // Bright regions are brighter than the average: assume +35% headroom.
    const bright = {
      r: Math.min(255, rgb.r * 1.35 + 18),
      g: Math.min(255, rgb.g * 1.35 + 18),
      b: Math.min(255, rgb.b * 1.35 + 18),
    };
    for (let a = 0; a <= 0.9; a += 0.02) {
      const shaded = { r: bright.r * (1 - a), g: bright.g * (1 - a), b: bright.b * (1 - a) };
      if (contrastRatio(TEXT_LUMINANCE, luminance(shaded)) >= MIN_TEXT_CONTRAST) {
        return Math.round(a * 100) / 100;
      }
    }
    return 0.9;
  }

  function hsl(rgb) {
    const r = rgb.r / 255;
    const g = rgb.g / 255;
    const b = rgb.b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h /= 6;
    }
    return { h, s, l };
  }

  function rgbFromHsl({ h, s, l }) {
    if (s === 0) {
      const v = Math.round(l * 255);
      return { r: v, g: v, b: v };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
      let x = t;
      if (x < 0) x += 1;
      if (x > 1) x -= 1;
      if (x < 1 / 6) return p + (q - p) * 6 * x;
      if (x < 1 / 2) return q;
      if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
      return p;
    };
    return {
      r: Math.round(f(h + 1 / 3) * 255),
      g: Math.round(f(h) * 255),
      b: Math.round(f(h - 1 / 3) * 255),
    };
  }

  /** Glow colour: keep hue, lift dull samples, cap lightness so it stays a glow. */
  function glowColor(rgb) {
    const c = hsl(rgb);
    return rgbFromHsl({ h: c.h, s: Math.min(0.9, Math.max(0.35, c.s)), l: Math.min(0.58, Math.max(0.42, c.l)) });
  }

  /** Dimmer companion tint: neighbouring hue, darker. */
  function companionColor(rgb) {
    const c = hsl(rgb);
    return rgbFromHsl({ h: (c.h + 0.08) % 1, s: Math.min(0.75, Math.max(0.3, c.s * 0.9)), l: Math.min(0.32, Math.max(0.16, c.l * 0.55)) });
  }

  function triplet(rgb) {
    return `${rgb.r} ${rgb.g} ${rgb.b}`;
  }

  function parseCssColor(value) {
    const match = String(value || "").match(/rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/);
    if (match) {
      return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]) };
    }
    const hex = String(value || "").trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      const h = hex[1].length === 3 ? hex[1].replace(/./g, "$&$&") : hex[1];
      return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
    }
    return null;
  }

  // ---------------------------------------------------------------------------

  /**
   * @param {{ layers: HTMLElement, base: HTMLElement, player: HTMLElement, host: HTMLElement }} env
   */
  function createVisuals(env) {
    const doc = env.layers.ownerDocument;
    const view = doc.defaultView;
    const reducedQuery = view.matchMedia ? view.matchMedia("(prefers-reduced-motion: reduce)") : null;

    const state = {
      background: "glow",
      motion: null, // set by the first setSettings so the motion starts once
      speed: 1,
      intensity: 35,
      dim: 45,
      playing: false,
      visible: doc.visibilityState !== "hidden",
      reduced: Boolean(reducedQuery && reducedQuery.matches),
      rgb: null,
      art: null, // decoded drawable for blur
      image: null, // ImageBitmap for "My image"
      imageRgb: null,
      failed: new Set(),
      disposed: false,
    };

    function mk(className, tag) {
      const node = doc.createElement(tag || "div");
      node.className = className;
      return node;
    }

    // Layer nodes (order = paint order)
    const surfaceSlots = [mk("surface"), mk("surface")];
    const surfaceCanvases = surfaceSlots.map((slot) => {
      const canvas = doc.createElement("canvas");
      slot.appendChild(canvas);
      return canvas;
    });
    let surfaceIndex = 0;
    const imageSlot = mk("surface");
    const imageCanvas = doc.createElement("canvas");
    imageSlot.appendChild(imageCanvas);
    const lightSlots = [mk("light"), mk("light")];
    let lightIndex = 0;
    const motionLayer = mk("motion-layer");
    const poolA = mk("pool a");
    const poolB = mk("pool b");
    const contourCanvas = mk("contours", "canvas");
    const scrim = mk("scrim");
    const legible = mk("legible");
    env.layers.append(...surfaceSlots, imageSlot, ...lightSlots, motionLayer, scrim, legible);

    // -------------------------------------------------------------------------
    // Accent fallback

    function accentRgb() {
      const value = view.getComputedStyle(env.host).getPropertyValue("--scx-accent");
      return parseCssColor(value) || { r: 255, g: 85, b: 0 };
    }

    function themeColors() {
      const style = view.getComputedStyle(env.player);
      return {
        accent: parseCssColor(style.getPropertyValue("--p-accent")) || accentRgb(),
        bg: parseCssColor(style.getPropertyValue("--p-bg")) || { r: 17, g: 17, b: 17 },
      };
    }

    function sampleColor() {
      return state.rgb || accentRgb();
    }

    // -------------------------------------------------------------------------
    // Background: effective id (falls back to glow when its source is missing)

    function effectiveBackground() {
      if (state.background === "blur" && !state.art) {
        return "glow";
      }
      if (state.background === "image" && !state.image) {
        return "glow";
      }
      if (state.failed.has(state.background)) {
        return "glow";
      }
      return state.background;
    }

    function paintLight(rgb, instant) {
      const glow = glowColor(rgb);
      const companion = companionColor(rgb);
      const next = lightSlots[1 - lightIndex];
      const current = lightSlots[lightIndex];
      next.style.setProperty("--c", triplet(glow));
      next.style.setProperty("--c2", triplet(companion));
      if (instant) {
        next.style.transition = "none";
        current.style.transition = "none";
      }
      next.classList.add("on");
      current.classList.remove("on");
      if (instant) {
        // Force style flush once, then restore transitions.
        void next.offsetWidth;
        next.style.transition = "";
        current.style.transition = "";
      }
      lightIndex = 1 - lightIndex;
    }

    function hideLight() {
      for (const slot of lightSlots) {
        slot.classList.remove("on");
      }
    }

    function surfaceSize() {
      const w = Math.max(1, env.layers.clientWidth || view.innerWidth);
      const h = Math.max(1, env.layers.clientHeight || view.innerHeight);
      return { w, h };
    }

    /** Cover-fit draw with overscan so blurred edges never show seams. */
    function drawCover(ctx, drawable, cw, ch, srcW, srcH, overscan) {
      const scale = Math.max(cw / srcW, ch / srcH) * (1 + overscan);
      const dw = srcW * scale;
      const dh = srcH * scale;
      ctx.drawImage(drawable, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
    }

    function paintBlur(instant) {
      const art = state.art;
      if (!art) {
        return;
      }
      const { w, h } = surfaceSize();
      const cw = BLUR_SURFACE_WIDTH;
      const ch = Math.max(16, Math.round((BLUR_SURFACE_WIDTH * h) / w));
      const nextIndex = 1 - surfaceIndex;
      const canvas = surfaceCanvases[nextIndex];
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return;
      }
      try {
        ctx.filter = "blur(5px) saturate(1.15)";
        const srcW = art.naturalWidth || art.width;
        const srcH = art.naturalHeight || art.height;
        drawCover(ctx, art, cw, ch, srcW, srcH, 0.18);
        ctx.filter = "none";
      } catch {
        state.failed.add("blur");
        return;
      }
      const next = surfaceSlots[nextIndex];
      const current = surfaceSlots[surfaceIndex];
      if (instant) {
        next.style.transition = "none";
        current.style.transition = "none";
      }
      next.classList.add("on");
      current.classList.remove("on");
      if (instant) {
        void next.offsetWidth;
        next.style.transition = "";
        current.style.transition = "";
      }
      surfaceIndex = nextIndex;
    }

    function hideBlur() {
      for (const slot of surfaceSlots) {
        slot.classList.remove("on");
      }
    }

    function paintImage() {
      const image = state.image;
      if (!image) {
        imageSlot.classList.remove("on");
        return;
      }
      const { w, h } = surfaceSize();
      const dpr = Math.min(view.devicePixelRatio || 1, 1.5);
      let cw = Math.round(w * dpr);
      let ch = Math.round(h * dpr);
      const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(cw, ch));
      cw = Math.max(1, Math.round(cw * scale));
      ch = Math.max(1, Math.round(ch * scale));
      imageCanvas.width = cw;
      imageCanvas.height = ch;
      // The surface canvas is 108% with -4% inset; keep it crisp instead.
      imageCanvas.style.inset = "0";
      imageCanvas.style.width = "100%";
      imageCanvas.style.height = "100%";
      const ctx = imageCanvas.getContext("2d");
      if (!ctx) {
        return;
      }
      try {
        drawCover(ctx, image, cw, ch, image.width, image.height, 0);
      } catch {
        state.failed.add("image");
        imageSlot.classList.remove("on");
        return;
      }
      imageSlot.classList.add("on");
    }

    // -------------------------------------------------------------------------
    // Contrast

    function applyContrast() {
      const bgId = effectiveBackground();
      const themed = bgId === "theme";
      env.host.toggleAttribute("data-ink", themed);
      if (themed) {
        env.host.setAttribute("data-ink", "theme");
      }
      scrim.style.setProperty("--scrim", themed ? "var(--p-bg)" : "#000");
      // Dimming 0–100% → overlay 0–0.82.
      scrim.style.setProperty("--dim", String(Math.round(state.dim * 0.82) / 100));
      let reference = null;
      if (bgId === "blur") {
        reference = state.rgb;
      } else if (bgId === "image") {
        reference = state.imageRgb;
      } else if (bgId === "glow") {
        // Glow peaks around ~46% of the glow colour over near-black.
        const g = glowColor(sampleColor());
        reference = { r: g.r * 0.5, g: g.g * 0.5, b: g.b * 0.5 };
      }
      let needed = themed ? 0 : legibilityAlpha(reference);
      // The user dim layer already darkens; only add what is still missing.
      const dimAlpha = themed ? 0 : (state.dim * 0.82) / 100;
      needed = Math.max(0, 1 - (1 - needed) / (1 - dimAlpha));
      legible.style.setProperty("--legible", String(Math.round(needed * 100) / 100));
    }

    // -------------------------------------------------------------------------
    // Motion: Drift (Web Animations; compositor only)

    let driftAnimations = [];

    function driftColors() {
      if (effectiveBackground() === "theme") {
        const t = themeColors();
        return [t.accent, companionColor(t.accent)];
      }
      const base = sampleColor();
      const lifted = glowColor(base);
      return [lifted, companionColor(base)];
    }

    function startDrift() {
      stopDrift();
      motionLayer.replaceChildren(poolA, poolB);
      const [a, b] = driftColors();
      poolA.style.setProperty("--pa", triplet(a));
      poolB.style.setProperty("--pb", triplet(b));
      if (typeof poolA.animate !== "function") {
        return;
      }
      const easing = "cubic-bezier(.45,.05,.55,.95)";
      driftAnimations = [
        poolA.animate(
          [
            { transform: "translate3d(-14vmax, -9vmax, 0) scale(1)", opacity: 0.85 },
            { transform: "translate3d(-4vmax, -15vmax, 0) scale(1.06)", opacity: 1 },
            { transform: "translate3d(-17vmax, -2vmax, 0) scale(.96)", opacity: 0.75 },
            { transform: "translate3d(-14vmax, -9vmax, 0) scale(1)", opacity: 0.85 },
          ],
          { duration: 28000, iterations: Infinity, easing }
        ),
        poolB.animate(
          [
            { transform: "translate3d(13vmax, 10vmax, 0) scale(1)", opacity: 0.8 },
            { transform: "translate3d(5vmax, 16vmax, 0) scale(.94)", opacity: 0.65 },
            { transform: "translate3d(17vmax, 4vmax, 0) scale(1.05)", opacity: 0.95 },
            { transform: "translate3d(13vmax, 10vmax, 0) scale(1)", opacity: 0.8 },
          ],
          { duration: 43000, iterations: Infinity, easing }
        ),
      ];
      for (const anim of driftAnimations) {
        anim.updatePlaybackRate(state.speed);
      }
      syncRunning();
    }

    function recolorDrift() {
      if (!driftAnimations.length) {
        return;
      }
      const [a, b] = driftColors();
      poolA.style.setProperty("--pa", triplet(a));
      poolB.style.setProperty("--pb", triplet(b));
    }

    function stopDrift() {
      for (const anim of driftAnimations) {
        anim.cancel();
      }
      driftAnimations = [];
    }

    // -------------------------------------------------------------------------
    // Motion: Contours (Canvas 2D, throttled, bounded)

    const contour = {
      ctx: null,
      raf: 0,
      lastDraw: 0,
      lastTick: 0,
      phase: 0,
      width: 0,
      height: 0,
      strokes: [],
      lineWidth: 1,
    };

    function sizeContours() {
      const { w, h } = surfaceSize();
      const dpr = view.devicePixelRatio || 1;
      let cw = w * dpr;
      let ch = h * dpr;
      const scale = Math.min(1, Math.sqrt(CONTOUR_MAX_PIXELS / (cw * ch)));
      cw = Math.max(1, Math.round(cw * scale));
      ch = Math.max(1, Math.round(ch * scale));
      contourCanvas.width = cw;
      contourCanvas.height = ch;
      contour.width = cw;
      contour.height = ch;
      contour.lineWidth = Math.max(1, (cw / w) * 1.1);
      contour.ctx = contourCanvas.getContext("2d");
      prepareStrokes();
    }

    function prepareStrokes() {
      const accent = effectiveBackground() === "theme" ? themeColors().accent : glowColor(sampleColor());
      const strokes = [];
      for (let k = 0; k < CONTOUR_LINES; k += 1) {
        // Inner lines dimmer, outer lines a touch brighter; lit by the accent.
        const t = k / (CONTOUR_LINES - 1);
        const alpha = (0.22 + 0.5 * t) * 0.9;
        const mix = 0.35 + 0.45 * (1 - t);
        const r = Math.round(accent.r + (255 - accent.r) * mix);
        const g = Math.round(accent.g + (255 - accent.g) * mix);
        const b = Math.round(accent.b + (255 - accent.b) * mix);
        strokes.push(`rgba(${r},${g},${b},${alpha.toFixed(3)})`);
      }
      contour.strokes = strokes;
    }

    function drawContours() {
      const ctx = contour.ctx;
      if (!ctx) {
        return;
      }
      const w = contour.width;
      const h = contour.height;
      const t = contour.phase;
      const min = Math.min(w, h);
      // Invisible centre on a slow Lissajous path around the cover.
      const cx = w * (0.5 + 0.06 * Math.sin(t * 0.11));
      const cy = h * (0.46 + 0.05 * Math.sin(t * 0.083 + 1.3));
      const base = min * 0.36;
      const gap = min * 0.052;
      ctx.clearRect(0, 0, w, h);
      ctx.lineWidth = contour.lineWidth;
      const step = (Math.PI * 2) / CONTOUR_SEGMENTS;
      for (let k = 0; k < CONTOUR_LINES; k += 1) {
        const radius = base + gap * k * (1 + k * 0.06);
        const p1 = t * 0.21 + k * 0.37;
        const p2 = t * 0.13 - k * 0.29;
        const p3 = t * 0.07 + k * 0.51;
        ctx.strokeStyle = contour.strokes[k];
        ctx.beginPath();
        for (let i = 0; i <= CONTOUR_SEGMENTS; i += 1) {
          const a = i * step;
          const wobble =
            1 +
            0.075 * Math.sin(2 * a + p1) +
            0.045 * Math.sin(3 * a - p2) +
            0.025 * Math.sin(5 * a + p3);
          const r = radius * wobble;
          // Slightly wide ellipse to follow the landscape frame.
          const x = cx + Math.cos(a) * r * 1.32;
          const y = cy + Math.sin(a) * r;
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }
    }

    function contourFrame(now) {
      contour.raf = 0;
      if (!contoursShouldRun()) {
        return;
      }
      contour.raf = view.requestAnimationFrame(contourFrame);
      if (now - contour.lastDraw < 1000 / CONTOUR_FPS - 2) {
        return;
      }
      // Clamp dt so a stall never produces a jump.
      const dt = Math.min(100, now - (contour.lastTick || now));
      contour.lastTick = now;
      contour.lastDraw = now;
      contour.phase += (dt / 1000) * state.speed;
      try {
        drawContours();
      } catch {
        state.failed.add("contours");
        stopContours();
        contourCanvas.remove();
      }
    }

    function contoursShouldRun() {
      return (
        !state.disposed &&
        state.motion === "contours" &&
        !state.failed.has("contours") &&
        state.playing &&
        state.visible &&
        !state.reduced
      );
    }

    function startContours() {
      if (state.failed.has("contours")) {
        return;
      }
      motionLayer.replaceChildren(contourCanvas);
      sizeContours();
      try {
        drawContours();
      } catch {
        state.failed.add("contours");
        contourCanvas.remove();
        return;
      }
      syncRunning();
    }

    function stopContours() {
      if (contour.raf) {
        view.cancelAnimationFrame(contour.raf);
        contour.raf = 0;
      }
    }

    function releaseContours() {
      stopContours();
      contourCanvas.width = 0;
      contourCanvas.height = 0;
      contour.ctx = null;
    }

    // -------------------------------------------------------------------------
    // Running state (play/pause, visibility, reduced motion)

    function syncRunning() {
      const run = state.playing && state.visible && !state.reduced;
      for (const anim of driftAnimations) {
        if (run && anim.playState !== "running") {
          anim.play();
        } else if (!run && anim.playState === "running") {
          anim.pause();
        }
      }
      if (state.motion === "contours") {
        if (contoursShouldRun()) {
          if (!contour.raf) {
            contour.lastTick = 0;
            contour.raf = view.requestAnimationFrame(contourFrame);
          }
        } else {
          stopContours();
        }
      }
    }

    function applyMotion(previous) {
      if (previous === state.motion) {
        return;
      }
      if (previous === "drift") {
        stopDrift();
      }
      if (previous === "contours") {
        releaseContours();
      }
      motionLayer.replaceChildren();
      if (state.motion === "drift") {
        startDrift();
      } else if (state.motion === "contours") {
        startContours();
      }
    }

    function applyBackground(instant) {
      const id = effectiveBackground();
      env.player.setAttribute("data-bg", id);
      if (id === "glow") {
        paintLight(sampleColor(), instant);
      } else {
        hideLight();
      }
      if (id === "blur") {
        paintBlur(instant);
      } else {
        hideBlur();
      }
      if (id === "image") {
        paintImage();
      } else {
        imageSlot.classList.remove("on");
      }
      applyContrast();
      recolorDrift();
      if (state.motion === "contours" && contour.ctx) {
        prepareStrokes();
        if (!contour.raf) {
          try {
            drawContours();
          } catch {
            /* keep static background */
          }
        }
      }
    }

    function applyMotionLevels() {
      motionLayer.style.setProperty("--intensity", String(Math.min(1, state.intensity / 100 + 0.05)));
      for (const anim of driftAnimations) {
        anim.updatePlaybackRate(state.speed);
      }
    }

    // -------------------------------------------------------------------------
    // Public API

    function setSettings(next) {
      const prevBackground = effectiveBackground();
      const prevMotion = state.motion;
      state.background = next.playerBackground;
      state.motion = next.playerMotion;
      env.player.setAttribute("data-motion", state.motion);
      state.speed = next.playerSpeed;
      state.intensity = next.playerIntensity;
      state.dim = next.playerDim;
      applyMotionLevels();
      applyMotion(prevMotion);
      if (effectiveBackground() !== prevBackground) {
        applyBackground(false);
      } else {
        applyContrast();
      }
    }

    function setColor(rgb) {
      state.rgb = rgb || null;
      if (effectiveBackground() === "glow") {
        paintLight(sampleColor(), false);
      }
      applyContrast();
      recolorDrift();
      if (contour.ctx) {
        prepareStrokes();
      }
    }

    function setArt(drawable) {
      const before = effectiveBackground();
      state.art = drawable || null;
      if (effectiveBackground() === "blur") {
        paintBlur(before !== "blur");
        if (before !== "blur") {
          applyBackground(false);
        }
      } else if (before !== effectiveBackground()) {
        applyBackground(false);
      }
    }

    function setImage(bitmap, rgb) {
      if (state.image && state.image !== bitmap && typeof state.image.close === "function") {
        state.image.close();
      }
      state.image = bitmap || null;
      state.imageRgb = rgb || null;
      state.failed.delete("image");
      applyBackground(true);
    }

    function setPlaying(playing) {
      state.playing = Boolean(playing);
      syncRunning();
    }

    function setVisible(visible) {
      state.visible = Boolean(visible);
      syncRunning();
    }

    function setReduced(reduced) {
      state.reduced = Boolean(reduced);
      syncRunning();
    }

    let resizeTimer = 0;
    function onResize() {
      if (resizeTimer) {
        view.clearTimeout(resizeTimer);
      }
      resizeTimer = view.setTimeout(() => {
        resizeTimer = 0;
        if (state.disposed) {
          return;
        }
        const id = effectiveBackground();
        if (id === "blur") {
          paintBlur(true);
        } else if (id === "image") {
          paintImage();
        }
        if (state.motion === "contours" && contour.ctx) {
          sizeContours();
          try {
            drawContours();
          } catch {
            /* ignore */
          }
        }
      }, 150);
    }

    function onReducedChange(event) {
      setReduced(event.matches);
    }

    view.addEventListener("resize", onResize);
    if (reducedQuery && reducedQuery.addEventListener) {
      reducedQuery.addEventListener("change", onReducedChange);
    }

    function dispose() {
      if (state.disposed) {
        return;
      }
      state.disposed = true;
      stopDrift();
      releaseContours();
      if (resizeTimer) {
        view.clearTimeout(resizeTimer);
      }
      view.removeEventListener("resize", onResize);
      if (reducedQuery && reducedQuery.removeEventListener) {
        reducedQuery.removeEventListener("change", onReducedChange);
      }
      if (state.image && typeof state.image.close === "function") {
        state.image.close();
      }
      state.image = null;
      state.art = null;
      for (const canvas of [...surfaceCanvases, imageCanvas]) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }

    // Initial frame
    applyBackground(true);

    return {
      setSettings,
      setColor,
      setArt,
      setImage,
      setPlaying,
      setVisible,
      setReduced,
      isReduced: () => state.reduced,
      effectiveBackground,
      dispose,
      debug: () => ({
        contourRaf: Boolean(contour.raf),
        driftAnimations: driftAnimations.length,
        driftRunning: driftAnimations.filter((a) => a.playState === "running").length,
        background: effectiveBackground(),
        legible: legible.style.getPropertyValue("--legible"),
        contourSize: [contourCanvas.width, contourCanvas.height],
      }),
    };
  }

  NS.createVisuals = createVisuals;
  NS.color = Object.freeze({
    luminance,
    contrastRatio,
    legibilityAlpha,
    glowColor,
    companionColor,
    parseCssColor,
  });
})(typeof globalThis !== "undefined" ? globalThis : self);
