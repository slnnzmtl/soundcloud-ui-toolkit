/**
 * Standalone player — lyrics: LRC parsing, search attempts and the client
 * that asks the background worker for a track's lyrics (LRCLIB) or shows the
 * ones from a file the listener opened.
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
  /** As much as the background worker takes from LRCLIB: every line becomes an element. */
  const FILE_MAX_BYTES = 100 * 1024;
  const STAMPS = /^\s*((?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*)+)(.*)$/;
  const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  /** Upload notes in a title that are not part of the song's name. */
  const NOISE =
    /(?<!\p{L})(prod(uced)?\.?( by)?|free\s?(dl|download)|official|video|audio|lyrics?|premiere|out now|hq|hd|visuali[sz]er|explicit|f(ea)?t\.?|клип|премьера|текст)(?!\p{L})/iu;

  const WORD_STAMP = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
  /** Seconds a sung character takes when nothing better is known. */
  const SEC_PER_CHAR = 0.12;

  const stampSec = (match) => Number(match[1]) * 60 + Number(match[2]) + (match[3] ? Number(`0.${match[3]}`) : 0);

  /**
   * Word-level stamps of an enhanced LRC line: "<00:12.3>two words <00:13.1>more <00:14>".
   * A part that continues the word before it ("moon<..>light") is marked `glue`.
   * @returns {{ parts: { timeSec: number | null, text: string, glue?: boolean }[], endSec: number | null } | null}
   */
  function wordParts(body) {
    const parts = [];
    let at = null;
    let last = 0;
    let endSec = null;
    let stamp;
    let open = false; // the text so far ends inside a word
    const take = (until) => {
      const raw = body.slice(last, until);
      const text = raw.replace(/\s+/g, " ").trim();
      if (text) {
        const part = { timeSec: at, text };
        if (open && !/^\s/.test(raw)) {
          part.glue = true; // a syllable of the word before: no space between them
        }
        parts.push(part);
      }
      if (raw) {
        open = !/\s$/.test(raw);
      }
      return Boolean(text);
    };
    WORD_STAMP.lastIndex = 0;
    while ((stamp = WORD_STAMP.exec(body))) {
      take(stamp.index);
      at = stampSec(stamp);
      last = WORD_STAMP.lastIndex;
    }
    if (at === null) {
      return null;
    }
    if (!take(body.length)) {
      endSec = at; // a closing stamp marks where the line ends
    }
    return parts.length ? { parts, endSec } : null;
  }

  /**
   * @param {string} text LRC
   * @returns {{ timeSec: number, text: string, parts?: { timeSec: number, text: string }[], endSec?: number }[]}
   *   sorted by time; `parts` and `endSec` only where the line carries word stamps
   */
  function parseLrc(text) {
    const lines = [];
    for (const raw of String(text || "").split(/\r?\n/)) {
      const match = STAMPS.exec(raw);
      if (!match) {
        continue;
      }
      const timed = wordParts(match[2]);
      const words = match[2].replace(WORD_STAMP, "").replace(/\s+/g, " ").trim();
      STAMP.lastIndex = 0;
      let stamp;
      while ((stamp = STAMP.exec(match[1]))) {
        const timeSec = stampSec(stamp);
        const line = { timeSec, text: words };
        if (timed) {
          line.parts = timed.parts.map((part) => ({
            timeSec: part.timeSec === null ? timeSec : part.timeSec,
            text: part.text,
            ...(part.glue ? { glue: true } : null),
          }));
          if (timed.endSec !== null) {
            line.endSec = timed.endSec;
          }
        }
        lines.push(line);
      }
    }
    return lines.map((line, order) => ({ line, order })).sort((a, b) => a.line.timeSec - b.line.timeSec || a.order - b.order).map((entry) => entry.line);
  }

  class LyricsFileError extends Error {}

  /**
   * Seconds the file asks to move its lines: "[offset:+500]" shows them half a second sooner.
   */
  function offsetSec(text) {
    const match = /^[ \t]*\[offset:\s*([+-]?\d{1,6})\s*\]/im.exec(text);
    return match ? -Number(match[1]) / 1000 : 0;
  }

  function decodeText(bytes) {
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
    try {
      const text = new global.TextDecoder(utf16 || "utf-8", { fatal: true }).decode(bytes);
      return text.includes("\0") ? null : text;
    } catch {
      return null;
    }
  }

  /**
   * A lyrics file → its lines. Rejects with LyricsFileError (user-facing message).
   * @param {File} file
   * @returns {Promise<{ name: string, lines: object[] }>}
   */
  async function readLyricsFile(file) {
    if (file.size > FILE_MAX_BYTES) {
      throw new LyricsFileError("That file is larger than 100 KB.");
    }
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      throw new LyricsFileError("That file couldn't be read.");
    }
    const text = decodeText(bytes);
    if (text === null) {
      throw new LyricsFileError("That file couldn't be read. It has to be text saved as UTF-8.");
    }
    const shift = offsetSec(text);
    const move = (sec) => Math.max(0, sec + shift);
    const lines = parseLrc(text.replace(/\r\n?/g, "\n")).map((line) => ({
      ...line,
      timeSec: move(line.timeSec),
      ...(line.parts ? { parts: line.parts.map((part) => ({ ...part, timeSec: move(part.timeSec) })) } : null),
      ...(typeof line.endSec === "number" ? { endSec: move(line.endSec) } : null),
    }));
    if (!lines.some((line) => line.text)) {
      throw new LyricsFileError("That file has no timed lines, so it can't follow the music.");
    }
    return { name: file.name, lines };
  }

  /**
   * Opened files by track identity. Kept here rather than in the client, which
   * goes with the player: a file stays until the page reloads.
   * @type {Map<string, object>}
   */
  const files = new Map();
  /** Clients with a track, so that they hear of a file another one opens or drops. */
  const clients = new Set();

  /**
   * When each word of a line starts and ends. Word stamps are used where the line has
   * them; otherwise the words are spread over the line by their length, which
   * is an estimate.
   * @param {{ timeSec: number, text: string, parts?: object[], endSec?: number }} line
   * @param {number | null} nextSec when the following line starts
   * @returns {{ text: string, timeSec: number, endSec: number, glue?: boolean }[]} `glue`: no space before it
   */
  function wordTimes(line, nextSec) {
    const limit = typeof nextSec === "number" ? nextSec : Infinity;
    const stamped =
      Array.isArray(line.parts) &&
      line.parts.every(
        (part, i) => part.timeSec >= line.timeSec - 0.05 && part.timeSec <= limit + 0.05 && (i === 0 || part.timeSec >= line.parts[i - 1].timeSec)
      );
    const parts = stamped ? line.parts : [{ timeSec: line.timeSec, text: line.text }];
    const weight = (word) => word.length + 1;
    const out = [];
    parts.forEach((part, i) => {
      const words = part.text.split(" ").filter(Boolean);
      const total = words.reduce((sum, word) => sum + weight(word), 0);
      let end;
      if (i + 1 < parts.length) {
        end = parts[i + 1].timeSec;
      } else if (stamped && typeof line.endSec === "number") {
        end = line.endSec;
      } else {
        end = Math.min(part.timeSec + total * SEC_PER_CHAR, limit);
      }
      const span = Math.max(0, end - part.timeSec);
      let at = part.timeSec;
      words.forEach((word, n) => {
        const until = at + (span * weight(word)) / total;
        const entry = { text: word, timeSec: at, endSec: until };
        if (n === 0 && stamped && part.glue) {
          entry.glue = true;
        }
        out.push(entry);
        at = until;
      });
    });
    return out;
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
   * An opened file's state also has `file`, its name.
   */
  function createLyrics(options) {
    const send = options.send || defaultSend;
    /** @type {Map<string, object>} track identity → state */
    const cache = new Map();
    let generation = 0;
    let state = { status: "idle", lines: [] };
    /** The track last asked for. */
    let current = null;
    const client = {
      onFile(key) {
        if (current && current.identity === key) {
          load(current);
        }
      },
    };

    function tellOthers(key) {
      for (const other of clients) {
        if (other !== client) {
          other.onFile(key);
        }
      }
    }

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
      current = key ? track : null;
      clients.add(client);
      if (!key) {
        emit({ status: "not-found", lines: [] });
        return;
      }
      if (files.has(key)) {
        emit(files.get(key));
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
      /**
       * Show a file's lyrics for a track from now on; it is not looked up any more.
       * @param {{ identity: string }} track may no longer be the one playing
       * @returns {boolean} whether they are on screen now
       */
      useFile(track, { name, lines }) {
        const next = { status: "synced", lines, file: name };
        files.set(track.identity, next);
        tellOthers(track.identity);
        if (!current || current.identity !== track.identity) {
          return false;
        }
        generation += 1; // a pending answer is not wanted any more
        emit(next);
        return true;
      },
      /** Forget a track's file and go back to LRCLIB. */
      dropFile(track) {
        files.delete(track.identity);
        tellOthers(track.identity);
        return load(track);
      },
      /** Forget the pending answer; nothing is shown. */
      stop() {
        clients.delete(client);
        generation += 1;
        current = null;
        state = { status: "idle", lines: [] };
      },
      state: () => state,
    };
  }

  NS.LYRICS_FETCH_MESSAGE = FETCH_MESSAGE;
  NS.lyricsUtil = Object.freeze({ parseLrc, lineAt, wordTimes, queries, cleanName, readLyricsFile, LyricsFileError });
  NS.createLyrics = createLyrics;
})(typeof globalThis !== "undefined" ? globalThis : self);
