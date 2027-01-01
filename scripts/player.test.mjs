import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

const PLAYER_FILES = [
  "content/player/adapter.js",
  "content/player/styles.js",
  "content/player/queue.js",
  "content/player/queue-view.js",
  "content/player/lyrics.js",
  "content/player/lyrics-view.js",
  "content/player/sleep.js",
  "content/player/sleep-view.js",
  "content/player/image-file.js",
  "content/player/view.js",
  "content/player/winamp.js",
  "content/player/visuals.js",
  "content/player/mini-view.js",
  "content/player/mini.js",
  "content/player/controller.js",
];

/** Load the pure player modules into a bare top-level context. */
function loadPlayerPure() {
  const context = { URL, TextDecoder };
  context.globalThis = context;
  context.window = context;
  context.window.top = context;
  for (const file of ["content/player/adapter.js", "content/player/queue.js", "content/player/lyrics.js", "content/player/sleep.js", "content/player/visuals.js"]) {
    vm.runInNewContext(read(file), context, { filename: file });
  }
  return context.__scxPlayer;
}

function loadSettings(store = {}) {
  const writes = [];
  const pageCache = { value: null };
  const context = {
    document: { documentElement: { classList: { add() {}, remove() {}, contains: () => false, toggle() {} } } },
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    localStorage: {
      getItem: () => pageCache.value,
      setItem: (_key, value) => {
        pageCache.value = value;
      },
    },
    chrome: {
      runtime: { lastError: undefined },
      storage: {
        sync: {
          get(key, cb) {
            cb({ [key]: store[key] == null ? undefined : JSON.parse(JSON.stringify(store[key])) });
          },
          set(obj, cb) {
            writes.push(JSON.parse(JSON.stringify(obj)));
            Object.assign(store, JSON.parse(JSON.stringify(obj)));
            cb?.();
          },
        },
        onChanged: { addListener() {} },
      },
    },
  };
  context.globalThis = context;
  context.self = context;
  for (const file of ["shared/settings/catalogs.js", "shared/settings/apply.js", "shared/settings.js"]) {
    vm.runInNewContext(read(file), context, { filename: file });
  }
  return { S: context.ScxSettings, store, writes, pageCache };
}

