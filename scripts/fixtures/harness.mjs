// Development-only harness: serves the repository over HTTP, stubs the
// extension APIs in the page world and loads the manifest's content scripts
// at document start into the synthetic player fixture. Not shipped.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
export const { chromium } = require("playwright");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
};

export function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    let rel = decodeURIComponent(url.pathname);
    // Any non-file route renders the fixture (SPA-style deep links).
    if (!path.extname(rel)) {
      rel = "/scripts/fixtures/player-bar.html";
    }
    const file = path.join(ROOT, path.normalize(rel));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

export function contentScripts() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  return manifest.content_scripts[0].js;
}

/** Page-world stand-in for chrome.* used by the content scripts. */
export const CHROME_STUB = `(() => {
  if (window.__stub) return;
  const stores = { sync: {}, local: {}, session: {} };
  const changeListeners = new Set();
  const messageListeners = new Set();
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const S = (window.__stub = { stores, writes: [], messages: [], failNextSet: null, coverResponse: { ok: false }, lyricsResponse: { ok: false, reason: "not-found" }, lyricsDelay: 0 });
  function fire(changes, area) {
    for (const fn of [...changeListeners]) fn(clone(changes), area);
  }
  function area(name) {
    return {
      get(keys, cb) {
        const list = keys == null ? Object.keys(stores[name]) : typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        const out = {};
        for (const k of list) if (k in stores[name]) out[k] = clone(stores[name][k]);
        setTimeout(() => cb && cb(out), 0);
      },
      set(obj, cb) {
        if (S.failNextSet === name) {
          S.failNextSet = null;
          setTimeout(() => {
            stub.runtime.lastError = { message: "QUOTA_BYTES quota exceeded" };
            try { cb && cb(); } finally { stub.runtime.lastError = undefined; }
          }, 0);
          return;
        }
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
          changes[k] = { oldValue: clone(stores[name][k]), newValue: clone(v) };
          stores[name][k] = clone(v);
        }
        S.writes.push({ area: name, value: clone(obj) });
        setTimeout(() => { cb && cb(); fire(changes, name); }, 0);
      },
      remove(keys, cb) {
        const changes = {};
        for (const k of [].concat(keys)) {
          if (k in stores[name]) { changes[k] = { oldValue: clone(stores[name][k]) }; delete stores[name][k]; }
        }
        setTimeout(() => { cb && cb(); if (Object.keys(changes).length) fire(changes, name); }, 0);
      },
    };
  }
  const stub = {
    runtime: {
      id: "fixture-extension",
      lastError: undefined,
      getURL: (p) => location.origin + "/" + p,
      sendMessage(msg, cb) {
        S.messages.push(clone(msg));
        if (msg && msg.type === "scx-lyrics-fetch") {
          // lyricsResponse: an answer, or a function of the message; lyricsDelay in ms.
          const answer = typeof S.lyricsResponse === "function" ? S.lyricsResponse(msg) : S.lyricsResponse;
          setTimeout(() => cb && cb(clone(answer)), S.lyricsDelay || 0);
          return;
        }
        if (msg && msg.type === "scx-window-focus") {
          setTimeout(() => cb && cb({ ok: true, focused: S.windowFocused !== false }), 0);
          return;
        }
        if (msg && msg.type === "scx-player-window") {
          // The window was "normal" before; it is fullscreen until restored.
          const previous = { state: "normal", left: 40, top: 30, width: 1200, height: 800 };
          setTimeout(() => cb && cb(msg.fullscreen ? { ok: true, previous } : { ok: true }), 0);
          return;
        }
        setTimeout(() => cb && cb(clone(S.coverResponse)), 0);
      },
      onMessage: { addListener(fn) { messageListeners.add(fn); } },
    },
    storage: {
      sync: area("sync"),
      local: area("local"),
      session: area("session"),
      onChanged: {
        addListener(fn) { changeListeners.add(fn); },
        removeListener(fn) { changeListeners.delete(fn); },
      },
    },
  };
  S.stub = stub;
  /** Simulate a write from another tab / the popup. */
  S.externalSet = (areaName, obj) => stub.storage[areaName].set(obj);
  /** Simulate a message from the popup or the worker. */
  S.send = (message) => { for (const fn of [...messageListeners]) fn(clone(message)); };
  S.externalRemove = (areaName, key) => stub.storage[areaName].remove(key);
  Object.defineProperty(window, "chrome", { value: stub, configurable: true, writable: true });
  window.__scxPlayer = window.__scxPlayer || {};
  window.__scxPlayer.testShadowMode = "open";
})();`;

