// Standalone player browser tests (Playwright, fixture only — no live site,
// no account). Run with: npm run test:browser
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium, inPlayer, makeArtwork, openFixture, openPopup, startServer } from "./fixtures/harness.mjs";

let server;
let origin;
let browser;
const art = new Map();

before(async () => {
  ({ server, origin } = await startServer());
  browser = await chromium.launch();
  art.set("fixtureA", await makeArtwork(browser, { label: "A" }));
  art.set("fixtureC", await makeArtwork(browser, { label: "C", a: "#003b46", b: "#37e2c4" }));
  art.set("fixtureBlack", await makeArtwork(browser, { kind: "black" }));
  art.set("fixtureBright", await makeArtwork(browser, { kind: "bright" }));
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function setup(t, opts = {}) {
  const context = await browser.newContext({
    viewport: opts.viewport || { width: 1440, height: 900 },
    reducedMotion: opts.reducedMotion || "no-preference",
  });
  t.after(() => context.close());
  const fixture = await openFixture(context, { origin, art, ...opts });
  return { context, ...fixture };
}

async function load(page, index = 0, play = true) {
  await page.evaluate(([i, p]) => window.sim.load(i, p), [index, play]);
  await page.waitForFunction(() => !document.querySelector("[data-scx-player-launcher]").disabled);
}

async function openPlayer(page, index = 0) {
  await load(page, index);
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.getElementById("scx-player-host")?.shadowRoot?.querySelector(".player"));
}

const debug = (page) => page.evaluate(() => window.__scxPlayer.controller.debug());
const counts = (page) => page.evaluate(() => ({ ...window.sim.counts }));
const sim = (page) =>
  page.evaluate(() => ({
    index: window.sim.index,
    playing: window.sim.playing,
    elapsed: window.sim.elapsed,
    volume: window.sim.volume,
    muted: window.sim.muted,
  }));
const text = (page, sel) => inPlayer(page, (root, _h, s) => root.querySelector(s)?.textContent ?? null, sel);
const syncWrites = (page) =>
  page.evaluate(() => window.__stub.writes.filter((w) => w.area === "sync").map((w) => w.value.scxSettings));

function noErrors(errors) {
  assert.deepEqual(errors, [], `page errors: ${errors.join("\n")}`);
}

// ---------------------------------------------------------------------------

test("launcher sits in the bar, is disabled without a track and opens the playing track", async (t) => {
  const { page, errors } = await setup(t);
  const launcher = page.locator("[data-scx-player-launcher]");
  assert.equal(await launcher.count(), 1);
  assert.equal(await launcher.isDisabled(), true);
  assert.equal(await launcher.getAttribute("aria-label"), "Open standalone player");
  const inBar = await page.evaluate(() =>
    document.querySelector(".playControls__elements").contains(document.querySelector("[data-scx-player-launcher]"))
  );
  assert.equal(inBar, true);
  // The page shows artist B while track A plays.
  await openPlayer(page, 0);
  assert.match(await text(page, ".title"), /^Night Shift/);
  assert.equal(await text(page, ".artist"), "Fixture Artist A");
  assert.equal(await text(page, ".duration"), "2:13:40");
  assert.equal(new URL(page.url()).pathname, "/fixture-artist-b");
  const focused = await inPlayer(page, (root) => root.activeElement?.getAttribute("aria-label"));
  assert.ok(focused, "focus moves into the player");
  noErrors(errors);
});

test("launcher icon sits half a pixel below the bar centre, like the native glyphs", async (t) => {
  const { page, errors } = await setup(t);
  const [bar, icon] = await page.evaluate(() =>
    [".playControls__elements", "[data-scx-player-launcher] svg"].map((selector) => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return rect.top + rect.height / 2;
    })
  );
  assert.ok(Math.abs(icon - bar - 0.5) < 0.2, `bar centre ${bar}, icon centre ${icon}`);
  noErrors(errors);
});

test("play/pause dispatches exactly one native toggle", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const before = await counts(page);
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await page.waitForTimeout(100);
  assert.equal((await counts(page)).toggle - before.toggle, 1);
  assert.equal((await sim(page)).playing, false);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".btn.play").getAttribute("aria-label")), "Play");
  noErrors(errors);
});

test("Space toggles once and never reaches SoundCloud's own hotkey", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  // Focus a non-interactive part of the player.
  await inPlayer(page, (root) => {
    const player = root.querySelector(".player");
    player.setAttribute("tabindex", "-1");
    player.focus();
  });
  await page.keyboard.press("Space");
  await page.waitForTimeout(100);
  let c = await counts(page);
  assert.equal(c.toggle, 1);
  assert.equal(c.hotkey, 0);
  // Space on a focused player button activates that button once.
  await inPlayer(page, (root) => root.querySelector('[aria-label="Next track"]').focus());
  await page.keyboard.press("Space");
  await page.waitForTimeout(100);
  c = await counts(page);
  assert.equal(c.next, 1);
  assert.equal(c.toggle, 1);
  assert.equal(c.hotkey, 0);
  noErrors(errors);
});

test("rapid skips A → B → C end on C with C's artwork despite slow art", async (t) => {
  const { page, errors } = await setup(t, { artDelays: { fixtureA: 500, fixtureC: 250 } });
  await openPlayer(page, 0);
  await inPlayer(page, (root) => {
    const next = root.querySelector('[aria-label="Next track"]');
    next.click();
    next.click();
  });
  await page.waitForTimeout(1500);
  assert.equal((await sim(page)).index, 2);
  assert.equal(await text(page, ".title"), "第三曲 · Третий трек");
  const imgs = await inPlayer(page, (root) => [...root.querySelectorAll(".art-img")].map((i) => i.src));
  assert.equal(imgs.length, 1);
  assert.match(imgs[0], /fixtureC/);
  noErrors(errors);
});