/** A settings object as v1.5.4 stored it (no player keys) with custom presets. */
function legacySettings() {
  return {
    enabled: true,
    hideSidebar: true,
    hideUpsells: true,
    theme: "c_abc123",
    radius: "large",
    font: "default",
    heroBackgroundStyle: "cover",
    heroWaveformStyle: "accent",
    customPresets: [
      {
        id: "c_abc123",
        label: "Custom 1",
        palette: { background: "#101820", surface: "#1a2530", accent: "#ff7a00", text: "#f0f0f0" },
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Adapter helpers

test("parseClock reads M:SS, H:MM:SS and remaining time", () => {
  const { util } = loadPlayerPure();
  assert.equal(util.parseClock("0:00"), 0);
  assert.equal(util.parseClock("2:14"), 134);
  assert.equal(util.parseClock("2:13:40"), 8020);
  assert.equal(util.parseClock("-0:42"), 42);
  assert.equal(util.parseClock(" 10:05 "), 605);
  assert.equal(util.parseClock("42"), null);
  assert.equal(util.parseClock("live"), null);
  assert.equal(util.parseClock(""), null);
  assert.equal(util.parseClock(null), null);
});

test("formatClock switches to H:MM:SS and handles unknown values", () => {
  const { util } = loadPlayerPure();
  assert.equal(util.formatClock(0), "0:00");
  assert.equal(util.formatClock(59.9), "0:59");
  assert.equal(util.formatClock(134), "2:14");
  assert.equal(util.formatClock(3600), "1:00:00");
  assert.equal(util.formatClock(8020), "2:13:40");
  assert.equal(util.formatClock(null), "--:--");
  assert.equal(util.formatClock(-1), "--:--");
  assert.equal(util.formatClock(Number.NaN), "--:--");
  assert.equal(util.spokenClock(8020), "2 hours 13 minutes 40 seconds");
  assert.equal(util.spokenClock(61), "1 minute 1 second");
  assert.equal(util.spokenClock(0), "0 seconds");
  assert.equal(util.spokenClock(undefined), "unknown");
});

test("normalizeSoundCloudUrl accepts only soundcloud.com https paths", () => {
  const { util } = loadPlayerPure();
  assert.equal(util.normalizeSoundCloudUrl("/artist/track"), "https://soundcloud.com/artist/track");
  assert.equal(
    util.normalizeSoundCloudUrl("https://soundcloud.com/artist/track/?in=x#t=1"),
    "https://soundcloud.com/artist/track"
  );
  assert.equal(util.normalizeSoundCloudUrl("javascript:alert(1)"), null);
  assert.equal(util.normalizeSoundCloudUrl("https://evil.example/artist"), null);
  assert.equal(util.normalizeSoundCloudUrl("http://soundcloud.com/a"), null);
  assert.equal(util.normalizeSoundCloudUrl("//evil.example/a"), null);
  assert.equal(util.normalizeSoundCloudUrl("/"), null);
  assert.equal(util.normalizeSoundCloudUrl(""), null);
});

test("artwork URLs are limited to sndcdn and upgraded to t500x500", () => {
  const { util } = loadPlayerPure();
  const thumb = "https://i1.sndcdn.com/artworks-abc-t50x50.png";
  assert.equal(util.artworkUrlFromStyle(`url("${thumb}")`), thumb);
  assert.equal(util.artworkUrlFromStyle("none"), null);
  assert.equal(util.artworkUrlFromStyle('url("https://evil.example/a-t50x50.png")'), null);
  assert.equal(util.trustedArtworkUrl("//i1.sndcdn.com/a-large.jpg"), "https://i1.sndcdn.com/a-large.jpg");
  assert.equal(util.trustedArtworkUrl("data:image/png;base64,AAAA"), null);
  assert.equal(util.largeArtworkUrl(thumb), "https://i1.sndcdn.com/artworks-abc-t500x500.png");
  assert.equal(
    util.largeArtworkUrl("https://i1.sndcdn.com/avatars-x-large.jpg"),
    "https://i1.sndcdn.com/avatars-x-t500x500.jpg"
  );
  assert.equal(util.largeArtworkUrl("https://evil.example/a-t50x50.png"), null);
});

test("estimateElapsed interpolates at most 1.5 s and only while playing", () => {
  const { util } = loadPlayerPure();
  const base = { elapsedSec: 30, durationSec: 134, observedAt: 1000, playbackState: "playing" };
  assert.equal(util.estimateElapsed(base, 1000), 30);
  assert.equal(util.estimateElapsed(base, 1500), 30.5);
  assert.equal(util.estimateElapsed(base, 60_000), 30 + util.MAX_INTERPOLATION_SEC);
  assert.equal(util.estimateElapsed({ ...base, playbackState: "paused" }, 60_000), 30);
  assert.equal(util.estimateElapsed({ ...base, elapsedSec: 133.8 }, 3000), 134);
  assert.equal(util.estimateElapsed({ ...base, observedAt: 5000 }, 1000), 30);
  assert.equal(util.estimateElapsed({ ...base, elapsedSec: null }, 1000), null);
});

test("snapshotsEqual ignores observedAt only", () => {
  const { util } = loadPlayerPure();
  const a = { identity: "x", elapsedSec: 3, observedAt: 1, capabilities: { seek: true } };
  assert.equal(util.snapshotsEqual(a, { ...a, observedAt: 99 }), true);
  assert.equal(util.snapshotsEqual(a, { ...a, elapsedSec: 4 }), false);
  assert.equal(util.snapshotsEqual(a, { ...a, capabilities: { seek: false } }), false);
});

// ---------------------------------------------------------------------------
// Colour helpers

test("legibilityAlpha keeps #f5f5f7 text at 4.5:1 over bright and dark colours", () => {
  const { color } = loadPlayerPure();
  const text = color.luminance({ r: 245, g: 245, b: 247 });
  for (const rgb of [
    { r: 255, g: 255, b: 255 },
    { r: 255, g: 220, b: 0 },
    { r: 120, g: 200, b: 255 },
    { r: 30, g: 30, b: 40 },
  ]) {
    const alpha = color.legibilityAlpha(rgb);
    const shaded = { r: rgb.r * (1 - alpha), g: rgb.g * (1 - alpha), b: rgb.b * (1 - alpha) };
    assert.ok(color.contrastRatio(text, color.luminance(shaded)) >= 4.5, JSON.stringify(rgb));
  }
  assert.equal(color.legibilityAlpha({ r: 0, g: 0, b: 0 }), 0);
  assert.equal(color.legibilityAlpha(null), 0);
});

test("groundAlpha keeps theme text at 4.5:1 over its accent, on dark and pale themes", () => {
  const { color } = loadPlayerPure();
  for (const [text, ground, accent] of [["#f5f7fb", "#0b0d12", "#ff5a1f"], ["#fafafa", "#0a0a0a", "#fafafa"], ["#121212", "#f2f2f2", "#ff5500"], ["#121212", "#f2f2f2", "#1a1a80"]]) {
    const [t, g, a] = [text, ground, accent].map(color.parseCssColor);
    const shaded = color.mix(a, g, color.groundAlpha(t, g, a));
    assert.ok(color.contrastRatio(color.luminance(t), color.luminance(shaded)) >= 4.5, `${text} on ${accent}`);
  }
});

test("glowColor keeps hue but bounds lightness for dark and bright artwork", () => {
  const { color } = loadPlayerPure();
  for (const rgb of [
    { r: 0, g: 0, b: 0 },
    { r: 255, g: 255, b: 255 },
    { r: 255, g: 40, b: 0 },
  ]) {
    const out = color.glowColor(rgb);
    for (const channel of ["r", "g", "b"]) {
      assert.ok(Number.isInteger(out[channel]) && out[channel] >= 0 && out[channel] <= 255);
    }
    assert.ok(color.luminance(out) < 0.5, `glow too bright for ${JSON.stringify(rgb)}`);
  }
  // Grey samples (black-and-white art, or colours that average out) stay grey
  // in every tint made from them instead of turning red.
  const spread = (c) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
  for (const grey of [{ r: 0, g: 0, b: 0 }, { r: 128, g: 128, b: 128 }, { r: 255, g: 255, b: 255 }, { r: 20, g: 14, b: 12 }]) {
    for (const tint of [color.glowColor, color.companionColor, color.hazeColor, color.roseColor]) {
      assert.ok(spread(tint(grey)) <= 2, `${tint.name} tints ${JSON.stringify(grey)}`);
    }
  }
  assert.ok(spread(color.glowColor({ r: 90, g: 110, b: 140 })) > 60, "a dull blue is still lifted");
  assert.equal(JSON.stringify(color.parseCssColor("rgb(1, 2, 3)")), JSON.stringify({ r: 1, g: 2, b: 3 }));
  assert.equal(JSON.stringify(color.parseCssColor("#ff5500")), JSON.stringify({ r: 255, g: 85, b: 0 }));
  assert.equal(color.parseCssColor("url(x)"), null);
});

// ---------------------------------------------------------------------------
// Queue helpers

test("queue rows are placed and counted from SoundCloud's inline geometry", () => {
  const { queueUtil } = loadPlayerPure();
  assert.equal(queueUtil.rowOffset("translate(0px, 112px)"), 112);
  assert.equal(queueUtil.rowOffset("translate(-100%, 168px)"), 168);
  assert.equal(queueUtil.rowOffset("translate3d(0px, 56px, 0px)"), 56);
  assert.equal(queueUtil.rowOffset("translateY(1232px)"), 1232);
  assert.equal(queueUtil.rowOffset("translate(0px, -616px)"), -616);
  assert.equal(queueUtil.rowOffset(""), null);
  const order = (move) => [0, 1, 2, 3, 4].map((index) => queueUtil.movedIndex(index, move));
  assert.deepEqual(order({ from: 1, to: 3 }), [0, 3, 1, 2, 4]);
  assert.deepEqual(order({ from: 3, to: 1 }), [0, 2, 3, 1, 4]);
  assert.deepEqual(order({ from: 2, to: 2 }), [0, 1, 2, 3, 4]);
  assert.equal(queueUtil.rowCount(248, 80), 3); // three rows + autoplay block
  assert.equal(queueUtil.rowCount(248, 0), 3);
  assert.equal(queueUtil.rowCount(1904, 0), 34); // no autoplay block
  assert.equal(queueUtil.rowCount(80, 80), 0);
  assert.equal(queueUtil.rowCount(Number.NaN, 0), 0);
});

// ---------------------------------------------------------------------------
// Lyrics helpers

test("LRC is parsed into sorted lines and the sung line is found by time", () => {
  const { lyricsUtil } = loadPlayerPure();
  const lines = lyricsUtil.parseLrc(
    ["[ar: Someone]", "[00:12.50] second", "[00:01.2]first", "[01:02:345][00:30] twice", "[00:20.00]", "no stamp", "[00:40.00] <00:40.10>word <00:41.00>by word"].join("\r\n")
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(lines)),
    [
      { timeSec: 1.2, text: "first" },
      { timeSec: 12.5, text: "second" },
      { timeSec: 20, text: "" },
      { timeSec: 30, text: "twice" },
      { timeSec: 40, text: "word by word", parts: [{ timeSec: 40.1, text: "word" }, { timeSec: 41, text: "by word" }] },
      { timeSec: 62.345, text: "twice" },
    ]
  );
  assert.equal(lyricsUtil.lineAt(lines, 0), -1);
  assert.equal(lyricsUtil.lineAt(lines, 1.2), 0);
  assert.equal(lyricsUtil.lineAt(lines, 29.9), 2);
  assert.equal(lyricsUtil.lineAt(lines, 999), 5);
  assert.equal(lyricsUtil.lineAt([], 5), -1);
  assert.deepEqual(JSON.parse(JSON.stringify(lyricsUtil.parseLrc(null))), []);
});

test("word starts come from word stamps, or are spread over the line by length", () => {
  const { lyricsUtil } = loadPlayerPure();
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const [stamped] = lyricsUtil.parseLrc("[00:40.00] <00:40.10>word <00:41.00>by word <00:43.00>");
  assert.equal(stamped.endSec, 43);
  assert.deepEqual(plain(lyricsUtil.wordTimes(stamped, 50)), [
    { text: "word", timeSec: 40.1, endSec: 41 },
    { text: "by", timeSec: 41, endSec: 41.75 },
    { text: "word", timeSec: 41.75, endSec: 43 },
  ]);
  // No stamps: "aa bbbb" takes 8 x 0.12s, or only until the next line if that is sooner.
  const times = (next) => lyricsUtil.wordTimes({ timeSec: 10, text: "aa bbbb" }, next).map((w) => Number(w.timeSec.toFixed(3)));
  assert.deepEqual(plain(times(null)), [10, 10.36]);
  assert.equal(Number(lyricsUtil.wordTimes({ timeSec: 10, text: "aa bbbb" }, null)[1].endSec.toFixed(3)), 10.96);
  assert.deepEqual(plain(times(10.4)), [10, 10.15]);
  // Stamps that fall outside the line (a repeated line) are not trusted.
  assert.deepEqual(plain(lyricsUtil.wordTimes({ ...stamped, timeSec: 90 }, 100).map((w) => w.text)), ["word", "by", "word"]);
  assert.equal(lyricsUtil.wordTimes({ ...stamped, timeSec: 90 }, 100)[0].timeSec, 90);
  assert.deepEqual(plain(lyricsUtil.wordTimes({ timeSec: 5, text: "" }, 9)), []);
});

test("timed syllables of one word stay joined; separate words keep their space", () => {
  const { lyricsUtil } = loadPlayerPure();
  const shown = (line, next) => lyricsUtil.wordTimes(line, next).map((w) => (w.glue ? "" : " ") + w.text).join("").trim();
  const [latin] = lyricsUtil.parseLrc("[00:10.00]<00:10.00>moon<00:10.40>light <00:10.90>ri<00:11.20>ses<00:11.60>");
  assert.equal(latin.text, "moonlight rises");
  assert.equal(shown(latin, 20), "moonlight rises");
  assert.equal(lyricsUtil.wordTimes(latin, 20)[1].timeSec, 10.4);
  const [cjk] = lyricsUtil.parseLrc("[00:20.00]<00:20.00>今夜は<00:21.00>ここで<00:22.00>踊ろう<00:23.00>");
  assert.equal(shown(cjk, 30), "今夜はここで踊ろう");
  // A space on either side of the stamp is a word break.
  const [spaced] = lyricsUtil.parseLrc("[00:30.00]<00:30.00>one<00:30.50> two <00:31.00>three");
  assert.equal(shown(spaced, 40), "one two three");
  // Untrusted stamps fall back to the plain text, which is already joined correctly.
  assert.equal(shown({ ...latin, timeSec: 90 }, 100), "moonlight rises");
});

test("lyrics searches clean SoundCloud titles and try the artist in the title first", () => {
  const { lyricsUtil } = loadPlayerPure();
  const q = (title, artist) => JSON.parse(JSON.stringify(lyricsUtil.queries(title, artist)));
  assert.deepEqual(q("30 Лет", "Убийцы"), [{ title: "30 Лет", artist: "Убийцы" }]);
  assert.deepEqual(q("Artist Name - Song Title (prod. Someone) [FREE DL]", "Some Label"), [
    { title: "Song Title", artist: "Artist Name" },
    { title: "Artist Name - Song Title", artist: "Some Label" },
    { title: "Song Title", artist: "Some Label" },
  ]);
  assert.deepEqual(q("Song (Live) (Official Video) feat. Other", "Band"), [{ title: "Song (Live)", artist: "Band" }]);
  assert.deepEqual(q("Песня (Премьера клипа)", "Группа"), [{ title: "Песня", artist: "Группа" }]);
  assert.deepEqual(q("  ", "Band"), []);
});

test("the lyrics client remembers answers per track and drops late ones", async () => {
  const { createLyrics } = loadPlayerPure();
  const sent = [];
  const waiting = [];
  const states = [];
  const lyrics = createLyrics({
    onChange: (state) => states.push(state.status),
    send: (message) => {
      sent.push(message.title);
      return new Promise((resolve) => waiting.push(resolve));
    },
  });
  const a = { identity: "/a", title: "A", artist: "X", durationSec: 100.4 };
  const b = { identity: "/b", title: "B", artist: "X", durationSec: null };
  const first = lyrics.load(a);
  const second = lyrics.load(b);
  waiting[0]({ ok: true, synced: "[00:01.00] late", plain: null, instrumental: false });
  waiting[1]({ ok: true, synced: null, plain: "one\n\ntwo", instrumental: false });
  await Promise.all([first, second]);
  assert.deepEqual(states, ["loading", "loading", "plain"]);
  await lyrics.load(b);
  assert.deepEqual(sent, ["A", "B"], "the remembered answer is not asked for again");
  const failing = lyrics.load(a);
  waiting[2]({ ok: false, reason: "network" });
  await failing;
  assert.equal(states.at(-1), "error");
  const missing = lyrics.load(a);
  waiting[3]({ ok: false, reason: "not-found" });
  await missing;
  assert.equal(states.at(-1), "not-found");
});

const lyricsFile = (content, name = "song.lrc") => new File([content], name);

test("a lyrics file is read as UTF-8 or marked UTF-16, any line ending, with its own offset", async () => {
  const { lyricsUtil } = loadPlayerPure();
  const read = async (content) => JSON.parse(JSON.stringify(await lyricsUtil.readLyricsFile(lyricsFile(content))));
  const two = [{ timeSec: 1, text: "Один" }, { timeSec: 2.5, text: "Two" }];
  const text = "[ar:Someone]\r\n[00:01.00] Один\r\n[00:02.50] Two\r\n";
  assert.deepEqual(await read(text), { name: "song.lrc", lines: two });
  assert.deepEqual((await read(`\ufeff${text}`)).lines, two);
  assert.deepEqual((await read(text.replaceAll("\r\n", "\r"))).lines, two);
  assert.deepEqual((await read(Buffer.from(`\ufeff${text}`, "utf16le"))).lines, two);
  assert.deepEqual((await read(Buffer.from(`\ufeff${text}`, "utf16le").swap16())).lines, two);
  // A positive offset shows the lines sooner, never before the start.
  assert.deepEqual((await read(`[offset:+1500]\n${text}`)).lines.map((line) => line.timeSec), [0, 1]);
  assert.deepEqual(
    (await read("[offset:-500]\n[00:01.00] <00:01.00>a <00:02.00>b <00:03.00>")).lines,
    [{ timeSec: 1.5, text: "a b", parts: [{ timeSec: 1.5, text: "a" }, { timeSec: 2.5, text: "b" }], endSec: 3.5 }]
  );
});

test("a lyrics file that is unreadable, too large or untimed says which", async () => {
  const { lyricsUtil } = loadPlayerPure();
  const rejects = (file, message) =>
    assert.rejects(lyricsUtil.readLyricsFile(file), (error) => error instanceof lyricsUtil.LyricsFileError && error.message === message);
  const line = "[00:01.00] a";
  await lyricsUtil.readLyricsFile(lyricsFile(line.padEnd(100 * 1024, " ")));
  await rejects(lyricsFile(line.padEnd(100 * 1024 + 1, " ")), "That file is larger than 100 KB.");
  for (const other of [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff]), `${line}\0`]) {
    await rejects(lyricsFile(other), "That file couldn't be read. It has to be text saved as UTF-8.");
  }
  await rejects({ name: "gone.lrc", size: 10, arrayBuffer: () => Promise.reject(new Error("NotFoundError")) }, "That file couldn't be read.");
  const started = performance.now();
  await rejects(lyricsFile("\n".repeat(100 * 1024)), "That file has no timed lines, so it can't follow the music.");
  assert.ok(performance.now() - started < 1000, "blank lines take no time");
  for (const untimed of ["", "Just words\nand more", "[ar:Someone]\n[00:01.00]\n"]) {
    await rejects(lyricsFile(untimed), "That file has no timed lines, so it can't follow the music.");
  }
});

test("an opened file wins over LRCLIB for its track, in every player, until it is dropped", async () => {
  const { createLyrics } = loadPlayerPure();
  const sent = [];
  let answer = null;
  const client = () => {
    const states = [];
    const lyrics = createLyrics({
      onChange: (state) => states.push(`${state.status}:${state.file || ""}`),
      send: (message) => {
        sent.push(message.title);
        return new Promise((resolve) => (answer = () => resolve({ ok: true, synced: "[00:01.00] online" })));
      },
    });
    return { lyrics, states };
  };
  const a = { identity: "/a", title: "A", artist: "X", durationSec: 100 };
  const b = { identity: "/b", title: "B", artist: "X", durationSec: 100 };
  const file = { name: "a.lrc", lines: [{ timeSec: 1, text: "mine" }] };
  const first = client();
  const pending = first.lyrics.load(a);
  assert.equal(first.lyrics.useFile(a, file), true);
  answer();
  await pending;
  assert.deepEqual(first.states, ["loading:", "synced:a.lrc"], "a late answer does not replace the file");
  assert.equal(first.lyrics.useFile(b, { ...file, name: "b.lrc" }), false, "another track's file waits for it");
  assert.equal(first.lyrics.state().file, "a.lrc");
  await first.lyrics.load(b);
  assert.equal(first.lyrics.state().file, "b.lrc");
  const second = client();
  await second.lyrics.load(a);
  assert.deepEqual(second.states, ["synced:a.lrc"]);
  assert.deepEqual(sent, ["A"], "a track with a file is not looked up");
  const back = second.lyrics.dropFile(a);
  answer();
  await back;
  assert.deepEqual(second.states, ["synced:a.lrc", "loading:", "synced:"]);
  assert.deepEqual(sent, ["A", "A"]);
});

test("a file opened or dropped in one player shows at once in another on the same track", async () => {
  const { createLyrics } = loadPlayerPure();
  const client = () => {
    const states = [];
    const lyrics = createLyrics({
      onChange: (state) => states.push(`${state.status}:${state.file || ""}`),
      send: () => Promise.resolve({ ok: true, synced: "[00:01.00] online" }),
    });
    return { lyrics, states };
  };
  const a = { identity: "/a", title: "A", artist: "X", durationSec: 100 };
  const file = { name: "a.lrc", lines: [{ timeSec: 1, text: "mine" }] };
  const [first, same, other, stopped] = [client(), client(), client(), client()];
  await Promise.all([first, same, stopped].map(({ lyrics }) => lyrics.load(a)));
  await other.lyrics.load({ ...a, identity: "/b" });
  stopped.lyrics.stop();
  first.lyrics.useFile(a, file);
  const online = ["loading:", "synced:"];
  assert.deepEqual(same.states, [...online, "synced:a.lrc"]);
  assert.deepEqual(other.states, online, "another track keeps its own");
  assert.deepEqual(stopped.states, online, "a closed player hears nothing");
  await first.lyrics.dropFile(a);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(same.lyrics.state().file, undefined);
  assert.equal(same.lyrics.state().status, "synced");
});

/** The background worker's lyrics lookup, with the exact lookup always missing. */
function loadLyricsLookup(results) {
  const event = { addListener() {} };
  const anything = new Proxy(function () {}, { get: () => anything, apply: () => undefined });
  const chrome = new Proxy({ runtime: { onMessage: event, onInstalled: event, onStartup: event } }, { get: (have, key) => have[key] || anything });
  const context = {
    chrome,
    URL,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    importScripts() {},
    fetch: async (url) =>
      String(url).includes("/api/get?") ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => results },
  };
  vm.runInNewContext(read("background.js"), context, { filename: "background.js" });
  return context.fetchLyrics;
}