/** Page-world scripts (the audio tap), installed before any page code. */
export function pageScripts() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  return manifest.content_scripts
    .filter((entry) => entry.world === "MAIN")
    .flatMap((entry) => entry.js)
    .map((file) => `;// ${file}\n${fs.readFileSync(path.join(ROOT, file), "utf8")}`)
    .join("\n");
}

/**
 * Draws the frame-by-frame motions (winamp.js) on a smaller canvas, stretched
 * to the same size: the same code runs, with far fewer pixels. Without a GPU
 * they take most of the CPU, and every click waits for their frames.
 */
const COARSE_MOTION = (scale) => `;(() => {
  const NS = window.__scxPlayer;
  if (!NS?.createWinamp) return; // a child frame
  const create = NS.createWinamp;
  NS.createWinamp = (...args) => {
    const painter = create(...args);
    const resize = painter.resize;
    painter.resize = (w, h, ratio) => resize.call(painter, w, h, ratio * ${Number(scale)});
    return painter;
  };
})();`;

export function scriptBundle({ motionScale = 1 } = {}) {
  const body = contentScripts()
    .map((file) => `;// ${file}\n${fs.readFileSync(path.join(ROOT, file), "utf8")}`)
    .concat(motionScale === 1 ? [] : COARSE_MOTION(motionScale))
    .join("\n");
  // Real document_start content scripts always see <html>; Playwright init
  // scripts can run earlier, so wait for the root element to be inserted.
  return `(() => {
    const run = () => { ${body}\n };
    if (document.documentElement) { run(); return; }
    const mo = new MutationObserver(() => {
      if (document.documentElement) { mo.disconnect(); run(); }
    });
    mo.observe(document, { childList: true });
  })();`;
}

