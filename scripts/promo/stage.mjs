// Opens the stage in a browser: the filled SoundCloud page, the simulated
// player bar and the extension's content scripts from this checkout, all on
// virtual time. Used by screenshots.mjs and record.mjs.
import fs from "node:fs";
import path from "node:path";
import { CHROME_STUB, inPlayer, scriptBundle } from "../fixtures/harness.mjs";
import { HERE, ROOT, readJson, work } from "./paths.mjs";
import { PLAYLIST, TRACKS } from "./tracks.mjs";

const TYPES = { ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };
const FONT = "https://fonts.googleapis.com/css2?family=Unbounded:wght@400;600;700&display=block";

const pageScript = (name) => fs.readFileSync(path.join(HERE, "page", name), "utf8");

/** The simulator renders as many queue rows as fit its small test page. */
function simulator() {
  const source = fs.readFileSync(path.join(ROOT, "scripts", "fixtures", "player-sim.js"), "utf8");
  const limit = "Math.min(scroll.clientHeight, 472)";
  if (!source.includes(limit)) {
    throw new Error("player-sim.js no longer limits the queue height this way: update simulator().");
  }
  return source.replace(limit, "Math.max(scroll.clientHeight, 900)");
}

export async function openStage(browser, { width, height, scale, settings = {} }) {
  const covers = readJson(work("covers.json"));
  const song = readJson(work("song.json"));
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load")) {
      errors.push(message.text());
    }
  });

  // Only Google Fonts (which the extension uses) is fetched from the network.
  const own = {
    "/__sim.js": () => ["text/javascript", simulator()],
    "/__boot.js": () => ["text/javascript", pageScript("boot.js")],
    "/__song.f32": () => ["application/octet-stream", fs.readFileSync(work("song.f32"))],
  };
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "i1.sndcdn.com") {
      const name = Object.keys(covers.png).find((key) => url.pathname.includes(key));
      return name
        ? route.fulfill({
            contentType: "image/png",
            headers: { "access-control-allow-origin": "*" },
            body: Buffer.from(covers.png[name], "base64"),
          })
        : route.abort();
    }
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
      return route.continue();
    }
    if (url.hostname !== "soundcloud.com") {
      return route.abort();
    }
    if (own[url.pathname]) {
      const [contentType, body] = own[url.pathname]();
      return route.fulfill({ contentType, body });
    }
    const file = path.join(ROOT, path.normalize(url.pathname));
    const type = TYPES[path.extname(file)];
    if (type && fs.existsSync(file)) {
      return route.fulfill({ contentType: type, body: fs.readFileSync(file) });
    }
    return route.fulfill({ contentType: "text/html", body: fs.readFileSync(work("stage.html")) });
  });

  const promo = {
    icons: readJson(work("icons.json")),
    tracks: TRACKS.map((track, i) => ({ ...track, rgb: covers.rgb[i] })),
  };
  const [r, g, b] = covers.rgb[0];
  await page.addInitScript(`${pageScript("virtual-time.js")}
${pageScript("song.js")}
${CHROME_STUB}
window.__stub.stores.sync.scxSettings = ${JSON.stringify({ enabled: true, ...settings })};
window.__stub.lyricsResponse = ${JSON.stringify({ ok: true, synced: song.lyrics, plain: null, instrumental: false })};
window.__stub.coverResponse = ${JSON.stringify({ ok: true, r, g, b })};
window.__promo = ${JSON.stringify(promo)};
${scriptBundle()}`);
  await page.goto(`https://soundcloud.com${PLAYLIST.path}`, { waitUntil: "load" });

  const stage = {
    context,
    page,
    errors,
    /** Song time + offset = position in the track that is playing. */
    offset: song.offset,

    async tick(ms, times = 1) {
      for (let i = 0; i < times; i += 1) {
        await page.evaluate((step) => window.__tick(step), ms);
      }
    },

    /**
     * After an action, before a capture: images load in real time, and so does
     * every new animation until a tick takes it over. Without this, the frame
     * could show a change already finished, and the next one its beginning.
     */
    async settle() {
      for (let i = 0; i < 12; i += 1) {
        await stage.tick(0);
        await page.waitForTimeout(20);
      }
      await stage.tick(0);
    },

    /** Start a track; the page's Unbounded font is loaded up front. */
    async start(track = 0) {
      await page.evaluate(async (href) => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = href;
        await new Promise((done) => {
          link.onload = link.onerror = done;
          document.head.append(link);
        });
        const weights = [400, 600, 700].map((w) => document.fonts.load(`${w} 16px Unbounded`, "Aa1·"));
        await Promise.all(weights).catch(() => {});
      }, FONT);
      await page.evaluate((i) => {
        window.sim.cover(i);
        window.sim.load(i);
      }, track);
    },

    /** Run from a song time, frame by frame; each(i, time) sees every frame. */
    async play(from, seconds, fps, each) {
      const count = Math.round(seconds * fps);
      for (let i = 0; i < count; i += 1) {
        const time = from + (i + 1) / fps;
        await page.evaluate(
          async ([t, ms, offset]) => {
            Object.assign(window.__song, { t, offset, on: true });
            const elapsed = Math.floor(t + offset);
            if (window.sim.playing && window.sim.elapsed !== elapsed) {
              window.sim.elapsed = elapsed;
              window.sim.sync();
            }
            if (!document.getElementById("scx-player-host")) {
              window.__drawWaveform();
            }
            await window.__tick(ms);
          },
          [time, 1000 / fps, stage.offset],
        );
        if (each) {
          await each(i, time);
        }
      }
    },

    async openPlayer() {
      await stage.tick(50, 4);
      await page.waitForFunction(() => {
        const button = document.querySelector("[data-scx-player-launcher]");
        return button && !button.disabled;
      });
      await page.evaluate(() => window.__loadSong());
      await page.click("[data-scx-player-launcher]");
      await page.waitForFunction(() => document.getElementById("scx-player-host"));
    },

    set: (changes) =>
      page.evaluate((next) => {
        const current = window.__stub.stores.sync.scxSettings;
        window.__stub.externalSet("sync", { scxSettings: { ...current, ...next } });
      }, changes),

    inPlayer: (fn, arg) => inPlayer(page, fn, arg),
  };
  await stage.tick(50, 12);
  return stage;
}