/** The background worker with a fake window: leaving fullscreen lands on a default size after a moment. */
function loadWindowControl(start) {
  const event = { addListener() {} };
  const anything = new Proxy(function () {}, { get: () => anything, apply: () => undefined });
  let win = { ...start };
  const updates = [];
  const windows = {
    get: async () => ({ ...win }),
    update: async (_id, change) => {
      updates.push(change);
      if (change.state === "fullscreen") {
        win = { ...win, state: "fullscreen", left: 0, top: 0, width: 1728, height: 1117 };
      } else if (change.state) {
        setTimeout(() => {
          win = { ...win, state: change.state, left: 0, top: 25, width: 1000, height: 700 };
        }, 200);
      } else {
        win = { ...win, ...change };
      }
    },
  };
  const chrome = new Proxy(
    { windows, runtime: { onMessage: event, onInstalled: event, onStartup: event } },
    { get: (have, key) => have[key] || anything }
  );
  const context = { chrome, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, importScripts() {} };
  vm.runInNewContext(read("background.js"), context, { filename: "background.js" });
  return { context, updates, current: () => win };
}

test("an auto-opened player's window goes back to its own size and place, not a default one", async () => {
  const start = { id: 1, state: "normal", left: 120, top: 80, width: 1280, height: 820 };
  const { context, updates, current } = loadWindowControl(start);
  const answer = await context.fullscreenWindow(1);
  assert.deepEqual(JSON.parse(JSON.stringify(answer)), {
    ok: true,
    previous: { state: "normal", left: 120, top: 80, width: 1280, height: 820 },
  });
  assert.equal(current().state, "fullscreen");
  await context.restoreWindow(1, answer.previous);
  assert.deepEqual(
    { state: current().state, left: current().left, top: current().top, width: current().width, height: current().height },
    { state: "normal", left: 120, top: 80, width: 1280, height: 820 }
  );
  // Already fullscreen: nothing to change, and nothing to put back.
  const again = loadWindowControl({ id: 1, state: "fullscreen", left: 0, top: 0, width: 1728, height: 1117 });
  assert.equal((await again.context.fullscreenWindow(1)).previous, null);
  assert.deepEqual(again.updates, []);
  // Left fullscreen by hand before the player closed: the window is left alone.
  const left = loadWindowControl(start);
  await left.context.restoreWindow(1, { state: "normal", left: 1, top: 1, width: 500, height: 500 });
  assert.deepEqual(left.updates, []);
  assert.ok(updates.length >= 3);
});

/** The background worker with fake tabs and windows that record every call. */
function loadTabControl({ tabsInWindow = 3, moveFails = false, createFails = false, opensWindowed = 0, noBounds = false, focusLost = 0, homeStays = false, os = "mac", placeRefused = false, smallLooks = 0 } = {}) {
  const heard = { message: [], installed: [], startup: [], committed: [] };
  const event = (name) => ({ addListener: (fn) => heard[name] && heard[name].push(fn) });
  // What chrome.storage.local holds, and which window the player's tab (id 5) is in.
  const store = {};
  const where = { window: 7, type: "popup" };
  const session = {};
  let looksSmall = smallLooks;
  const storage = {
    session: {
      get: async (key) => (key in session ? { [key]: session[key] } : {}),
      set: async (items) => void Object.assign(session, items),
    },
    local: {
      get: async (key) => (key in store ? { [key]: JSON.parse(JSON.stringify(store[key])) } : {}),
      set: async (items) => Object.assign(store, JSON.parse(JSON.stringify(items))),
      remove: async (key) => void delete store[key],
    },
  };
  const anything = new Proxy(function () {}, { get: () => anything, apply: () => undefined });
  const calls = [];
  const record = (name, result) => async (...args) => {
    calls.push([name, ...args]);
    return typeof result === "function" ? result(...args) : result;
  };
  // The new window (id 99) ignores the first `opensWindowed` requests for fullscreen.
  let refusals = opensWindowed;
  let popupState = "normal";
  let focused = false;
  let lostFocus = focusLost;
  const askFullscreen = () => {
    refusals -= 1;
    return refusals >= 0 ? "normal" : "fullscreen";
  };
  const windows = {
    get: async (id) => {
      if (id === 99) {
        // For its first `smallLooks` looks it keeps the bounds it opened with, whatever state it says.
        const bounds = looksSmall-- > 0 ? { left: 110, top: 100, width: 1000, height: 640 } : { left: 0, top: 0, width: 1728, height: 1117 };
        return { id: 99, state: popupState, type: where.type, ...(smallLooks ? bounds : {}) };
      }
      if (noBounds) {
        throw new Error("No window with id: 7.");
      }
      return { id: 7, state: "normal", left: 10, top: 20, width: 1200, height: 800, focused };
    },
    update: record("windows.update", (id, change) => {
      if (id === 99 && change.state === "fullscreen") {
        popupState = askFullscreen();
      } else if (id === 99 && change.state) {
        popupState = change.state;
      } else if (id === 7 && change.focused) {
        if (moveFails && !homeStays) {
          // The tab can't go home because its window is gone.
          throw new Error("No window with id: 7.");
        }
        // A Space switch still under way can take the focus straight back.
        focused = lostFocus-- <= 0;
      }
    }),
    create: record("windows.create", (options) => {
      if (createFails && options.type === "popup") {
        throw new Error("no popup");
      }
      if (placeRefused && options.type === "normal" && "left" in options) {
        throw new Error("Invalid value for bounds. Bounds must be at least 50% within visible screen space.");
      }
      if (options.type === "popup") {
        popupState = options.state === "fullscreen" ? askFullscreen() : "normal";
      }
      where.window = 99;
      return { id: 99 };
    }),
  };
  const tabs = {
    query: async () => Array.from({ length: tabsInWindow }, (_, i) => ({ id: i })),
    get: async (id) => ({ id, windowId: where.window, index: 0 }),
    move: record("tabs.move", (_id, to) => {
      if (moveFails) {
        throw new Error("No window with id: 7.");
      }
      if (to.windowId) {
        where.window = to.windowId;
      }
    }),
    update: record("tabs.update"),
    group: record("tabs.group"),
  };
  const chrome = new Proxy(
    {
      windows,
      tabs,
      storage,
      runtime: { onMessage: event("message"), onInstalled: event("installed"), onStartup: event("startup"), getPlatformInfo: async () => ({ os }) },
      webNavigation: {
        onCommitted: { addListener: (fn, filter) => (filter.url.length === 1 ? heard.committed.push(fn) : undefined) },
        onCompleted: event(),
        onDOMContentLoaded: event(),
        onHistoryStateUpdated: event(),
        getAllFrames() {},
      },
    },
    { get: (have, key) => have[key] || anything }
  );
  const context = { chrome, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, importScripts() {} };
  vm.runInNewContext(read("background.js"), context, { filename: "background.js" });
  return { context, calls, store, where, heard };
}