test("tracks that share artwork do not refetch it", async (t) => {
  const { page, errors, artHits } = await setup(t);
  await openPlayer(page, 0);
  await page.waitForTimeout(500);
  // The native bar may reload its own t50x50 thumbnail when it re-renders.
  const playerHits = () => artHits.filter((url) => !url.includes("-t50x50.")).length;
  const hits = playerHits();
  assert.ok(hits > 0);
  await page.evaluate(() => window.sim.skip(1));
  await page.waitForTimeout(500);
  assert.equal(await text(page, ".title"), "Short Track");
  assert.equal(playerHits(), hits);
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".art-img").length), 1);
  noErrors(errors);
});

test("clicking the rail seeks once, also while paused", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 1); // 134 s
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await page.waitForTimeout(50);
  const box = await inPlayer(page, (root) => {
    const r = root.querySelector(".rail").getBoundingClientRect();
    return { x: r.left, y: r.top + r.height / 2, w: r.width };
  });
  await page.mouse.click(box.x + box.w * 0.5, box.y);
  await page.waitForTimeout(150);
  const s = await sim(page);
  assert.equal((await counts(page)).seek, 1);
  assert.ok(Math.abs(s.elapsed - 67) <= 2, `elapsed ${s.elapsed}`);
  assert.equal(s.playing, false);
  assert.equal(await text(page, ".elapsed"), "1:07");
  noErrors(errors);
});

test("controls show over the artwork on hover and on keyboard focus only", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const opacity = () => inPlayer(page, (root) => Number(getComputedStyle(root.querySelector(".cover")).opacity));
  const box = await inPlayer(page, (root) => {
    const art = root.querySelector(".art-wrap").getBoundingClientRect();
    const meta = root.querySelector(".meta").getBoundingClientRect();
    return { x: art.left + art.width / 2, y: art.top + 20, right: art.right, metaLeft: meta.left };
  });
  assert.ok(box.metaLeft > box.right, "details sit right of the artwork");
  await page.mouse.move(5, 400);
  await page.waitForTimeout(600);
  assert.equal(await opacity(), 0);
  await page.mouse.move(box.x, box.y);
  await page.waitForTimeout(600);
  assert.equal(await opacity(), 1);
  await page.mouse.move(5, 400);
  await page.waitForTimeout(600);
  assert.equal(await opacity(), 0);
  await page.keyboard.press("Tab");
  await inPlayer(page, (root) => root.querySelector('[aria-label="Next track"]').focus());
  await page.waitForTimeout(600);
  assert.equal(await opacity(), 1);
  const centre = await inPlayer(page, (root) => {
    const of = (node) => {
      const r = node.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    return {
      art: of(root.querySelector(".art-wrap")),
      top: [...root.querySelectorAll(".transport .btn")].map(of),
      bottom: [...root.querySelectorAll(".modes .btn")].map(of),
    };
  });
  assert.ok(Math.abs(centre.top[1].x - centre.art.x) < 0.5 && Math.abs(centre.top[1].y - centre.art.y) < 0.5, "play is centred");
  centre.top.forEach((c, i) => assert.ok(Math.abs(c.x - centre.bottom[i].x) < 0.5, `column ${i} lines up`));
  noErrors(errors);
});

test("the cursor hides when the mouse rests, also over controls and while paused", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  const cursor = () => inPlayer(page, (root) => getComputedStyle(root.querySelector(".btn.play")).cursor);
  const at = await inPlayer(page, (root) => {
    const r = root.querySelector(".btn.play").getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(at.x, at.y);
  assert.equal(await cursor(), "pointer");
  await page.waitForTimeout(3400);
  assert.equal(await cursor(), "none");
  await page.mouse.move(at.x + 5, at.y);
  assert.equal(await cursor(), "pointer");
  noErrors(errors);
});

test("the seek waveform is stable per track and differs between tracks", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const wave = () => inPlayer(page, (root) => root.querySelector("#scx-wave path").getAttribute("d"));
  const first = await wave();
  assert.equal(first.match(/M/g).length, 88);
  await load(page, 1);
  await page.waitForTimeout(150);
  const second = await wave();
  assert.notEqual(second, first);
  await load(page, 0);
  await page.waitForTimeout(150);
  assert.equal(await wave(), first);
  noErrors(errors);
});

test("keyboard seeking commits a single seek on key release", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 1);
  await page.evaluate(() => {
    window.sim.elapsed = 20;
    window.sim.sync();
  });
  await inPlayer(page, (root) => root.querySelector(".rail").focus());
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("ArrowRight");
  await page.keyboard.up("ArrowRight");
  await page.waitForTimeout(150);
  assert.equal((await counts(page)).seek, 1);
  const elapsed = (await sim(page)).elapsed;
  assert.ok(Math.abs(elapsed - 30) <= 2, `elapsed ${elapsed}`);
  noErrors(errors);
});

test("volume writes through the native slider and survives close and reopen", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 1);
  await inPlayer(page, (root) => {
    const input = root.querySelector('input[aria-label="Volume"]');
    input.value = "40";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForTimeout(300);
  const v = (await sim(page)).volume;
  assert.ok(Math.abs(v - 0.4) <= 0.03, `volume ${v}`);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.getElementById("scx-player-host"));
  const shown = await inPlayer(page, (root) => Number(root.querySelector('input[aria-label="Volume"]').value));
  assert.ok(Math.abs(shown - 40) <= 3, `shown ${shown}`);
  noErrors(errors);
});

