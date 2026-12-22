// Page script for the promo recorder. Answers the visuals' requests for sound
// the way content/player/audio-tap.js does, from the promo song's samples
// instead of SoundCloud's audio, so the motions follow the real music.
(() => {
  if (window.__song) {
    return;
  }
  const RATE = 44100;
  const SIZE = 4096;
  const WAVE = 2048;
  const SMOOTHING = 0.4;
  const FLOOR_DB = -90;
  const RANGE_DB = 80;

  // t: position in the song file; offset: add it to get the track position.
  const song = (window.__song = { t: 0, offset: 0, on: false, id: 1 });
  let samples = null;
  window.__loadSong = async () => {
    const response = await fetch("/__song.f32");
    samples = new Float32Array(await response.arrayBuffer());
  };

  // Blackman window, as in AnalyserNode.
  const blackman = Float64Array.from({ length: SIZE }, (_, i) => {
    const u = (2 * Math.PI * i) / SIZE;
    return 0.42 - 0.5 * Math.cos(u) + 0.08 * Math.cos(2 * u);
  });
  const smooth = new Float64Array(SIZE / 2);

  function fft(re, im) {
    for (let i = 1, j = 0; i < SIZE; i += 1) {
      let bit = SIZE >> 1;
      for (; j & bit; bit >>= 1) {
        j ^= bit;
      }
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let length = 2; length <= SIZE; length <<= 1) {
      const half = length / 2;
      for (let k = 0; k < half; k += 1) {
        const cos = Math.cos((-2 * Math.PI * k) / length);
        const sin = Math.sin((-2 * Math.PI * k) / length);
        for (let i = k; i < SIZE; i += length) {
          const j = i + half;
          const x = re[j] * cos - im[j] * sin;
          const y = re[j] * sin + im[j] * cos;
          re[j] = re[i] - x;
          im[j] = im[i] - y;
          re[i] += x;
          im[i] += y;
        }
      }
    }
  }

  const byte = (value) => Math.max(0, Math.min(255, value));

  document.addEventListener("scx-audio-pull", () => {
    if (!samples || !song.on) {
      return;
    }
    const start = Math.floor(song.t * RATE) - SIZE;
    const re = new Float64Array(SIZE);
    const im = new Float64Array(SIZE);
    const wave = new Uint8Array(WAVE);
    for (let i = 0; i < SIZE; i += 1) {
      const sample = samples[start + i] || 0;
      re[i] = sample * blackman[i];
      if (i >= SIZE - WAVE) {
        wave[i - SIZE + WAVE] = byte(128 * (1 + sample));
      }
    }
    fft(re, im);
    const freq = new Uint8Array(SIZE / 2);
    for (let i = 0; i < SIZE / 2; i += 1) {
      const size = Math.hypot(re[i], im[i]) / SIZE;
      smooth[i] = SMOOTHING * smooth[i] + (1 - SMOOTHING) * size;
      const db = 20 * Math.log10(smooth[i] || 1e-9);
      freq[i] = byte((255 / RANGE_DB) * (db - FLOOR_DB));
    }
    const detail = { id: song.id, rate: RATE, freq, wave };
    document.dispatchEvent(new CustomEvent("scx-audio-frame", { detail }));
  });

  document.addEventListener("scx-audio-clock", () => {
    if (song.on) {
      const detail = song.t + song.offset;
      document.dispatchEvent(new CustomEvent("scx-audio-time", { detail }));
    }
  });
})();