const plain = (value) => JSON.parse(JSON.stringify(value));

test("an auto-opened player's tab moves to a fullscreen window of its own and back to its place", async () => {
  const tab = { id: 5, windowId: 7, index: 2, pinned: false, groupId: 31 };
  const { context, calls } = loadTabControl();
  const answer = plain(await context.fullscreenPlayerTab(tab));
  const from = { state: "normal", left: 10, top: 20, width: 1200, height: 800 };
  assert.deepEqual(answer, { ok: true, previous: { mode: "moved", windowId: 7, index: 2, pinned: false, groupId: 31, window: from } });
  // It opens inside the old window, so on the same screen, and goes fullscreen there.
  assert.deepEqual(plain(calls), [
    ["windows.create", { tabId: 5, type: "popup", focused: true, left: 110, top: 100, width: 1000, height: 640 }],
    ["windows.update", 99, { state: "fullscreen" }],
  ]);
  calls.length = 0;
  // The player closes while its tab sits in the new window (id 99). On macOS
  // that window has a Space of its own: the original window is shown first,
  // straight from that Space, and the tab goes home once the slide has had its
  // time (asked for mid-slide, the original window would stay out of view on
  // another desktop).
  await context.restorePlayerTab({ ...tab, windowId: 99, index: 0, groupId: -1 }, answer.previous);
  assert.deepEqual(plain(calls), [
    ["windows.update", 7, { focused: true }],
    ["tabs.move", 5, { windowId: 7, index: 2 }],
    ["tabs.group", { tabIds: 5, groupId: 31 }],
    ["tabs.update", 5, { active: true }],
    ["windows.update", 7, { focused: true }],
  ]);
  // Already back (the user dragged it home): nothing more to do.
  calls.length = 0;
  await context.restorePlayerTab(tab, answer.previous);
  assert.deepEqual(calls, []);
});

test("where a fullscreen window has no desktop of its own, it leaves fullscreen and the tab goes straight home", async () => {
  const tab = { id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 };
  const { context, calls } = loadTabControl({ os: "win" });
  const answer = plain(await context.fullscreenPlayerTab(tab));
  calls.length = 0;
  const started = Date.now();
  await context.restorePlayerTab({ ...tab, windowId: 99, index: 0 }, answer.previous);
  assert.deepEqual(plain(calls), [
    ["windows.update", 99, { state: "normal" }],
    ["tabs.move", 5, { windowId: 7, index: 2 }],
    ["tabs.update", 5, { active: true }],
    ["windows.update", 7, { focused: true }],
  ]);
  assert.ok(Date.now() - started < 1000, "no slide to wait for");
});

test("on macOS the tab waits for the slide to the original window before it moves", async () => {
  const tab = { id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 };
  const { context, calls } = loadTabControl();
  const answer = plain(await context.fullscreenPlayerTab(tab));
  calls.length = 0;
  const at = [];
  const started = Date.now();
  const restoring = context.restorePlayerTab({ ...tab, windowId: 99, index: 0 }, answer.previous);
  const watch = setInterval(() => at.push(calls.map(([name]) => name).join(",")), 100);
  await restoring;
  clearInterval(watch);
  assert.ok(Date.now() - started >= 1000);
  // For the whole of the first second only the original window has been asked for.
  assert.deepEqual([...new Set(at.slice(0, 8))], ["windows.update"]);
  assert.equal(calls[0][1], 7);
  assert.equal(calls[1][0], "tabs.move");
});

test("the original window is focused again if a Space switch takes the focus away", async () => {
  const { context, calls } = loadTabControl({ focusLost: 1 });
  await context.restorePlayerTab({ id: 5, windowId: 99, index: 0 }, { mode: "moved", windowId: 7, index: 1, pinned: false, groupId: -1 });
  assert.deepEqual(plain(calls.filter(([name]) => name === "windows.update")), [
    ["windows.update", 7, { focused: true }],
    ["windows.update", 7, { focused: true }],
  ]);
});

test("a pinned tab is pinned again, and a tab whose window is gone gets an ordinary window", async () => {
  const pinned = loadTabControl();
  await pinned.context.restorePlayerTab(
    { id: 5, windowId: 99, index: 0 },
    { mode: "moved", windowId: 7, index: 1, pinned: true, groupId: -1 }
  );
  assert.deepEqual(plain(pinned.calls), [
    ["tabs.move", 5, { windowId: 7, index: -1 }],
    ["tabs.update", 5, { pinned: true }],
    ["tabs.move", 5, { index: 1 }],
    ["tabs.update", 5, { active: true }],
    ["windows.update", 7, { focused: true }],
  ]);
  const gone = loadTabControl({ moveFails: true });
  await gone.context.restorePlayerTab(
    { id: 5, windowId: 99, index: 0 },
    { mode: "moved", windowId: 7, index: 1, pinned: false, groupId: -1 }
  );
  assert.deepEqual(plain(gone.calls.at(-1)), ["windows.create", { tabId: 5, type: "normal", focused: true }]);
});

test("a new window that opens windowed is asked again until it is fullscreen", async () => {
  const tab = { id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 };
  const windowed = loadTabControl({ opensWindowed: 2 });
  const answer = plain(await windowed.context.fullscreenPlayerTab(tab));
  assert.equal(answer.previous.mode, "moved");
  assert.deepEqual(plain(windowed.calls), [
    ["windows.create", { tabId: 5, type: "popup", focused: true, left: 110, top: 100, width: 1000, height: 640 }],
    ["windows.update", 99, { state: "fullscreen" }],
    ["windows.update", 99, { state: "fullscreen" }],
    ["windows.update", 99, { state: "fullscreen" }],
  ]);
});

test("a new window that never goes fullscreen gives the tab back, and its own window goes fullscreen", async () => {
  const tab = { id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 };
  const own = { state: "normal", left: 10, top: 20, width: 1200, height: 800 };
  // It stays an ordinary window, or says it is fullscreen at the size it opened with.
  for (const options of [{ opensWindowed: 99 }, { smallLooks: 99 }]) {
    const { context, calls, store, where } = loadTabControl(options);
    const answer = plain(await context.fullscreenPlayerTab(tab));
    assert.deepEqual(answer, { ok: true, previous: own });
    assert.equal(where.window, 7);
    assert.deepEqual(plain(calls.filter(([name]) => name === "tabs.move")), [["tabs.move", 5, { windowId: 7, index: 2 }]]);
    assert.deepEqual(plain(calls.at(-1)), ["windows.update", 7, { state: "fullscreen" }]);
    assert.deepEqual(plain(store), {}, "the tab is home: nothing is kept");
    // From then on the browser is not asked for such a window again.
    calls.length = 0;
    assert.deepEqual(plain(await context.fullscreenPlayerTab(tab)), { ok: true, previous: own });
    assert.deepEqual(plain(calls), [["windows.update", 7, { state: "fullscreen" }]]);
  }
});

test("a new window that grows late is still the player's", async () => {
  const slow = loadTabControl({ smallLooks: 6 });
  const answer = plain(await slow.context.fullscreenPlayerTab({ id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 }));
  assert.equal(answer.previous.mode, "moved");
  assert.equal(slow.where.window, 99);
});

test("a window's only tab whose new window stays small gets a window like its old one, and that goes fullscreen", async () => {
  const only = loadTabControl({ moveFails: true, opensWindowed: 99 });
  const answer = plain(await only.context.fullscreenPlayerTab({ id: 5, windowId: 7, index: 0, pinned: false, groupId: -1 }));
  assert.equal(answer.ok, true);
  assert.notEqual(answer.previous.mode, "moved");
  assert.deepEqual(plain(only.calls.slice(-2)), [
    ["windows.create", { tabId: 5, type: "normal", focused: true, left: 10, top: 20, width: 1200, height: 800 }],
    ["windows.update", 99, { state: "fullscreen" }],
  ]);
  assert.deepEqual(plain(only.store), {});
});

test("the new window is smaller than a screen-filling old one, so Chrome keeps it on that screen", async () => {
  const { context } = loadTabControl();
  // A maximized window on a second screen above the main one.
  const inside = plain(context.insideOf({ left: -108, top: -1200, width: 1920, height: 1200 }));
  assert.deepEqual(inside, { left: 352, top: -950, width: 1000, height: 700 });
  // A small window: the new one still fits inside it.
  assert.deepEqual(plain(context.insideOf({ left: 0, top: 0, width: 300, height: 200 })), { left: 50, top: 25, width: 200, height: 150 });
  assert.equal(context.insideOf(null), null);
});