test("Escape closes the editor first, then the player, restoring focus, scroll and overflow", async (t) => {
  const { page, errors } = await setup(t);
  await page.evaluate(() => {
    document.documentElement.style.setProperty("overflow", "scroll", "important");
    window.scrollTo(0, 700);
  });
  await load(page, 0);
  await page.focus("[data-scx-player-launcher]");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.getElementById("scx-player-host"));
  assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "hidden");
  await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  assert.equal(await inPlayer(page, (root) => root.querySelector(".editor").hidden), false);
  await page.keyboard.press("Escape");
  assert.equal(await inPlayer(page, (root) => root.querySelector(".editor").hidden), true);
  assert.ok(await page.evaluate(() => Boolean(document.getElementById("scx-player-host"))));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  const restored = await page.evaluate(() => ({
    overflow: document.documentElement.style.getPropertyValue("overflow"),
    priority: document.documentElement.style.getPropertyPriority("overflow"),
    y: window.scrollY,
    focus: document.activeElement?.hasAttribute("data-scx-player-launcher"),
  }));
  assert.deepEqual(restored, { overflow: "scroll", priority: "important", y: 700, focus: true });
  noErrors(errors);
});

test("Tab stays inside the player", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press(i % 3 ? "Tab" : "Shift+Tab");
    const inside = await page.evaluate(() => document.activeElement?.id === "scx-player-host");
    assert.equal(inside, true, `focus left the player after ${i + 1} presses`);
  }
  noErrors(errors);
});

test("visual edits apply at once and write one partial, coalesced settings update", async (t) => {
  const { page, errors } = await setup(t, {
    settings: { enabled: true, theme: "midnight", heroBackgroundStyle: "cover" },
  });
  await openPlayer(page, 0);
  await page.waitForTimeout(100);
  const start = (await syncWrites(page)).length;
  await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  await inPlayer(page, (root) => root.querySelector('input[name="scx-motion"][value="contours"]').click());
  await inPlayer(page, (root) => {
    const dim = root.querySelector("#scx-playerDim");
    for (const value of ["50", "60", "70"]) {
      dim.value = value;
      dim.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  assert.equal(await inPlayer(page, (root) => root.querySelector(".player").dataset.motion), "contours");
  await page.waitForTimeout(900);
  const writes = (await syncWrites(page)).slice(start);
  assert.ok(writes.length >= 1 && writes.length <= 2, `writes ${writes.length}`);
  const last = writes.at(-1);
  assert.equal(last.playerMotion, "contours");
  assert.equal(last.playerDim, 70);
  assert.equal(last.theme, "midnight");
  assert.equal(last.heroBackgroundStyle, "cover");
  noErrors(errors);
});

test("changes from another tab apply without being written back", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await page.waitForTimeout(100);
  const start = (await syncWrites(page)).length;
  await page.evaluate(() => {
    const current = window.__stub.stores.sync.scxSettings || {};
    window.__stub.externalSet("sync", { scxSettings: { ...current, playerBackground: "theme", playerMotion: "still" } });
  });
  await page.waitForTimeout(300);
  const ds = await inPlayer(page, (root) => ({ ...root.querySelector(".player").dataset }));
  assert.equal(ds.bg, "theme");
  assert.equal(ds.motion, "still");
  assert.equal((await syncWrites(page)).length, start + 1, "only the external write");
  noErrors(errors);
});

test("turning the player or the toolkit off closes it and removes the launcher", async (t) => {
  for (const key of ["playerEnabled", "enabled"]) {
    const { page, errors } = await setup(t);
    await openPlayer(page, 0);
    await page.evaluate((k) => {
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, [k]: false } });
    }, key);
    await page.waitForFunction(
      () => !document.getElementById("scx-player-host") && !document.querySelector("[data-scx-player-launcher]")
    );
    assert.equal((await debug(page)).adapterObservers, 0, key);
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
    noErrors(errors);
  }
});

test("bar replacement keeps one launcher; bar removal closes the player", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await page.evaluate(() => {
    window.sim.replaceRoot();
    window.sim.load(1);
  });
  await page.waitForTimeout(400);
  assert.equal(await page.locator("[data-scx-player-launcher]").count(), 1);
  assert.equal(await text(page, ".title"), "Short Track");
  await page.evaluate(() => window.sim.removeRoot());
  await page.waitForFunction(() => !document.getElementById("scx-player-host"), null, { timeout: 7000 });
  assert.equal(await page.locator("[data-scx-player-launcher]").count(), 0);
  // The bar comes back: the launcher comes back too.
  await page.evaluate(() => {
    window.sim.render();
    window.sim.load(0);
  });
  await page.waitForFunction(() => document.querySelectorAll("[data-scx-player-launcher]").length === 1);
  noErrors(errors);
});

test("a native sign-in prompt closes the player so it stays usable", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  // SoundCloud inserts its sign-in modal into <body>.
  await page.evaluate(() => {
    const modal = document.getElementById("fixture-modal").cloneNode(true);
    modal.id = "fixture-modal-live";
    modal.classList.add("showing");
    document.body.appendChild(modal);
  });
  await page.waitForFunction(() => !document.getElementById("scx-player-host"), null, { timeout: 3000 });
  // While the prompt is visible the player refuses to open.
  await page.evaluate(() => window.__scxPlayer.controller.open());
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => Boolean(document.getElementById("scx-player-host"))), false);
  noErrors(errors);
});

