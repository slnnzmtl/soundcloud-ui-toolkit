/**
 * Standalone player — Winamp-style visuals.
 *
 * Three painters behind one small interface (canvas, resize, recolor, draw,
 * dispose): Spectrum (segmented analyser with falling peaks), Scope
 * (oscilloscope trace) and Warp (MilkDrop-like feedback tunnel, WebGL 2).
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

  function createSpectrum(canvas, signal) {
    const ctx = context2d(canvas);
    let dpr = 1;
    let levels = new Float32Array(0);
    let peaks = new Float32Array(0);
    let holds = new Float32Array(0);
    let gradient = null;
    let pitch = 0; // bar + gap, device px
    let gap = 0;
    let segment = 0; // segment + gap, device px
    let rows = 0;
    let colors = { main: { r: 255, g: 85, b: 0 }, second: { r: 0, g: 255, b: 85 } };

    /** The analyser's ramp, from a deep main colour up to the second one. */
    function ramp() {
      const { main, second } = colors;
      gradient = ctx.createLinearGradient(0, canvas.height, 0, canvas.height - rows * segment);
      gradient.addColorStop(0, rgba({ r: main.r * 0.5, g: main.g * 0.5, b: main.b * 0.5 }, 1));
      gradient.addColorStop(0.45, rgba(main, 1));
      gradient.addColorStop(1, rgba(second, 1));
    }

    return {
      resize(w, h, ratio) {
        dpr = Math.min(MAX_DPR, ratio);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        gap = Math.max(1, Math.round(3 * dpr));
        const bars = Math.max(16, Math.min(96, Math.round(w / 22)));
        pitch = (canvas.width + gap) / bars;
        segment = Math.round(9 * dpr);
        rows = Math.max(8, Math.floor((canvas.height * 0.6) / segment));
        if (levels.length !== bars) {
          levels = new Float32Array(bars);
          peaks = new Float32Array(bars);
          holds = new Float32Array(bars);
          for (let i = 0; i < bars; i += 1) {
            levels[i] = signal.band(i, bars);
            peaks[i] = levels[i];
          }
        }
        ramp();
      },
      recolor(next) {
        colors = next;
        ramp();
      },
      draw(dt) {
        signal.update(dt);
        const { width, height } = canvas;
        const n = levels.length;
        const line = Math.max(1, Math.round(2 * dpr));
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = gradient;
        for (let i = 0; i < n; i += 1) {
          const target = signal.band(i, n);
          const rate = target > levels[i] ? 28 : 7;
          levels[i] += (target - levels[i]) * (1 - Math.exp(-rate * dt));
          if (levels[i] >= peaks[i]) {
            peaks[i] = levels[i];
            holds[i] = 0.5;
          } else if (holds[i] > 0) {
            holds[i] -= dt;
          } else {
            peaks[i] = Math.max(levels[i], peaks[i] - 0.35 * dt);
          }
          const x = Math.round(i * pitch);
          const barHeight = Math.max(1, Math.round(levels[i] * rows)) * segment;
          ctx.fillRect(x, height - barHeight, Math.round((i + 1) * pitch) - gap - x, barHeight);
        }
        // Cut the bars into segments.
        for (let row = 1; row <= rows; row += 1) {
          ctx.clearRect(0, height - row * segment, width, line);
        }
        ctx.fillStyle = rgba(colors.second, 0.85);
        for (let i = 0; i < n; i += 1) {
          const x = Math.round(i * pitch);
          const y = height - Math.round(peaks[i] * rows * segment) - segment;
          ctx.fillRect(x, y, Math.round((i + 1) * pitch) - gap - x, line);
        }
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
    let history = []; // newest first
    let color = { r: 255, g: 85, b: 0 };

    function trace(samples, alpha, lineWidth) {
      const last = samples.length - 1;
      ctx.beginPath();
      for (let i = 0; i <= last; i += 1) {
        const y = height * (0.5 + 0.3 * samples[i]);
        if (i === 0) {
          ctx.moveTo(0, y);
        } else {
          ctx.lineTo((i / last) * width, y);
        }
      }
      ctx.strokeStyle = rgba(color, alpha);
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
      },
      recolor(colors) {
        color = colors.main;
      },
      draw(dt) {
        signal.update(dt);
        const samples = new Float32Array(Math.max(64, Math.round(width / 3)) + 1);
        for (let i = 0; i < samples.length; i += 1) {
          samples[i] = signal.wave(i / (samples.length - 1));
        }
        history = dt > 0 ? [samples, ...history.slice(0, 4)] : [samples];
        ctx.clearRect(0, 0, width, height);
        // Phosphor afterglow: a few older traces, then the glow and the beam.
        for (let k = history.length - 1; k >= 1; k -= 1) {
          trace(history[k], 0.3 - k * 0.055, 1.5);
        }
        trace(samples, 0.1, 14);
        trace(samples, 0.2, 6);
        trace(samples, 1, 2);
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
uniform float uWave[64];
uniform vec3 uMain;
uniform vec3 uSecond;
out vec4 outColor;

float line(float d, float w) {
  return exp(-d * d / (w * w));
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
  vec3 trail = texture(uPrev, q * uRes.y / uRes + 0.5).rgb;
  trail = max(trail * exp(-uStep * 1.05) - uStep * 0.03, 0.0);

  float wobble = 0.03 * sin(a * 3.0 + uTime * 0.9)
    + 0.05 * waveAround(a);
  float ring = line(r - (0.27 + 0.03 * uKick + wobble), 0.0045);
  vec3 tint = mix(uMain, uSecond, 0.5 + 0.5 * sin(a * 2.0 + uTime * 0.35));

  vec2 orbit = 0.40 * vec2(cos(uTime * 0.53) * 1.35, sin(uTime * 0.71));
  float sparks = line(length(p - orbit), 0.011) + line(length(p + orbit), 0.011);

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
    for (const name of ["uRes", "uTime", "uStep", "uKick", "uWave", "uMain", "uSecond"]) {
      uniform[name] = gl.getUniformLocation(program, name);
    }

    let targets = [];
    let current = 0;
    let t = 0;
    const ring = new Float32Array(64);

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
      t += step;
      const next = 1 - current;
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets[next].framebuffer);
      gl.bindTexture(gl.TEXTURE_2D, targets[current].texture);
      gl.uniform1f(uniform.uTime, t);
      gl.uniform1f(uniform.uStep, step);
      readRing();
      gl.uniform1fv(uniform.uWave, ring);
      gl.uniform1f(uniform.uKick, signal.kick());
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