test("with the old window's place unknown, the new window opens fullscreen straight away", async () => {
  const tab = { id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 };
  const unknown = loadTabControl({ noBounds: true });
  const answer = plain(await unknown.context.fullscreenPlayerTab(tab));
  assert.equal(answer.previous.window, null);
  assert.deepEqual(plain(unknown.calls), [["windows.create", { tabId: 5, type: "popup", state: "fullscreen", focused: true }]]);
});

test("a window's only tab moves too, and comes back to a window like the one it left", async () => {
  const tab = { id: 5, windowId: 7, index: 0, pinned: false, groupId: -1 };
  const only = loadTabControl({ moveFails: true });
  const answer = plain(await only.context.fullscreenPlayerTab(tab));
  assert.deepEqual(answer.previous.window, { state: "normal", left: 10, top: 20, width: 1200, height: 800 });
  assert.deepEqual(plain(only.calls), [
    ["windows.create", { tabId: 5, type: "popup", focused: true, left: 110, top: 100, width: 1000, height: 640 }],
    ["windows.update", 99, { state: "fullscreen" }],
  ]);
  only.calls.length = 0;
  // Its old window closed when the tab left, so there is nothing to show
  // first: the player's window leaves fullscreen, then a new one opens in the
  // same place.
  await only.context.restorePlayerTab({ ...tab, windowId: 99 }, answer.previous);
  assert.deepEqual(plain(only.calls), [
    ["windows.update", 7, { focused: true }],
    ["windows.update", 99, { state: "normal" }],
    ["windows.create", { tabId: 5, type: "normal", focused: true, left: 10, top: 20, width: 1200, height: 800 }],
  ]);
  // A maximized window comes back maximized, on the screen it was on.
  only.calls.length = 0;
  await only.context.restorePlayerTab({ ...tab, windowId: 99 }, { ...answer.previous, window: { ...answer.previous.window, state: "maximized" } });
  assert.deepEqual(plain(only.calls.slice(1)), [
    ["windows.create", { tabId: 5, type: "normal", focused: true, left: 10, top: 20, width: 1200, height: 800 }],
    ["windows.update", 99, { state: "maximized" }],
  ]);
});

test("a tab that can't move into its window, though the window is there, still gets a window of its own", async () => {
  const tab = { id: 5, windowId: 7, index: 0, pinned: false, groupId: -1 };
  const stuck = loadTabControl({ moveFails: true, homeStays: true });
  const answer = plain(await stuck.context.fullscreenPlayerTab(tab));
  stuck.calls.length = 0;
  await stuck.context.restorePlayerTab({ ...tab, windowId: 99 }, answer.previous);
  assert.deepEqual(plain(stuck.calls), [
    ["windows.update", 7, { focused: true }],
    ["tabs.move", 5, { windowId: 7, index: 0 }],
    ["windows.update", 99, { state: "normal" }],
    ["windows.create", { tabId: 5, type: "normal", focused: true, left: 10, top: 20, width: 1200, height: 800 }],
  ]);
});

test("the worker says whether the asking tab's window has the focus", async () => {
  const { context, heard } = loadTabControl();
  const ask = (sender) =>
    new Promise((resolve) => heard.message[0]({ type: "scx-window-focus" }, sender, (answer) => resolve({ ...answer })));
  const sender = { id: context.chrome.runtime.id, tab: { id: 5, windowId: 7 } };
  const asked = [];
  let win = { id: 7, focused: true };
  context.chrome.windows.get = async (id) => {
    asked.push(id);
    if (!win) {
      throw new Error("No window");
    }
    return win;
  };
  assert.deepEqual(await ask(sender), { ok: true, focused: true });
  win = { id: 7, focused: false };
  assert.deepEqual(await ask(sender), { ok: true, focused: false });
  win = null;
  assert.deepEqual(await ask(sender), { ok: false });
  assert.deepEqual(asked, [7, 7, 7]);
  // Not from a tab.
  assert.deepEqual(await ask({ id: sender.id }), { ok: false });
});

// --- A tab left in the player's window with no page to ask for it -----------

/** What the page would be told, for a message sent as the tab's top frame. */
const ask = (heard, message, tab) =>
  new Promise((resolve) => {
    const kept = heard.message.map((fn) => fn(message, { frameId: 0, tab }, resolve));
    assert.ok(kept.includes(true), "the answer comes later");
  });

test("the worker keeps where a moved tab came from, and forgets it once the tab is home", async () => {
  const tab = { id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 };
  const { calls, store, heard } = loadTabControl({ os: "win" });
  const answer = plain(await ask(heard, { type: "scx-player-window", fullscreen: true }, tab));
  assert.deepEqual(plain(store), { scxPlayerTabs: { 5: answer.previous } });
  // Only what is needed to put it back: no address, title or content of the tab.
  assert.deepEqual(Object.keys(store.scxPlayerTabs[5]).sort(), ["groupId", "index", "mode", "pinned", "window", "windowId"]);
  calls.length = 0;
  // A page that has lost its own note (it was loaded again) asks without one.
  assert.deepEqual(plain(await ask(heard, { type: "scx-player-window", fullscreen: false }, { ...tab, windowId: 99 })), { ok: true });
  assert.deepEqual(plain(calls.find(([name]) => name === "tabs.move")), ["tabs.move", 5, { windowId: 7, index: 2 }]);
  assert.deepEqual(plain(store), {});
});

test("a page loaded again inside the player's window sends its tab home", async () => {
  const tab = { id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 };
  const { context, calls, store, heard } = loadTabControl({ os: "win" });
  await context.fullscreenPlayerTab(tab);
  calls.length = 0;
  assert.equal(heard.committed.length, 1);
  // A frame inside the page is not the page; another tab has nothing kept.
  await heard.committed[0]({ tabId: 5, frameId: 3 });
  await heard.committed[0]({ tabId: 8, frameId: 0 });
  assert.deepEqual(calls, []);
  await heard.committed[0]({ tabId: 5, frameId: 0 });
  assert.deepEqual(plain(calls), [
    ["windows.update", 99, { state: "normal" }],
    ["tabs.move", 5, { windowId: 7, index: 2 }],
    ["tabs.update", 5, { active: true }],
    ["windows.update", 7, { focused: true }],
  ]);
  assert.deepEqual(plain(store), {});
  // Loaded again once home: nothing is kept, nothing moves.
  calls.length = 0;
  await heard.committed[0]({ tabId: 5, frameId: 0 });
  assert.deepEqual(calls, []);
});

test("after an update of the extension, a tab left in a player window goes home; one dragged elsewhere is left alone", async () => {
  const tab = { id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 };
  const left = loadTabControl({ os: "win" });
  await left.context.fullscreenPlayerTab(tab);
  left.calls.length = 0;
  // The new copy of the extension starts: the old page can't reach it.
  await left.heard.installed.at(-1)();
  assert.deepEqual(plain(left.calls.find(([name]) => name === "tabs.move")), ["tabs.move", 5, { windowId: 7, index: 2 }]);
  assert.deepEqual(plain(left.store), {});

  const dragged = loadTabControl({ os: "win" });
  await dragged.context.fullscreenPlayerTab(tab);
  dragged.calls.length = 0;
  dragged.where.type = "normal"; // the user dragged the tab into an ordinary window
  await dragged.heard.installed.at(-1)();
  assert.deepEqual(dragged.calls, []);
  assert.deepEqual(plain(dragged.store), {});
});

test("the browser starting clears what was kept: tab ids start over", async () => {
  const { context, store, heard } = loadTabControl({ os: "win" });
  await context.fullscreenPlayerTab({ id: 5, windowId: 7, index: 2, pinned: false, groupId: -1 });
  assert.ok(store.scxPlayerTabs);
  heard.startup.at(-1)();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(plain(store), {});
});

test("a window that can't reopen at its old place (a display since unplugged) opens wherever Chrome puts it", async () => {
  const tab = { id: 5, windowId: 7, index: 0, pinned: false, groupId: -1 };
  const gone = loadTabControl({ os: "win", moveFails: true, placeRefused: true });
  const answer = plain(await gone.context.fullscreenPlayerTab(tab));
  gone.calls.length = 0;
  assert.deepEqual(plain(await gone.context.restorePlayerTab({ ...tab, windowId: 99 }, answer.previous)), { ok: true });
  assert.deepEqual(plain(gone.calls.filter(([name]) => name === "windows.create")), [
    ["windows.create", { tabId: 5, type: "normal", focused: true, left: 10, top: 20, width: 1200, height: 800 }],
    ["windows.create", { tabId: 5, type: "normal", focused: true }],
  ]);
});

test("when the tab can't be moved, its window goes fullscreen instead", async () => {
  const tab = { id: 5, windowId: 7, index: 0, pinned: false, groupId: -1 };
  const refused = loadTabControl({ createFails: true });
  assert.equal(plain(await refused.context.fullscreenPlayerTab(tab)).previous.state, "normal");
  assert.deepEqual(plain(refused.calls.at(-1)), ["windows.update", 7, { state: "fullscreen" }]);
});

const lyricsRecord = (artistName, trackName, duration, synced, more = {}) => ({
  artistName,
  trackName,
  duration,
  albumName: "Album",
  plainLyrics: `${artistName} / ${trackName}`,
  syncedLyrics: synced ? `[00:01.00] ${artistName} / ${trackName}` : null,
  ...more,
});

/** The record picked must not depend on the order LRCLIB lists them in. */
async function assertLyricsPick(query, records, expected, note) {
  for (const list of [records, [...records].reverse()]) {
    const answer = await loadLyricsLookup(list)({ artist: "", durationSec: 210, ...query });
    assert.equal(answer.ok, expected !== null, note);
    if (expected) {
      assert.deepEqual([answer.plain, answer.synced], [expected.plainLyrics, expected.syncedLyrics], note);
    }
  }
}

test("the right plain lyrics beat a synced live cover by another artist", async () => {
  const original = lyricsRecord("Right Artist", "Song", 210, false);
  const cover = lyricsRecord("Wrong Artist", "Song (Live)", 211, true);
  const query = { title: "Song", artist: "Right Artist" };
  await assertLyricsPick(query, [original, cover], original);
  await assertLyricsPick(query, [cover], null, "another artist's lyrics are never shown");
  await assertLyricsPick({ title: "Song" }, [original, cover], original, "without an artist the version decides");
  await assertLyricsPick({ ...query, durationSec: null }, [original, cover], original, "without a length too");
});