test("20 open/close cycles leave no nodes, timers, observers or animations behind", async (t) => {
  const { page, errors } = await setup(t);
  await load(page, 0);
  const baseline = await page.evaluate(() => ({
    nodes: document.getElementsByTagName("*").length,
    observers: window.__scxPlayer.controller.debug().adapterObservers,
  }));
  for (let i = 0; i < 20; i += 1) {
    await page.click("[data-scx-player-launcher]");
    await page.waitForFunction(() => document.getElementById("scx-player-host"));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  }
  const final = await page.evaluate(() => ({
    nodes: document.getElementsByTagName("*").length,
    observers: window.__scxPlayer.controller.debug().adapterObservers,
    animations: document.getAnimations().length,
    open: window.__scxPlayer.controller.isOpen(),
  }));
  assert.deepEqual(final, { ...baseline, animations: 0, open: false });
  noErrors(errors);
});

test("no animation frames or artwork requests while closed", async (t) => {
  const { page, errors, artHits } = await setup(t);
  await load(page, 0);
  await page.evaluate(() => {
    window.__raf = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) => {
      window.__raf += 1;
      return raf(fn);
    };
  });
  await page.evaluate(() => window.sim.skip(1));
  await page.evaluate(() => window.sim.skip(1));
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.__raf), 0);
  assert.equal(artHits.filter((u) => !u.includes("t50x50")).length, 0);
  noErrors(errors);
});

test("fullscreen denial is reported and close works during fullscreen", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await page.evaluate(() => {
    Element.prototype.requestFullscreen = function () {
      return Promise.reject(new TypeError("denied"));
    };
  });
  await inPlayer(page, (root) => root.querySelector('[aria-label="Enter fullscreen"]').click());
  await page.waitForTimeout(150);
  const notice = await inPlayer(page, (root) => root.querySelector(".notice").textContent);
  assert.ok(notice.length > 0, "a notice explains the denial");
  assert.ok(await page.evaluate(() => Boolean(document.getElementById("scx-player-host"))));
  // Real fullscreen: close from inside it.
  await page.evaluate(() => {
    delete Element.prototype.requestFullscreen;
  });
  await inPlayer(page, (root) => root.querySelector('[aria-label="Enter fullscreen"]').click());
  await page.waitForTimeout(300);
  const fs = await page.evaluate(() => document.fullscreenElement?.id || null);
  await inPlayer(page, (root) => root.querySelector('[aria-label="Close standalone player"]').click());
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.fullscreenElement), null);
  t.diagnostic(`headless fullscreenElement after request: ${fs}`);
  noErrors(errors);
});

test("double injection leaves one launcher and one working player", async (t) => {
  const { page, errors } = await setup(t);
  await load(page, 0);
  const files = await page.evaluate(async () => {
    const list = [
      "content/player/adapter.js",
      "content/player/styles.js",
      "content/player/view.js",
      "content/player/winamp.js",
      "content/player/visuals.js",
      "content/player/controller.js",
    ];
    for (const f of list) {
      const src = await (await fetch(`/${f}`)).text();
      // eslint-disable-next-line no-new-func
      new Function(src)();
    }
    window.__scxPlayer.sync(window.ScxSettings.mergeWithDefaults(window.__stub.stores.sync.scxSettings));
    return list.length;
  });
  assert.equal(files, 6);
  await page.waitForTimeout(300);
  assert.equal(await page.locator("[data-scx-player-launcher]").count(), 1);
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.querySelectorAll("#scx-player-host").length === 1);
  noErrors(errors);
});

test("child frames stay inert", async (t) => {
  const { page, errors } = await setup(t);
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const frame = document.createElement("iframe");
        frame.src = "/fixture-frame";
        frame.onload = resolve;
        document.body.appendChild(frame);
      })
  );
  const frame = page.frames().find((f) => f.url().endsWith("/fixture-frame"));
  await frame.waitForFunction(() => window.sim);
  await frame.evaluate(() => window.sim.load(0));
  await page.waitForTimeout(300);
  const inFrame = await frame.evaluate(() => ({
    launcher: document.querySelectorAll("[data-scx-player-launcher]").length,
    api: Boolean(window.__scxPlayer && window.__scxPlayer.controller),
  }));
  assert.deepEqual(inFrame, { launcher: 0, api: false });
  noErrors(errors);
});

test("unknown duration, long duration and a disabled next button are shown honestly", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  assert.equal(await text(page, ".duration"), "2:13:40");
  await page.evaluate(() => window.sim.unknownDuration(true));
  await page.waitForTimeout(100);
  assert.equal(await text(page, ".duration"), "--:--");
  assert.equal(await inPlayer(page, (root) => root.querySelector(".rail").getAttribute("aria-disabled")), "true");
  await page.evaluate(() => window.sim.disableNext(true));
  await page.waitForTimeout(100);
  assert.equal(await inPlayer(page, (root) => root.querySelector('[aria-label="Next track"]').disabled), true);
  noErrors(errors);
});