/** Render a synthetic cover (PNG bytes) in the browser; no third-party media. */
export async function makeArtwork(browser, spec) {
  const page = await browser.newPage();
  const dataUrl = await page.evaluate((s) => {
    const size = s.size || 500;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const x = c.getContext("2d");
    if (s.kind === "black") {
      x.fillStyle = "#000";
      x.fillRect(0, 0, size, size);
      x.strokeStyle = "#222";
      x.lineWidth = size / 60;
      x.strokeRect(size * 0.3, size * 0.3, size * 0.4, size * 0.4);
    } else if (s.kind === "bright") {
      x.fillStyle = "#fffbe8";
      x.fillRect(0, 0, size, size);
      x.fillStyle = "#ffd84a";
      x.beginPath();
      x.arc(size * 0.5, size * 0.5, size * 0.3, 0, Math.PI * 2);
      x.fill();
    } else {
      const g = x.createLinearGradient(0, 0, size, size);
      g.addColorStop(0, s.a || "#2a0e61");
      g.addColorStop(1, s.b || "#ff3d7f");
      x.fillStyle = g;
      x.fillRect(0, 0, size, size);
      x.globalAlpha = 0.85;
      for (let i = 0; i < 7; i += 1) {
        x.strokeStyle = i % 2 ? "rgba(255,255,255,.55)" : "rgba(0,0,0,.35)";
        x.lineWidth = size / 70;
        x.beginPath();
        x.arc(size * 0.62, size * 0.42, size * (0.08 + i * 0.07), 0, Math.PI * 2);
        x.stroke();
      }
      x.globalAlpha = 1;
      x.fillStyle = "rgba(255,255,255,.9)";
      x.font = `700 ${size / 9}px sans-serif`;
      x.fillText(s.label || "", size * 0.08, size * 0.9);
    }
    return c.toDataURL("image/png");
  }, spec);
  await page.close();
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

/**
 * Open the fixture with the content scripts injected at document start.
 * @param {object} opts { origin, settings, art: Map<urlSubstring, Buffer>, cors, artDelays, motionScale }
 */
export async function openFixture(context, opts) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const artHits = [];
  let artPending = 0;
  await page.route("https://*.sndcdn.com/**", async (route) => {
    artPending += 1;
    try {
      await answer(route);
    } finally {
      artPending -= 1;
    }
  });
  async function answer(route) {
    const url = route.request().url();
    artHits.push(url);
    const delay = opts.artDelays && Object.entries(opts.artDelays).find(([k]) => url.includes(k));
    if (delay) {
      await new Promise((r) => setTimeout(r, delay[1]));
    }
    const entry = opts.art && [...opts.art.entries()].find(([k]) => url.includes(k));
    if (!entry) {
      await route.fulfill({ status: 404, body: "" });
      return;
    }
    const headers = { "content-type": "image/png", "cache-control": "no-store" };
    if (opts.cors !== false) {
      headers["access-control-allow-origin"] = "*";
    }
    await route.fulfill({ status: 200, headers, body: entry[1] });
  }
  /** Every cover asked for so far has been answered. */
  const artSettled = async () => {
    while (artPending) {
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const settings = opts.settings ? JSON.stringify(opts.settings) : "null";
  await page.addInitScript(
    `${CHROME_STUB}\n;(() => { const s = ${settings}; if (s) window.__stub.stores.sync.scxSettings = s; })();\n${pageScripts()}\n${scriptBundle(opts)}`
  );
  await page.goto(`${opts.origin}${opts.path || "/fixture-artist-b"}`);
  await page.waitForFunction(() => window.sim && document.querySelector("[data-scx-player-launcher]"));
  return { page, errors, artHits, artSettled };
}

/** Evaluate inside the (test-open) player shadow root. */
export function inPlayer(page, fn, arg) {
  return page.evaluate(
    ([source, a]) => {
      const host = document.getElementById("scx-player-host");
      const root = host && host.shadowRoot;
      // eslint-disable-next-line no-new-func
      return new Function("root", "host", "arg", `return (${source})(root, host, arg);`)(root, host, a);
    },
    [fn.toString(), arg]
  );
}

/** Extra chrome.* surface the popup uses, on top of CHROME_STUB. */
const POPUP_STUB = `(() => {
  const S = window.__stub;
  const stub = S.stub;
  const manifest = ${JSON.stringify({ version: "0.0.0" })};
  stub.runtime.getManifest = () => ({ ...manifest, version: S.version || manifest.version });
  stub.permissions = {
    contains(_q, cb) { setTimeout(() => cb(Boolean(S.granted)), 0); },
    request(q, cb) { S.permissionRequests = (S.permissionRequests || 0) + 1; setTimeout(() => cb(false), 0); },
  };
  stub.tabs = {
    query(_q, cb) { setTimeout(() => cb([]), 0); },
    create(_o, cb) { setTimeout(() => cb && cb({}), 0); },
  };
  stub.windows = { update(_id, _o, cb) { cb && cb(); } };
})();`;

/** Open popup/popup.html with stubbed extension APIs. */
export async function openPopup(context, opts) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const init = opts.init || "";
  await page.addInitScript(`${CHROME_STUB}\n${POPUP_STUB}\n;(() => {
    const S = window.__stub;
    ${opts.settings ? `S.stores.sync.scxSettings = ${JSON.stringify(opts.settings)};` : ""}
    S.stores.local.scxWhatsNewSeen = ${JSON.stringify(opts.seen === undefined ? "9.9.9" : opts.seen)};
    S.stores.local.scxReviewPrompt = { rated: 5, lastPromptedVersion: "0.0.0", countVersion: "0.0.0" };
    ${init}
  })();`);
  await page.goto(`${opts.origin}/popup/popup.html${opts.hash || ""}`);
  await page.waitForFunction(() => document.getElementById("player-enabled"));
  await page.waitForTimeout(150);
  return { page, errors };
}