test("lyrics prefer the same title and version before synced lines", async () => {
  const artist = "Band";
  const studio = lyricsRecord(artist, "Song", 210, false);
  const live = lyricsRecord(artist, "Song - Live at Somewhere", 210, true);
  const liveAlbum = lyricsRecord(artist, "Song", 210, true, { albumName: "Live in Town" });
  const other = lyricsRecord(artist, "Song of Songs", 210, true);
  await assertLyricsPick({ title: "Song", artist }, [studio, live, liveAlbum, other], studio);
  await assertLyricsPick({ title: "Song (Live)", artist }, [studio, live], live);
  await assertLyricsPick({ title: "Song (Live)", artist }, [lyricsRecord(artist, "Song", 210, true), { ...liveAlbum, syncedLyrics: null }], {
    ...liveAlbum,
    syncedLyrics: null,
  });
  await assertLyricsPick({ title: "Song", artist }, [live], live, "another version is better than nothing");
  const forever = lyricsRecord(artist, "Live Forever", 210, true);
  await assertLyricsPick({ title: "Live Forever", artist }, [forever, { ...forever, syncedLyrics: null }], forever);
});

test("among equal lyrics matches synced lines win, then the closest length", async () => {
  const artist = "Band";
  const plainExact = lyricsRecord(artist, "Song", 210, false);
  const near = lyricsRecord(artist, "Song", 211, true, { plainLyrics: "near" });
  const far = lyricsRecord(artist, "Song", 213, true, { plainLyrics: "far" });
  await assertLyricsPick({ title: "Song", artist }, [plainExact, far, near], near);
  await assertLyricsPick({ title: "Song", artist }, [lyricsRecord(artist, "Song", 214, true)], null, "too far off in length");
});

test("lyrics names match across case, accents, punctuation and guests", async () => {
  for (const [asked, listed] of [
    ["Beyonce", "BEYONCÉ"],
    ["ACDC", "AC/DC"],
    ["Beatles", "The Beatles"],
    ["A & Bee", "Bee, A"],
    ["Band", "Band feat. Guest"],
    ["Кино", "КИНО"],
    ["!!!", "!!!"],
  ]) {
    const record = lyricsRecord(listed, "Don’t Stop (feat. Guest) - Remastered 2011", 210, true);
    const partial = lyricsRecord(listed, "Don't Stop Now", 210, true);
    await assertLyricsPick({ title: "Don't Stop", artist: asked }, [record, partial], record, `${asked} / ${listed}`);
  }
});

// ---------------------------------------------------------------------------
// Settings

test("the queue switch is off by default, strictly boolean and kept by a partial write", async () => {
  const store = { scxSettings: { ...legacySettings(), playerQueue: "yes" } };
  const { S } = loadSettings(store);
  assert.equal((await S.getSettings()).playerQueue, false);
  await S.setSettings({ playerQueue: true });
  await S.setSettings({ playerDim: 10 });
  assert.equal(store.scxSettings.playerQueue, true);
  assert.equal(store.scxSettings.theme, "c_abc123");
});

test("the lyrics switch is off by default and gives way to the queue", async () => {
  const store = { scxSettings: { ...legacySettings(), playerLyrics: 1 } };
  const { S } = loadSettings(store);
  assert.equal((await S.getSettings()).playerLyrics, false);
  await S.setSettings({ playerLyrics: true });
  assert.equal(store.scxSettings.playerLyrics, true);
  await S.setSettings({ playerQueue: true });
  assert.equal(store.scxSettings.playerLyrics, false);
  assert.equal(store.scxSettings.playerQueue, true);
});

test("clock settings default to off and sanitize booleans, enums and the size", () => {
  const { S } = loadSettings();
  const defaults = S.mergeWithDefaults({});
  assert.equal(defaults.playerClock, false);
  assert.equal(defaults.playerClockFormat, "auto");
  assert.equal(defaults.playerClockPosition, "title");
  assert.equal(defaults.playerClockScale, 100);
  assert.equal(defaults.playerClockSeconds, false);
  const merged = S.mergeWithDefaults({
    playerClock: "yes",
    playerClockFormat: "13",
    playerClockPosition: "<b>",
    playerClockScale: 999,
    playerClockSeconds: 1,
  });
  assert.equal(merged.playerClock, false);
  assert.equal(merged.playerClockFormat, "auto");
  assert.equal(merged.playerClockPosition, "title");
  assert.equal(merged.playerClockScale, 150);
  assert.equal(merged.playerClockSeconds, false);
  const kept = S.mergeWithDefaults({ playerClock: true, playerClockFormat: "12", playerClockPosition: "idle", playerClockScale: 82.4 });
  assert.equal(kept.playerClock, true);
  assert.equal(kept.playerClockFormat, "12");
  assert.equal(kept.playerClockPosition, "idle");
  assert.equal(kept.playerClockScale, 82);
  assert.equal(S.mergeWithDefaults({ playerClockScale: Number.NaN }).playerClockScale, 100);
  const stored = S.persistableSettings(kept);
  for (const key of S.PLAYER_CLOCK_KEYS) {
    assert.equal(stored[key], kept[key], key);
  }
  // "Reset" in the Visuals panel restores the visuals only.
  for (const key of S.PLAYER_CLOCK_KEYS) {
    assert.equal(S.PLAYER_VISUAL_KEYS.includes(key), false, key);
  }
});

test("opening when idle is off by default, and its delay is one of the listed minutes", () => {
  const { S } = loadSettings();
  const defaults = S.mergeWithDefaults({});
  assert.equal(defaults.playerAutoOpen, false);
  assert.equal(defaults.playerAutoOpenDelay, 5);
  const bad = S.mergeWithDefaults({ playerAutoOpen: "true", playerAutoOpenDelay: 7 });
  assert.equal(bad.playerAutoOpen, false);
  assert.equal(bad.playerAutoOpenDelay, 5);
  assert.equal(S.mergeWithDefaults({ playerAutoOpenDelay: "10" }).playerAutoOpenDelay, 5);
  assert.equal(S.mergeWithDefaults({ playerAutoOpenDelay: 0.25 }).playerAutoOpenDelay, 5, "no 15 seconds");
  const kept = S.mergeWithDefaults({ playerAutoOpen: true, playerAutoOpenDelay: 15 });
  assert.equal(kept.playerAutoOpen, true);
  assert.equal(kept.playerAutoOpenDelay, 15);
  const stored = S.persistableSettings(kept);
  for (const key of S.PLAYER_AUTO_OPEN_KEYS) {
    assert.equal(stored[key], kept[key], key);
    assert.equal(S.PLAYER_VISUAL_KEYS.includes(key), false, key);
  }
});

test("player settings have documented defaults and sanitize enums and ranges", () => {
  const { S } = loadSettings();
  const merged = S.mergeWithDefaults({
    playerBackground: "shader",
    playerColors: "rainbow",
    playerMotion: "<script>",
    playerSpeed: 99,
    playerIntensity: -4,
    playerDim: "50",
    playerScale: 900,
  });
  assert.equal(merged.playerEnabled, true);
  assert.equal(merged.playerBackground, "glow");
  assert.equal(merged.playerColors, "cover");
  assert.equal(merged.playerMotion, "contours");
  assert.equal(merged.playerSpeed, 1.5);
  assert.equal(merged.playerIntensity, 0);
  assert.equal(merged.playerDim, 45);
  assert.equal(merged.playerScale, 200);
  assert.equal(S.sanitizePlayerNumber("playerScale", undefined), 100);
  assert.equal(S.sanitizePlayerNumber("playerSpeed", 0.123), 0.5);
  assert.equal(S.sanitizePlayerNumber("playerSpeed", 1.234), 1.23);
  assert.equal(S.sanitizePlayerNumber("playerDim", 33.6), 34);
  assert.equal(S.sanitizePlayerNumber("playerDim", Number.POSITIVE_INFINITY), 45);
  assert.equal(S.sanitizePlayerNumber("playerIntensity", Number.NaN), 60);
  for (const id of S.PLAYER_BACKGROUNDS) {
    assert.equal(S.sanitizePlayerBackground(id), id);
    assert.ok(S.PLAYER_BACKGROUND_LABELS[id]);
  }
  for (const id of S.PLAYER_MOTIONS) {
    assert.equal(S.sanitizePlayerMotion(id), id);
    assert.ok(S.PLAYER_MOTION_LABELS[id]);
  }
});

test("mini player settings: missing, old and invalid values fall back, valid ones are kept", async () => {
  const { S: fresh } = loadSettings();
  const pick = (raw) => {
    const { miniPlayer, miniPlayerLayout } = fresh.mergeWithDefaults(raw);
    return [miniPlayer, miniPlayerLayout];
  };
  assert.deepEqual(pick(null), [true, "minimal"]);
  for (const miniPlayer of [null, "off", 0, {}]) {
    assert.deepEqual(pick({ miniPlayer, miniPlayerLayout: miniPlayer }), [true, "minimal"], String(miniPlayer));
  }
  assert.deepEqual(pick({ miniPlayer: false, miniPlayerLayout: "lyrics" }), [false, "lyrics"]);
  // Settings saved before 1.8 gain both keys once.
  const store = { scxSettings: legacySettings() };
  const { S, writes } = loadSettings(store);
  await S.getSettings();
  assert.deepEqual([store.scxSettings.miniPlayer, store.scxSettings.miniPlayerLayout], [true, "minimal"]);
  await S.setSettings({ miniPlayerLayout: "artwork", miniPlayer: false });
  assert.deepEqual([store.scxSettings.miniPlayer, store.scxSettings.miniPlayerLayout], [false, "artwork"]);
  const count = writes.length;
  await S.getSettings();
  assert.equal(writes.length, count, "a clean read must not write");
  for (const id of S.MINI_PLAYER_LAYOUTS) {
    assert.ok(S.MINI_PLAYER_LAYOUT_LABELS[id]);
  }
});