test("all background × motion combinations render without errors", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  for (const bg of ["glow", "blur", "theme", "image"]) {
    for (const motion of ["still", "drift", "contours", "spectrum", "scope", "warp"]) {
      await page.evaluate(
        ([b, m]) => {
          const current = window.__stub.stores.sync.scxSettings || {};
          window.__stub.externalSet("sync", { scxSettings: { ...current, playerBackground: b, playerMotion: m } });
        },
        [bg, motion]
      );
      await page.waitForTimeout(150);
      const d = (await debug(page)).session.visuals;
      // No local image is stored: "image" falls back to glow visually.
      assert.equal(d.background, bg === "image" ? "glow" : bg, `${bg}/${motion}`);
      const winamp = ["spectrum", "scope", "warp"].includes(motion);
      assert.equal(d.frameLoop, winamp || motion === "contours", `${bg}/${motion} raf`);
      assert.equal(Boolean(d.winamp), winamp, `${bg}/${motion} winamp`);
      assert.equal(d.driftRunning > 0, motion === "drift", `${bg}/${motion} drift`);
    }
  }
  const stored = await page.evaluate(() => window.__stub.stores.sync.scxSettings.playerBackground);
  assert.equal(stored, "image", "fallback never rewrites the preference");
  noErrors(errors);
});

test("contours are closed vector paths drawn at the full viewport size", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await page.evaluate(() => {
    const current = window.__stub.stores.sync.scxSettings || {};
    window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: "contours" } });
  });
  await page.waitForTimeout(200);
  const { lines, box } = await inPlayer(page, (root) => {
    const svg = root.querySelector(".motion-layer svg.contours");
    const rect = svg.getBoundingClientRect();
    return {
      lines: [...svg.querySelectorAll("path")].map((p) => [p.getAttribute("d"), p.getAttribute("stroke")]),
      box: [rect.width, rect.height],
    };
  });
  assert.equal(lines.length, 8);
  for (const [d, stroke] of lines) {
    assert.match(d, /^M[\d.-]+ [\d.-]+(Q[\d. -]+)+Z$/);
    assert.match(stroke, /^rgba\(/);
  }
  const viewport = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
  assert.deepEqual(box, viewport);
  assert.deepEqual((await debug(page)).session.visuals.contourSize, viewport);
  noErrors(errors);
});

test("Winamp-style visuals paint, freeze on pause and release their canvas", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const setMotion = (motion) =>
    page.evaluate((m) => {
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: m } });
    }, motion);
  for (const motion of ["spectrum", "scope", "warp"]) {
    await setMotion(motion);
    await page.waitForTimeout(300);
    assert.equal((await debug(page)).session.visuals.frameLoop, true, `${motion} runs`);
    await inPlayer(page, (root) => root.querySelector(".btn.play").click());
    await page.waitForTimeout(200);
    const visuals = (await debug(page)).session.visuals;
    assert.equal(visuals.frameLoop, false, `${motion} paused`);
    assert.ok(visuals.winamp[0] >= (await page.evaluate(() => window.innerWidth)), `${motion} is full resolution`);
    // Copy inside a frame, where a WebGL canvas is still readable after a resize redraw.
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    const lit = await inPlayer(page, async (root) => {
      const canvas = root.querySelector(".motion-layer canvas.winamp");
      const copy = document.createElement("canvas");
      copy.width = 160;
      copy.height = 100;
      const ctx = copy.getContext("2d", { willReadFrequently: true });
      for (let i = 0; i < 60; i += 1) {
        await new Promise(requestAnimationFrame);
        ctx.drawImage(canvas, 0, 0, 160, 100);
        const { data } = ctx.getImageData(0, 0, 160, 100);
        const count = data.filter((v, k) => k % 4 === 3 && v > 20).length;
        if (count > 100) {
          return count;
        }
      }
      return 0;
    });
    assert.ok(lit > 100, `${motion} painted ${lit} pixels`);
    await inPlayer(page, (root) => root.querySelector(".btn.play").click());
    await page.waitForTimeout(100);
  }
  await setMotion("still");
  await page.waitForTimeout(200);
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll("canvas.winamp").length), 0);
  assert.equal((await debug(page)).session.visuals.winamp, null);
  noErrors(errors);
});

test("Spectrum follows the playing audio through a silent side branch", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const setMotion = (motion) =>
    page.evaluate((m) => {
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: m } });
    }, motion);
  const visuals = async () => (await debug(page)).session.visuals;
  await setMotion("spectrum");
  await page.waitForTimeout(200);
  assert.equal((await visuals()).winampLive, false, "synthetic beat while nothing is readable");

  // Like SoundCloud: a detached <audio> routed through the page's own graph.
  await page.evaluate(async () => {
    const spy = (window.__taps = { open: 0, fromAnalyser: 0 });
    const { connect, disconnect } = AudioNode.prototype;
    const analysers = new Set();
    AudioNode.prototype.connect = function (target, ...rest) {
      if (target instanceof AnalyserNode) analysers.add(target);
      if (this instanceof AnalyserNode) spy.fromAnalyser += 1;
      spy.open = analysers.size;
      return connect.call(this, target, ...rest);
    };
    AudioNode.prototype.disconnect = function (...args) {
      analysers.delete(args[0]);
      spy.open = analysers.size;
      return disconnect.apply(this, args);
    };
    const rate = 44100;
    const view = new DataView(new ArrayBuffer(44 + rate * 2));
    const ascii = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    ascii(0, "RIFF"); view.setUint32(4, 36 + rate * 2, true); ascii(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    ascii(36, "data"); view.setUint32(40, rate * 2, true);
    for (let i = 0; i < rate; i += 1) {
      view.setInt16(44 + i * 2, 16000 * Math.sin((2 * Math.PI * 1000 * i) / rate), true);
    }
    const audio = (window.__audio = new Audio(URL.createObjectURL(new Blob([view], { type: "audio/wav" }))));
    audio.loop = true;
    const ctx = new AudioContext();
    const mute = ctx.createGain();
    mute.gain.value = 0;
    ctx.createMediaElementSource(audio).connect(mute).connect(ctx.destination);
    await audio.play();
  });
  await page.waitForFunction(() => window.__taps.open === 1);
  await page.waitForTimeout(1500);
  assert.equal((await visuals()).winampLive, true);

  // The tallest bar sits at 1 kHz on the 40 Hz – 16 kHz log axis (about 54%).
  const tallest = await inPlayer(page, async (root) => {
    const canvas = root.querySelector("canvas.winamp");
    await new Promise(requestAnimationFrame);
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
    const filled = new Array(width).fill(0);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (data[(y * width + x) * 4 + 3] > 0) filled[x] += 1;
      }
    }
    return filled.indexOf(Math.max(...filled)) / width;
  });
  assert.ok(Math.abs(tallest - Math.log(25) / Math.log(400)) < 0.04, `tallest bar at ${tallest}`);

  // Leaving the Winamp visuals removes the analyser and never touches playback.
  await setMotion("drift");
  await page.waitForFunction(() => window.__taps.open === 0, null, { timeout: 5000 });
  const after = await page.evaluate(() => ({ paused: window.__audio.paused, volume: window.__audio.volume, spy: window.__taps }));
  assert.equal(after.paused, false);
  assert.equal(after.volume, 1);
  assert.equal(after.spy.fromAnalyser, 0, "the analyser feeds nothing");
  noErrors(errors);
});

