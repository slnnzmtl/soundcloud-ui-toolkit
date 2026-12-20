/**
 * Standalone player — visuals.
 *
 * One background layer, one optional motion layer and a contrast layer under
 * the foreground. A small registry of built-in effects, each with
 * update / pause / dispose. Drift runs as compositor-only Web Animations on
 * prepainted gradients. Contours (SVG paths, sharp at any pixel density) and
 * the Winamp-style painters share one throttled frame loop. One motion fades
 * into the next. Nothing animates while paused, hidden or reduced-motion.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const FRAME_FPS = 30;
  /** Channel spread (0–255) below which a cover sample counts as grey. */
  const NEUTRAL_SPREAD = 18;
  const CONTOUR_LINES = 16;
  const CONTOUR_MAJOR = 4; // every fourth line is heavier
  const CONTOUR_POINTS = 72;
  const MOTION_OUT_MS = 160;
  const MOTION_IN_MS = 450;
  /**
   * Drift's pools of light. Size in vmax; x and y are [centre, reach] in % of the
   * window; seconds are one way across, up and through the fade. They share no
   * common period, so the picture never visibly repeats.
   */
  const POOLS = Object.freeze([
    { size: 78, x: [-24, 20], y: [-14, 16], seconds: [13.7, 18.5, 23], alpha: 0.55 },
    { size: 89, x: [25, 18], y: [16, 20], seconds: [20.9, 15, 29], alpha: 0.6 },
    { size: 53, x: [20, 26], y: [-20, 14], seconds: [16.5, 10.8, 19], alpha: 0.34 },
    { size: 45, x: [-22, 22], y: [20, 18], seconds: [11.6, 24.2, 17], alpha: 0.3 },
  ]);
  const SVG_NS = "http://www.w3.org/2000/svg";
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

  function mix(from, to, amount) {
    const part = (key) => Math.round(from[key] + (to[key] - from[key]) * amount);
    return { r: part("r"), g: part("g"), b: part("b") };
  }

  /** The same for theme colours: how much of the theme's ground keeps its text ≥ 4.5:1. */
  function groundAlpha(text, ground, rgb) {
    const ink = luminance(text);
    for (let a = 0; a < 0.9; a += 0.02) {
      if (contrastRatio(ink, luminance(mix(rgb, ground, a))) >= MIN_TEXT_CONTRAST) {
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

  /**
   * A sample with no hue of its own: black, white or grey artwork, or colours
   * that average out. Lifting its saturation would paint it red (hue 0), so the
   * glow colours leave it grey. Same spread as the cover sampler's own test.
   */
  function isNeutral(rgb) {
    return Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b) < NEUTRAL_SPREAD;
  }

  /** Glow colour: keep hue, lift dull samples, cap lightness so it stays a glow. */
  function glowColor(rgb) {
    const c = hsl(rgb);
    const s = isNeutral(rgb) ? 0 : Math.min(0.9, Math.max(0.35, c.s));
    return rgbFromHsl({ h: c.h, s, l: Math.min(0.58, Math.max(0.42, c.l)) });
  }

  /** Dimmer companion tint: neighbouring hue, darker. */
  function companionColor(rgb) {
    const c = hsl(rgb);
    const s = isNeutral(rgb) ? 0 : Math.min(0.75, Math.max(0.3, c.s * 0.9));
    return rgbFromHsl({ h: (c.h + 0.08) % 1, s, l: Math.min(0.32, Math.max(0.16, c.l * 0.55)) });
  }

  /** The glow colour, its hue pulled towards another the shortest way round, at most `reach` of a turn. */
  function pullHue(rgb, hue, reach, lightness) {
    const c = hsl(glowColor(rgb));
    const turn = ((hue - c.h + 1.5) % 1) - 0.5;
    const shift = Math.max(-reach, Math.min(reach, turn));
    return rgbFromHsl({ h: (c.h + shift + 1) % 1, s: Math.min(0.75, c.s), l: lightness });
  }

  /** Haze above the horizon: pulled towards violet. */
  function hazeColor(rgb) {
    return pullHue(rgb, 0.69, 0.36, 0.6);
  }

  /** Drift's warm accent: pulled towards rose. */
  function roseColor(rgb) {
    return pullHue(rgb, 0.94, 0.3, 0.52);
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
      colors: "cover",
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
    const pools = POOLS.map(({ size }) => {
      const pool = mk("pool");
      pool.style.setProperty("--size", `${size}vmax`);
      return pool;
    });
    const contourSvg = doc.createElementNS(SVG_NS, "svg");
    contourSvg.setAttribute("class", "contours");
    contourSvg.setAttribute("fill", "none");
    const contourPaths = Array.from({ length: CONTOUR_LINES }, () =>
      contourSvg.appendChild(doc.createElementNS(SVG_NS, "path"))
    );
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
      const bg = parseCssColor(style.getPropertyValue("--p-bg")) || { r: 17, g: 17, b: 17 };
      const text = parseCssColor(style.getPropertyValue("--p-text")) || { r: 242, g: 242, b: 242 };
      return {
        accent: parseCssColor(style.getPropertyValue("--p-accent")) || accentRgb(),
        bg,
        text,
        light: luminance(bg) > luminance(text),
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

    /** Theme colours also set the ground and the text, except over the user's own image. */
    function isThemed() {
      return state.colors === "theme" && effectiveBackground() !== "image";
    }

    /** Backgrounds drawn as CSS light. */
    function isLight(id) {
      return id === "glow" || id === "horizon";
    }

    /** The light, its second tint, the hot edge of the horizon and the ground below. */
    function lightColors(horizon) {
      if (isThemed()) {
        const { accent, bg, text, light } = themeColors();
        return {
          glow: accent,
          second: horizon ? mix(accent, text, 0.35) : mix(accent, bg, 0.45),
          edge: light ? accent : mix(accent, { r: 255, g: 255, b: 255 }, 0.6),
          ground: bg,
          light,
        };
      }
      const rgb = sampleColor();
      return {
        glow: glowColor(rgb),
        second: horizon ? hazeColor(rgb) : companionColor(rgb),
        edge: { r: 255, g: 236, b: 220 },
        ground: { r: 0, g: 0, b: 0 },
        light: false,
      };
    }

    function paintLight(instant) {
      const horizon = effectiveBackground() === "horizon";
      const { glow, second, edge, ground, light } = lightColors(horizon);
      const next = lightSlots[1 - lightIndex];
      const current = lightSlots[lightIndex];
      next.classList.toggle("horizon", horizon);
      next.style.setProperty("--c", triplet(glow));
      next.style.setProperty("--c2", triplet(second));
      next.style.setProperty("--edge", triplet(edge));
      next.style.setProperty("--ground", triplet(ground));
      next.classList.toggle("pale", light);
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
        const themed = isThemed();
        ctx.globalCompositeOperation = "source-over";
        ctx.filter = themed ? "blur(5px) grayscale(1)" : "blur(5px) saturate(1.15)";
        const srcW = art.naturalWidth || art.width;
        const srcH = art.naturalHeight || art.height;
        drawCover(ctx, art, cw, ch, srcW, srcH, 0.18);
        ctx.filter = "none";
        if (themed) {
          // Two-tone: the cover's light and dark, between the accent and the theme's ground.
          const { accent, bg, light } = themeColors();
          const fills = light ? [["screen", accent], ["multiply", bg]] : [["multiply", accent], ["screen", bg]];
          for (const [operation, rgb] of fills) {
            ctx.globalCompositeOperation = operation;
            ctx.fillStyle = `rgb(${triplet(rgb)})`;
            ctx.fillRect(0, 0, cw, ch);
          }
          ctx.globalCompositeOperation = "source-over";
        }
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
      const themed = isThemed();
      env.host.toggleAttribute("data-ink", themed);
      if (themed) {
        env.host.setAttribute("data-ink", "theme");
      }
      scrim.style.setProperty("--scrim", themed ? "var(--p-bg)" : "#000");
      // Dimming 0–100% → overlay 0–0.82.
      scrim.style.setProperty("--dim", String(Math.round(state.dim * 0.82) / 100));
      legible.style.setProperty("--scrim", themed ? "var(--p-bg)" : "#000");
      let reference = null;
      let needed = 0;
      if (themed) {
        // Glow and Horizon peak around half the accent; a bright cover reaches further.
        const { accent, bg, text } = themeColors();
        needed = groundAlpha(text, bg, mix(bg, accent, bgId === "blur" ? 0.65 : 0.5));
      } else if (bgId === "blur") {
        reference = state.rgb;
      } else if (bgId === "image") {
        reference = state.imageRgb;
      } else if (isLight(bgId)) {
        // Both peak around ~46% of the glow colour over near-black.
        const g = glowColor(sampleColor());
        reference = { r: g.r * 0.5, g: g.g * 0.5, b: g.b * 0.5 };
      }
      if (!themed) {
        needed = legibilityAlpha(reference);
      }
      // The user dim layer already darkens; only add what is still missing.
      const dimAlpha = (state.dim * 0.82) / 100;
      needed = Math.max(0, 1 - (1 - needed) / (1 - dimAlpha));
      legible.style.setProperty("--legible", String(Math.round(needed * 100) / 100));
    }

    // -------------------------------------------------------------------------
    // Motion: Drift (Web Animations; compositor only)

    let driftAnimations = [];

    /** Intensity also sets how far things move, not just how bright they are. */
    function motionAmount() {
      return 0.45 + (0.75 * state.intensity) / 100;
    }

    function driftColors() {
      if (state.colors === "theme") {
        const { accent, bg, text } = themeColors();
        return [accent, mix(accent, bg, 0.4), mix(accent, text, 0.25), mix(accent, bg, 0.2)];
      }
      const base = sampleColor();
      return [glowColor(base), companionColor(base), hazeColor(base), roseColor(base)];
    }

    /** Across, up and down, and the fade: three properties, so each keeps its own pace. */
    function driftFrames({ x, y, alpha }) {
      const amount = motionAmount();
      const ends = ([centre, reach]) => [-1, 1].map((side) => (centre + side * reach * amount).toFixed(2));
      const [left, right] = ends(x);
      const [top, bottom] = ends(y);
      return [
        { translate: [`${left}vw 0`, `${right}vw 0`] },
        { transform: [`translate3d(0, ${top}vh, 0) scale(.94)`, `translate3d(0, ${bottom}vh, 0) scale(1.08)`] },
        { opacity: [alpha, alpha * 0.65] },
      ];
    }

    function startDrift() {
      stage.append(...pools);
      recolorDrift();
      if (typeof pools[0].animate !== "function") {
        return;
      }
      driftAnimations = POOLS.flatMap((pool, i) =>
        driftFrames(pool).map((frames, k) => {
          const duration = pool.seconds[k] * 1000;
          const anim = pools[i].animate(frames, {
            duration,
            // Start each pool somewhere along its way.
            delay: -duration * ((i * 0.37 + k * 0.29 + 0.2) % 1),
            iterations: Infinity,
            direction: "alternate",
            easing: "cubic-bezier(.37,0,.63,1)",
          });
          anim.updatePlaybackRate(state.speed);
          return anim;
        })
      );
      syncRunning();
    }

    function resizeDrift() {
      const frames = driftAnimations.length ? POOLS.flatMap(driftFrames) : [];
      frames.forEach((next, i) => driftAnimations[i].effect.setKeyframes(next));
    }

    function recolorDrift() {
      driftColors().forEach((rgb, i) => pools[i].style.setProperty("--c", triplet(rgb)));
    }

    /** Freezes the pools; the returned function lets go of them. */
    function stopDrift() {
      const stopped = driftAnimations;
      driftAnimations = [];
      for (const anim of stopped) {
        anim.pause();
      }
      return () => {
        for (const anim of stopped) {
          anim.cancel();
        }
      };
    }

    // -------------------------------------------------------------------------
    // Motion: Contours (SVG paths in CSS pixels, throttled)

    const contour = {
      active: false,
      phase: 0,
      width: 0,
      height: 0,
    };

    function sizeContours() {
      const { w, h } = surfaceSize();
      contour.width = w;
      contour.height = h;
    }

    function colorContours() {
      const theme = state.colors === "theme" ? themeColors() : null;
      const accent = theme ? theme.accent : glowColor(sampleColor());
      const towards = isThemed() ? theme.text : { r: 255, g: 255, b: 255 };
      contourPaths.forEach((path, k) => {
        path.setAttribute("stroke", `rgb(${triplet(mix(accent, towards, k % CONTOUR_MAJOR ? 0.5 : 0.65))})`);
      });
    }

    function drawContours() {
      const w = contour.width;
      const h = contour.height;
      const t = contour.phase;
      const min = Math.min(w, h);
      const amount = motionAmount();
      // Centre on a slow Lissajous path around the player.
      const cx = w * (0.5 + 0.025 * Math.sin(t * 0.11));
      const cy = h * (0.5 + 0.02 * Math.sin(t * 0.083 + 1.3));
      const step = (Math.PI * 2) / CONTOUR_POINTS;
      // A brighter front runs outwards every two seconds, fading as it goes.
      const front = (t * 0.5) % 1;
      for (let k = 0; k < CONTOUR_LINES; k += 1) {
        // 0 where a line appears in the middle, 1 where it leaves at the edge.
        const u = ((k + t * 0.3) % CONTOUR_LINES) / CONTOUR_LINES;
        const radius = min * (0.15 + 0.82 * u ** 1.2);
        const p1 = t * 0.21 + u * 5.2;
        const p2 = t * 0.13 - u * 4.1;
        const p3 = t * 0.07 + u * 7.3;
        let d = "";
        let px = 0;
        let py = 0;
        // Quadratic curves through the midpoints: smooth, with no facets. The
        // last pass returns to the first midpoint and closes the loop.
        for (let i = 0; i <= CONTOUR_POINTS + 1; i += 1) {
          const a = i * step;
          const wobble =
            1 +
            amount *
              (0.085 * Math.sin(2 * a + p1) +
                0.05 * Math.sin(3 * a - p2) +
                0.03 * Math.sin(5 * a + p3));
          const r = radius * wobble;
          // Slightly wide ellipse to follow the landscape frame.
          const x = cx + Math.cos(a) * r * 1.32;
          const y = cy + Math.sin(a) * r;
          if (i > 0) {
            const mid = `${((px + x) / 2).toFixed(2)} ${((py + y) / 2).toFixed(2)}`;
            d += i === 1 ? `M${mid}` : `Q${px.toFixed(2)} ${py.toFixed(2)} ${mid}`;
          }
          px = x;
          py = y;
        }
        const major = k % CONTOUR_MAJOR === 0;
        const lit = Math.exp(-(((u - front * 1.1) / 0.07) ** 2)) * (1 - front);
        const fade = Math.max(0, Math.sin(Math.PI * u)) ** 0.75;
        const path = contourPaths[k];
        path.setAttribute("d", `${d}Z`);
        path.setAttribute("stroke-width", ((major ? 1.7 : 1) + 0.8 * lit).toFixed(2));
        path.setAttribute("stroke-opacity", Math.min(1, fade * ((major ? 0.64 : 0.4) + 0.4 * lit)).toFixed(3));
      }
    }

    function startContours() {
      contour.active = true;
      stage.append(contourSvg);
      sizeContours();
      colorContours();
      drawContours();
      syncRunning();
    }

    function stopContours() {
      stopFrames();
      contour.active = false;
    }

    // -------------------------------------------------------------------------
    // Motion: Winamp-style painters (see winamp.js)

    let winamp = null;

    /** main and second; near is a softer partner for lines that run behind the text. */
    function winampColors() {
      const theme = state.colors === "theme" ? themeColors() : null;
      if (theme && theme.light && isThemed()) {
        // On a pale ground the accent itself stands out; brighter would not.
        const second = mix(theme.accent, theme.bg, 0.35);
        return { main: theme.accent, second, near: second };
      }
      const base = theme ? theme.accent : glowColor(sampleColor());
      // These draw thin light on dark: same hue, brought up to full brightness.
      const brighten = ({ r, g, b }) => {
        const gain = 255 / Math.max(1, r, g, b);
        return { r: r * gain, g: g * gain, b: b * gain };
      };
      const main = brighten(base);
      if (theme) {
        const second = theme.light ? theme.bg : theme.text;
        return { main, second, near: second };
      }
      // Near: violet or rose, whichever is further from the main hue.
      const { h } = hsl(base);
      const distance = (rgb) => Math.abs(((hsl(rgb).h - h + 1.5) % 1) - 0.5);
      const [haze, rose] = [hazeColor(base), roseColor(base)];
      const near = brighten(distance(haze) > distance(rose) ? haze : rose);
      // Second colour: the same light with its channels rotated.
      return { main, second: { r: main.b, g: main.r, b: main.g }, near };
    }

    function sizeWinamp() {
      const { w, h } = surfaceSize();
      winamp.resize(w, h, view.devicePixelRatio || 1);
      winamp.recolor(winampColors());
      winamp.setAmount(motionAmount());
      if (winamp.prime) {
        winamp.prime();
      } else {
        winamp.draw(0);
      }
    }

    function startWinamp(kind) {
      let painter = null;
      const release = () => {
        // A painter that is already fading out frees itself.
        if (painter === winamp) {
          stopWinamp()();
        }
      };
      try {
        painter = NS.createWinamp(doc, kind, release);
        winamp = painter;
        sizeWinamp();
      } catch {
        // No canvas or WebGL: keep the static background.
        release();
        return;
      }
      stage.append(winamp.canvas);
      syncRunning();
    }

    /** Stops the painter and the sound tap; the returned function frees the canvas. */
    function stopWinamp() {
      const stopped = winamp;
      winamp = null;
      if (!stopped) {
        return () => {};
      }
      stopFrames();
      stopped.mute();
      return () => {
        stopped.canvas.remove();
        stopped.dispose();
      };
    }

    // -------------------------------------------------------------------------
    // Frame loop shared by Contours and the Winamp-style painters

    const frames = { raf: 0, lastDraw: 0, lastTick: 0 };

    function framesShouldRun() {
      return (
        !state.disposed &&
        (contour.active || Boolean(winamp)) &&
        state.playing &&
        state.visible &&
        !state.reduced
      );
    }

    function onFrame(now) {
      frames.raf = 0;
      if (!framesShouldRun()) {
        return;
      }
      frames.raf = view.requestAnimationFrame(onFrame);
      if (now - frames.lastDraw < 1000 / FRAME_FPS - 2) {
        return;
      }
      // Clamp dt so a stall never produces a jump.
      const dt = Math.min(100, now - (frames.lastTick || now));
      frames.lastTick = now;
      frames.lastDraw = now;
      const step = (dt / 1000) * state.speed;
      if (winamp) {
        winamp.draw(step, dt / 1000);
      } else {
        contour.phase += step;
        drawContours();
      }
    }

    function recolorFrames() {
      if (contour.active) {
        colorContours();
      }
      if (winamp) {
        winamp.recolor(winampColors());
        if (!frames.raf) {
          winamp.draw(0);
        }
      }
    }

    function stopFrames() {
      if (frames.raf) {
        view.cancelAnimationFrame(frames.raf);
        frames.raf = 0;
      }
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
      if (!framesShouldRun()) {
        stopFrames();
      } else if (!frames.raf) {
        frames.lastTick = 0;
        frames.raf = view.requestAnimationFrame(onFrame);
      }
    }

    let stage = mk("motion-stage"); // holds the current motion
    motionLayer.append(stage);
    const leaving = new Set(); // clean-ups of motions still fading out

    function applyMotion(previous) {
      if (previous === state.motion) {
        return;
      }
      const old = stage;
      const releases = [stopDrift(), stopWinamp()];
      stopContours();
      const leave = () => {
        if (leaving.delete(leave)) {
          old.remove();
          releases.forEach((release) => release());
        }
      };
      leaving.add(leave);
      stage = mk("motion-stage");
      motionLayer.append(stage);
      if (state.motion === "drift") {
        startDrift();
      } else if (state.motion === "contours") {
        startContours();
      } else if (NS.WINAMP_KINDS.includes(state.motion)) {
        startWinamp(state.motion);
      }
      if (!previous || state.reduced || !state.visible || typeof stage.animate !== "function") {
        leave();
        return;
      }
      old.animate({ opacity: [1, 0] }, { duration: MOTION_OUT_MS, easing: "ease-out", fill: "forwards" }).onfinish = leave;
      stage.animate({ opacity: [0, 1] }, { duration: MOTION_IN_MS, easing: "ease-in-out" });
    }

    let paintedTheme = "";

    function themeKey() {
      return state.colors === "theme" ? JSON.stringify(themeColors()) : "";
    }

    /** The toolkit theme may have changed: repaint if its colours are in use. */
    function refreshTheme() {
      if (themeKey() !== paintedTheme) {
        applyBackground(false);
      }
    }

    function applyBackground(instant) {
      const id = effectiveBackground();
      env.player.setAttribute("data-bg", id);
      env.player.toggleAttribute("data-themed", isThemed());
      env.player.toggleAttribute("data-pale", state.colors === "theme" && themeColors().light);
      paintedTheme = themeKey();
      if (isLight(id)) {
        paintLight(instant);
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
      recolorFrames();
    }

    function applyMotionLevels() {
      motionLayer.style.setProperty("--intensity", String(Math.min(1, state.intensity / 100 + 0.05)));
      for (const anim of driftAnimations) {
        anim.updatePlaybackRate(state.speed);
      }
    }

    /** Redraws what moves at the new intensity, also while it stands still. */
    function applyMotionAmount() {
      resizeDrift();
      if (winamp) {
        winamp.setAmount(motionAmount());
        if (!frames.raf) {
          winamp.draw(0);
        }
      }
      if (contour.active && !frames.raf) {
        drawContours();
      }
    }

    // -------------------------------------------------------------------------
    // Public API

    function setSettings(next) {
      const prevBackground = effectiveBackground();
      const prevMotion = state.motion;
      const prevColors = state.colors;
      const prevIntensity = state.intensity;
      state.background = next.playerBackground;
      state.colors = next.playerColors;
      state.motion = next.playerMotion;
      env.player.setAttribute("data-motion", state.motion);
      state.speed = next.playerSpeed;
      state.intensity = next.playerIntensity;
      state.dim = next.playerDim;
      applyMotionLevels();
      applyMotion(prevMotion);
      if (state.intensity !== prevIntensity) {
        applyMotionAmount();
      }
      if (effectiveBackground() !== prevBackground || state.colors !== prevColors) {
        applyBackground(false);
      } else {
        applyContrast();
      }
    }

    function setColor(rgb) {
      state.rgb = rgb || null;
      if (isLight(effectiveBackground()) && !isThemed()) {
        paintLight(false);
      }
      applyContrast();
      recolorDrift();
      recolorFrames();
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
        if (contour.active) {
          sizeContours();
          drawContours();
        }
        if (winamp) {
          sizeWinamp();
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
      stopDrift()();
      stopContours();
      stopWinamp()();
      for (const leave of [...leaving]) {
        leave();
      }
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
      refreshTheme,
      setArt,
      setImage,
      setPlaying,
      setVisible,
      setReduced,
      isReduced: () => state.reduced,
      effectiveBackground,
      /** While a sound-led motion runs: whether it follows the sound or its own beat. */
      audioStatus: () => (winamp && frames.raf ? (winamp.isLive() ? "live" : "synthetic") : null),
      dispose,
      debug: () => ({
        frameLoop: Boolean(frames.raf),
        driftAnimations: driftAnimations.length,
        driftRunning: driftAnimations.filter((a) => a.playState === "running").length,
        background: effectiveBackground(),
        legible: legible.style.getPropertyValue("--legible"),
        contourSize: [contour.width, contour.height],
        winamp: winamp ? [winamp.canvas.width, winamp.canvas.height] : null,
        winampLive: Boolean(winamp && winamp.isLive()),
      }),
    };
  }

  NS.createVisuals = createVisuals;
  NS.color = Object.freeze({
    luminance,
    contrastRatio,
    legibilityAlpha,
    groundAlpha,
    mix,
    glowColor,
    companionColor,
    hazeColor,
    roseColor,
    parseCssColor,
  });
})(typeof globalThis !== "undefined" ? globalThis : self);