test("the former Toolkit theme background becomes Glow in theme colours, once", async () => {
  const store = { scxSettings: { ...legacySettings(), playerBackground: "theme", playerMotion: "warp" } };
  const { S, writes } = loadSettings(store);
  const first = await S.getSettings();
  assert.deepEqual([first.playerBackground, first.playerColors, first.playerMotion], ["glow", "theme", "warp"]);
  assert.equal(store.scxSettings.playerBackground, "glow");
  assert.equal(writes.length, 1);
  await S.setSettings({ playerColors: "cover" });
  assert.equal((await S.getSettings()).playerColors, "cover", "the migration does not come back");
  assert.ok(!S.PLAYER_BACKGROUNDS.includes("theme"));
  assert.deepEqual(Object.keys(S.PLAYER_COLORS_LABELS), [...S.PLAYER_COLORS]);
});

test("a 1.5.4 settings object with custom presets migrates once, then rereads clean", async () => {
  const store = { scxSettings: legacySettings() };
  const { S, writes } = loadSettings(store);
  const first = await S.getSettings();
  assert.equal(writes.length, 1);
  assert.equal(first.theme, "c_abc123");
  assert.equal(first.customPresets.length, 1);
  assert.equal(first.playerEnabled, true);
  assert.equal(store.scxSettings.playerMotion, "contours");
  assert.equal(store.scxSettings.heroBackgroundStyle, "cover");
  await S.getSettings();
  assert.equal(writes.length, 1, "second read must not write");
});

test("disabled player stays disabled across reads and master switch off keeps it", async () => {
  const store = { scxSettings: { ...legacySettings(), enabled: false, playerEnabled: false } };
  const { S } = loadSettings(store);
  const settings = await S.getSettings();
  assert.equal(settings.playerEnabled, false);
  assert.equal(settings.enabled, false);
  const again = await S.getSettings();
  assert.equal(again.playerEnabled, false);
});

test("partial player writes preserve theme, presets and hero keys", async () => {
  const store = { scxSettings: legacySettings() };
  const { S, writes } = loadSettings(store);
  await S.getSettings();
  const count = writes.length;
  await S.setSettings({ playerMotion: "contours", playerDim: 70 });
  assert.equal(writes.length, count + 1);
  const saved = store.scxSettings;
  assert.equal(saved.playerMotion, "contours");
  assert.equal(saved.playerDim, 70);
  assert.equal(saved.theme, "c_abc123");
  assert.equal(saved.customPresets[0].palette.accent, "#ff7a00");
  assert.equal(saved.heroBackgroundStyle, "cover");
  assert.equal(saved.heroWaveformStyle, "accent");
  assert.equal(saved.radius, "large");
  await S.setSettings({ playerSpeed: "fast" });
  assert.equal(store.scxSettings.playerSpeed, 1);
});

test("stored settings never contain image data or unknown player keys", async () => {
  const store = {
    scxSettings: { ...legacySettings(), scxPlayerImage: { data: "AAAA" }, playerImageName: "me.jpg" },
  };
  const { S } = loadSettings(store);
  await S.getSettings();
  await S.setSettings({ playerBackground: "image", scxPlayerImage: { data: "BBBB" } });
  const json = JSON.stringify(store.scxSettings);
  assert.equal(store.scxSettings.playerBackground, "image");
  assert.ok(!json.includes("AAAA") && !json.includes("BBBB") && !json.includes("me.jpg"), json);
  assert.equal(S.PLAYER_IMAGE_KEY, "scxPlayerImage");
});

test("maximum-size settings fit the 8 KB sync item quota", () => {
  const { S } = loadSettings();
  const presets = [];
  for (let i = 0; i < S.MAX_CUSTOM_PRESETS; i += 1) {
    presets.push({
      id: `c_${"x".repeat(10)}${i}`,
      label: `Custom ${i + 1}`,
      palette: { background: "#101820", surface: "#1a2530", accent: "#ff7a00", text: "#f0f0f0" },
    });
  }
  const merged = S.mergeWithDefaults({
    theme: "custom",
    customPresets: presets,
    playerSpeed: 1.23,
    playerBackground: "image",
    playerMotion: "contours",
  });
  const value = S.persistableSettings(merged);
  const bytes = Buffer.byteLength("scxSettings") + Buffer.byteLength(JSON.stringify(value));
  assert.ok(bytes < 8192 * 0.5, `sync item is ${bytes} bytes`);
});

// ---------------------------------------------------------------------------
// Static wiring

test("player scripts load in the same order in the manifest and the worker", () => {
  const manifest = JSON.parse(read("manifest.json"));
  const js = manifest.content_scripts[0].js;
  const background = read("background.js");
  const list = background.match(/const PLAYER_FRAME_JS = \[([\s\S]*?)\];/)[1];
  const worker = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(worker, js);
  const start = js.indexOf(PLAYER_FILES[0]);
  assert.deepEqual(js.slice(start, start + PLAYER_FILES.length), PLAYER_FILES);
  assert.ok(js.indexOf("content/hero-cover.js") < start);
  assert.ok(js.indexOf("content.js") > start + PLAYER_FILES.length - 1);
});

test("the player adds no manifest permissions and keeps sndcdn optional", () => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.ok(!(manifest.host_permissions || []).some((h) => h.includes("sndcdn")));
  assert.ok((manifest.optional_host_permissions || []).includes("https://*.sndcdn.com/*"));
  for (const file of PLAYER_FILES) {
    const source = read(file);
    assert.ok(!/permissions\.request/.test(source), `${file} must not prompt`);
  }
});

test("only the adapter and the queue adapter know SoundCloud selectors", () => {
  for (const file of PLAYER_FILES.filter((f) => !/\/(adapter|queue)\.js$/.test(f))) {
    const source = read(file);
    assert.ok(!/playControls|playbackSoundBadge|playbackTimeline|queueItemView|queue__|sc-button-/.test(source.replace(/sc-button sc-button-secondary sc-button-small sc-button-icon/, "")), file);
  }
});