test("pause, hidden tab and reduced motion stop animation work", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await page.evaluate(() => {
    const current = window.__stub.stores.sync.scxSettings || {};
    window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: "contours" } });
  });
  await page.waitForTimeout(200);
  assert.equal((await debug(page)).session.visuals.frameLoop, true);
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await page.waitForTimeout(200);
  assert.equal((await debug(page)).session.visuals.frameLoop, false, "paused");
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await page.waitForTimeout(200);
  assert.equal((await debug(page)).session.visuals.frameLoop, true, "resumed");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(200);
  assert.equal((await debug(page)).session.visuals.frameLoop, false, "reduced");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    const current = window.__stub.stores.sync.scxSettings || {};
    window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: "drift" } });
  });
  await page.waitForTimeout(200);
  assert.ok((await debug(page)).session.visuals.driftRunning > 0);
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await page.waitForTimeout(200);
  assert.equal((await debug(page)).session.visuals.driftRunning, 0, "drift paused");
  noErrors(errors);
});

test("a stored local image is used, replaced and removed without touching sync", async (t) => {
  const { page, errors } = await setup(t, {
    settings: { enabled: true, playerBackground: "image", playerMotion: "still" },
  });
  const data = art.get("fixtureC").toString("base64");
  await page.evaluate((b64) => {
    window.__stub.stores.local.scxPlayerImage = { v: 1, mime: "image/png", data: b64, width: 500, height: 500 };
  }, data);
  await openPlayer(page, 0);
  await page.waitForFunction(() => window.__scxPlayer.controller.debug().session?.image?.loaded === true);
  assert.equal((await debug(page)).session.visuals.background, "image");
  await page.evaluate(() => window.__stub.externalRemove("local", "scxPlayerImage"));
  await page.waitForTimeout(300);
  const d = (await debug(page)).session;
  assert.equal(d.visuals.background, "glow");
  assert.equal(await page.evaluate(() => window.__stub.stores.sync.scxSettings.playerBackground), "image");
  const leaked = await page.evaluate((b64) => {
    const sync = JSON.stringify(window.__stub.writes);
    const cache = localStorage.getItem("scxSettingsCache") || "";
    const head = b64.slice(0, 40);
    return sync.includes(head) || cache.includes(head) || document.documentElement.outerHTML.includes(head);
  }, data);
  assert.equal(leaked, false);
  noErrors(errors);
});

test("artwork without CORS still shows; colours fall back without errors", async (t) => {
  const { page, errors } = await setup(t, { cors: false });
  await openPlayer(page, 0);
  await page.waitForTimeout(800);
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".art-img").length), 1);
  noErrors(errors);
});

test("late artwork appears without reopening", async (t) => {
  const { page, errors } = await setup(t);
  await page.evaluate(() => window.sim.setArtwork(1, ""));
  await openPlayer(page, 1);
  await page.waitForTimeout(300);
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".art-img").length), 0);
  await page.evaluate(() => window.sim.setArtwork(1, "https://i1.sndcdn.com/artworks-fixtureC-t50x50.jpg"));
  await page.waitForTimeout(800);
  const src = await inPlayer(page, (root) => root.querySelector(".art-img")?.src || "");
  assert.match(src, /fixtureC/);
  noErrors(errors);
});

test("title and artist links navigate in-app and close the player", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await inPlayer(page, (root) => root.querySelector(".artist").click());
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  noErrors(errors);
});

// ---------------------------------------------------------------------------
// Popup: player switch and local image

async function popup(t, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  t.after(() => context.close());
  return openPopup(context, { origin, settings: { enabled: true }, ...opts });
}

const localImage = (page) => page.evaluate(() => window.__stub.stores.local.scxPlayerImage || null);

test("popup player switch writes playerEnabled and fits 800×600", async (t) => {
  const { page, errors } = await popup(t);
  assert.equal(await page.isChecked("#player-enabled"), true);
  await page.click('label[for="player-enabled"]');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => window.__stub.stores.sync.scxSettings.playerEnabled), false);
  const size = await page.evaluate(() => ({ h: document.body.scrollHeight, w: document.body.scrollWidth }));
  assert.ok(size.h <= 600 && size.w <= 800, JSON.stringify(size));
  noErrors(errors);
});

