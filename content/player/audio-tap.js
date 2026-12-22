/**
 * Standalone player — audio tap (page world).
 *
 * SoundCloud plays a detached <audio> element through its own Web Audio graph,
 * which content scripts can't see. This script remembers the source nodes the
 * page creates. While a moving visual asks for data it hangs an analyser
 * off the playing source: a side branch with no output, so the sound itself is
 * never changed. Levels go only to the content script in the same tab; nothing
 * is recorded, stored or sent anywhere.
 *
 * Protocol (synchronous DOM events): the content script dispatches
 * `scx-audio-pull`; if something is playing, `scx-audio-frame` answers with
 * { id, rate, freq, wave }. With no pulls for a while the analyser is removed.
 *
 * `scx-audio-clock` is answered with `scx-audio-time`, whose detail is the
 * playing element's position in seconds. It reads one number and attaches
 * nothing; the lyrics use it because the player bar only shows whole seconds.
 *
 * `scx-audio-end` is answered the same way with `scx-audio-left`: { at, left },
 * the position and the seconds left to the end. The sleep timer uses it to stop
 * before the next track is heard.
 */
(function () {
  if (window !== window.top || !window.AudioContext) {
    return;
  }
  const FFT_SIZE = 4096;
  const WAVE_SIZE = 2048;
  const IDLE_MS = 1500;
  const proto = [AudioContext.prototype, BaseAudioContext.prototype].find((p) =>
    Object.prototype.hasOwnProperty.call(p, "createMediaElementSource")
  );
  if (!proto || proto.createMediaElementSource.__scxTap) {
    return;
  }

  /** Weak, so finished tracks can be collected: { id, node, element }. */
  let sources = [];
  let nextId = 1;
  let tap = null; // { id, node, analyser, freq, wave, timer }
  let lastPull = 0;

  const native = proto.createMediaElementSource;
  function createMediaElementSource(element) {
    const node = native.apply(this, arguments);
    sources = sources.filter((s) => s.node.deref() && s.element.deref());
    sources.push({ id: nextId++, node: new WeakRef(node), element: new WeakRef(element) });
    return node;
  }
  createMediaElementSource.__scxTap = true;
  proto.createMediaElementSource = createMediaElementSource;

  function playingSource() {
    for (let i = sources.length - 1; i >= 0; i -= 1) {
      const node = sources[i].node.deref();
      const element = sources[i].element.deref();
      if (node && element && !element.paused && !element.ended) {
        return { id: sources[i].id, node, element };
      }
    }
    return null;
  }

  function detach() {
    if (!tap) {
      return;
    }
    clearInterval(tap.timer);
    try {
      tap.node.disconnect(tap.analyser);
    } catch {
      /* the page already disconnected this source */
    }
    tap = null;
  }

  function attach(source) {
    detach();
    const analyser = source.node.context.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    analyser.smoothingTimeConstant = 0.4;
    analyser.minDecibels = -90;
    analyser.maxDecibels = -10;
    source.node.connect(analyser);
    const current = {
      id: source.id,
      node: source.node,
      analyser,
      freq: new Uint8Array(analyser.frequencyBinCount),
      wave: new Uint8Array(WAVE_SIZE),
      timer: 0,
    };
    current.timer = setInterval(() => {
      if (performance.now() - lastPull > IDLE_MS) {
        detach();
      } else {
        // No-op while connected; restores the branch if the page rewired it.
        current.node.connect(analyser);
      }
    }, 1000);
    tap = current;
  }

  document.addEventListener("scx-audio-clock", () => {
    try {
      const source = playingSource();
      if (source) {
        document.dispatchEvent(new CustomEvent("scx-audio-time", { detail: source.element.currentTime }));
      }
    } catch {
      /* no answer: the asker falls back to the player bar */
    }
  });

  document.addEventListener("scx-audio-end", () => {
    try {
      const source = playingSource();
      if (source) {
        const at = source.element.currentTime;
        document.dispatchEvent(new CustomEvent("scx-audio-left", { detail: { at, left: source.element.duration - at } }));
      }
    } catch {
      /* no answer: the asker falls back to the player bar */
    }
  });

  document.addEventListener("scx-audio-pull", () => {
    try {
      const source = playingSource();
      if (!source) {
        return;
      }
      lastPull = performance.now();
      if (!tap || tap.id !== source.id) {
        attach(source);
      }
      tap.analyser.getByteFrequencyData(tap.freq);
      tap.analyser.getByteTimeDomainData(tap.wave);
      document.dispatchEvent(
        new CustomEvent("scx-audio-frame", {
          detail: {
            id: tap.id,
            rate: tap.analyser.context.sampleRate,
            freq: tap.freq,
            wave: tap.wave,
          },
        })
      );
    } catch {
      detach();
    }
  });
})();