test("player modules never write page text through HTML sinks", () => {
  for (const file of PLAYER_FILES) {
    const source = read(file);
    assert.ok(!/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/.test(source), file);
    assert.ok(!/\beval\(|new Function\(/.test(source), file);
  }
});

test("player modules keep no listening history and log nothing", () => {
  for (const file of PLAYER_FILES) {
    const source = read(file);
    assert.ok(!/console\.(log|info|debug)/.test(source), file);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(source), file);
  }
  const controller = read("content/player/controller.js");
  assert.ok(!/storage\.local\.set/.test(controller), "content script must not write local storage");
});

test("each player module is a guarded IIFE that is inert in child frames", () => {
  for (const file of PLAYER_FILES) {
    const context = {};
    context.globalThis = context;
    context.window = context;
    context.window.top = {};
    vm.runInNewContext(read(file), context, { filename: file });
    assert.equal(context.__scxPlayer, undefined, file);
  }
});

test("the audio tap only branches off the sound and keeps or sends nothing", () => {
  const source = read("content/player/audio-tap.js");
  assert.ok(!/fetch|XMLHttpRequest|sendBeacon|WebSocket|MediaRecorder|captureStream|postMessage/.test(source));
  assert.ok(!/localStorage|sessionStorage|indexedDB|chrome\./.test(source));
  assert.ok(!/analyser\.connect|\.destination/.test(source), "the analyser must stay a dead end");
});

test("contours keep each line in the colours of the track it was drawn for", () => {
  const context = {};
  context.globalThis = context;
  vm.runInNewContext(read("content/player/winamp.js"), context, { filename: "winamp.js" });
  // A canvas that records the colour in the middle (the bass) of every stroked line.
  let strokes = [];
  const ctx = new Proxy(
    {
      createLinearGradient: () => {
        const stops = [];
        return { stops, addColorStop: (at, color) => stops.push([at, color]) };
      },
      stroke() {
        const middle = this.strokeStyle.stops.find(([at]) => at === 0.5)[1];
        strokes.push(middle.replace(/,[^,]*\)$/, ")"));
      },
    },
    { get: (have, key) => (key in have ? have[key] : () => {}), set: (have, key, value) => ((have[key] = value), true) }
  );
  const doc = { createElement: () => ({ getContext: () => ctx }), addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
  context.CustomEvent = class {};
  context.Path2D = class {
    moveTo() {}
    lineTo() {}
    closePath() {}
  };
  const painter = context.__scxPlayer.createWinamp(doc, "contours", () => {});
  const colours = (r, g, b) => ({ main: { r, g, b }, second: { r: 200, g: 200, b: 200 }, near: { r, g, b } });
  painter.resize(1200, 800, 1);
  painter.recolor(colours(255, 0, 0));
  painter.prime();
  assert.equal(strokes.length, 0, "it opens empty");
  painter.draw(4); // a full trail of the first track
  strokes = [];
  painter.draw(0);
  assert.deepEqual([...new Set(strokes)], ["rgba(255,0,0)"]);
  const before = strokes.length;
  // The track changes: three new rows are born in the new colours.
  painter.recolor(colours(0, 0, 255));
  painter.draw(3 / 15 + 0.001);
  strokes = [];
  painter.draw(0);
  const blue = strokes.filter((c) => c === "rgba(0,0,255)").length;
  const red = strokes.filter((c) => c === "rgba(255,0,0)").length;
  assert.ok(blue === 6 || blue === 8, `three or four new rows, above and below: ${blue}`);
  assert.ok(red > 20 && red + blue === strokes.length && strokes.length <= before + 8, JSON.stringify({ red, blue, before }));
  // Newest rows are drawn last on each side: the old ones were not repainted blue.
  assert.equal(strokes[0], "rgba(255,0,0)");
  assert.equal(strokes.at(-1), "rgba(0,0,255)");
  // Paused and come to rest: nothing is left, and nothing is drawn.
  painter.setRate(0, true);
  strokes = [];
  painter.draw(0.03);
  assert.equal(strokes.length, 0);
  painter.setRate(1, false);
  painter.draw(1 / 15 + 0.03);
  strokes = [];
  painter.draw(0);
  assert.equal(strokes.length, 2, "playing again starts from one new row");
  painter.dispose();
});

test("spectrum bands land on the right frequency and the scope triggers on a rising edge", () => {
  const context = {};
  context.globalThis = context;
  vm.runInNewContext(read("content/player/winamp.js"), context, { filename: "winamp.js" });
  const { spectrumAt, triggerIndex } = context.__scxPlayer.winampSignal;
  const rate = 48000;
  const freq = new Uint8Array(2048);
  const x = Math.log(1000 / 40) / Math.log(400); // 1 kHz on the 40 Hz – 16 kHz log axis
  freq[Math.round(1000 / (rate / 2 / freq.length))] = 255;
  assert.ok(spectrumAt(freq, rate, x, 1 / 64) > 0.9);
  assert.equal(spectrumAt(freq, rate, x - 0.1, 1 / 64), 0);
  assert.equal(spectrumAt(freq, rate, x + 0.1, 1 / 64), 0);
  for (const edge of [0, 1]) {
    assert.ok(Number.isFinite(spectrumAt(freq, 8000, edge, 1 / 16)), "in range at low sample rates");
  }
  assert.equal(triggerIndex(Uint8Array.from([200, 150, 100, 90, 130, 140]), 6), 4);
  assert.equal(triggerIndex(new Uint8Array(8).fill(128), 8), 0);
});

test("pack.sh ships content/player and leaves fixtures and tests out", () => {
  const pack = read("scripts/pack.sh");
  assert.match(pack, /^\s+content \\$/m);
  assert.ok(!/scripts|fixtures|snapshots/.test(pack.split("zip -r")[1].split("-x")[0]));
});

test("player image helpers sniff real formats and bound sizes", () => {
  const context = { btoa };
  context.globalThis = context;
  vm.runInNewContext(read("content/player/image-file.js"), context, { filename: "content/player/image-file.js" });
  const Img = context.ScxPlayerImage;
  const bytes = (...b) => Uint8Array.from(b);
  assert.equal(Img.sniffMime(bytes(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
  assert.equal(Img.sniffMime(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), "image/png");
  assert.equal(Img.sniffMime(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(Img.sniffMime(new TextEncoder().encode("<svg xmlns=")), null);
  assert.equal(Img.sniffMime(new TextEncoder().encode("GIF89a......")), null);
  assert.equal(JSON.stringify(Img.fitSize(4000, 3000)), JSON.stringify({ width: 2048, height: 1536 }));
  assert.equal(JSON.stringify(Img.fitSize(800, 600)), JSON.stringify({ width: 800, height: 600 }));
  assert.equal(Img.IMAGE_KEY, "scxPlayerImage");
  assert.equal(context.__scxPlayer.imageFile, Img);
  const popupHtml = read("popup/popup.html");
  // The image is chosen in the player's Visuals panel now, not in the popup.
  assert.ok(!/player-image/.test(popupHtml));
  assert.match(popupHtml, /id="player-enabled"/);
  assert.match(popupHtml, /id="player-auto-open"/);
  assert.match(read("popup/popup.js"), /\{ id: "player-enabled", key: "playerEnabled" \}/);
});

// ---------------------------------------------------------------------------
// Sleep timer

/** A sleep timer on a hand-driven clock, with one playing track. */
function sleepSetup(over = {}) {
  const { createSleepTimer, sleepUtil } = loadPlayerPure();
  const world = { now: 0, id: "a", state: "playing", left: 100, exact: true, pauses: 0, deaf: 0, done: [], states: [], jobs: new Map(), next: 1, delay: 0, hidden: false, ...over };
  const timer = createSleepTimer({
    setTimeout: (fn, ms) => {
      world.jobs.set(world.next, { fn, at: world.now + ms + world.delay });
      return world.next++;
    },
    clearTimeout: (id) => world.jobs.delete(id),
    now: () => world.now,
    read: () => ({ identity: world.id, playbackState: world.state }),
    trackLeft: () => (world.left == null ? null : { sec: world.left, exact: world.exact }),
    hidden: () => world.hidden,
    pause: () => {
      world.pauses += 1;
      if (world.deaf > 0) {
        world.deaf -= 1;
      } else {
        world.state = "paused";
      }
    },
    onChange: (state) => world.states.push(sleepUtil.leftText(state)),
    onDone: (paused) => world.done.push(paused),
  });
  /** Let time pass, the track with it. */
  const run = (ms) => {
    const end = world.now + ms;
    for (;;) {
      const due = [...world.jobs].filter(([, job]) => job.at <= end).sort((x, y) => x[1].at - y[1].at)[0];
      const to = due ? Math.max(world.now, due[1].at) : end;
      if (world.state === "playing" && world.left != null) {
        world.left -= (to - world.now) / 1000;
      }
      world.now = to;
      if (!due) {
        return;
      }
      world.jobs.delete(due[0]);
      due[1].fn();
    }
  };
  return { timer, world, run, last: () => world.states[world.states.length - 1] };
}

test("sleep timer counts down in minutes, then seconds, and pauses once on time", () => {
  const { timer, world, run, last } = sleepSetup({ left: 9999 });
  timer.start(15);
  assert.equal(last(), "15 min");
  run(60_000);
  assert.equal(last(), "14 min");
  run(13 * 60_000);
  assert.equal(last(), "1:00");
  run(18_000);
  assert.equal(last(), "0:42");
  run(41_900);
  assert.equal(world.pauses, 0);
  run(200);
  assert.deepEqual([world.pauses, world.done, last()], [1, [true], ""]);
  run(60_000);
  assert.equal(world.pauses, 1);
  assert.equal(world.jobs.size, 0, "nothing keeps running");
});

test("sleep timer: a new choice replaces the old, and turning it off leaves the music alone", () => {
  const { timer, world, run } = sleepSetup({ left: 9999 });
  timer.start(15);
  run(10 * 60_000);
  timer.start(30);
  run(20 * 60_000);
  assert.equal(world.pauses, 0);
  timer.cancel();
  run(60 * 60_000);
  assert.deepEqual([world.pauses, world.done.length, world.jobs.size], [0, 0, 0]);
});

test("sleep timer tries again when SoundCloud misses the pause, but never pauses a listener who resumed", () => {
  const { timer, world, run } = sleepSetup({ left: 9999, deaf: 1 });
  timer.start(15);
  run(15 * 60_000);
  assert.equal(world.state, "playing");
  run(1000);
  assert.deepEqual([world.pauses, world.state], [2, "paused"]);
  timer.onSnapshot({ identity: "a", playbackState: "paused" });
  world.state = "playing";
  timer.onSnapshot({ identity: "a", playbackState: "playing" });
  run(10_000);
  assert.equal(world.pauses, 2);
});

test("sleep timer ends quietly when the music is already paused", () => {
  const { timer, world, run } = sleepSetup({ state: "paused" });
  timer.start(15);
  run(16 * 60_000);
  assert.deepEqual([world.pauses, world.done], [0, [false]]);
});

test("end of this track pauses just before the end; the bar's whole seconds need a longer lead", () => {
  for (const [exact, from, to] of [[true, 0.1, 0.3], [false, 1, 1.25]]) {
    const { timer, world, run } = sleepSetup({ left: 100, exact });
    timer.start("track");
    run(100_000);
    assert.equal(world.pauses, 1);
    assert.ok(world.left >= from && world.left <= to, `${world.left} s left`);
  }
});

test("end of this track stops in time in a hidden tab, whose timers come late while the bar ticks", () => {
  for (const delay of [0, 300, 700, 1000]) {
    for (const phase of [0, 200, 400, 600, 800]) {
      const { timer, world, run } = sleepSetup({ left: 20.4, delay, hidden: true });
      timer.start("track");
      run(phase);
      for (let i = 0; i < 25 && world.state === "playing"; i += 1) {
        timer.onSnapshot({ identity: "a", playbackState: "playing" });
        run(1000);
      }
      assert.equal(world.pauses, 1);
      assert.ok(world.left > 0, `${delay} ms late, phase ${phase}: ${world.left} s left`);
    }
  }
});

test("a timer that runs out in the gap between two tracks stops the next one; music paused before stays alone", () => {
  for (const choice of [15, "track"]) {
    const { timer, world, run } = sleepSetup({ left: 9999 });
    const tell = () => timer.onSnapshot({ identity: world.id, playbackState: world.state });
    tell();
    timer.start(choice);
    if (choice === 15) {
      run(15 * 60_000 - 200);
    } else {
      world.left = 0.4;
      tell();
      world.now += 400; // the end went by with no timer run
    }
    world.state = "paused";
    tell();
    run(300);
    world.state = "playing";
    world.id = "b";
    world.left = 200;
    tell();
    run(100);
    assert.deepEqual([world.pauses, world.state, world.done], [1, "paused", [true]], String(choice));
    tell();
    world.state = "playing";
    tell();
    run(10_000);
    assert.equal(world.pauses, 1, "played again by the listener");
  }
});

test("the time left comes from the audio only where it agrees with the bar", () => {
  const { trackLeft } = loadPlayerPure().sleepUtil;
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const snap = (elapsedSec, durationSec) => ({ elapsedSec, durationSec });
  assert.deepEqual(plain(trackLeft(snap(130, 134), { at: 130.6, left: 3.56 })), { sec: 3.56, exact: true });
  assert.deepEqual(plain(trackLeft(snap(130, null), { at: 130.6, left: 3.56 })), { sec: 3.56, exact: true });
  for (const audio of [null, { at: 60, left: 4 }, { at: 130, left: 60 }, { at: 130, left: Infinity }, { at: 130, left: NaN }]) {
    assert.deepEqual(plain(trackLeft(snap(130, 134), audio)), { sec: 4, exact: false });
  }
  // Mid-change the bar can hold the old position with the new, shorter length.
  assert.equal(trackLeft(snap(500, 134), { at: 500, left: 90 }), null);
  assert.equal(trackLeft(snap(130, null), null), null);
  assert.equal(trackLeft(snap(null, null), null), null);
});

test("end of this track waits through a pause, follows a skip and a seek, and catches a missed end", () => {
  const { timer, world, run } = sleepSetup({ left: 100 });
  const tell = () => timer.onSnapshot({ identity: world.id, playbackState: world.state });
  timer.start("track");
  run(20_000);
  world.state = "paused";
  tell();
  run(600_000);
  assert.deepEqual([world.pauses, world.jobs.size], [0, 0]);
  world.state = "playing";
  tell();
  run(10_000);
  Object.assign(world, { id: "b", left: 200 }); // skipped
  tell();
  run(100_000);
  assert.equal(world.pauses, 0);
  world.left = 5; // seeked close to the end
  tell();
  run(4000);
  assert.equal(world.pauses, 0);
  Object.assign(world, { id: "c", left: 200, now: world.now + 900 }); // the end went by unseen
  tell();
  assert.deepEqual([world.pauses, world.done], [1, [true]]);
});