test("popup stores a chosen image as a flattened, resized JPEG with no file name", async (t) => {
  const { page, errors } = await popup(t);
  const big = await makeArtwork(browser, { label: "BIG", size: 3000 });
  await page.setInputFiles("#player-image-file", { name: "my-holiday-photo.png", mimeType: "image/png", buffer: big });
  await page.waitForFunction(() => window.__stub.stores.local.scxPlayerImage);
  const record = await localImage(page);
  assert.deepEqual(Object.keys(record).sort(), ["data", "height", "mime", "v", "width"]);
  assert.equal(record.mime, "image/jpeg");
  assert.equal(Math.max(record.width, record.height), 2048);
  assert.ok(Buffer.from(record.data, "base64").length <= 2 * 1024 * 1024);
  assert.equal(Buffer.from(record.data, "base64")[0], 0xff);
  const json = JSON.stringify(await page.evaluate(() => window.__stub.stores));
  assert.ok(!json.includes("holiday"), "no file name is stored");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings?.playerBackground === "image");
  assert.equal(await page.textContent("#player-image-state"), "2048 × 2048");
  assert.equal(await page.isVisible("#player-image-remove"), true);
  noErrors(errors);
});

test("popup rejects fake, oversized or failing images and keeps the previous one", async (t) => {
  const { page, errors } = await popup(t);
  const good = art.get("fixtureC");
  await page.setInputFiles("#player-image-file", { name: "a.png", mimeType: "image/png", buffer: good });
  await page.waitForFunction(() => window.__stub.stores.local.scxPlayerImage);
  const first = (await localImage(page)).data;

  await page.setInputFiles("#player-image-file", {
    name: "b.png",
    mimeType: "image/png",
    buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
  });
  await page.waitForFunction(() => document.getElementById("player-image-status").dataset.tone === "error");
  assert.match(await page.textContent("#player-image-status"), /JPEG, PNG or WebP/);

  const huge = Buffer.concat([good.subarray(0, 16), Buffer.alloc(11 * 1024 * 1024)]);
  await page.setInputFiles("#player-image-file", { name: "c.png", mimeType: "image/png", buffer: huge });
  await page.waitForFunction(() => /10 MB/.test(document.getElementById("player-image-status").textContent));

  const corrupt = Buffer.concat([good.subarray(0, 16), Buffer.alloc(2000, 7)]);
  await page.setInputFiles("#player-image-file", { name: "d.png", mimeType: "image/png", buffer: corrupt });
  await page.waitForFunction(() => /could not be read/.test(document.getElementById("player-image-status").textContent));

  await page.evaluate(() => {
    window.__stub.failNextSet = "local";
  });
  const other = art.get("fixtureA");
  await page.setInputFiles("#player-image-file", { name: "e.png", mimeType: "image/png", buffer: other });
  await page.waitForFunction(() => /previous image is kept/.test(document.getElementById("player-image-status").textContent));

  assert.equal((await localImage(page)).data, first);
  noErrors(errors);
});

test("popup removes the image; the synced background preference stays", async (t) => {
  const { page, errors } = await popup(t, { settings: { enabled: true, playerBackground: "image" } });
  await page.setInputFiles("#player-image-file", { name: "a.png", mimeType: "image/png", buffer: art.get("fixtureC") });
  await page.waitForFunction(() => window.__stub.stores.local.scxPlayerImage);
  await page.click("#player-image-remove");
  await page.waitForFunction(() => document.getElementById("player-image-state").textContent === "None");
  assert.equal(await localImage(page), null);
  assert.equal(await page.isVisible("#player-image-remove"), false);
  assert.equal(await page.evaluate(() => window.__stub.stores.sync.scxSettings.playerBackground), "image");
  assert.equal(await page.evaluate(() => window.__stub.permissionRequests || 0), 0);
  noErrors(errors);
});

test("popup What's new and permission dialogs still open over the new section", async (t) => {
  const { page, errors } = await popup(t, { seen: "1.5.3", init: "S.version = '1.6.0';" });
  await page.waitForFunction(() => !document.getElementById("whats-new-prompt").hidden);
  const items = await page.$$eval("#whats-new-list li", (li) => li.map((n) => n.textContent));
  assert.ok(items.some((s) => /standalone player/i.test(s)));
  await page.keyboard.press("Escape");
  assert.equal(await page.isHidden("#whats-new-prompt"), true);
  await page.click("#hero-background-style label:has(input[value=cover])");
  await page.waitForFunction(() => !document.getElementById("cover-permission-prompt").hidden);
  noErrors(errors);
});

// ---------------------------------------------------------------------------
// Popup: theme swatches, segments, custom colors and live preview

const synced = (page) => page.evaluate(() => window.__stub.stores.sync.scxSettings);
const savedPalette = { background: "#101820", surface: "#182430", text: "#f0f0f0", accent: "#33ddaa" };
const savedPresets = (count) =>
  Array.from({ length: count }, (_, i) => ({ id: `c_fixture${i}`, label: `Custom ${i + 1}`, palette: savedPalette }));

