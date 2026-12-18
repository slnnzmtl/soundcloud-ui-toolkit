/**
 * Standalone player — lyrics: LRC parsing, search attempts and the client
 * that asks the background worker for a track's lyrics (LRCLIB).
 *
 * No DOM and no SoundCloud selectors. Nothing is requested until load() is
 * called, which the controller only does while the lyrics are shown.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const FETCH_MESSAGE = "scx-lyrics-fetch";
  const CACHE_LIMIT = 20;
  const MAX_ATTEMPTS = 3;
  const STAMPS = /^\s*((?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*)+)(.*)$/;
  const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  /** Upload notes in a title that are not part of the song's name. */
  const NOISE =
    /(?<!\p{L})(prod(uced)?\.?( by)?|free\s?(dl|download)|official|video|audio|lyrics?|premiere|out now|hq|hd|visuali[sz]er|explicit|f(ea)?t\.?|клип|премьера|текст)(?!\p{L})/iu;

  /**
   * @param {string} text LRC
   * @returns {{ timeSec: number, text: string }[]} sorted by time
   */
  function parseLrc(text) {
    const lines = [];
    for (const raw of String(text || "").split(/\r?\n/)) {
      const match = STAMPS.exec(raw);
      if (!match) {
        continue;
      }
      // Word-level stamps (<00:12.34>) are not used: timing is per line.
      const words = match[2].replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "").replace(/\s+/g, " ").trim();
      STAMP.lastIndex = 0;
      let stamp;
      while ((stamp = STAMP.exec(match[1]))) {
        const fraction = stamp[3] ? Number(`0.${stamp[3]}`) : 0;
        lines.push({ timeSec: Number(stamp[1]) * 60 + Number(stamp[2]) + fraction, text: words });
      }
    }
    return lines.map((line, order) => ({ line, order })).sort((a, b) => a.line.timeSec - b.line.timeSec || a.order - b.order).map((entry) => entry.line);
  }

  /** Index of the line being sung at `sec`; -1 before the first line. */
  function lineAt(lines, sec) {
    let low = 0;
    let high = lines.length - 1;
    let found = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lines[mid].timeSec <= sec) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return found;
  }

  function cleanName(value) {
    return String(value || "")
      .replace(/[([{][^)\]}]*[)\]}]/g, (group) => (NOISE.test(group) ? " " : group))
      .replace(/\s+(f(ea)?t\.?|prod\.?( by)?)\s.*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * Ordered search attempts. SoundCloud titles often read "Artist - Title
   * (prod. X) [Free DL]" under a label's or uploader's name.
   * @returns {{ title: string, artist: string }[]}
   */
  function queries(title, artist) {
    const attempts = [];
    const add = (t, a) => {
      const entry = { title: cleanName(t), artist: cleanName(a) };
      if (entry.title && !attempts.some((have) => have.title === entry.title && have.artist === entry.artist)) {
        attempts.push(entry);
      }
    };
    const split = /^(.+?)\s+[-\u2013\u2014]\s+(.+)$/.exec(String(title || ""));
    if (split) {
      add(split[2], split[1]);
    }
    add(title, artist);
    if (split) {
      add(split[2], artist);
    }
    return attempts.slice(0, MAX_ATTEMPTS);
  }

  function defaultSend(message) {
    return new Promise((resolve) => {
      const runtime = global.chrome && global.chrome.runtime;
      if (!runtime || typeof runtime.sendMessage !== "function") {
        resolve({ ok: false, reason: "network" });
        return;
      }
      try {
        runtime.sendMessage(message, (response) => {
          void runtime.lastError;
          resolve(response && typeof response === "object" ? response : { ok: false, reason: "network" });
        });
      } catch {
        resolve({ ok: false, reason: "network" });
      }
    });
  }

  function toState(response) {
    if (response.instrumental === true) {
      return { status: "instrumental", lines: [] };
    }
    const synced = parseLrc(response.synced);
    if (synced.some((line) => line.text)) {
      return { status: "synced", lines: synced };
    }
    const plain = String(response.plain || "")
      .split(/\r?\n/)
      .map((text) => ({ timeSec: null, text: text.trim() }))
      .filter((line) => line.text);
    return plain.length ? { status: "plain", lines: plain } : { status: "not-found", lines: [] };
  }

  /**
   * @param {{ onChange: (state: { status: string, lines: object[] }) => void, send?: Function }} options
   * status: idle | loading | synced | plain | instrumental | not-found | error
   */
  function createLyrics(options) {
    const send = options.send || defaultSend;
    /** @type {Map<string, object>} track identity → state */
    const cache = new Map();
    let generation = 0;
    let state = { status: "idle", lines: [] };

    function emit(next) {
      state = next;
      options.onChange(state);
    }

    /**
     * @param {{ identity: string, title: string, artist: string, durationSec: number | null }} track
     * @param {boolean} [again] ignore a remembered answer
     */
    async function load(track, again) {
      generation += 1;
      const mine = generation;
      const key = track && track.identity;
      if (!key) {
        emit({ status: "not-found", lines: [] });
        return;
      }
      if (!again && cache.has(key)) {
        emit(cache.get(key));
        return;
      }
      emit({ status: "loading", lines: [] });
      let result = { status: "not-found", lines: [] };
      for (const attempt of queries(track.title, track.artist)) {
        const response = await send({
          type: FETCH_MESSAGE,
          title: attempt.title,
          artist: attempt.artist,
          durationSec: typeof track.durationSec === "number" ? Math.round(track.durationSec) : null,
        });
        if (mine !== generation) {
          return;
        }
        if (response && response.ok) {
          result = toState(response);
          if (result.status !== "not-found") {
            break;
          }
        } else if (!response || response.reason !== "not-found") {
          emit({ status: "error", lines: [] });
          return;
        }
      }
      cache.delete(key);
      cache.set(key, result);
      if (cache.size > CACHE_LIMIT) {
        cache.delete(cache.keys().next().value);
      }
      emit(result);
    }

    return {
      load,
      /** Forget the pending answer; nothing is shown. */
      stop() {
        generation += 1;
        state = { status: "idle", lines: [] };
      },
      state: () => state,
    };
  }

  NS.LYRICS_FETCH_MESSAGE = FETCH_MESSAGE;
  NS.lyricsUtil = Object.freeze({ parseLrc, lineAt, queries, cleanName });
  NS.createLyrics = createLyrics;
})(typeof globalThis !== "undefined" ? globalThis : self);
