/**
 * Standalone player — Winamp-style visuals.
 *
 * Three painters behind one small interface (canvas, resize, recolor,
 * setAmount, draw, dispose): Spectrum (mirrored segmented analyser with falling
 * peaks), Scope (oscilloscope trace) and Warp (MilkDrop-like feedback tunnel,
 * WebGL 2). `amount` is how far things move, about 0.45 to 1.2.
 *
 * They follow the playing sound through audio-tap.js. When that can't be read
 * (protected tracks, a tab opened before the extension) a synthetic beat stands
 * in. Painters own no timers: the frame loop in visuals.js advances them and
 * decides when they run.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const KINDS = Object.freeze(["spectrum", "scope", "warp"]);
  const MAX_DPR = 2;
  const WARP_MAX_PIXELS = 2560 * 1440;
  const TAU = Math.PI * 2;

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
        t += dt;
        if (dt <= 0) {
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
        }
        measure(dt);
        live = heard || silentFor < SILENCE_GRACE;
      },
      /** Synthetic time only: fills Warp's first frame. */
      skip(dt) {
        t += dt;
      },
      band(i, n) {
        const x = i / (n - 1);
        return live
          ? clamp01(spectrumAt(frame.freq, frame.rate, x, 1 / n) / levelRef) ** 2.4
          : bandLevel(i, x, t);
      },
      /** Trace height (about -1 to 1) at x from 0 to 1. */
      wave(x) {
        if (!live) {
          return waveAt(x * 2.2, t);
        }
        const at = trigger + x * (WAVE_WINDOW - 2);
        const i = Math.floor(at);
        const value = frame.wave[i] + (frame.wave[i + 1] - frame.wave[i]) * (at - i);
        return ((value - 128) / 128 / waveRef) * 0.85;
      },
      kick: () => (live ? kick : pulse(t, 2, 3)),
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
    let lit = null;
    let pitch = 0; // bar + gap, device px
    let gap = 0;
    let segment = 0; // segment + gap, device px
    let rows = 0;
    let amount = 1;
    let colors = { main: { r: 255, g: 85, b: 0 }, second: { r: 0, g: 255, b: 85 } };

    /** The analyser's ramp, from a deep main colour up to the second one. */
    function ramp(from, to) {
      const { main, second } = colors;
      const gradient = ctx.createLinearGradient(0, canvas.height, 0, canvas.height - rows * segment);
      gradient.addColorStop(0, rgba({ r: main.r * 0.7, g: main.g * 0.7, b: main.b * 0.7 }, from));
      gradient.addColorStop(0.5, rgba(main, (from + to) / 2));
      gradient.addColorStop(1, rgba(second, to));
      return gradient;
    }

    function paintRamps() {
      body = ramp(0.7, 0.95);
      lit = ramp(1, 1);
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
        dpr = Math.min(MAX_DPR, ratio);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        gap = Math.max(1, Math.round(4 * dpr));
        const bands = Math.max(8, Math.min(48, Math.round(w / 40)));
        pitch = (canvas.width + gap) / (bands * 2);
        segment = Math.round(9 * dpr);
        rows = Math.max(8, Math.floor((canvas.height * 0.36) / segment));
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
        const line = Math.max(1, Math.round(3 * dpr));
        for (let band = 0; band < levels.length; band += 1) {
          advance(band, dt);
        }
        ctx.clearRect(0, 0, width, height);
        eachBar((band, x, w) => {
          const level = Math.max(1, levels[band] * rows);
          const full = Math.floor(level);
          ctx.fillStyle = body;
          ctx.fillRect(x, height - (full - 1) * segment, w, (full - 1) * segment);
          ctx.fillStyle = lit;
          ctx.fillRect(x, height - full * segment, w, segment);
          // The next segment fades in, so bars grow smoothly rather than in steps.
          ctx.globalAlpha = level - full;
          ctx.fillRect(x, height - (full + 1) * segment, w, segment);
          ctx.globalAlpha = 1;
        });
        // Cut the bars into segments.
        for (let row = 1; row <= rows + 1; row += 1) {
          ctx.clearRect(0, height - row * segment, width, line);
        }
        const cap = Math.max(1, Math.round(2 * dpr));
        ctx.fillStyle = rgba(colors.second, 1);
        eachBar((band, x, w) => {
          ctx.globalAlpha = holds[band] > 0 ? 0.95 : Math.max(0.2, 0.95 - falls[band] * 0.9);
          ctx.fillRect(x, height - Math.round(peaks[band] * rows * segment) - segment, w, cap);
        });
        ctx.globalAlpha = 1;
        // Light on the floor, behind the bars, following the bass.
        const lows = Math.min(6, levels.length);
        let bass = 0;
        for (let band = 0; band < lows; band += 1) {
          bass += levels[band] / lows;
        }
        const reach = height * 0.19;
        const floor = ctx.createLinearGradient(0, height, 0, height - reach);
        floor.addColorStop(0, rgba(colors.main, (0.1 + 0.2 * bass).toFixed(3)));
        floor.addColorStop(1, rgba(colors.main, 0));
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = floor;
        ctx.fillRect(0, height - reach, width, reach);
        ctx.globalCompositeOperation = "source-over";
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
      const raw = Float32Array.from({ length: n + 1 }, (_, i) => signal.wave(i / n));
      return raw.map((v, i) => {
        const smooth = (raw[Math.max(0, i - 1)] + 2 * v + raw[Math.min(n, i + 1)]) / 4;
        // The ends settle on the baseline.
        return smooth * Math.max(0, Math.sin((Math.PI * i) / n)) ** 0.7;
      });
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
        const dpr = Math.min(MAX_DPR, ratio);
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
          ctx.globalAlpha = 1 - Math.exp(-9 * seconds);
          ctx.fillRect(0, 0, width, height);
          ctx.globalCompositeOperation = "source-over";
        } else {
          ctx.clearRect(0, 0, width, height);
        }
        const samples = readTrace();
        const kick = signal.kick();
        ctx.strokeStyle = beam;
        trace(samples, -0.45, 0.3, 1.25); // faint mirrored ghost
        trace(samples, 1, 0.1, 12 + 6 * kick);
        trace(samples, 1, 1, 2 + 0.9 * kick);
        ctx.globalAlpha = 1;
      },
      dispose() {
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
  float zoom = 1.0 - uStep * (0.34 + 0.12 * sin(uTime * 0.13) + 0.08 * sin(a * 3.0 + uTime * 0.4) + 0.22 * uKick);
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

  vec3 color = max(trail, tint * ring * 0.85);
  color = max(color, mix(uSecond, vec3(1.0), 0.35) * min(sparks, 1.0) * 0.8);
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
      const from = sparkAt(t).map((v) => v * (1 + step * (0.34 + 0.22 * kick)));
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
        const scale = Math.min(MAX_DPR, ratio, Math.sqrt(WARP_MAX_PIXELS / (w * h)));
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
        advance(dt);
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
   * @param {"spectrum" | "scope" | "warp"} kind
   * @param {() => void} onLost The GPU context went away; the painter is dead.
   */
  function createWinamp(doc, kind, onLost) {
    const canvas = doc.createElement("canvas");
    canvas.className = `winamp ${kind}`;
    const signal = createSignal(doc);
    let painter;
    try {
      painter =
        kind === "spectrum"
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
  NS.winampSignal = Object.freeze({ bandLevel, waveAt, pulse, spectrumAt, triggerIndex });
})(typeof globalThis !== "undefined" ? globalThis : self);