test("popup theme swatch saves the theme, names it and recolors the preview", async (t) => {
  const { page, errors } = await popup(t);
  const before = await page.$eval("#live-preview", (el) => getComputedStyle(el).backgroundColor);
  await page.click("label:has(#theme-matrix)");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.theme === "matrix");
  assert.equal(await page.textContent("#theme-name"), "Matrix");
  assert.equal(await page.isChecked("#theme-matrix"), true);
  assert.notEqual(await page.$eval("#live-preview", (el) => getComputedStyle(el).backgroundColor), before);
  // Untouched hero styles follow the theme, and the segments show it.
  assert.equal((await synced(page)).heroBackgroundStyle, "accent");
  assert.equal(await page.isChecked("#hero-background-style input[value=accent]"), true);
  noErrors(errors);
});

test("popup segments and switches persist and update the preview", async (t) => {
  const { page, errors } = await popup(t);
  await page.click("#hero-waveform-style label:has(input[value=text])");
  await page.click("#ui-radius label:has(input[value=xlarge])");
  await page.click('label[for="enlarged-queue"]');
  assert.equal(await page.$eval('[data-region="queue"]', (el) => el.classList.contains("is-hit")), true);
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.enlargedQueue === false);
  const settings = await synced(page);
  assert.equal(settings.heroWaveformStyle, "text");
  assert.equal(settings.radius, "xlarge");
  assert.deepEqual(
    await page.$eval("#live-preview", (el) => [el.dataset.heroElements, el.hasAttribute("data-enlarged-queue"), el.style.getPropertyValue("--mini-radius")]),
    ["text", false, "10px"]
  );
  noErrors(errors);
});

test("popup declining cover matching keeps the previous hero background", async (t) => {
  const { page, errors } = await popup(t, { settings: { enabled: true, heroBackgroundStyle: "text" } });
  await page.click("#hero-background-style label:has(input[value=cover])");
  await page.waitForFunction(() => !document.getElementById("cover-permission-prompt").hidden);
  await page.click("#cover-permission-cancel");
  assert.equal(await page.isChecked("#hero-background-style input[value=text]"), true);
  assert.equal((await synced(page)).heroBackgroundStyle, "text");
  noErrors(errors);
});

test("popup custom colors start from the current theme, save, rename and delete", async (t) => {
  const { page, errors } = await popup(t, { settings: { enabled: true, theme: "matrix" } });
  await page.click("label:has(#theme-custom)");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.theme === "custom");
  assert.equal((await synced(page)).customPalette.accent, "#00ff41");

  await page.fill("#custom-hex-accent", "#3366ff");
  await page.press("#custom-hex-accent", "Enter");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.customPalette.accent === "#3366ff");

  await page.click("#custom-save");
  await page.waitForFunction(() => !document.getElementById("preset-actions").hidden);
  await page.fill("#preset-name", "Night drive");
  await page.press("#preset-name", "Enter");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.customPresets[0]?.label === "Night drive");
  const { theme, customPresets } = await synced(page);
  assert.equal(theme, customPresets[0].id);
  assert.equal(customPresets[0].palette.accent, "#3366ff");

  await page.click("#preset-delete");
  await page.waitForFunction(() => !window.__stub.stores.sync.scxSettings.customPresets?.length);
  // Values equal to the defaults are not stored.
  assert.equal((await synced(page)).theme ?? "default", "default");
  assert.equal(await page.isChecked("#theme-default"), true);
  assert.equal(await page.isHidden("#custom-theme-panel"), true);
  noErrors(errors);
});

test("popup editing a saved preset's colors leaves the preset alone", async (t) => {
  const customPresets = savedPresets(1);
  const { page, errors } = await popup(t, { settings: { enabled: true, theme: customPresets[0].id, customPresets } });
  assert.equal(await page.inputValue("#preset-name"), "Custom 1");
  await page.fill("#custom-hex-accent", "#ff0000");
  await page.press("#custom-hex-accent", "Enter");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.theme === "custom");
  assert.equal(await page.isChecked("#theme-custom"), true);
  assert.equal((await synced(page)).customPresets[0].palette.accent, savedPalette.accent);
  noErrors(errors);
});

test("popup fits 800×600 at its fullest: six presets, custom colors, stored image", async (t) => {
  const { page, errors } = await popup(t, {
    settings: { enabled: true, theme: "custom", customPalette: savedPalette, customPresets: savedPresets(6), heroBackgroundStyle: "cover" },
  });
  await page.setInputFiles("#player-image-file", { name: "a.png", mimeType: "image/png", buffer: art.get("fixtureC") });
  await page.waitForFunction(() => /Saved/.test(document.getElementById("player-image-status").textContent));
  assert.equal(await page.isDisabled("#custom-save"), true);
  const bottoms = await page.evaluate(() =>
    [".type-row", ".control-center__column--layout > :last-child"].map((q) => document.querySelector(q).getBoundingClientRect().bottom)
  );
  assert.ok(bottoms.every((b) => b <= 600), JSON.stringify(bottoms));
  assert.ok((await page.$eval("#live-preview", (el) => el.offsetHeight)) >= 140);
  noErrors(errors);
});

test("popup switched off locks the controls and previews stock SoundCloud", async (t) => {
  const { page, errors } = await popup(t, { settings: { enabled: true, theme: "cyberpunk", heroBackgroundStyle: "accent" } });
  await page.click('label[for="extension-enabled"]');
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.enabled === false);
  assert.equal(await page.textContent("#extension-enabled-label"), "Disabled");
  assert.equal(await page.isDisabled("#theme-matrix"), true);
  assert.equal(await page.$eval("#live-preview", (el) => el.dataset.heroBg), "default");
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains("scx-theme-default")), true);
  assert.equal((await synced(page)).theme, "cyberpunk");
  noErrors(errors);
});
