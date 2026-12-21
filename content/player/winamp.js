/**
 * Standalone player — Winamp-style visuals.
 *
 * Four painters behind one small interface (canvas, resize, recolor,
 * setAmount, draw, dispose): Contours (the last few seconds of sound as a
 * landscape of ridges that travel inwards, each lit by its bass, mids and treble), Spectrum (mirrored slim bars with falling peaks),
 * Scope (oscilloscope trace that leaps on the beat) and Warp (a ring thrown
 * outwards on every beat, with feedback trails, WebGL 2). `amount` is how far things move, about 0.45 to 1.2.
 *
 * They follow the playing sound through audio-tap.js. When that can't be read
 * (protected tracks, a tab opened before the extension) a synthetic beat stands
 * in. Drift reads nothing: it has no painter here.
 * Painters own no timers: the frame loop in visuals.js advances them and
 * decides when they run.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const KINDS = Object.freeze(["contours", "spectrum", "scope", "warp"]);
  const MAX_DPR = 2;
  // Contours and Scope are soft, glowing lines: past this they only cost more.
  const SOFT_MAX_DPR = 1.5;
  // No canvas is larger than this, however big and dense the screen.
  const MAX_PIXELS = 2560 * 1440;
  const TAU = Math.PI * 2;

  /** Canvas pixels per CSS pixel for a w × h surface. */
  function scaleFor(w, h, ratio, cap = MAX_DPR) {
    return Math.min(cap, ratio, Math.sqrt(MAX_PIXELS / Math.max(1, w * h)));
  }

  // ---------------------------------------------------------------------------
  // Synthetic signal (pure; smooth in time so nothing flashes)

  /** Rounded pulse, `rate` times per second. */
  function pulse(t, rate, sharpness) {
    return (0.5 + 0.5 * Math.cos(TAU * rate * t)) ** sharpness;
  }

  function hash(n) {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return s - Math.floor(s);
  }

  /** 1D value noise per band. */
  function noise(band, t) {
    const i = Math.floor(t);
    const f = t - i;
    const u = f * f * (3 - 2 * f);
    const seed = band * 57;
    return hash(seed + i) * (1 - u) + hash(seed + i + 1) * u;
  }

  /** Level 0–1 of the band at position x (0 = bass, 1 = treble). */
  function bandLevel(band, x, t) {
    const body = (0.62 - 0.34 * x) * (0.3 + 0.7 * noise(band, t * 3.2));
    const swell = 0.8 + 0.2 * Math.sin(t * 0.41 + x * 5);
    const kick = 0.42 * pulse(t, 2, 4) * Math.exp(-x * 7);
    const hat = 0.16 * pulse(t + 0.125, 4, 3) * x;
    return Math.min(1, Math.max(0.02, body * swell + kick + hat));
  }

  function waveAt(x, t) {
    const kick = 0.35 + 0.65 * pulse(t, 2, 3);
    const breathe = 0.75 + 0.25 * Math.sin(t * 0.37);
    return (
      breathe *
      (0.52 * kick * Math.sin(x * 9 + t * 2.3) +
        0.24 * Math.sin(x * 23 - t * 3.1) * Math.sin(x * 3 + t * 0.6) +
        0.14 * Math.sin(x * 61 + t * 5.3) * Math.sin(x * 5 - t * 0.9))
    );
  }

  // ---------------------------------------------------------------------------
  // Live signal (pure helpers, then the reader)

  const LOW_HZ = 40;
  const HIGH_HZ = 16000;
  const WAVE_WINDOW = 1200; // samples shown, about 27 ms
  const SILENCE_GRACE = 2; // seconds before an unreadable source counts as silent
  const ONSET_HIGH_HZ = 160; // the kick's band: LOW_HZ up to here
  const ONSET_SEC = 0.13; // how far back a rise of the bass is measured
  const ONSET_DEAD = 0.03; // per bin: smaller rises are noise, not a hit

  function clamp01(v) {
    return Math.min(1, Math.max(0, v));
  }

  /** Byte level (0–1) around position x on a log scale, treble lifted a little. */
  function spectrumAt(freq, rate, x, width) {
    const perBin = rate / 2 / freq.length;
    const hz = (p) => LOW_HZ * (HIGH_HZ / LOW_HZ) ** p;
    const from = hz(x - width / 2) / perBin;
    const to = hz(x + width / 2) / perBin;
    let level = 0;
    if (to - from < 1.5) {
      // Narrower than a bin: interpolate so neighbouring bass bars differ.
      const at = Math.min(freq.length - 2, (from + to) / 2);
      const i = Math.floor(at);
      level = freq[i] + (freq[i + 1] - freq[i]) * (at - i);
    } else {
      const end = Math.min(freq.length - 1, Math.floor(to));
      for (let i = Math.ceil(from); i <= end; i += 1) {
        level = Math.max(level, freq[i]);
      }
    }
    return (level / 255) * (1 + 0.4 * clamp01(x));
  }

  /** First rising zero crossing, so the trace holds still between frames. */
  function triggerIndex(wave, limit) {
    for (let i = 1; i < limit; i += 1) {
      if (wave[i - 1] < 128 && wave[i] >= 128) {
        return i;
      }
    }
    return 0;
  }

  function createSignal(doc) {
    let t = 0;
    let rate = 1; // 0 at rest, 1 at full pace
    let resting = false;
    let frame = null;
    let live = false;
    let sourceId = 0;
    let heard = false;
    let silentFor = 0;
    let trigger = 0;
    // Automatic gain: recent peaks, so quiet masters still fill the screen.
    let levelRef = 0.5;
    let waveRef = 0.3;
    let bass = 0;
    let bassAverage = 0;
    let kick = 0;
    // Onset: how far each bass bin has risen over the last ONSET_SEC, averaged.
    // Analyser bytes are decibels, so a kick rises about as far in a loud master
    // as in a quiet one. Bin by bin, the kick's falling sweep stands out even
    // over a bassline, and on fast tracks where the last kick has not faded.
    let onset = 0;
    let clock = 0;
    const bassHistory = []; // [seconds, Uint8Array of the bass bins]

    function onFrame(event) {
      const d = event.detail;
      if (d && ArrayBuffer.isView(d.freq) && ArrayBuffer.isView(d.wave) && d.freq.length > 1 && d.rate > 0) {
        frame = d;
      }
    }
    doc.addEventListener("scx-audio-frame", onFrame);

    function measure(dt) {
      let peak = 0;
      for (let i = 0; i < 48; i += 1) {
        peak = Math.max(peak, spectrumAt(frame.freq, frame.rate, i / 47, 1 / 48));
      }
      levelRef = Math.max(0.35, peak, levelRef * Math.exp(-0.12 * dt));
      let swing = 0;
      for (let i = 0; i < frame.wave.length; i += 1) {
        swing = Math.max(swing, Math.abs(frame.wave[i] - 128) / 128);
      }
      waveRef = Math.max(0.08, swing, waveRef * Math.exp(-0.5 * dt));
      trigger = triggerIndex(frame.wave, frame.wave.length - WAVE_WINDOW);
      bass = spectrumAt(frame.freq, frame.rate, 0.1, 0.2) / levelRef;
      bassAverage += (bass - bassAverage) * (1 - Math.exp(-1.5 * dt));
      const hit = clamp01((bass - bassAverage) * 5);
      kick += (hit - kick) * (1 - Math.exp(-(hit > kick ? 22 : 6) * dt));
      clock += dt;
      const perBin = frame.rate / 2 / frame.freq.length;
      const from = Math.max(1, Math.ceil(LOW_HZ / perBin));
      const to = Math.max(from, Math.min(frame.freq.length - 1, Math.floor(ONSET_HIGH_HZ / perBin)));
      const bins = frame.freq.slice(from, to + 1);
      if (bassHistory.length && bassHistory[0][1].length !== bins.length) {
        bassHistory.length = 0;
      }
      bassHistory.push([clock, bins]);
      while (bassHistory.length > 2 && clock - bassHistory[0][0] > ONSET_SEC) {
        bassHistory.shift();
      }
      let sum = 0;
      for (let i = 0; i < bins.length; i += 1) {
        let low = bins[i];
        for (const [, past] of bassHistory) {
          low = Math.min(low, past[i]);
        }
        sum += Math.max(0, (bins[i] - low) / 255 - ONSET_DEAD);
      }
      onset = sum / bins.length;
      if (peak > 0) {
        heard = true;
        silentFor = 0;
      } else {
        silentFor += dt;
      }
    }

    return {
      /** Advance by dt seconds; dt 0 keeps the current moment (redraws). */
      update(dt) {
        t += dt * rate;
        // Coming to rest it plays out the last moment heard and reads nothing more.
        if (dt <= 0 || resting) {
          return;
        }
        frame = null;
        doc.dispatchEvent(new CustomEvent("scx-audio-pull"));
        if (!frame) {
          live = false;
          return;
        }
        if (frame.id !== sourceId) {
          sourceId = frame.id;
          heard = false;
          silentFor = 0;
          bassHistory.length = 0;
        }
        measure(dt);
        live = heard || silentFor < SILENCE_GRACE;
      },
      /** How far playback has come to rest, and whether it is paused. */
      setRate(next, paused) {
        rate = next;
        resting = paused;
      },
      rate: () => rate,
      /** Synthetic time only: fills Warp's first frame. */
      skip(dt) {
        t += dt;
      },
      band(i, n) {
        const x = i / (n - 1);
        const level = live ? clamp01(spectrumAt(frame.freq, frame.rate, x, 1 / n) / levelRef) ** 2.4 : bandLevel(i, x, t);
        return level * (0.15 + 0.85 * rate);
      },
      /** Trace height (about -1 to 1) at x from 0 to 1. */
      wave(x) {
        const height = 0.15 + 0.85 * rate;
        if (!live) {
          return waveAt(x * 2.2, t) * height;
        }
        const at = trigger + x * (WAVE_WINDOW - 2);
        const i = Math.floor(at);
        const value = frame.wave[i] + (frame.wave[i + 1] - frame.wave[i]) * (at - i);
        return ((value - 128) / 128 / waveRef) * 0.85 * height;
      },
      kick: () => (live ? kick : pulse(t, 2, 3)) * rate,
      /** Rise of the bass (about 0–0.6); a kick drum reaches about 0.1 or more. */
      onset: () => (live ? onset : 0.4 * pulse(t, 2, 3)) * rate,
      isLive: () => live,
      dispose() {
        doc.removeEventListener("scx-audio-frame", onFrame);
        frame = null;
        live = false;
      },
    };
  }

  // ---------------------------------------------------------------------------

  function rgba(c, alpha) {
    return `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${alpha})`;
  }

  function context2d(canvas) {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2D canvas unavailable");
    }
    return ctx;
  }

  // ---------------------------------------------------------------------------
  // Spectrum

  /** Bass at both edges, treble in the middle, so the bars are lowest under the player. */
  function createSpectrum(canvas, signal) {
    const ctx = context2d(canvas);
    let dpr = 1;
    let levels = new Float32Array(0); // one per band; every band draws two bars
    let peaks = new Float32Array(0);
    let holds = new Float32Array(0);
    let falls = new Float32Array(0); // speed of each falling peak
    let body = null;
    let pitch = 0; // bar + gap, device px
    let gap = 0;
    let reach = 0; // height of a full bar, device px
    let amount = 1;
    let colors = { main: { r: 255, g: 85, b: 0 }, second: { r: 255, g: 178, b: 140 } };

    /** From the main colour at the floor up to its highlight. */
    function paintRamps() {
      const { main, second } = colors;
      body = ctx.createLinearGradient(0, canvas.height, 0, canvas.height - reach * 1.1);
      body.addColorStop(0, rgba(main, 0.7));
      body.addColorStop(0.4, rgba(main, 1));
      body.addColorStop(1, rgba(second, 1));
    }

    function target(band) {
      return clamp01(signal.band(band, levels.length) * (0.55 + 0.6 * amount));
    }

    function advance(band, dt) {
      const to = target(band);
      levels[band] += (to - levels[band]) * (1 - Math.exp(-(to > levels[band] ? 28 : 7) * dt));
      if (levels[band] >= peaks[band]) {
        peaks[band] = levels[band];
        holds[band] = 0.35;
        falls[band] = 0;
      } else if (holds[band] > 0) {
        holds[band] -= dt;
      } else {
        falls[band] += 2.4 * dt;
        peaks[band] = Math.max(levels[band], peaks[band] - falls[band] * dt);
      }
    }

    /** Calls paint(band, x, width) for both bars of every band. */
    function eachBar(paint) {
      const bars = levels.length * 2;
      for (let i = 0; i < bars; i += 1) {
        const x = Math.round(i * pitch);
        paint(Math.min(i, bars - 1 - i), x, Math.round((i + 1) * pitch) - gap - x);
      }
    }

    return {
      resize(w, h, ratio) {
        // Hard-edged bars, cheap to fill: as sharp as the screen.
        dpr = Math.min(MAX_DPR, ratio);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        gap = Math.max(1, Math.round((w < 700 ? 4 : 5) * dpr));
        const bands = Math.max(12, Math.min(64, Math.round(w / 24)));
        pitch = (canvas.width + gap) / (bands * 2);
        reach = canvas.height * 0.42;
        if (levels.length !== bands) {
          levels = new Float32Array(bands);
          for (let band = 0; band < bands; band += 1) {
            levels[band] = target(band);
          }
          peaks = levels.slice();
          holds = new Float32Array(bands);
          falls = new Float32Array(bands);
        }
        paintRamps();
      },
      recolor(next) {
        colors = next;
        paintRamps();
      },
      setAmount(next) {
        amount = next;
      },
      draw(dt) {
        signal.update(dt);
        const { width, height } = canvas;
        for (let band = 0; band < levels.length; band += 1) {
          advance(band, dt);
        }
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = body;
        ctx.beginPath();
        eachBar((band, x, w) => {
          const tall = 4 * dpr + levels[band] * reach;
          // Rounded at the top only: the foot runs on below the edge.
          ctx.roundRect(x, height - tall, w, tall + w, w / 2);
        });
        ctx.fill();
        const cap = Math.max(1, Math.round(2 * dpr));
        ctx.fillStyle = rgba(colors.second, 1);
        eachBar((band, x, w) => {
          ctx.globalAlpha = holds[band] > 0 ? 0.95 : Math.max(0.2, 0.95 - falls[band] * 0.9);
          ctx.fillRect(x, height - Math.round(peaks[band] * reach + 10 * dpr), w, cap);
        });
        ctx.globalAlpha = 1;
      },
      dispose() {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Scope

  function createScope(canvas, signal) {
    const ctx = context2d(canvas);
    let width = 0;
    let height = 0;
    let amount = 1;
    let colors = { main: { r: 255, g: 85, b: 0 }, near: { r: 255, g: 0, b: 85 } };
    let beam = null;
    let raw = new Float32Array(0);
    let smoothed = new Float32Array(0);

    /** Main colour to its neighbour, fading out at both ends. */
    function paintBeam() {
      beam = ctx.createLinearGradient(0, 0, Math.max(1, width), 0);
      beam.addColorStop(0, rgba(colors.main, 0));
      beam.addColorStop(0.1, rgba(colors.main, 1));
      beam.addColorStop(0.22, rgba(colors.main, 1));
      beam.addColorStop(0.78, rgba(colors.near, 1));
      beam.addColorStop(0.9, rgba(colors.near, 1));
      beam.addColorStop(1, rgba(colors.near, 0));
    }

    /** Heights across the window, lightly smoothed: the live samples are coarse. */
    function readTrace() {
      const n = Math.max(64, Math.round(width / 6));
      if (raw.length !== n + 1) {
        raw = new Float32Array(n + 1);
        smoothed = new Float32Array(n + 1);
      }
      for (let i = 0; i <= n; i += 1) {
        raw[i] = signal.wave(i / n);
      }
      for (let i = 0; i <= n; i += 1) {
        const smooth = (raw[Math.max(0, i - 1)] + 2 * raw[i] + raw[Math.min(n, i + 1)]) / 4;
        // The ends settle on the baseline.
        smoothed[i] = smooth * Math.max(0, Math.sin((Math.PI * i) / n)) ** 0.7;
      }
      return smoothed;
    }

    function trace(samples, scale, alpha, lineWidth) {
      const last = samples.length - 1;
      const reach = height * 0.24 * amount * scale;
      let px = 0;
      let py = 0;
      ctx.beginPath();
      for (let i = 0; i <= last; i += 1) {
        const x = (i / last) * width;
        const y = height * 0.5 + samples[i] * reach;
        if (i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
        }
        px = x;
        py = y;
      }
      ctx.lineTo(px, py);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }

    return {
      resize(w, h, ratio) {
        const dpr = scaleFor(w, h, ratio, SOFT_MAX_DPR);
        width = w;
        height = h;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.lineJoin = "round";
        paintBeam();
      },
      recolor(next) {
        colors = next;
        paintBeam();
      },
      setAmount(next) {
        amount = next;
      },
      draw(dt, seconds = dt) {
        signal.update(dt);
        if (dt > 0) {
          // Phosphor: what is on screen decays, in real time at any speed.
          ctx.globalCompositeOperation = "destination-out";
          ctx.globalAlpha = 1 - Math.exp(-7 * seconds);
          ctx.fillRect(0, 0, width, height);
          ctx.globalCompositeOperation = "source-over";
        } else {
          ctx.clearRect(0, 0, width, height);
        }
        const samples = readTrace();
        const kick = signal.kick();
        ctx.strokeStyle = beam;
        const leap = 0.72 + 0.5 * kick;
        trace(samples, leap, 0.1, 14 + 6 * kick);
        trace(samples, leap, 0.32, 5 + 2 * kick);
        trace(samples, leap, 1, 2 + kick);
        ctx.globalAlpha = 1;
      },
      dispose() {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Contours

  /** A row is born every ROW_SEC and lives for CONTOUR_ROWS of them (about three seconds). */
  const ROW_SEC = 1 / 15;
  const CONTOUR_ROWS = 48;
  // A hit is a bass onset, measured against the strongest recent ones.
  const HIT_FLOOR = 0.06; // the least onset that counts: a bassline alone stays below
  const PEAK_FALL = 0.6; // per second, how fast the remembered peak fades
  const LIT_FLOOR = 0.2; // how bright a silent band's stretch of the line still is
  const GLOW_FROM = 0.45; // bass above this lights the ridge from within

  function lobe(x, centre, spread) {
    return Math.exp(-((x - centre) * (x - centre)) / (spread * spread));
  }

  /**
   * Height (about 0–1.3) of a row at x from -1 to 1: bass in the middle, the
   * mids as shoulders, the treble at the sides. `n` is the row's own number, so
   * every row has a slightly different shape.
   */
  function ridgeAt(x, row) {
    const n = row.n;
    const ax = Math.abs(x);
    let v =
      row.low *
      (lobe(x, 0.05 * Math.sin(n * 0.21), 0.13) +
        0.5 * lobe(x, -0.21 + 0.04 * Math.sin(n * 0.13), 0.09) +
        0.38 * lobe(x, 0.24 + 0.04 * Math.cos(n * 0.17), 0.08));
    v += (0.05 + 0.2 * row.low) * (0.5 + 0.5 * Math.sin(x * 23 + n * 0.31) * Math.sin(x * 11 - n * 0.17));
    v += row.mid * 0.55 * lobe(ax, 0.55, 0.1);
    v += row.high * 0.13 * lobe(ax, 0.82, 0.12) * (0.6 + 0.4 * Math.sin(x * 70 + n * 1.3));
    return v * (1 + 0.16 * Math.sin(x * 40 + n * 0.35) * Math.sin(x * 17 - n * 0.2)) + 0.015 * Math.sin(x * 9 + n * 0.7);
  }

  /**
   * The last few seconds of sound as a landscape. It starts empty, and fades
   * away while the track is paused. Each row is a moment: it is
   * born at the top and bottom edges and travels to the middle, shrinking and
   * fading. Each stretch of its line is lit by the band that shapes it (bass in
   * the middle, mids on the shoulders, treble at the sides), so a kick, a clap
   * and a hi-hat can be told apart as they go.
   */
  function createContours(canvas, signal) {
    const ctx = context2d(canvas);
    let width = 0;
    let height = 0;
    let amount = 1;
    let colors = { main: { r: 255, g: 85, b: 0 }, second: { r: 255, g: 178, b: 140 }, near: { r: 255, g: 0, b: 85 } };
    let tones = bandTones(colors);
    let rows = []; // newest first: { n, low, mid, high, hit, shape, colors, tones, ink }
    let points = 90;
    const FAINT = 0.02; // rows fainter than this are not drawn
    let born = 0;
    let since = 0; // seconds since the newest row
    let peak = 0; // the strongest recent onset
    let hit = 0; // the strongest onset since the newest row, as a share of that peak

    /**
     * Bass, mids and treble each get a colour of their own, lighter as they rise.
     * On a pale ground they are ink: the bass is the strongest.
     */
    function bandTones({ main, second, pale }) {
      const mix = (a, b, t) => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
      return pale
        ? { low: main, mid: mix(main, second, 0.5), high: second }
        : { low: main, mid: second, high: mix(second, { r: 255, g: 255, b: 255 }, 0.6) };
    }

    function listen(dt) {
      const rise = signal.onset();
      peak = Math.max(rise, peak * Math.exp(-PEAK_FALL * dt));
      if (rise > HIT_FLOOR) {
        hit = Math.max(hit, rise / peak);
      }
      // The ridge's height follows the kick's swell; the onset only lights it.
      return signal.kick();
    }

    /** A row's heights never change once it is born: it only travels and shrinks. */
    function shape(row) {
      const heights = new Float32Array(points + 1);
      for (let i = 0; i <= points; i += 1) {
        heights[i] = ridgeAt((i / points) * 2 - 1, row);
      }
      return heights;
    }

    /**
     * How a row is lit, worked out once: its colours and levels never change,
     * only how far it has faded, and that is the canvas's alpha when it is drawn.
     */
    function ink(row) {
      const { main, second } = row.colors;
      const pale = Boolean(row.colors.pale);
      const floor = pale ? 0.3 : LIT_FLOOR;
      // A kick the swell missed still lights the bass.
      const bass = Math.max(row.low, row.hit);
      const lit = (level) => floor + (1 - floor) * level;
      // Along the line: treble at the ends, mids on the shoulders, bass in the middle.
      const stops = [];
      for (const [at, tone, alpha] of [
        [0, row.tones.high, lit(row.high) * 0.7],
        [0.09, row.tones.high, lit(row.high)],
        [0.225, row.tones.mid, lit(row.mid)],
        [0.37, row.tones.low, lit(bass)],
        [0.5, row.tones.low, lit(bass)],
      ]) {
        const color = rgba(tone, alpha);
        stops.push([at, color]);
        if (at < 0.5) {
          stops.push([1 - at, color]);
        }
      }
      // A ridge with a kick in it is lit from within.
      const strength = (bass - GLOW_FROM) / (1 - GLOW_FROM);
      return {
        add: pale ? "source-over" : "lighter",
        stops,
        glow: bass > GLOW_FROM ? [rgba(second, (pale ? 0.2 : 0.34) * strength), rgba(main, 0)] : null,
        // A stroke has one width: the loudest band sets it.
        energy: Math.max(bass, row.mid * 0.7, row.high * 0.5),
      };
    }

    function birth(kick) {
      const band = (from, to) => {
        let sum = 0;
        for (let i = from; i <= to; i += 1) {
          sum += signal.band(i, 12);
        }
        return sum / (to - from + 1);
      };
      const row = {
        n: born,
        low: clamp01(0.3 * band(0, 2) + 0.85 * kick),
        mid: band(4, 7),
        high: band(8, 11),
        hit,
        // A row keeps the colours of the track it was born in: when the track
        // changes, its trail stays as it was and only new rows are recoloured.
        colors,
        tones,
      };
      row.shape = shape(row);
      row.ink = ink(row);
      rows.unshift(row);
      born += 1;
      hit = 0;
      rows.length = Math.min(rows.length, CONTOUR_ROWS + 1);
    }

    function paint() {
      ctx.clearRect(0, 0, width, height);
      if (!rows.length) {
        return;
      }
      const small = width < 700;
      const cx = width / 2;
      const cy = height / 2;
      const lift = 0.6 + 0.4 * amount;
      const step = since / ROW_SEC;
      // Pausing fades the whole landscape out as playback comes to rest.
      const presence = clamp01(signal.rate());
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      for (const side of [1, -1]) {
        // Oldest first, so a newer ridge in front hides the lines behind it.
        for (let k = rows.length - 1; k >= 0; k -= 1) {
          const row = rows[k];
          const u = (k + step) / CONTOUR_ROWS;
          if (u >= 1) {
            continue;
          }
          const z = 1 + 2.6 * u;
          const grow = k ? 1 : Math.min(1, step / 0.3);
          const base = cy + (side * height * 0.46) / z;
          const reach = ((side * height * 0.25) / z) * grow * lift;
          const spread = width * 0.72 * (1 - 0.28 * u);
          const fade = (1 - u) ** 1.6 * grow * (side > 0 ? 1 : 0.6) * presence;
          if (fade < FAINT) {
            continue;
          }
          // Far rows are small: every second point is enough.
          const skip = u > 0.45 ? 2 : 1;
          const heights = row.shape;
          const { add, stops, glow, energy } = row.ink;
          // The ridge line is built once: stroked as it is, and closed along its foot to be filled.
          const line = new Path2D();
          for (let i = 0; i <= points; i += skip) {
            const X = cx + ((i / points) * 2 - 1) * spread;
            const Y = base - reach * heights[i];
            if (i) {
              line.lineTo(X, Y);
            } else {
              line.moveTo(X, Y);
            }
          }
          const area = new Path2D(line);
          area.lineTo(cx + spread, base + side);
          area.lineTo(cx - spread, base + side);
          area.closePath();
          // Hide what lies behind without darkening the background.
          ctx.globalCompositeOperation = "destination-out";
          ctx.globalAlpha = 1;
          ctx.fillStyle = "#000";
          ctx.fill(area);
          ctx.globalCompositeOperation = add;
          // Everything the row is lit with fades as it recedes.
          ctx.globalAlpha = fade;
          if (glow) {
            const within = ctx.createLinearGradient(0, base - reach, 0, base);
            within.addColorStop(0, glow[0]);
            within.addColorStop(1, glow[1]);
            ctx.fillStyle = within;
            ctx.fill(area);
          }
          const light = ctx.createLinearGradient(cx - spread, 0, cx + spread, 0);
          for (let i = 0; i < stops.length; i += 1) {
            light.addColorStop(stops[i][0], stops[i][1]);
          }
          ctx.strokeStyle = light;
          ctx.lineWidth = Math.max(0.9, (1 + (small ? 0.6 : 1.6) * energy) / Math.sqrt(z));
          ctx.stroke(line);
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }

    return {
      resize(w, h, ratio) {
        const dpr = scaleFor(w, h, ratio, SOFT_MAX_DPR);
        width = w;
        height = h;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        // An even count, so far rows can take every second point and still end on the last.
        const wanted = Math.round(Math.max(90, Math.min(240, w / 6)) / 2) * 2;
        if (wanted !== points) {
          points = wanted;
          for (const row of rows) {
            row.shape = shape(row);
          }
        }
      },
      recolor(next) {
        colors = next;
        tones = bandTones(next);
      },
      setAmount(next) {
        amount = next;
      },
      /** Opens empty: the landscape is only ever made of sound that has played. */
      prime() {
        paint();
      },
      draw(dt) {
        signal.update(dt);
        const kick = listen(dt * signal.rate());
        // Rows travel at the motion's pace, so pausing lets them settle.
        since += dt * signal.rate();
        while (since >= ROW_SEC) {
          since -= ROW_SEC;
          birth(kick);
        }
        if (signal.rate() <= 0) {
          // Paused and faded out: playback starts again from an empty screen.
          rows = [];
          since = 0;
        }
        paint();
      },
      dispose() {
        rows = [];
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Warp

  const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  // Each frame: pull the last frame outwards with a slow swirl, let it fade,
  // then draw a fresh waveform ring. Alpha follows brightness so the chosen
  // background shows through the dark parts (premultiplied output).
  const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uPrev;
uniform vec2 uRes;
uniform float uTime;
uniform float uStep;
uniform float uKick;
uniform float uAmount;
uniform vec2 uSpark;
uniform vec2 uSparkFrom;
uniform float uWave[64];
uniform vec3 uMain;
uniform vec3 uSecond;
out vec4 outColor;

float line(float d, float w) {
  return exp(-d * d / (w * w));
}

float toSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0));
}

vec2 toUv(vec2 p) {
  return p * uRes.y / uRes + 0.5;
}

// Waveform wrapped around the circle (the ends are blended before upload).
float waveAround(float a) {
  float at = (a / 6.2831853 + 0.5) * 64.0;
  int i = int(floor(at));
  return mix(uWave[i % 64], uWave[(i + 1) % 64], smoothstep(0.0, 1.0, fract(at)));
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float r = length(p);
  float a = atan(p.y, p.x);

  float turn = uStep * (0.28 * sin(uTime * 0.17) + 0.22 * sin(r * 5.0 - uTime * 0.31));
  float zoom = 1.0 - uStep * (0.34 + 0.12 * sin(uTime * 0.13) + 0.08 * sin(a * 3.0 + uTime * 0.4) + 0.75 * uKick);
  vec2 q = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * p * zoom;
  q += uStep * 0.045 * vec2(sin(p.y * 7.0 + uTime * 0.9), cos(p.x * 6.0 - uTime * 0.7));
  // Red and blue spread a little apart, more on a beat.
  float fringe = uStep * 0.006 * (0.2 + uKick);
  vec3 trail = vec3(
    texture(uPrev, toUv(q * (1.0 - fringe))).r,
    texture(uPrev, toUv(q)).g,
    texture(uPrev, toUv(q * (1.0 + fringe))).b);
  trail = max(trail * exp(-uStep * 1.3) - uStep * 0.045, 0.0);

  // A wide ring around the player; smaller where the window is narrow.
  float fit = min(1.0, 0.9 * uRes.x / uRes.y);
  vec2 e = vec2(p.x / 1.32, p.y);
  float around = atan(e.y, e.x);
  float wobble = 0.03 * sin(around * 3.0 + uTime * 0.9)
    + 0.05 * uAmount * waveAround(around);
  float ring = line(length(e) - fit * (0.36 + 0.03 * uKick + wobble), 0.0046 + 0.002 * uKick);
  vec3 tint = mix(uMain, uSecond, 0.5 + 0.5 * sin(around * 2.0 + uTime * 0.35));

  float sparks = 0.45 * (line(toSegment(p, uSparkFrom, uSpark), 0.016)
    + line(toSegment(p, -uSparkFrom, -uSpark), 0.016));

  // Faint between beats, full on one: each beat throws a ring of its own.
  vec3 color = max(trail, tint * ring * (0.4 + 0.6 * uKick));
  color = max(color, mix(uSecond, vec3(1.0), 0.35) * min(sparks, 1.0) * 0.5);
  // Half a level of dither hides banding in the long fades.
  float grain = fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898, 78.233))) * 43758.5453);
  color = clamp(color + (grain - 0.5) / 255.0, 0.0, 1.0);
  outColor = vec4(color, max(color.r, max(color.g, color.b)));
}`;

  function createWarp(canvas, signal, onLost) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      powerPreference: "low-power",
    });
    if (!gl) {
      throw new Error("WebGL 2 unavailable");
    }
    let disposed = false;
    canvas.addEventListener("webglcontextlost", () => {
      if (!disposed) {
        onLost();
      }
    });

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    }
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Warp shader failed: ${gl.getProgramInfoLog(program)}`);
    }
    gl.useProgram(program);
    gl.bindVertexArray(gl.createVertexArray());
    const uniform = {};
    for (const name of ["uRes", "uTime", "uStep", "uKick", "uAmount", "uSpark", "uSparkFrom", "uWave", "uMain", "uSecond"]) {
      uniform[name] = gl.getUniformLocation(program, name);
    }

    let targets = [];
    let current = 0;
    let t = 0;
    let amount = 1;
    const ring = new Float32Array(64);

    function sparkAt(time) {
      return [0.54 * Math.cos(time * 0.53), 0.4 * Math.sin(time * 0.71)];
    }

    function readRing() {
      const n = ring.length;
      const blend = 10;
      for (let i = 0; i < n; i += 1) {
        ring[i] = signal.wave(i / (n - 1));
      }
      // Ease the end into the start so the ring closes without a notch.
      for (let k = 0; k < blend; k += 1) {
        const i = n - blend + k;
        ring[i] += (ring[0] - ring[i]) * ((k + 1) / blend);
      }
    }

    function createTarget(w, h) {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
        gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR);
      }
      for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
        gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
      }
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { texture, framebuffer };
    }

    function releaseTargets() {
      for (const target of targets) {
        gl.deleteFramebuffer(target.framebuffer);
        gl.deleteTexture(target.texture);
      }
      targets = [];
    }

    function advance(step) {
      const kick = signal.kick();
      // Start the new stroke where the zoom has carried the last one, so the trail has no gaps.
      const from = sparkAt(t).map((v) => v * (1 + step * (0.34 + 0.75 * kick)));
      t += step;
      const next = 1 - current;
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[next].framebuffer);
      gl.bindTexture(gl.TEXTURE_2D, targets[current].texture);
      gl.uniform1f(uniform.uTime, t);
      gl.uniform1f(uniform.uStep, step);
      readRing();
      gl.uniform1fv(uniform.uWave, ring);
      gl.uniform1f(uniform.uKick, kick);
      gl.uniform1f(uniform.uAmount, amount);
      gl.uniform2fv(uniform.uSpark, sparkAt(t));
      gl.uniform2fv(uniform.uSparkFrom, from);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      current = next;
    }

    function present() {
      const { width, height } = canvas;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets[current].framebuffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }

    return {
      resize(w, h, ratio) {
        const scale = scaleFor(w, h, ratio);
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        releaseTargets();
        targets = [createTarget(canvas.width, canvas.height), createTarget(canvas.width, canvas.height)];
        current = 0;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(uniform.uRes, canvas.width, canvas.height);
      },
      recolor(colors) {
        const { main, second } = colors;
        gl.uniform3f(uniform.uMain, main.r / 255, main.g / 255, main.b / 255);
        gl.uniform3f(uniform.uSecond, second.r / 255, second.g / 255, second.b / 255);
      },
      setAmount(next) {
        amount = next;
      },
      draw(dt) {
        signal.update(dt);
        advance(dt * signal.rate());
        present();
      },
      /** Build up trails so a paused or reduced-motion frame isn't empty. */
      prime() {
        for (let i = 0; i < 45; i += 1) {
          signal.skip(1 / 30);
          advance(1 / 30);
        }
        present();
      },
      dispose() {
        disposed = true;
        releaseTargets();
        const lose = gl.getExtension("WEBGL_lose_context");
        if (lose) {
          lose.loseContext();
        }
      },
    };
  }

  // ---------------------------------------------------------------------------

  /**
   * Throws when the painter can't be created (e.g. no WebGL 2).
   * @param {Document} doc
   * @param {"contours" | "spectrum" | "scope" | "warp"} kind
   * @param {() => void} onLost The GPU context went away; the painter is dead.
   */
  function createWinamp(doc, kind, onLost) {
    const canvas = doc.createElement("canvas");
    canvas.className = `winamp ${kind}`;
    const signal = createSignal(doc);
    let painter;
    try {
      painter =
        kind === "contours"
          ? createContours(canvas, signal)
          : kind === "spectrum"
            ? createSpectrum(canvas, signal)
            : kind === "scope"
              ? createScope(canvas, signal)
              : createWarp(canvas, signal, onLost);
    } catch (error) {
      signal.dispose();
      throw error;
    }
    return {
      ...painter,
      canvas,
      isLive: signal.isLive,
      kick: signal.kick,
      setRate: signal.setRate,
      /** Stop listening to the sound; the last picture stays until dispose. */
      mute: signal.dispose,
      dispose() {
        signal.dispose();
        painter.dispose();
      },
    };
  }

  NS.WINAMP_KINDS = KINDS;
  NS.createWinamp = createWinamp;
  NS.createSignal = createSignal;
  NS.winampSignal = Object.freeze({ bandLevel, waveAt, pulse, spectrumAt, triggerIndex });
})(typeof globalThis !== "undefined" ? globalThis : self);
