// Standalone player browser tests (Playwright, fixture only — no live site,
// no account). Run with: npm run test:browser
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium, contentScripts, inPlayer, makeArtwork, openFixture, openPopup, startServer } from "./fixtures/harness.mjs";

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

const setups = new WeakMap(); // the page each test has open

/** A page of its own. The test's earlier one is closed: left open it would go on drawing. */
async function setup(t, opts = {}) {
  await setups.get(t)?.close();
  const context = await browser.newContext({
    viewport: opts.viewport || { width: 1440, height: 900 },
    reducedMotion: opts.reducedMotion || "no-preference",
  });
  setups.set(t, context);
  t.after(() => context.close());
  if (opts.clock) {
    await context.clock.install();
  }
  // Tests that look at what a motion draws ask for motionScale: 1.
  const fixture = await openFixture(context, { origin, art, motionScale: 0.25, ...opts });
  return { context, ...fixture };
}

// The page's own clock, in tests set up with { clock: true }: its timers, frames
// and performance.now(). CSS animations and input go on in real time.
/** Stops it: from here on time passes only through tick(). */
const holdClock = async (page) => page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5000);
/** Lets ms pass, with every timer and frame on the way. (fastForward would run a timer once, late: those that look again and wait on would go untested.) */
const tick = (page, ms) => page.clock.runFor(ms);

async function load(page, index = 0, play = true) {
  await page.evaluate(([i, p]) => window.sim.load(i, p), [index, play]);
  await page.waitForFunction(() => !document.querySelector("[data-scx-player-launcher]").disabled);
}

// A real click on the launcher, with fullscreen refused as a browser may: the
// player fills the tab. (The fullscreen tests click it with fullscreen allowed.)
async function clickLauncher(page) {
  await page.evaluate(() => {
    window.__realFullscreen ??= Element.prototype.requestFullscreen;
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError("refused in tests"));
  });
  try {
    await page.click("[data-scx-player-launcher]");
  } finally {
    await page.evaluate(() => {
      Element.prototype.requestFullscreen = window.__realFullscreen;
    });
  }
}

async function openPlayer(page, index = 0) {
  await load(page, index);
  await clickLauncher(page);
  await page.waitForFunction(() => document.getElementById("scx-player-host")?.shadowRoot?.querySelector(".player"));
}

/** The same with the page's clock held from before the click: the controls never fade and no save goes out unless the test lets time pass. */
async function openPlayerHeld(page, index = 0) {
  await load(page, index);
  await holdClock(page);
  await clickLauncher(page);
  await page.waitForFunction(() => document.getElementById("scx-player-host")?.shadowRoot?.querySelector(".player"));
}

/**
 * Clicks a button that fades with the controls, moving the mouse to it first as
 * a person does: that brings faded controls back. Playwright's click checks what
 * is under the point before it moves the mouse, so alone it would never wake them.
 */
async function clickToggle(page, selector) {
  const button = page.locator(selector);
  const box = await button.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await button.click();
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
  const { page, errors, artSettled } = await setup(t, { artDelays: { fixtureA: 500, fixtureC: 250 } });
  await openPlayer(page, 0);
  await inPlayer(page, (root) => {
    const next = root.querySelector('[aria-label="Next track"]');
    next.click();
    next.click();
  });
  await until(page, (root) => /fixtureC/.test(root.querySelector(".art-img.on")?.src));
  // The covers skipped over arrive too, and are not shown.
  await artSettled();
  await page.waitForTimeout(200);
  assert.equal((await sim(page)).index, 2);
  assert.equal(await text(page, ".title"), "第三曲 · Третий трек");
  const imgs = await inPlayer(page, (root) => [...root.querySelectorAll(".art-img")].map((i) => i.src));
  assert.equal(imgs.length, 1);
  assert.match(imgs[0], /fixtureC/);
  noErrors(errors);
});

test("tracks that share artwork do not refetch it", async (t) => {
  const { page, errors, artHits, artSettled } = await setup(t);
  await openPlayer(page, 0);
  await until(page, (root) => root.querySelector(".art-img.on"));
  await artSettled();
  // The native bar may reload its own t50x50 thumbnail when it re-renders.
  const playerHits = () => artHits.filter((url) => !url.includes("-t50x50.")).length;
  const hits = playerHits();
  assert.ok(hits > 0);
  await page.evaluate(() => window.sim.skip(1));
  await until(page, (root) => root.querySelector(".title").textContent === "Short Track");
  await page.waitForTimeout(300);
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
  const { page, errors } = await setup(t, { clock: true });
  await openPlayerHeld(page, 0); // so they do not fade by themselves
  // At rest there, not only passing through on the way to the other.
  const faded = (to) =>
    until(page, (root, want) => {
      const cover = root.querySelector(".cover");
      return getComputedStyle(cover).opacity === String(want) && !cover.getAnimations().length;
    }, to);
  const box = await inPlayer(page, (root) => {
    const art = root.querySelector(".art-wrap").getBoundingClientRect();
    const meta = root.querySelector(".meta").getBoundingClientRect();
    return { x: art.left + art.width / 2, y: art.top + 20, right: art.right, metaLeft: meta.left };
  });
  assert.ok(box.metaLeft > box.right, "details sit right of the artwork");
  await page.mouse.move(5, 400);
  await faded(0);
  await page.mouse.move(box.x, box.y);
  await faded(1);
  await page.mouse.move(5, 400);
  await faded(0);
  await page.keyboard.press("Tab");
  await inPlayer(page, (root) => root.querySelector('[aria-label="Next track"]').focus());
  await faded(1);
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
  const { page, errors } = await setup(t, { clock: true });
  await openPlayer(page, 0);
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  const cursor = () => inPlayer(page, (root) => getComputedStyle(root.querySelector(".btn.play")).cursor);
  const at = await inPlayer(page, (root) => {
    const r = root.querySelector(".btn.play").getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(at.x, at.y);
  assert.equal(await cursor(), "pointer");
  await tick(page, 3400);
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

test("the rail shows the time under the pointer, and Shift seeks finely", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 1); // 134 s
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await page.waitForTimeout(50);
  const box = await inPlayer(page, (root) => {
    const r = root.querySelector(".rail").getBoundingClientRect();
    return { x: r.left, y: r.top + r.height / 2, w: r.width };
  });
  const tip = () => inPlayer(page, (root) => (root.querySelector(".rail-tip").hidden ? null : root.querySelector(".rail-tip").textContent));
  assert.equal(await tip(), null);
  await page.mouse.move(box.x + box.w * 0.5, box.y);
  assert.equal(await tip(), "1:07");
  assert.equal((await counts(page)).seek, 0, "looking does not seek");
  // Held with Shift, the pointer's travel counts a tenth: half the rail is 6.7 s.
  await page.mouse.down();
  await page.keyboard.down("Shift");
  await page.mouse.move(box.x + box.w, box.y, { steps: 4 });
  assert.equal(await tip(), "1:13");
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(150);
  assert.equal((await counts(page)).seek, 1);
  let elapsed = (await sim(page)).elapsed;
  assert.ok(Math.abs(elapsed - 73.7) <= 1.5, `elapsed ${elapsed}`);
  await page.mouse.move(box.x + box.w * 0.5, box.y - 200);
  assert.equal(await tip(), null);
  // On the keyboard Shift steps one second instead of five.
  await inPlayer(page, (root) => root.querySelector(".rail").focus());
  // Four of them: the bar lands on whole seconds, so one may round to 0 or 2.
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("Shift+ArrowRight");
    await page.waitForTimeout(150);
  }
  const after = (await sim(page)).elapsed;
  assert.ok(Math.abs(after - elapsed - 4) <= 1, `from ${elapsed} to ${after}`);
  noErrors(errors);
});

test("volume writes through the native slider and survives close and reopen", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 1);
  // While the slider is still held (no "change" yet) the sound already follows.
  await inPlayer(page, (root) => {
    const input = root.querySelector('input[aria-label="Volume"]');
    input.value = "70";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForFunction(() => Math.abs(window.sim.volume - 0.7) <= 0.03, null, { timeout: 2000 });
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
  await clickLauncher(page);
  await page.waitForFunction(() => document.getElementById("scx-player-host"));
  const shown = await inPlayer(page, (root) => Number(root.querySelector('input[aria-label="Volume"]').value));
  assert.ok(Math.abs(shown - 40) <= 3, `shown ${shown}`);
  noErrors(errors);
});

test("the wheel changes volume by how far it turned, not by how many events it sent", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 1);
  const shown = () => inPlayer(page, (root) => Number(root.querySelector('input[aria-label="Volume"]').value));
  const turn = (deltaY, times) =>
    inPlayer(
      page,
      (root, _host, [dy, n]) => {
        const input = root.querySelector('input[aria-label="Volume"]');
        for (let i = 0; i < n; i += 1) {
          input.dispatchEvent(new WheelEvent("wheel", { deltaY: dy, bubbles: true, composed: true, cancelable: true }));
        }
      },
      [deltaY, times]
    );
  await inPlayer(page, (root) => {
    const input = root.querySelector('input[aria-label="Volume"]');
    input.value = "50";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction(() => Math.abs(window.sim.volume - 0.5) <= 0.03);
  // A trackpad gesture: many small events. Sixty of 2px are 120px, so 6%.
  await turn(-2, 60);
  assert.equal(await shown(), 56);
  await page.waitForFunction(() => Math.abs(window.sim.volume - 0.56) <= 0.03, null, { timeout: 2000 });
  // One notch of a mouse wheel is 5%.
  await page.waitForTimeout(400);
  await turn(100, 1);
  assert.equal(await shown(), 51);
  await page.waitForFunction(() => Math.abs(window.sim.volume - 0.51) <= 0.03, null, { timeout: 2000 });
  noErrors(errors);
});

test("the bar volume slider writes through the native slider and leaves with the player", async (t) => {
  const { page, errors } = await setup(t);
  await load(page, 0);
  const slider = page.locator("[data-scx-bar-volume]");
  assert.equal(await slider.count(), 1);
  assert.equal(await slider.getAttribute("aria-valuenow"), "100");
  const rail = await page.evaluate(() => {
    const el = document.querySelector("[data-scx-bar-volume]");
    if (!el.firstElementChild.getBoundingClientRect().width) {
      // The fixture runs without styles.css.
      el.style.cssText = "display:block;width:72px;height:40px";
      el.firstElementChild.style.cssText = "display:block;width:100%;height:4px;margin-top:18px";
    }
    const rect = el.firstElementChild.getBoundingClientRect();
    return { x: rect.left, y: rect.top + rect.height / 2, width: rect.width };
  });
  await page.mouse.click(rail.x + rail.width * 0.4, rail.y);
  await page.waitForTimeout(300);
  const clicked = (await sim(page)).volume;
  assert.ok(Math.abs(clicked - 0.4) <= 0.04, `volume ${clicked}`);
  assert.ok(Math.abs(Number(await slider.getAttribute("aria-valuenow")) - 40) <= 4);

  const before = await counts(page);
  await slider.focus();
  await page.keyboard.press("End");
  await page.waitForTimeout(300);
  assert.ok((await sim(page)).volume >= 0.97);
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(300);
  const stepped = (await sim(page)).volume;
  assert.ok(Math.abs(stepped - 0.95) <= 0.03, `volume ${stepped}`);
  const after = await counts(page);
  assert.equal(after.seek, before.seek);
  assert.equal(after.hotkey, before.hotkey);

  await page.evaluate(() => {
    const current = window.__stub.stores.sync.scxSettings || {};
    window.__stub.externalSet("sync", { scxSettings: { ...current, playerEnabled: false } });
  });
  await page.waitForFunction(() => !document.querySelector("[data-scx-bar-volume]"));
  noErrors(errors);
});

test("turning the enhanced bar off restores the default bar and keeps the launcher", async (t) => {
  const { page, errors } = await setup(t);
  await load(page, 0);
  const setBar = (on) =>
    page.evaluate((enhancedPlayerBar) => {
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, enhancedPlayerBar } });
    }, on);
  const look = () =>
    page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const popup = document.querySelector(".volume__sliderWrapper");
      return {
        enhanced: document.documentElement.classList.contains("scx-enhanced-bar"),
        height: root.getPropertyValue("--scx-bar-height").trim(),
        play: getComputedStyle(document.querySelector(".playControls__play")).width,
        popupHidden: getComputedStyle(popup).pointerEvents === "none",
        launchers: document.querySelectorAll("[data-scx-player-launcher]").length,
      };
    });
  const on = await look();
  assert.equal(on.enhanced, true);
  assert.equal(on.height, "56px");
  assert.equal(on.play, "40px");

  await setBar(false);
  await page.waitForFunction(() => !document.querySelector("[data-scx-bar-volume]"));
  // Bar mutations must not bring the slider back.
  await load(page, 1);
  assert.equal(await page.locator("[data-scx-bar-volume]").count(), 0);
  const off = await look();
  assert.equal(off.enhanced, false);
  assert.equal(off.height, "");
  assert.notEqual(off.play, "40px");
  assert.equal(off.popupHidden, false);
  assert.equal(off.launchers, 1);

  await setBar(true);
  await page.waitForFunction(() => document.querySelectorAll("[data-scx-bar-volume]").length === 1);
  assert.deepEqual(await look(), on);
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
  await until(page, (root) => root.querySelector(".editor").hidden);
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

test("a click outside the Visuals panel closes it, and clicks inside keep it open", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const open = () => inPlayer(page, (root) => !root.querySelector(".editor").hidden);
  const centre = (selector) =>
    inPlayer(
      page,
      (root, _h, sel) => {
        const box = root.querySelector(sel).getBoundingClientRect();
        return [box.left + box.width / 2, box.top + box.height / 2];
      },
      selector
    );
  await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  assert.equal(await open(), true);
  await page.mouse.click(...(await centre(".editor")));
  assert.equal(await open(), true, "a click inside keeps it open");
  const height = await page.evaluate(() => window.innerHeight);
  await page.mouse.click(24, height / 2);
  await until(page, (root) => root.querySelector(".editor").hidden); // a click outside closes it
  // Its own button still toggles it, without closing and reopening.
  await page.mouse.click(...(await centre('[aria-controls="scx-visuals"]')));
  assert.equal(await open(), true);
  await page.mouse.click(...(await centre('[aria-controls="scx-visuals"]')));
  await until(page, (root) => root.querySelector(".editor").hidden);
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

test("the Visuals menu names the background, rests with Still and offers Reset only after a change", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  const menu = () =>
    inPlayer(page, (root) => {
      const node = root.querySelector(".editor");
      return {
        name: node.querySelector(".current").textContent,
        reset: !node.querySelector(".reset").disabled,
        speed: !node.querySelector("#scx-playerSpeed").disabled,
        intensity: !node.querySelector("#scx-playerIntensity").disabled,
        height: node.offsetHeight,
        scrolls: node.scrollHeight > node.clientHeight,
        focus: root.activeElement?.value,
      };
    });
  const start = await menu();
  assert.deepEqual({ ...start, height: 0 }, { name: "Glow", reset: false, speed: true, intensity: true, height: 0, scrolls: false, focus: "glow" });

  await inPlayer(page, (root) => root.querySelector('input[name="scx-bg"][value="blur"]').click());
  await inPlayer(page, (root) => root.querySelector('input[name="scx-motion"][value="still"]').click());
  const still = await menu();
  assert.deepEqual([still.name, still.reset, still.speed, still.intensity], ["Blurred artwork", true, false, false]);
  assert.equal(still.height, start.height, "the menu keeps its height");

  await inPlayer(page, (root) => root.querySelector(".reset").click());
  assert.deepEqual(await menu(), start);

  // A slider alone also makes Reset available, while it is still moving.
  await inPlayer(page, (root) => {
    const dim = root.querySelector("#scx-playerDim");
    dim.value = "60";
    dim.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal((await menu()).reset, true);
  noErrors(errors);
});

test("Colors switches the background and motion between the cover and the theme, and follows the theme", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, theme: "midnight", playerBackground: "glow", playerMotion: "contours" } });
  await openPlayer(page, 0);
  await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  // Read once the colours have finished easing.
  const look = async () => ({
    ...(await until(page, tinted), await inPlayer(page, (root, host) => {
      const light = root.querySelector(".light.on").style;
      return {
        glow: light.getPropertyValue("--c"),
        ground: light.getPropertyValue("--ground"),
        ink: getComputedStyle(root.querySelector(".title")).color,
        themed: host.dataset.ink === "theme",
      };
    })),
    line: (await debug(page)).session.visuals.motionColor,
  });
  const pick = (id) => inPlayer(page, (root, _h, value) => root.querySelector(`input[name="scx-colors"][value="${value}"]`).click(), id);
  assert.deepEqual(await inPlayer(page, (root) => [...root.querySelectorAll('input[name="scx-bg"]')].map((i) => i.value)), ["clear", "glow", "horizon", "blur", "image"]);
  // Wait for the cover to be sampled, so the comparison below is with its colour.
  await until(page, (root) => root.querySelector(".editor").style.getPropertyValue("--c"));
  const cover = await look();
  assert.equal(cover.themed, false);

  await pick("theme");
  const midnight = await look();
  assert.deepEqual([midnight.glow, midnight.ground, midnight.ink, midnight.themed], ["255 90 31", "11 13 18", "rgb(245, 247, 251)", true]);
  assert.notEqual(midnight.line, cover.line);
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerColors === "theme");

  // Another theme, chosen while the player is open.
  const setTheme = (settings) =>
    page.evaluate((next) => {
      window.__stub.externalSet("sync", { scxSettings: { ...window.__stub.stores.sync.scxSettings, ...next } });
    }, settings);
  await setTheme({ theme: "frost" });
  await until(page, (root) => root.querySelector(".light.on").style.getPropertyValue("--c") === "58 140 255");
  assert.notEqual((await look()).line, midnight.line);

  // Spectrum too: its bars are the accent's blue, then the cover's purple. It repaints on its next frame.
  const bars = (wanted) =>
    until(
      page,
      (root, want) => {
        const canvas = root.querySelector("canvas.winamp");
        if (!canvas) {
          return false;
        }
        const { data } = canvas.getContext("2d").getImageData(0, Math.round(canvas.height * 0.9), canvas.width, Math.round(canvas.height * 0.1));
        const [r, g, b] = [0, 1, 2].map((k) => data.reduce((sum, v, i) => (i % 4 === k ? sum + v : sum), 0));
        return want === "blue" ? b > g && g > r : r > g && b > g;
      },
      wanted
    );
  const setMotion = (id) => inPlayer(page, (root, _h, value) => root.querySelector(`input[name="scx-motion"][value="${value}"]`).click(), id);
  await setMotion("spectrum");
  await bars("blue");
  await pick("cover");
  await bars("purple");
  await setMotion("contours");

  await pick("cover");
  assert.deepEqual(await look(), cover);
  noErrors(errors);
});

test("changes from another tab apply without being written back", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await page.waitForTimeout(100);
  const start = (await syncWrites(page)).length;
  await page.evaluate(() => {
    const current = window.__stub.stores.sync.scxSettings || {};
    window.__stub.externalSet("sync", { scxSettings: { ...current, playerBackground: "horizon", playerColors: "theme", playerMotion: "still" } });
  });
  await page.waitForTimeout(300);
  const ds = await inPlayer(page, (root) => ({ ...root.querySelector(".player").dataset }));
  assert.equal(ds.bg, "horizon");
  assert.equal(ds.themed, "");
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
      // The mini player's button watches the bar too, and has its own switch.
      window.__stub.externalSet("sync", { scxSettings: { ...current, miniPlayer: k === "enabled", [k]: false } });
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
    await clickLauncher(page);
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

test("a real click on the launcher opens the player in fullscreen; a denial is silent", async (t) => {
  const { page, errors } = await setup(t);
  await load(page, 0);
  await page.evaluate(() => {
    window.__fsRequests = [];
    Element.prototype.requestFullscreen = function (options) {
      window.__fsRequests.push([this.id, options?.navigationUI, navigator.userActivation.isActive]);
      return Promise.reject(new TypeError("denied"));
    };
  });
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.getElementById("scx-player-host")?.shadowRoot?.querySelector(".player"));
  assert.deepEqual(await page.evaluate(() => window.__fsRequests), [["scx-player-host", "hide", true]]);
  // Refused: the entrance is not held back.
  await page.waitForFunction(() => !document.getElementById("scx-player-host").hasAttribute("data-fs-wait"));
  await page.waitForTimeout(150);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".notice").textContent), "", "no notice when it is refused");
  noErrors(errors);
});

test("leaving fullscreen closes the player, and so does its close button; there is no fullscreen button", async (t) => {
  const { page, errors } = await setup(t);
  const isOpen = () => page.evaluate(() => Boolean(document.getElementById("scx-player-host")));
  await load(page, 0);
  // A real click: real fullscreen. Until it is reached the entrance waits on
  // black at its first frame, then plays.
  await page.evaluate(() => {
    const real = Element.prototype.requestFullscreen;
    Element.prototype.requestFullscreen = function (...args) {
      window.__held = [this.hasAttribute("data-fs-wait"), getComputedStyle(this).backgroundColor];
      Element.prototype.requestFullscreen = real;
      return real.apply(this, args);
    };
  });
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.fullscreenElement?.id === "scx-player-host");
  assert.deepEqual(await page.evaluate(() => window.__held), [true, "rgb(0, 0, 0)"]);
  await page.waitForFunction(() => !document.getElementById("scx-player-host").hasAttribute("data-fs-wait"));
  await until(page, (root) => Number(getComputedStyle(root.querySelector(".player")).opacity) === 1);
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll('[aria-label*="fullscreen" i]').length), 0);
  // Fullscreen ends (Esc in a real browser): the player never stays in the tab.
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  assert.equal(await page.evaluate(() => document.fullscreenElement), null);
  // Escape closes it in one press, fullscreen with it.
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.fullscreenElement?.id === "scx-player-host");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host") && !document.fullscreenElement);
  // And the close button.
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.fullscreenElement?.id === "scx-player-host");
  await inPlayer(page, (root) => root.querySelector('[aria-label="Close standalone player"]').click());
  await page.waitForFunction(() => !document.getElementById("scx-player-host") && !document.fullscreenElement);
  assert.equal(await isOpen(), false);
  noErrors(errors);
});

test("out of fullscreen, a double click on empty background enters it, but not on the cover or text", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await page.evaluate(() => {
    window.__fsCalls = 0;
    Element.prototype.requestFullscreen = function () {
      window.__fsCalls += 1;
      return Promise.reject(new TypeError("denied"));
    };
  });
  const centre = (selector) =>
    inPlayer(page, (root, _h, sel) => {
      const r = root.querySelector(sel).getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    }, selector);
  for (const selector of [".art", "#scx-player-title"]) {
    const [x, y] = await centre(selector);
    await page.mouse.dblclick(x, y);
  }
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__fsCalls), 0);
  const size = page.viewportSize();
  await page.mouse.dblclick(24, size.height - 24);
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => window.__fsCalls), 1, "empty background enters fullscreen");
  const notice = await inPlayer(page, (root) => root.querySelector(".notice").textContent);
  assert.ok(notice.length > 0, "a notice explains the denial");
  assert.ok(await page.evaluate(() => Boolean(document.getElementById("scx-player-host"))), "and the player stays open");
  noErrors(errors);
});

test("idle opening works with the bar button off; turning both off ends it", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  const isOpen = () => page.evaluate(() => Boolean(document.getElementById("scx-player-host")));
  const set = async (values) => {
    await page.evaluate((values) => {
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, ...values } });
    }, values);
    await tick(page, 100);
  };
  await load(page, 0, false);
  await holdClock(page);
  await page.evaluate(() => (window.__scxPlayer.autoOpenMinuteMs = 400));
  await set({ playerEnabled: false, playerAutoOpen: true, playerAutoOpenDelay: 2 });
  await page.waitForFunction(() => window.__scxPlayer.controller.debug().autoOpen);
  // No button in the bar, and no bar volume either: those belong to the button.
  assert.equal(await page.locator("[data-scx-player-launcher]").count(), 0);
  assert.equal(await page.locator("[data-scx-bar-volume]").count(), 0);
  await page.evaluate(() => window.sim.toggle());
  await tick(page, IDLE_MS + 300);
  await page.waitForFunction(() => document.getElementById("scx-player-host")?.shadowRoot?.querySelector(".player"));
  // It closes as usual, and the bar still has no button.
  await page.keyboard.press("Escape");
  await tick(page, 500);
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  assert.equal(await page.locator("[data-scx-player-launcher]").count(), 0);
  // The button comes back on its own switch.
  await set({ playerEnabled: true });
  await page.waitForSelector("[data-scx-player-launcher]");
  await set({ playerEnabled: false });
  await page.waitForFunction(() => !document.querySelector("[data-scx-player-launcher]"));
  // Both off, and the mini player's buttons: nothing watches, nothing is left on the page.
  await set({ playerAutoOpen: false, miniPlayer: false });
  await page.waitForFunction(() => !window.__scxPlayer.controller.debug().autoOpen);
  assert.equal((await debug(page)).adapterObservers, 0);
  await tick(page, 2 * IDLE_MS);
  assert.equal(await isOpen(), false);
  noErrors(errors);
});

/** The idle time in these tests: two "minutes" of 400 ms. It is looked at every 40 ms. */
const IDLE_MS = 800;

/** Lets the player open on its own. The clock is held from here on. */
async function openWhenIdle(page, graceMs) {
  await load(page, 0, false);
  await holdClock(page);
  await page.evaluate(
    (grace) => {
      window.__scxPlayer.autoOpenMinuteMs = 400;
      window.__scxPlayer.autoOpenGraceMs = grace;
      // What SoundCloud's page would see of the person's keys and clicks.
      window.__leaked = [];
      for (const type of ["keydown", "keyup", "click"]) {
        window.addEventListener(type, (event) => event.isTrusted && window.__leaked.push(event.key || type));
      }
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, playerAutoOpen: true, playerAutoOpenDelay: 2 } });
      window.sim.toggle();
    },
    graceMs
  );
  await opensAfterIdle(page);
}
const isPlayerOpen = (page) => page.evaluate(() => window.__scxPlayer.controller.isOpen());
/** Left alone from now on, it opens after the idle time and not before; its window then goes fullscreen. */
async function opensAfterIdle(page, name) {
  await tick(page, IDLE_MS - 100);
  assert.equal(await isPlayerOpen(page), false, name);
  await tick(page, 400);
  assert.equal(await isPlayerOpen(page), true, name);
  await page.waitForFunction(() => window.__scxPlayer.controller.debug().windowRestore);
}
const playerClosed = (page) => page.waitForFunction(() => !window.__scxPlayer.controller.isOpen(), null, { timeout: 2000 });
const playing = (page) => page.evaluate(() => window.sim.playing);
/** Types with the time between two keys passing on the held clock. */
async function typeKeys(page, keys, gapMs) {
  for (const key of keys) {
    await page.keyboard.type(key);
    await tick(page, gapMs);
  }
}

test("input right after the player opened on its own closes it, and it waits the whole delay again", async (t) => {
  const inputs = {
    mouse: async (page) => {
      await page.mouse.move(200, 200);
      assert.equal(await isPlayerOpen(page), true, "a cursor at rest");
      await page.mouse.move(204, 202);
      assert.equal(await isPlayerOpen(page), true, "a nudge");
      await page.mouse.move(260, 240);
    },
    click: async (page) => page.mouse.down(),
    wheel: async (page) => page.mouse.wheel(0, 40),
    space: async (page) => page.keyboard.press("Space"),
    typing: async (page) => typeKeys(page, "hello all", 40),
    escape: async (page) => page.keyboard.press("Escape"),
  };
  const { page, errors } = await setup(t, { clock: true });
  await openWhenIdle(page, 5000);
  for (const [name, act] of Object.entries(inputs)) {
    await act(page);
    await playerClosed(page);
    if (name === "click") {
      await page.mouse.up();
    }
    // Nothing of it reaches SoundCloud's page: no pause, no shortcut, no click.
    assert.equal(await playing(page), true, name);
    assert.deepEqual(await page.evaluate(() => window.__leaked), [], name);
    // The window is put back.
    assert.equal(await page.evaluate(() => window.__stub.messages.filter((m) => m.type === "scx-player-window").at(-1).fullscreen), false, name);
    // Blocked for the chosen delay, then it opens again: for the next input.
    await opensAfterIdle(page, name);
  }
  noErrors(errors);
});

test("after the first seconds the first key only wakes an auto-opened player", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await openWhenIdle(page, 0);
  // Typing meant for another program: spaces in it do not pause.
  for (const keys of ["a b", " c"]) {
    await typeKeys(page, keys, 60); // one space at a time: two would pause and play again
    assert.equal(await isPlayerOpen(page), true);
    assert.equal(await playing(page), true);
  }
  // A press of its own works as ever.
  await tick(page, 800);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => !window.sim.playing);
  await page.keyboard.press("Escape");
  await playerClosed(page);
  noErrors(errors);
});

test("Escape as the first key closes an auto-opened player; the mouse wakes it", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await openWhenIdle(page, 0);
  await page.keyboard.press("Escape");
  await playerClosed(page);

  await opensAfterIdle(page);
  await page.mouse.move(200, 200);
  await page.mouse.move(400, 300);
  assert.equal(await isPlayerOpen(page), true);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => !window.sim.playing);
  noErrors(errors);
});

test("a player opened from its button takes the first key and mouse as ever", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const before = await playing(page);
  await page.mouse.move(200, 200);
  await page.mouse.move(400, 300);
  await page.keyboard.press("Space");
  await page.waitForFunction((was) => window.sim.playing !== was, before);
  assert.equal(await isPlayerOpen(page), true);
  noErrors(errors);
});

test("the player opens on its own after the idle time, only while music plays", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  // The first seconds, when input closes it, have a test of their own.
  await page.evaluate(() => (window.__scxPlayer.autoOpenGraceMs = 0));
  const setAutoOpen = (on) =>
    page.evaluate((value) => {
      window.__scxPlayer.autoOpenMinuteMs = 400;
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, playerAutoOpen: value, playerAutoOpenDelay: 2 } });
    }, on);
  const isOpen = () => page.evaluate(() => Boolean(document.getElementById("scx-player-host")));
  await load(page, 0, false);
  await holdClock(page);
  await setAutoOpen(true);
  // Paused: no idle time counts.
  await tick(page, 2 * IDLE_MS);
  assert.equal((await debug(page)).autoOpen, true);
  assert.equal(await isOpen(), false);
  // Playing, but the mouse keeps moving.
  await page.evaluate(() => window.sim.toggle());
  for (let i = 0; i < 14; i += 1) {
    await page.mouse.move(100 + i * 10, 300);
    await tick(page, 100);
  }
  assert.equal(await isOpen(), false);
  // Quiet for the whole delay: it opens, and asks for its window to go fullscreen.
  await tick(page, IDLE_MS);
  await page.waitForFunction(() => document.getElementById("scx-player-host")?.shadowRoot?.querySelector(".player"));
  await page.waitForFunction(() => window.__scxPlayer.controller.debug().windowRestore?.state === "normal");
  // Its window is already fullscreen: no hint, and a press is just a press.
  await page.evaluate(() => {
    window.__fsCalls = 0;
    Element.prototype.requestFullscreen = function () {
      window.__fsCalls += 1;
      return Promise.reject(new TypeError("headless"));
    };
  });
  await page.mouse.move(40, 860);
  await page.mouse.move(60, 850);
  await page.mouse.click(60, 850);
  await page.keyboard.press("Shift");
  await tick(page, 100);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".notice")?.textContent || ""), "");
  assert.equal(await page.evaluate(() => window.__fsCalls), 0);
  // Closed again: the wait starts over rather than reopening at once.
  await page.keyboard.press("Escape");
  await tick(page, IDLE_MS - 100);
  assert.equal(await isOpen(), false);
  const windowMessages = await page.evaluate(() =>
    window.__stub.messages.filter((m) => m.type === "scx-player-window").map((m) => [m.fullscreen, m.restore || null])
  );
  assert.deepEqual(
    windowMessages,
    [
      [true, null],
      [false, { state: "normal", left: 40, top: 30, width: 1200, height: 800 }],
    ],
    "the window goes back to its state, place and size"
  );
  // Left alone again, it opens a second time: even though Chrome keeps sending
  // pointermove for the resting cursor as the page under it changes, and the page scrolls itself.
  await page.evaluate(() => {
    window.__fakeMoves = setInterval(() => {
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, screenX: 500, screenY: 400, clientX: 500, clientY: 300 }));
      document.dispatchEvent(new Event("scroll"));
    }, 50);
  });
  await tick(page, IDLE_MS + 400);
  await page.waitForFunction(() => document.getElementById("scx-player-host")?.shadowRoot?.querySelector(".player"));
  await page.evaluate(() => clearInterval(window.__fakeMoves));
  await page.keyboard.press("Escape");
  // Switched off: it stops watching and never opens.
  await setAutoOpen(false);
  await tick(page, 2 * IDLE_MS);
  assert.equal((await debug(page)).autoOpen, false);
  assert.equal(await isOpen(), false);
  noErrors(errors);
});

/** Idle opening, with the page's own answers about sight and focus in the test's hands. The clock is held from here on. */
async function watchIdle(page, { visibility = "visible", focus = true, windowFocused = true }) {
  await load(page, 0, false);
  await holdClock(page);
  await page.evaluate(
    ([visibility, focus, windowFocused]) => {
      window.__scxPlayer.autoOpenMinuteMs = 400;
      window.__visibility = visibility;
      window.__focus = focus;
      window.__stub.windowFocused = windowFocused;
      document.hasFocus = () => window.__focus;
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.__visibility });
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, playerAutoOpen: true, playerAutoOpenDelay: 2 } });
      window.sim.toggle();
    },
    [visibility, focus, windowFocused]
  );
}
const focusAsks = (page) => page.evaluate(() => window.__stub.messages.filter((m) => m.type === "scx-window-focus").length);

test("the player never opens on its own from a tab that is out of sight", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  // Behind another tab, minimized, covered, or on a desktop not in view.
  await watchIdle(page, { visibility: "hidden" });
  await tick(page, 2600);
  assert.equal(await isPlayerOpen(page), false);
  // It comes into sight: the time out of sight does not count.
  await page.evaluate(() => {
    window.__visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await opensAfterIdle(page);
  assert.equal(await focusAsks(page), 1, "asked once, just before opening");
  noErrors(errors);
});

test("a window in sight without the focus keeps the player closed, on any screen", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await watchIdle(page, { focus: false, windowFocused: false });
  await tick(page, 2600);
  assert.equal(await isPlayerOpen(page), false);
  const asked = await focusAsks(page);
  assert.ok(asked >= 2 && asked <= 14, `asked ${asked} times`);
  // Back in the window without touching the page: the whole delay starts now.
  await page.evaluate(() => {
    window.__stub.windowFocused = true;
    window.__focus = true;
    window.dispatchEvent(new Event("focus"));
  });
  await opensAfterIdle(page);
  noErrors(errors);
});

test("a page that thinks it has the focus is not believed over its window", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await watchIdle(page, { focus: true, windowFocused: false });
  await tick(page, 2600);
  assert.equal(await isPlayerOpen(page), false);
  noErrors(errors);
});

test("the focus in the browser's own bars, not the page, still counts as the SoundCloud window", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await watchIdle(page, { focus: false, windowFocused: true });
  await opensAfterIdle(page);
  noErrors(errors);
});

test("a copy left behind by an extension reload never opens on its own", async (t) => {
  const { page } = await setup(t, { clock: true });
  const isOpen = () => page.evaluate(() => Boolean(document.getElementById("scx-player-host")));
  await load(page, 0, false);
  await holdClock(page);
  await page.evaluate(() => {
    window.__scxPlayer.autoOpenMinuteMs = 400;
    const current = window.__stub.stores.sync.scxSettings || {};
    window.__stub.externalSet("sync", { scxSettings: { ...current, playerAutoOpen: true, playerAutoOpenDelay: 2 } });
    window.sim.toggle();
  });
  await tick(page, 100);
  assert.equal((await debug(page)).autoOpen, true);
  // The extension reloads: Chrome clears runtime.id in the copy it leaves behind.
  await page.evaluate(() => (chrome.runtime.id = undefined));
  await tick(page, 2000);
  assert.equal(await isOpen(), false);
});

test("double injection leaves one launcher and one working player", async (t) => {
  const { page, errors } = await setup(t);
  await load(page, 0);
  const files = await page.evaluate(async () => {
    const list = [
      "content/player/adapter.js",
      "content/player/styles.js",
      "content/player/queue.js",
      "content/player/queue-view.js",
      "content/player/sleep.js",
      "content/player/sleep-view.js",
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
  assert.equal(files, 10);
  await page.waitForTimeout(300);
  assert.equal(await page.locator("[data-scx-player-launcher]").count(), 1);
  await clickLauncher(page);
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
  const setups = ["clear", "glow", "horizon", "blur", "image"].flatMap((bg) => ["cover", "theme"].map((colors) => [bg, colors]));
  for (const [bg, colors] of setups) {
    for (const motion of ["still", "drift", "contours", "spectrum", "scope", "warp"]) {
      await page.evaluate(
        ([b, c, m]) => {
          const current = window.__stub.stores.sync.scxSettings || {};
          window.__stub.externalSet("sync", { scxSettings: { ...current, playerBackground: b, playerColors: c, playerMotion: m } });
        },
        [bg, colors, motion]
      );
      // Drift runs the loop only while it speeds up, so there it may be either.
      await page.waitForFunction(
        ([b, m, w]) => {
          const d = window.__scxPlayer.controller.debug().session.visuals;
          return d.background === b && Boolean(d.winamp) === w && d.driftRunning > 0 === (m === "drift") && (m === "drift" || d.frameLoop === w);
        },
        [bg === "image" ? "glow" : bg, motion, !["still", "drift"].includes(motion)]
      ).catch(() => {}); // what differs is said below
      // Its own canvas, not the last motion's, and long enough on it to draw while time passes.
      await until(page, (root, m) => (root.querySelector(".motion-stage:last-child canvas.winamp")?.classList[1] ?? "") === m, ["still", "drift"].includes(motion) ? "" : motion);
      await page.evaluate(async () => {
        for (let i = 0; i < 8; i += 1) await new Promise(requestAnimationFrame);
      });
      const d = (await debug(page)).session.visuals;
      // No local image is stored: "image" falls back to glow visually.
      assert.equal(d.background, bg === "image" ? "glow" : bg, `${bg}/${motion}`);
      const winamp = ["contours", "spectrum", "scope", "warp"].includes(motion);
      if (motion !== "drift") {
        // Drift runs the loop only while it speeds up.
        assert.equal(d.frameLoop, winamp, `${bg}/${motion} raf`);
      }
      assert.equal(Boolean(d.winamp), winamp, `${bg}/${motion} winamp`);
      assert.equal(d.driftRunning > 0, motion === "drift", `${bg}/${motion} drift`);
    }
  }
  const stored = await page.evaluate(() => window.__stub.stores.sync.scxSettings.playerBackground);
  assert.equal(stored, "image", "fallback never rewrites the preference");
  noErrors(errors);
});

/**
 * Pausing lets the motion come to rest first; then nothing runs. It slows down
 * by the frame, at most 0.1 s of its 0.9 s each, so on a busy computer it takes
 * longer: late is 3 seconds and 60 frames.
 */
const motionAtRest = (page) =>
  page.evaluate(async () => {
    const start = performance.now();
    for (let frames = 0; ; frames += 1) {
      const { visuals } = window.__scxPlayer.controller.debug().session;
      if (!visuals.frameLoop && !visuals.driftRunning) return;
      if (frames > 60 && performance.now() - start > 3000) throw new Error(`still moving after ${frames} frames: ${JSON.stringify(visuals)}`);
      await new Promise(requestAnimationFrame);
    }
  });

test("contours start empty, fill with ridges at the top and bottom while playing, and clear when paused", async (t) => {
  const { page, errors } = await setup(t, { motionScale: 1 });
  await openPlayer(page, 0);
  await page.evaluate(() => {
    const current = window.__stub.stores.sync.scxSettings || {};
    window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: "contours" } });
  });
  await until(page, (root) => root.querySelector(".motion-layer canvas.winamp.contours"));
  /** Lit pixels in the top and bottom quarters, and a fingerprint of the picture. */
  const read = () =>
    inPlayer(page, (root) => {
      const canvas = root.querySelector("canvas.winamp.contours");
      const copy = document.createElement("canvas");
      copy.width = 160;
      copy.height = 100;
      const ctx = copy.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(canvas, 0, 0, 160, 100);
      const { data } = ctx.getImageData(0, 0, 160, 100);
      const lit = (from, to) => {
        let n = 0;
        for (let i = from * 160 * 4 + 3; i < to * 160 * 4; i += 4) n += data[i] > 20 ? 1 : 0;
        return n;
      };
      let print = 0;
      for (let i = 0; i < data.length; i += 4) print = (print * 31 + data[i + 3]) % 1e9;
      return { top: lit(0, 25), bottom: lit(75, 100), print, box: [canvas.getBoundingClientRect().width, canvas.getBoundingClientRect().height] };
    });
  const lines = async () => {
    const { top, bottom } = await read();
    return top + bottom;
  };
  // Playing: it fills from nothing.
  const start = await read();
  assert.ok(start.top + start.bottom < 400, `no ready-made trail: ${JSON.stringify(start)}`);
  let first;
  for (let i = 0; i < 40; i += 1) {
    first = await read();
    if (first.top > 100 && first.bottom > 100) break;
    await page.waitForTimeout(100);
  }
  assert.ok(first.top > 100 && first.bottom > 100, JSON.stringify(first));
  assert.deepEqual(first.box, await page.evaluate(() => [window.innerWidth, window.innerHeight]));
  await page.waitForTimeout(300);
  assert.notEqual((await read()).print, first.print, "the trail moves");
  // Paused: the lines fade away and none are left.
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await motionAtRest(page);
  assert.equal(await lines(), 0, "nothing is shown while paused");
  // Opened on a paused track: empty too.
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await clickLauncher(page);
  await until(page, (root) => root.querySelector(".motion-layer canvas.winamp.contours"));
  await page.waitForTimeout(300);
  assert.equal(await lines(), 0, "nothing is shown before the track plays");
  noErrors(errors);
});

test("Winamp-style visuals paint, freeze on pause and release their canvas", async (t) => {
  const { page, errors } = await setup(t, { motionScale: 1 });
  await openPlayer(page, 0);
  const setMotion = (motion) =>
    page.evaluate((m) => {
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: m } });
    }, motion);
  for (const motion of ["contours", "spectrum", "scope", "warp"]) {
    await setMotion(motion);
    await page.waitForTimeout(300);
    assert.equal((await debug(page)).session.visuals.frameLoop, true, `${motion} runs`);
    await inPlayer(page, (root) => root.querySelector(".btn.play").click());
    await motionAtRest(page);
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
    // Contours clear away on pause; the others keep their last picture.
    assert.ok(motion === "contours" ? lit === 0 : lit > 100, `${motion} painted ${lit} pixels`);
    await inPlayer(page, (root) => root.querySelector(".btn.play").click());
    await page.waitForTimeout(100);
  }
  await setMotion("still");
  await until(page, (root) => !root.querySelector("canvas.winamp"));
  assert.equal((await debug(page)).session.visuals.winamp, null);
  noErrors(errors);
});

test("one motion fades into the next and leaves nothing behind, also when switched quickly", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const setMotion = (motion, more = {}) =>
    page.evaluate(
      ([m, extra]) => {
        const current = window.__stub.stores.sync.scxSettings || {};
        window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: m, ...extra } });
      },
      [motion, more]
    );
  const stages = () =>
    inPlayer(page, (root) =>
      [...root.querySelectorAll(".motion-stage")].map((stage) => [
        stage.querySelectorAll("canvas").length,
        stage.querySelectorAll("svg").length,
        stage.querySelectorAll(".pool").length,
      ])
    );
  const settled = () => until(page, (root) => root.querySelectorAll(".motion-stage").length === 1);

  await setMotion("warp");
  await settled();
  assert.deepEqual(await stages(), [[1, 0, 0]]);
  for (const motion of ["spectrum", "drift", "scope", "drift", "contours", "warp", "contours", "drift"]) {
    await setMotion(motion);
  }
  await settled();
  assert.deepEqual(await stages(), [[0, 0, 6]]);
  // At full pace Drift needs no frame loop: it follows nothing.
  await page.waitForFunction(() => !window.__scxPlayer.controller.debug().session.visuals.frameLoop, null, { timeout: 3000 });
  const visuals = (await debug(page)).session.visuals;
  assert.equal(visuals.driftRunning, visuals.driftAnimations);
  assert.equal(visuals.driftAnimations, 24, "six pools, four properties each");
  assert.equal(visuals.winamp, null);

  // Intensity changes how far the light travels, without restarting it.
  const reach = () =>
    inPlayer(page, (root) => {
      const anim = root.querySelector(".pool").getAnimations().find((a) => a.effect.getKeyframes()[0].translate);
      const [from, to] = anim.effect.getKeyframes().map((k) => parseFloat(k.translate));
      return { span: to - from, time: anim.currentTime };
    });
  await setMotion("drift", { playerIntensity: 10 });
  const low = await reach();
  await setMotion("drift", { playerIntensity: 90 });
  const high = await reach();
  assert.ok(high.span > low.span * 1.5, `${low.span} → ${high.span}`);
  assert.ok(high.time >= low.time);

  // Reduced motion: no fade.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(200);
  await setMotion("contours");
  assert.deepEqual(await stages(), [[1, 0, 0]]);
  noErrors(errors);
});

test("the Visuals panel says when a motion can't read the sound, and nothing for Still or Drift", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await openPlayer(page, 0);
  const setMotion = (motion) =>
    page.evaluate((m) => {
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: m } });
    }, motion);
  await setMotion("spectrum");
  await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  await until(page, (root) => /keeps its own beat/.test(root.querySelector(".audio-hint").textContent));
  assert.equal(await inPlayer(page, (root) => root.querySelector(".audio-hint").hidden), false);
  await setMotion("still");
  await until(page, (root) => root.querySelector(".audio-hint").hidden);
  await setMotion("contours");
  await until(page, (root) => /keeps its own beat/.test(root.querySelector(".audio-hint").textContent));
  await setMotion("drift");
  await until(page, (root) => root.querySelector(".audio-hint").hidden);
  await tick(page, 1100); // said only the second time it is so
  assert.equal(await inPlayer(page, (root) => root.querySelector(".audio-hint").hidden), true, "Drift reads nothing");
  noErrors(errors);
});

test("the controls stay up while playing once Keep controls visible is on", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await openPlayer(page, 1);
  const idle = () => inPlayer(page, (root) => root.querySelector(".player").classList.contains("idle"));
  await page.mouse.move(8, 300);
  await tick(page, 3600);
  assert.equal(await idle(), true, "they fade by default");
  await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  await inPlayer(page, (root) => root.querySelector("#scx-keep-controls").click());
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerKeepControls === true);
  await page.keyboard.press("Escape");
  await page.mouse.move(8, 320);
  await tick(page, 3600);
  assert.equal(await idle(), false);
  // Remembered: the next time the player opens it is still on.
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await clickLauncher(page);
  await page.waitForFunction(() => document.getElementById("scx-player-host"));
  assert.equal(await inPlayer(page, (root) => root.querySelector("#scx-keep-controls").checked), true);
  noErrors(errors);
});

test("motions follow the playing audio through a silent side branch", async (t) => {
  const { page, errors } = await setup(t, { motionScale: 1 });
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
  // The Visuals panel says which of the two it is.
  await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  await until(page, (root) => /^Moving with/.test(root.querySelector(".audio-hint").textContent));
  await page.keyboard.press("Escape");

  // Bass at both edges, treble in the middle: from either edge to the centre is one
  // 40 Hz – 16 kHz log axis, with 1 kHz about 54% of the way (the left one is found first).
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
  assert.ok(Math.abs(tallest - Math.log(25) / Math.log(400) / 2) < 0.03, `tallest bar at ${tallest}`);

  // Contours take their beat from the same place.
  await setMotion("contours");
  await page.waitForTimeout(300);
  assert.equal((await visuals()).winampLive, true, "contours");
  assert.equal(await page.evaluate(() => window.__taps.open), 1, "contours");

  // Drift reads nothing: the analyser goes.
  await setMotion("drift");
  await page.waitForFunction(() => window.__taps.open === 0, null, { timeout: 5000 });
  await setMotion("spectrum");
  await page.waitForFunction(() => window.__taps.open === 1, null, { timeout: 5000 });

  // Still reads nothing: the analyser goes, and playback was never touched.
  await setMotion("still");
  await page.waitForFunction(() => window.__taps.open === 0, null, { timeout: 5000 });
  const after = await page.evaluate(() => ({ paused: window.__audio.paused, volume: window.__audio.volume, spy: window.__taps }));
  assert.equal(after.paused, false);
  assert.equal(after.volume, 1);
  assert.equal(after.spy.fromAnalyser, 0, "the analyser feeds nothing");
  noErrors(errors);
});

test("Drift ignores the beat, Contours move with it, and both stand still when paused", async (t) => {
  const { page, errors } = await setup(t, { motionScale: 1 });
  await openPlayer(page, 0);
  const setMotion = (motion) =>
    page.evaluate((m) => {
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, playerMotion: m } });
    }, motion);
  /** How many different pictures show over about two of the stand-in beats. */
  const pictures = (motion) =>
    inPlayer(
      page,
      async (root, _host, m) => {
        const seen = new Set();
        const copy = document.createElement("canvas");
        copy.width = 80;
        copy.height = 50;
        const ctx = copy.getContext("2d", { willReadFrequently: true });
        const until = performance.now() + 1100;
        while (performance.now() < until) {
          await new Promise(requestAnimationFrame);
          if (m === "drift") {
            seen.add(root.querySelector(".pool").getAnimations().map((a) => Math.round(a.currentTime)).join());
          } else {
            ctx.clearRect(0, 0, 80, 50);
            ctx.drawImage(root.querySelector("canvas.winamp.contours"), 0, 0, 80, 50);
            seen.add(ctx.getImageData(0, 0, 80, 50).data.join());
          }
        }
        return seen.size;
      },
      motion
    );
  await setMotion("contours");
  await page.waitForTimeout(300);
  assert.ok((await pictures("contours")) > 5, "contours move");
  await setMotion("drift");
  await page.waitForTimeout(300);
  assert.ok((await pictures("drift")) > 5, "drift moves");
  assert.equal(await inPlayer(page, (root) => root.querySelector(".pool").style.scale), "", "nothing set on the beat");
  await page.waitForFunction(() => !window.__scxPlayer.controller.debug().session.visuals.frameLoop, null, { timeout: 3000 });
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await motionAtRest(page);
  for (const motion of ["contours", "drift"]) {
    await setMotion(motion);
    await page.waitForTimeout(300);
    assert.equal(await pictures(motion), 1, `${motion} rests while paused`);
  }
  noErrors(errors);
});

test("dimming darkens the background and leaves the motion above it", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const order = await inPlayer(page, (root) => [...root.querySelector(".bg").children].map((n) => n.className.split(" ")[0]));
  const at = (name) => order.indexOf(name);
  assert.ok(at("light") < at("scrim") && at("scrim") < at("motion-layer") && at("ground") < at("motion-layer"), order.join());
  noErrors(errors);
});

test("a track change slides the cover the way the track went, and only fades with reduced motion", async (t) => {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const { page, errors } = await setup(t, { reducedMotion });
    await openPlayer(page, 0);
    await until(page, (root) => root.querySelector(".art-img.on"));
    // Records the first position of every cover that slides, and whether the title rolled.
    await page.evaluate(() => {
      window.__moves = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        window.__moves.push([this.getAttribute("class") || this.tagName, frames[0]?.transform || Object.keys(frames[0] || frames)[0]]);
        return animate.call(this, frames, options);
      };
    });
    const go = async (button) => {
      await page.evaluate(() => (window.__moves = []));
      const before = await text(page, ".title");
      await inPlayer(page, (root, _h, label) => root.querySelector(`[aria-label="${label}"]`).click(), button);
      await until(page, (root, was) => root.querySelector(".title").textContent !== was, before);
      // The new track's cover is in place, and the one it replaced gone.
      const cover = await page.evaluate(() => window.sim.track.art.match(/fixture\w/)[0]);
      await until(page, (root, name) => {
        const shown = [...root.querySelectorAll(".art-img")];
        return shown.length === 1 && shown[0].src.includes(name) && !shown[0].getAnimations().length;
      }, cover);
      return page.evaluate(() => window.__moves);
    };
    const next = await go("Next track"); // a track with another cover may follow only after two
    const more = await go("Next track");
    const forward = [...next, ...more];
    const back = [...(await go("Previous track")), ...(await go("Previous track"))];
    const entering = (moves) => moves.filter(([name, from]) => name.startsWith("art-img") && /^translateX/.test(from)).map(([, from]) => from);
    if (reducedMotion === "reduce") {
      assert.deepEqual([...forward, ...back], []);
    } else {
      assert.ok(entering(forward).length && entering(forward).every((from) => from.startsWith("translateX(18%")), JSON.stringify(forward));
      assert.ok(entering(back).length && entering(back).every((from) => from.startsWith("translateX(-18%")), JSON.stringify(back));
      assert.ok(forward.some(([name]) => name === "title"), "the title rolls up");
    }
    await until(page, (root) => root.querySelectorAll(".art-img").length === 1);
    noErrors(errors);
  }
});

test("pausing settles the cover, and liking a track pops the heart once", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const pops = () => inPlayer(page, (root) => root.querySelector(".like svg").getAnimations().length);
  const liked = await inPlayer(page, (root) => root.querySelector(".like").getAttribute("aria-pressed"));
  if (liked === "true") {
    await inPlayer(page, (root) => root.querySelector(".like").click());
    await until(page, (root) => root.querySelector(".like").getAttribute("aria-pressed") === "false");
  }
  assert.equal(await pops(), 0);
  await inPlayer(page, (root) => root.querySelector(".like").click());
  await until(page, (root) => root.querySelector(".like").getAttribute("aria-pressed") === "true");
  assert.equal(await pops(), 1);
  const sized = (to) =>
    until(page, (root, want) => {
      const [art, wrap] = [".art", ".art-wrap"].map((sel) => root.querySelector(sel).getBoundingClientRect().width);
      return Math.abs(art / wrap - want) < 0.005;
    }, to);
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await sized(0.94);
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await sized(1);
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
  await motionAtRest(page);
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
  await motionAtRest(page);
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
  const { page, errors, artSettled } = await setup(t, { cors: false });
  await openPlayer(page, 0);
  await until(page, (root) => root.querySelector(".art-img.on"));
  await artSettled();
  await page.waitForTimeout(200); // the colours are read, or not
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
  await until(page, (root) => /fixtureC/.test(root.querySelector(".art-img.on")?.src));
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
// Queue

const queueLog = (page) => page.evaluate(() => [...window.sim.queueLog]);
const nativeQueueOpen = (page) => page.evaluate(() => window.sim.queueOpen);
const playerOpen = (page) => page.evaluate(() => Boolean(document.getElementById("scx-player-host")));
const queueRows = (page) =>
  inPlayer(page, (root) =>
    [...root.querySelectorAll(".queue-row")]
      .map((li) => ({
        index: Number(li.getAttribute("aria-posinset")),
        title: li.querySelector(".queue-title").textContent,
        time: li.querySelector(".queue-time").textContent,
        active: li.classList.contains("active"),
        liked: li.classList.contains("liked"),
      }))
      .sort((a, b) => a.index - b.index)
  );

/** waitForFunction inside the player's shadow root. */
const until = (page, fn, arg) =>
  page.waitForFunction(
    ([source, a]) => {
      const root = document.getElementById("scx-player-host")?.shadowRoot;
      return root && new Function("root", "arg", `return (${source})(root, arg);`)(root, a);
    },
    [fn.toString(), arg],
    { timeout: 4000 }
  );

/** The colours have finished easing: those drawn by script, and the text's, which CSS eases on the host. */
const tinted = (root) => !root.querySelector(".player.tinting") && !root.host.getAnimations().length;

/** Entrances, exits and glides are over (visual layers may keep moving). */
const settled = (root) =>
  [".player", ".fg", ".stage", ".art-wrap", ".queue"].every((sel) => root.querySelector(sel).getAnimations().every((a) => a instanceof CSSTransition));

async function openQueue(page, n = 40, active = 0) {
  await page.evaluate(([count, at]) => window.sim.fillQueue(count, at), [n, active]);
  await openPlayer(page, 0);
  await clickToggle(page, ".queue-toggle");
  await until(page, (root) => root.querySelectorAll(".queue-row").length > 0);
}

async function openRowMenu(page, title) {
  const row = page.locator(".queue-row", { hasText: title });
  await row.hover();
  await row.locator(".queue-more").click();
  await until(page, (root) => !root.querySelector(".track-menu").hidden);
}

test("the queue toggle shows Next up, remembers the choice and restores SoundCloud's panel", async (t) => {
  const { page, errors } = await setup(t);
  await page.evaluate(() => window.sim.fillQueue(12, 2));
  await openPlayer(page, 0);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".queue-zone").hidden), true);
  assert.equal(await nativeQueueOpen(page), false);
  const centre = () =>
    inPlayer(page, (root) => {
      const box = root.querySelector(".art-wrap").getBoundingClientRect();
      return box.top + box.height / 2;
    });
  await until(page, settled);
  const before = await centre();
  await clickToggle(page, ".queue-toggle");
  await until(page, (root) => root.querySelector(".queue-count").textContent === "9 tracks");
  await until(page, settled);
  assert.ok((await centre()) < before - 100, "the player moves up to make room");
  const rows = await queueRows(page);
  assert.deepEqual([rows[0].index, rows[0].title, rows[0].active], [1, "Queued track 4", false], "starts after the playing track");
  assert.equal(await page.locator(".queue-toggle").getAttribute("aria-expanded"), "true");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerQueue === true);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  assert.equal(await nativeQueueOpen(page), false, "native panel closed again");
  // Reopening starts with the queue on; switching it off is remembered too.
  await clickLauncher(page);
  await until(page, (root) => root.querySelectorAll(".queue-row").length > 0);
  await clickToggle(page, ".queue-toggle");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerQueue === false);
  assert.equal(await nativeQueueOpen(page), false);
  noErrors(errors);
});

test("a queue panel the user had open stays open after the player closes", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerQueue: true } });
  await load(page, 0);
  await page.evaluate(() => {
    window.sim.fillQueue(5);
    window.sim.toggleQueue();
  });
  await clickLauncher(page);
  await until(page, (root) => root.querySelectorAll(".queue-row").length > 0);
  await page.evaluate(() => window.__scxPlayer.controller.close());
  assert.equal(await nativeQueueOpen(page), true);
  noErrors(errors);
});

/** Every row position the panel shows has its track in it. */
const queueFilled = (root) => {
  const list = root.querySelector(".queue-list");
  const last = Number(root.querySelector(".queue-row")?.getAttribute("aria-setsize") ?? NaN);
  const shown = new Set([...root.querySelectorAll(".queue-row")].map((li) => Number(li.getAttribute("aria-posinset"))));
  const from = Math.floor(list.scrollTop / 68) + 1;
  const to = Math.min(last, Math.ceil((list.scrollTop + list.clientHeight) / 68));
  return to >= from && Array.from({ length: to - from + 1 }, (_, i) => from + i).every((n) => shown.has(n));
};

/** The list starts with the track after the playing one, at the top. */
const startsAfter = (root, playing) =>
  root.querySelector(".queue-list").scrollTop === 0 &&
  [...root.querySelectorAll(".queue-row")].some(
    (li) => li.getAttribute("aria-posinset") === "1" && li.querySelector(".queue-title").textContent === `Queued track ${playing + 1}`
  );

/** Scroll offset and load count, once neither has changed for half a second. */
const queueAtRest = (page) =>
  page.evaluate(async () => {
    const list = document.getElementById("scx-player-host").shadowRoot.querySelector(".queue-list");
    const native = document.querySelector(".queue__scrollableInner");
    const read = () => [list.scrollTop, native.scrollTop, window.sim.queueLoads].join();
    const deadline = performance.now() + 6000;
    let last = read();
    let since = performance.now();
    while (performance.now() - since < 500) {
      if (performance.now() > deadline) throw new Error(`queue never came to rest: ${last}`);
      await new Promise((done) => setTimeout(done, 20));
      if (read() !== last) {
        last = read();
        since = performance.now();
      }
    }
    return { top: list.scrollTop, native: native.scrollTop, loads: window.sim.queueLoads };
  });

test("a queue opened mid-list starts after the playing track, also with earlier tracks loaded above", async (t) => {
  for (const [size, active, base] of [[21, 9, 0], [200, 120, 0], [41, 23, 22], [65, 44, 43]]) {
    const { page, errors } = await setup(t);
    await page.evaluate(([n, at, above]) => window.sim.fillQueue(n, at, above), [size, active, base]);
    await openPlayer(page, 0);
    await clickToggle(page, ".queue-toggle");
    await page.waitForFunction(() => window.sim.queueSettled);
    await until(page, queueFilled);
    await until(page, startsAfter, active + 1);
    for (const row of await queueRows(page)) {
      assert.equal(row.title, `Queued track ${row.index + active + 1}`);
    }
    assert.equal(await page.evaluate(() => window.sim.queueOwnScrolls), 10, "SoundCloud's opening scroll is left alone");
    // SoundCloud moves its list among played tracks: the player stays filled.
    await page.evaluate(() => (document.querySelector(".queue__scrollableInner").scrollTop = 0));
    await queueAtRest(page);
    await until(page, queueFilled);
    await until(page, startsAfter, active + 1);
    noErrors(errors);
  }
});

test("reaching either end of a paged queue loads once, keeps the place and never loops", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 40, 20);
  await page.waitForFunction(() => window.sim.queueSettled);
  await page.evaluate(() => (window.sim.queuePaged = true));
  const labels = () => inPlayer(page, (root) => [".queue-history", ".queue-count"].map((sel) => root.querySelector(sel).textContent));
  await page.locator(".queue-history").click();

  await inPlayer(page, (root) => (root.querySelector(".queue-list").scrollTop = 0));
  await page.waitForFunction(() => window.sim.queueLoads === 1);
  let rest = await queueAtRest(page);
  assert.equal(rest.loads, 1, "one page per visit to the top");
  assert.equal(rest.top, 20 * 68, "the first track stayed under the user's eyes");
  assert.deepEqual(await labels(), ["Hide 40 played", "19 tracks"]);
  await until(page, queueFilled);
  assert.ok((await queueRows(page)).some((row) => row.index === 21 && row.title === "Queued track 1"));

  await inPlayer(page, (root) => (root.querySelector(".queue-list").scrollTop = 1e6));
  await page.waitForFunction(() => window.sim.queueLoads === 2);
  rest = await queueAtRest(page);
  assert.equal(rest.loads, 2, "one page per visit to the bottom");
  assert.deepEqual(await labels(), ["Hide 40 played", "39 tracks"]);
  await until(page, queueFilled);

  // Closing and reopening far from the playing track goes back to it.
  await page.evaluate(() => (window.sim.queuePaged = false));
  await clickToggle(page, ".queue-toggle");
  await clickToggle(page, ".queue-toggle");
  await until(page, startsAfter, 21);
  await queueAtRest(page);
  await until(page, queueFilled);
  noErrors(errors);
});

test("scrolling a long queue shows the right tracks and plays the one clicked", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 200);
  await page.waitForFunction(() => window.sim.queueSettled);
  for (const index of [120, 198, 40, 0]) {
    await inPlayer(page, (root, _h, i) => (root.querySelector(".queue-list").scrollTop = i * 68), index);
    await until(
      page,
      (root, i) =>
        [...root.querySelectorAll(".queue-row")].some(
          (li) => li.getAttribute("aria-posinset") === String(i + 1) && li.textContent.includes(`Queued track ${i + 2}`)
        ),
      index
    );
    for (const row of await queueRows(page)) {
      assert.equal(row.title, `Queued track ${row.index + 1}`);
    }
  }
  assert.ok((await queueRows(page)).length < 20, "only the window is rendered");
  await page.locator(".queue-row", { hasText: "Queued track 3" }).locator(".queue-play").click();
  await until(page, startsAfter, 3);
  assert.deepEqual(await queueLog(page), ["play:Queued track 3"]);
  noErrors(errors);
});

const nativeOrder = (page) => page.evaluate(() => window.sim.queue.map((row) => Number(row.title.split(" ").pop())));
const shownOrder = async (page) =>
  (await queueRows(page)).sort((a, b) => a.index - b.index).map((row) => `${row.index}:${row.title.split(" ").pop()}`);

/** Centre of the row at a 1-based position, in page pixels. */
const rowCentre = (page, position) =>
  inPlayer(
    page,
    (root, _h, at) => {
      const row = [...root.querySelectorAll(".queue-row")].find((li) => li.getAttribute("aria-posinset") === String(at));
      const box = row.getBoundingClientRect();
      return { x: box.left + 200, y: box.top + box.height / 2 };
    },
    position
  );

/** Rows of an earlier drag, or of played tracks folding out, have slid into place. */
const rowsAtRest = (root) =>
  !root.querySelector(".queue.reordering") && [...root.querySelectorAll(".queue-row")].every((li) => !li.getAnimations().length);

async function dragRow(page, from, to) {
  await until(page, settled);
  await until(page, rowsAtRest);
  const a = await rowCentre(page, from);
  const b = await rowCentre(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
}

test("dragging a row reorders SoundCloud's queue and keeps the list in place", async (t) => {
  for (const base of [0, 10]) {
    const { page, errors } = await setup(t, { viewport: { width: 2000, height: 1251 } });
    await page.evaluate((above) => {
      window.sim.fillQueue(30, 11, above);
      scrollTo(0, 700); // the page behind the player is usually scrolled
    }, base);
    await openPlayer(page, 0);
    await clickToggle(page, ".queue-toggle");
    await page.waitForFunction(() => window.sim.queueSettled);
    await until(page, queueFilled);
    const { top } = await queueAtRest(page);
    const expected = Array.from({ length: 30 }, (_, i) => i + 1);
    for (const [from, to] of [[2, 4], [3, 1], [1, 2]]) {
      await dragRow(page, from, to);
      assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".queue-row.dragging").length), 1);
      await page.mouse.up();
      expected.splice(to + 11, 0, ...expected.splice(from + 11, 1));
      const matches = async () => (await shownOrder(page)).every((row) => row === `${row.split(":")[0]}:${expected[Number(row.split(":")[0]) + 11]}`);
      assert.ok(await matches(), "the new order shows at once");
      assert.deepEqual(await nativeOrder(page), expected);
      const rest = await queueAtRest(page);
      assert.ok(await matches(), "and stays once SoundCloud has redrawn");
      assert.equal(rest.top, top, "the list did not scroll");
      await until(page, queueFilled);
    }
    assert.ok((await queueLog(page)).every((entry) => entry.startsWith("move:")), "dragging never plays a row");
    assert.equal(await inPlayer(page, (root) => root.querySelector(".notice").hidden), true);
    noErrors(errors);
  }
});

test("a queue drag can reach the first and last place", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 8, 3);
  await page.waitForFunction(() => window.sim.queueSettled);
  await page.locator(".queue-history").click();
  await inPlayer(page, (root) => (root.querySelector(".queue-list").scrollTop = 0));
  await until(page, queueFilled);
  await dragRow(page, 2, 1);
  await page.mouse.up();
  assert.deepEqual(await nativeOrder(page), [2, 1, 3, 4, 5, 6, 7, 8]);
  await queueAtRest(page);
  await inPlayer(page, (root) => (root.querySelector(".queue-list").scrollTop = 1e6));
  await queueAtRest(page);
  await dragRow(page, 7, 8);
  await page.mouse.up();
  assert.deepEqual(await nativeOrder(page), [2, 1, 3, 4, 5, 6, 8, 7]);
  await queueAtRest(page);
  assert.deepEqual((await shownOrder(page)).slice(-2), ["7:8", "8:7"]);
  noErrors(errors);
});

test("a queue drag scrolls at the edge and still finds its row far away", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 120, 0);
  await page.waitForFunction(() => window.sim.queueSettled);
  await until(page, settled);
  const a = await rowCentre(page, 1);
  const edge = await inPlayer(page, (root) => root.querySelector(".queue-list").getBoundingClientRect().bottom - 4);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x, edge, { steps: 4 });
  await page.waitForFunction(() => document.querySelector(".queue__scrollableInner").scrollTop > 30 * 56, null, { timeout: 15000 });
  // SoundCloud no longer holds the row: it was taken off its list meanwhile.
  await page.evaluate(() => {
    const far = window.sim.queue[1].key;
    window.sim.queueNodes.get(far).remove();
    window.sim.queueNodes.delete(far);
  });
  await page.mouse.move(a.x, edge - 120);
  await page.mouse.up();
  await page.waitForFunction(() => window.sim.queueLog.length === 1);
  await queueAtRest(page);
  const order = await nativeOrder(page);
  const at = order.indexOf(2);
  assert.ok(at > 28, `moved far down, to ${at}`);
  assert.ok((await shownOrder(page)).includes(`${at}:2`), "it shows where it was dropped");
  await until(page, queueFilled);
  noErrors(errors);
});

test("a queue drag can be cancelled, refused or not started", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 12, 0);
  await page.waitForFunction(() => window.sim.queueSettled);
  const original = await nativeOrder(page);

  await dragRow(page, 2, 4);
  await page.keyboard.press("Escape");
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".dragging").length), 0);
  await page.mouse.up(); // at once: the row may still be on its way back under the pointer
  assert.equal(await playerOpen(page), true, "Escape only ended the drag");
  await until(page, rowsAtRest);

  // Cancelled over the row's own place: the release is no click on it.
  const row = page.locator(".queue-row", { hasText: "Queued track 3" }).locator(".queue-play");
  const box = await row.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 12);
  await until(page, (root) => root.querySelector(".dragging"));
  await page.keyboard.press("Escape");
  await until(page, rowsAtRest);
  await page.mouse.up();
  await page.waitForTimeout(200);

  assert.deepEqual(await queueLog(page), [], "neither release played the track");
  assert.deepEqual((await shownOrder(page)).slice(0, 4), ["1:2", "2:3", "3:4", "4:5"]);

  await page.evaluate(() => (window.sim.queueRefusesDrops = true));
  await dragRow(page, 2, 4);
  await page.mouse.up();
  await until(page, (root) => !root.querySelector(".notice").hidden);
  assert.deepEqual(await nativeOrder(page), original);
  assert.deepEqual((await shownOrder(page)).slice(0, 4), ["1:2", "2:3", "3:4", "4:5"], "the old order is back");

  // Closing the player mid-drag leaves SoundCloud's queue whole.
  await dragRow(page, 2, 4);
  await page.evaluate(() => window.__scxPlayer.controller.close());
  await page.mouse.up();
  assert.deepEqual(await nativeOrder(page), original);
  noErrors(errors);
});

test("after a cancelled queue drag the next click on the row plays it", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 12, 0);
  await page.waitForFunction(() => window.sim.queueSettled);
  await dragRow(page, 2, 4);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await until(page, rowsAtRest);
  assert.deepEqual(await queueLog(page), []);
  await page.locator(".queue-row", { hasText: "Queued track 4" }).locator(".queue-play").click();
  await page.waitForFunction(() => window.sim.queueLog.length);
  assert.deepEqual(await queueLog(page), ["play:Queued track 4"]);
  noErrors(errors);
});

test("Alt with the arrow keys moves the focused queue row", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 20, 0);
  await page.waitForFunction(() => window.sim.queueSettled);
  await inPlayer(page, (root) => root.querySelector('.queue-play[tabindex="0"]').focus());
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowUp");
  assert.deepEqual((await nativeOrder(page)).slice(0, 5), [1, 3, 4, 2, 5]);
  await queueAtRest(page);
  assert.deepEqual((await shownOrder(page)).slice(0, 4), ["1:3", "2:4", "3:2", "4:5"]);
  assert.equal(
    await inPlayer(page, (root) => root.activeElement.closest(".queue-row").querySelector(".queue-title").textContent),
    "Queued track 2"
  );
  assert.match(await inPlayer(page, (root) => root.querySelector(".queue-live").textContent), /Queued track 2 moved to position 3 of 19/);
  noErrors(errors);
});

test("the context menu likes, adds, removes and clears through SoundCloud", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 4);
  await openRowMenu(page, "Queued track 2");
  const items = await inPlayer(page, (root) =>
    [...root.querySelectorAll(".track-menu .menu-item")].map((button) => button.textContent)
  );
  assert.deepEqual(items, ["Play next", "Like", "Repost", "Share", "Add to Next up", "Add to Playlist", "Station", "Remove from Next up"]);
  const fits = await inPlayer(page, (root) => {
    const box = root.querySelector(".track-menu").getBoundingClientRect();
    return box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth;
  });
  assert.equal(fits, true);
  await page.locator(".track-menu .menu-item", { hasText: "Like" }).click();
  await until(page, (root) => root.querySelectorAll(".queue-row.liked").length === 1);

  await openRowMenu(page, "Queued track 2");
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".track-menu .menu-item")[1].textContent), "Unlike");
  await page.locator(".track-menu .menu-item", { hasText: "Add to Next up" }).click();
  await until(page, (root) => root.querySelector(".queue-count").textContent === "4 tracks");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "scx-player-host", "focus came back");
  assert.equal(await page.evaluate(() => document.querySelectorAll(".dropdownMenu").length), 0);

  // Right-click opens the same menu.
  await page.locator(".queue-row", { hasText: "Queued track 3" }).click({ button: "right" });
  await page.locator(".track-menu .menu-item", { hasText: "Remove" }).click();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.ok(!(await queueRows(page)).some((row) => row.title === "Queued track 3"), "gone at once");
  assert.equal(await inPlayer(page, (root) => root.querySelector(".queue-count").textContent), "3 tracks");
  await page.locator(".queue-clear").click();
  await until(page, (root) => root.querySelector(".queue-message strong")?.textContent === "Nothing next up");
  assert.equal(await page.locator(".queue-clear").isVisible(), false);
  await page.evaluate(() => window.__scxPlayer.controller.close());
  assert.deepEqual(await queueLog(page), [
    "like:Queued track 2",
    "add-next:Queued track 2",
    "remove:Queued track 3",
    "clear",
  ]);
  noErrors(errors);
});

const undoText = (page) =>
  inPlayer(page, (root) => {
    const bar = root.querySelector(".queue-undo");
    return bar.hidden ? null : bar.querySelector(".queue-undo-text").textContent;
  });

async function menuAction(page, title, label) {
  await openRowMenu(page, title);
  await page.locator(".track-menu .menu-item", { hasText: label }).click();
}

test("removing and clearing can be undone, and reach SoundCloud only afterwards", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await openQueue(page, 12, 2);
  await page.waitForFunction(() => window.sim.queueSettled);
  const before = (await shownOrder(page)).slice(0, 5);
  assert.deepEqual(before, ["1:4", "2:5", "3:6", "4:7", "5:8"]);

  await menuAction(page, "Queued track 5", "Remove");
  assert.equal(await undoText(page), "Removed “Queued track 5”");
  assert.deepEqual((await shownOrder(page)).slice(0, 4), ["1:4", "2:6", "3:7", "4:8"]);
  await page.locator(".queue-undo-button").click();
  assert.equal(await undoText(page), null);
  assert.deepEqual((await shownOrder(page)).slice(0, 5), before);

  await page.locator(".queue-clear").click();
  assert.equal(await undoText(page), "Cleared 9 tracks");
  await page.locator(".queue-undo-button").click();
  await until(page, queueFilled);
  assert.deepEqual((await shownOrder(page)).slice(0, 5), before);
  assert.deepEqual(await queueLog(page), []);

  // A second change sends the first; left alone, the offer ends by itself.
  await menuAction(page, "Queued track 5", "Remove");
  await menuAction(page, "Queued track 6", "Remove");
  assert.deepEqual(await queueLog(page), ["remove:Queued track 5"]);
  assert.deepEqual((await shownOrder(page)).slice(0, 4), ["1:4", "2:7", "3:8", "4:9"]);
  await tick(page, 100);
  assert.deepEqual(await queueLog(page), ["remove:Queued track 5"]);
  await tick(page, 7000);
  await page.waitForFunction(() => window.sim.queueLog.length === 2);
  await queueAtRest(page);
  assert.deepEqual(await nativeOrder(page), [1, 2, 3, 4, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual((await shownOrder(page)).slice(0, 4), ["1:4", "2:7", "3:8", "4:9"]);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".queue-count").textContent), "7 tracks");
  assert.equal(await undoText(page), null);

  // Dragging right after a removal still moves the row that was grabbed.
  await menuAction(page, "Queued track 4", "Remove");
  await dragRow(page, 2, 3);
  await page.mouse.up();
  await queueAtRest(page);
  assert.deepEqual(await nativeOrder(page), [1, 2, 3, 7, 9, 8, 10, 11, 12]);
  noErrors(errors);
});

test("a held-back removal is sent before it would be too late", async (t) => {
  const actions = {
    "skipping on": (page) => page.locator(".stage [aria-label='Next track']").click({ force: true }),
    "scrolling away": (page) => inPlayer(page, (root) => (root.querySelector(".queue-list").scrollTop = 1e6)),
    "hiding the queue": (page) => clickToggle(page, ".queue-toggle"),
  };
  for (const [name, act] of Object.entries(actions)) {
    const { page, errors } = await setup(t);
    await openQueue(page, 60);
    await page.waitForFunction(() => window.sim.queueSettled);
    await menuAction(page, "Queued track 3", "Remove");
    assert.deepEqual(await queueLog(page), [], name);
    await act(page);
    await page.waitForFunction(() => window.sim.queueLog.includes("remove:Queued track 3"), null, { timeout: 2000 });
    noErrors(errors);
  }
  // With the next track about to start there is no time to wait.
  const { page, errors } = await setup(t);
  await openQueue(page, 6);
  await page.evaluate(() => window.sim.advance(window.sim.track.duration - window.sim.elapsed - 5));
  await menuAction(page, "Queued track 3", "Remove");
  assert.deepEqual(await queueLog(page), ["remove:Queued track 3"]);
  assert.equal(await undoText(page), null);
  // Clearing loses the whole list, so without Undo it asks first.
  await page.locator(".queue-clear").click();
  assert.equal(await page.locator(".queue-clear").textContent(), "Clear 4 tracks? No undo");
  assert.deepEqual(await queueLog(page), ["remove:Queued track 3"]);
  // The question follows the queue, and does not outlive the panel.
  await page.evaluate(() => {
    window.sim.queue.pop();
    window.sim.renderQueue();
  });
  await until(page, (root) => root.querySelector(".queue-clear").textContent === "Clear 3 tracks? No undo");
  await clickToggle(page, ".queue-toggle");
  await clickToggle(page, ".queue-toggle");
  await until(page, (root) => root.querySelector(".queue-clear")?.textContent === "Clear");
  assert.deepEqual(await queueLog(page), ["remove:Queued track 3"]);
  await page.locator(".queue-clear").click();
  await page.locator(".queue-clear").click();
  await page.waitForFunction(() => window.sim.queueLog.includes("clear"), null, { timeout: 2000 });
  noErrors(errors);
});

test("Play next on a played track far above the playing one shows at once and can be undone", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await openQueue(page, 36, 33);
  await page.waitForFunction(() => window.sim.queueSettled);
  const original = await nativeOrder(page);
  await page.locator(".queue-history").click();
  // Scroll up to a track whose new place, after the playing one, is not drawn.
  const row = page.locator(".queue-row").filter({ has: page.getByText("Queued track 5", { exact: true }) });
  for (let i = 0; i < 40 && !(await row.count()); i += 1) {
    await inPlayer(page, (root) => (root.querySelector(".queue-list").scrollTop -= 220));
    await until(page, queueFilled);
  }
  await queueAtRest(page);
  await menuAction(page, "Queued track 5", "Play next");
  await page.waitForFunction(() => window.sim.queueLog.length === 1);
  assert.deepEqual((await nativeOrder(page)).slice(31, 35), [33, 34, 5, 35]);
  // SoundCloud leaves the moved row's node at its old place: it must not be listed there.
  await until(page, (root) => root.querySelector(".queue-count").textContent === "3 tracks");
  const titles = async () => (await queueRows(page)).map((r) => r.title);
  // Until SoundCloud redraws, the row stands in at its new place, which is not in view.
  await until(page, (root) => ![...root.querySelectorAll(".queue-row .queue-title")].some((n) => n.textContent === "Queued track 5"));
  assert.ok((await titles()).includes("Queued track 6"), "the track after it moved up");
  // The move counts as done although its new place can't be seen: Undo stays on offer.
  await tick(page, 3000);
  assert.equal(await undoText(page), "“Queued track 5” plays next");
  assert.equal(await inPlayer(page, (root) => root.querySelector(".queue-count").textContent), "3 tracks");
  await page.locator(".queue-undo-button").click();
  await page.waitForFunction(() => window.sim.queueLog.length === 2);
  await queueAtRest(page);
  assert.deepEqual(await nativeOrder(page), original);
  await until(page, (root) => root.querySelector(".queue-count").textContent === "2 tracks");
  assert.ok((await titles()).includes("Queued track 5"), "back among the played tracks");
  noErrors(errors);
});

test("Play next keeps the played and upcoming counts while the playing row is not on the page", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await page.evaluate(() => (window.sim.queuePool = 10));
  await openQueue(page, 60, 55);
  await page.waitForFunction(() => window.sim.queueSettled);
  const original = await nativeOrder(page);
  const history = page.locator(".queue-history");
  await history.click();
  const row = page.locator(".queue-row").filter({ has: page.getByText("Queued track 5", { exact: true }) });
  for (let i = 0; i < 60 && !(await row.count()); i += 1) {
    await inPlayer(page, (root) => (root.querySelector(".queue-list").scrollTop -= 220));
    await until(page, queueFilled);
  }
  await queueAtRest(page);
  assert.equal(await page.evaluate(() => document.querySelectorAll(".queueItemView.m-active").length), 0);
  const head = () => inPlayer(page, (root) => [root.querySelector(".queue-history").textContent, root.querySelector(".queue-count").textContent]);
  assert.deepEqual(await head(), ["Hide 55 played", "4 tracks"]);
  await menuAction(page, "Queued track 5", "Play next");
  await page.waitForFunction(() => window.sim.queueLog.length === 1);
  // The moved row still looks played on its way: it must not count as one.
  assert.deepEqual(await head(), ["Hide 54 played", "5 tracks"]);
  await tick(page, 3000);
  assert.deepEqual(await head(), ["Hide 54 played", "5 tracks"]);
  assert.equal(await undoText(page), "“Queued track 5” plays next");
  await page.locator(".queue-undo-button").click();
  await page.waitForFunction(() => window.sim.queueLog.length === 2);
  await queueAtRest(page);
  assert.deepEqual(await nativeOrder(page), original);
  assert.deepEqual(await head(), ["Hide 55 played", "4 tracks"]);
  noErrors(errors);
});

test("Play next works at the end of the queue after SoundCloud's panel was enlarged", async (t) => {
  const { page, errors } = await setup(t);
  await page.evaluate(() => {
    document.documentElement.classList.add("enlarged");
    window.sim.queueStaleHeight = 876;
  });
  await openQueue(page, 37, 35);
  await page.waitForFunction(() => window.sim.queueSettled);
  const inner = () => page.evaluate(() => document.querySelector(".queue__scrollableInner").style.height);
  assert.equal(await inner(), "472px", "held at the panel's height while the player reads it");
  await page.locator(".queue-history").click();
  await queueAtRest(page);
  await menuAction(page, "Queued track 35", "Play next");
  await page.waitForFunction(() => window.sim.queueLog.length === 1);
  await queueAtRest(page);
  assert.deepEqual((await nativeOrder(page)).slice(33), [34, 36, 35, 37]);
  const head = () => inPlayer(page, (root) => [root.querySelector(".queue-history").textContent, root.querySelector(".queue-count").textContent]);
  assert.deepEqual(await head(), ["Hide 34 played", "2 tracks"]);
  assert.deepEqual((await queueRows(page)).map((r) => r.title).slice(-4), ["Queued track 34", "Queued track 36", "Queued track 35", "Queued track 37"]);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.documentElement.classList.contains("scx-player-queue"));
  assert.equal(await inner(), "876px", "given back on closing");
  noErrors(errors);
});

test("a queue the player opened itself is left as tall as the enlarged panel", async (t) => {
  const { page, errors } = await setup(t);
  await page.evaluate(() => {
    document.documentElement.classList.add("enlarged");
    window.sim.queueMeasures = true;
  });
  await openQueue(page, 37, 35);
  await page.waitForFunction(() => window.sim.queueSettled);
  const inner = () => page.evaluate(() => document.querySelector(".queue__scrollableInner").style.height);
  assert.equal(await inner(), "472px", "SoundCloud measured the panel while the player read it");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.documentElement.classList.contains("scx-player-queue"));
  assert.equal(await inner(), "876px", "the list fills the enlarged panel again");
  noErrors(errors);
});

test("a row's menu stays open when SoundCloud recreates the row", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 12, 2);
  await page.waitForFunction(() => window.sim.queueSettled);
  await openRowMenu(page, "Queued track 7");
  await page.evaluate(() => {
    const row = window.sim.queue[6];
    window.sim.queueNodes.get(row.key).remove();
    window.sim.queueNodes.delete(row.key);
    window.sim.renderQueue();
  });
  await queueAtRest(page);
  await page.waitForTimeout(300);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".track-menu").hidden), false);
  const before = await nativeOrder(page);
  await page.locator(".track-menu .menu-item", { hasText: "Play next" }).click();
  await page.waitForFunction(() => window.sim.queueLog.length === 1);
  assert.notDeepEqual(await nativeOrder(page), before, "the menu still acts on the track");
  noErrors(errors);
});

test("Play next moves a track up and back again", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 12, 2);
  await page.waitForFunction(() => window.sim.queueSettled);
  const original = await nativeOrder(page);
  await menuAction(page, "Queued track 7", "Play next");
  assert.equal(await undoText(page), "“Queued track 7” plays next");
  assert.deepEqual(await nativeOrder(page), [1, 2, 3, 7, 4, 5, 6, 8, 9, 10, 11, 12]);
  await queueAtRest(page);
  assert.deepEqual((await shownOrder(page)).slice(0, 3), ["1:7", "2:4", "3:5"]);
  await page.locator(".queue-undo-button").click();
  await queueAtRest(page);
  assert.deepEqual(await nativeOrder(page), original);
  assert.deepEqual((await shownOrder(page)).slice(0, 4), ["1:4", "2:5", "3:6", "4:7"]);
  await openRowMenu(page, "Queued track 4");
  assert.equal(await page.locator(".track-menu .menu-item", { hasText: "Play next" }).isDisabled(), true, "it is next already");
  noErrors(errors);
});

test("played tracks fold out above the playing one", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 30, 9);
  await page.waitForFunction(() => window.sim.queueSettled);
  const history = page.locator(".queue-history");
  assert.equal(await history.textContent(), "Show 9 played");
  await history.click();
  await until(page, (root) => root.querySelector(".queue-row.active .queue-title")?.textContent === "Queued track 10");
  await queueAtRest(page);
  await until(page, queueFilled);
  const numbers = await inPlayer(page, (root) =>
    [...root.querySelectorAll(".queue-row")]
      .map((li) => [Number(li.getAttribute("aria-posinset")), li.querySelector(".queue-number").textContent])
      .filter(([at]) => at >= 8 && at <= 12)
      .sort((a, b) => a[0] - b[0])
  );
  assert.deepEqual(numbers, [[8, ""], [9, ""], [10, ""], [11, "1"], [12, "2"]]);
  await dragRow(page, 10, 12);
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".dragging").length), 0, "the playing track stays");
  await page.mouse.up();
  await history.click();
  await queueAtRest(page);
  await until(page, startsAfter, 10);
  await until(page, queueFilled);
  noErrors(errors);
});

test("played tracks slide in and out, and switch at once with reduced motion", async (t) => {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const smooth = reducedMotion === "no-preference";
    const { page, errors } = await setup(t, { reducedMotion });
    await openQueue(page, 30, 9);
    await page.waitForFunction(() => window.sim.queueSettled);
    await queueAtRest(page);
    // Click and measure in one go, before any frame is drawn. Reduced motion
    // turns every change into a 0.01 ms transition, which has to end first.
    const toggle = () =>
      inPlayer(page, async (root, host, wait) => {
        const list = root.querySelector(".queue-list");
        const top = () => {
          const row = [...root.querySelectorAll(".queue-row:not(.queue-ghost)")].find(
            (li) => li.querySelector(".queue-title").textContent === "Queued track 11"
          );
          return row.getBoundingClientRect().top - list.getBoundingClientRect().top;
        };
        const before = top();
        root.querySelector(".queue-history").click();
        if (wait) {
          const rows = [...root.querySelectorAll(".queue-row")];
          await Promise.allSettled(rows.flatMap((li) => li.getAnimations()).map((animation) => animation.finished));
        }
        // + 0 turns a -0 from a sub-pixel shift into 0.
        return { moved: Math.round(top() - before) + 0, ghosts: root.querySelectorAll(".queue-ghost").length };
      }, !smooth);
    const atRest = (root) =>
      !root.querySelector(".queue-ghost") && [...root.querySelectorAll(".queue-row")].every((li) => li.getAnimations().length === 0);

    assert.deepEqual(await toggle(), { moved: smooth ? 0 : 204, ghosts: 0 }, `show, ${reducedMotion}`);
    await until(page, atRest);
    await queueAtRest(page);
    await until(page, queueFilled);
    assert.deepEqual(await toggle(), { moved: smooth ? 0 : -204, ghosts: smooth ? 3 : 0 }, `hide, ${reducedMotion}`);
    await until(page, atRest);
    await until(page, startsAfter, 10);

    // Clicking again midway leaves nothing behind.
    await toggle();
    await toggle();
    await until(page, atRest);
    await queueAtRest(page);
    await until(page, startsAfter, 10);
    await until(page, queueFilled);
    noErrors(errors);
  }
});

test("a row grabbed while played tracks slide in stays under the pointer", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 30, 9);
  await page.waitForFunction(() => window.sim.queueSettled);
  await queueAtRest(page);
  const at = await inPlayer(page, (root) => {
    root.querySelector(".queue-history").click();
    const rows = [...root.querySelectorAll(".queue-row")];
    for (const animation of rows.flatMap((li) => li.getAnimations())) {
      animation.pause();
      animation.currentTime = 40;
    }
    const box = rows.find((li) => li.querySelector(".queue-title").textContent === "Queued track 12").getBoundingClientRect();
    return { x: box.left + 200, y: box.top + box.height / 2 };
  });
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 12, { steps: 3 });
  const held = await inPlayer(page, (root) => {
    const li = root.querySelector(".queue-row.dragging");
    const box = li.getBoundingClientRect();
    return { title: li.querySelector(".queue-title").textContent, centre: box.top + box.height / 2 };
  });
  assert.equal(held.title, "Queued track 12");
  assert.ok(Math.abs(held.centre - at.y - 12) < 3, `held ${held.centre - at.y - 12}px off the pointer`);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  noErrors(errors);
});

test("menu actions that need SoundCloud's own UI hand the page back", async (t) => {
  for (const [label, logged, nativeOpen] of [
    ["Share", "share", false],
    ["Add to Playlist", "playlist", false],
    ["Station", "station", false],
    ["Repost", "repost", true], // its popup hangs off the native queue
  ]) {
    const { page, errors } = await setup(t);
    await page.evaluate(() => (window.sim.repostPopup = true));
    await openQueue(page, 4);
    await openRowMenu(page, "Queued track 2");
    await page.locator(".track-menu .menu-item", { hasText: label }).click();
    await page.waitForFunction(() => !document.getElementById("scx-player-host"), null, { timeout: 4000 });
    assert.deepEqual(await queueLog(page), [`${logged}:Queued track 2`]);
    assert.equal(await nativeQueueOpen(page), nativeOpen, label);
    noErrors(errors);
  }
});

test("the queue works from the keyboard and Escape closes the menu first", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 60);
  await page.waitForFunction(() => window.sim.queueSettled);
  await inPlayer(page, (root) => root.querySelector('.queue-play[tabindex="0"]').focus());
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("ArrowDown");
    await until(
      page,
      (root, n) => root.activeElement?.closest(".queue-row")?.getAttribute("aria-posinset") === String(n),
      i + 2
    );
  }
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await until(page, (root) => root.activeElement?.textContent === "Play next");
  await page.keyboard.press("ArrowUp");
  assert.equal(await inPlayer(page, (root) => root.activeElement.textContent), "Remove from Next up");
  await page.keyboard.press("Escape");
  await until(page, (root) => root.querySelector(".track-menu").hidden);
  assert.equal(await inPlayer(page, (root) => root.activeElement.classList.contains("queue-more")), true);
  assert.equal(await playerOpen(page), true);
  // Removing the focused row keeps focus in the list.
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await until(page, (root) => root.activeElement?.closest(".queue-row")?.textContent.includes("Queued track 15"));
  noErrors(errors);
});

test("the open queue fits every window size without covering the player", async (t) => {
  for (const [width, height] of [[1440, 900], [2000, 1251], [1280, 600], [390, 844], [720, 450]]) {
    const { page, errors } = await setup(t, { viewport: { width, height } });
    await openQueue(page, 30);
    await until(page, settled);
    const box = await inPlayer(page, (root) => {
      const rect = (sel) => root.querySelector(sel).getBoundingClientRect();
      const fg = root.querySelector(".fg");
      return {
        gap: rect(".queue").top - rect(".stage").bottom,
        top: rect(".stage").top - rect(".top").bottom,
        list: rect(".queue-list").height,
        wide: fg.scrollWidth - fg.clientWidth,
        offCentre: (rect(".art-wrap").top + rect(".queue").bottom - fg.clientHeight) / 2,
        overflow: rect(".queue").bottom - rect(".fg").top - fg.scrollHeight,
      };
    });
    const at = `${width}x${height} ${JSON.stringify(box)}`;
    assert.ok(box.gap >= 0 && box.top >= -8 && box.list >= 112 && box.wide <= 0 && box.overflow <= 0, at);
    if (width > 675 && height >= 900) {
      assert.ok(Math.abs(box.offCentre) <= 4, `player and queue are centred together: ${at}`);
    }
    noErrors(errors);
  }
});

test("the player and the queue open and close smoothly, and at once with reduced motion", async (t) => {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const smooth = reducedMotion === "no-preference";
    const { page, errors } = await setup(t, { reducedMotion, viewport: { width: 1280, height: 600 } });
    await page.evaluate(() => window.sim.fillQueue(30));
    await load(page, 0);
    const entrance = await page.evaluate(() => {
      // In the tab: closing from fullscreen is instant, and this test watches the fade.
      Element.prototype.requestFullscreen = () => Promise.reject(new TypeError("refused in tests"));
      document.querySelector("[data-scx-player-launcher]").click();
      const root = document.getElementById("scx-player-host").shadowRoot;
      return root.getAnimations().filter((a) => a.animationName).map((a) => [a.animationName, a.effect.getTiming().duration]);
    });
    assert.ok(entrance.some(([name]) => name === "fade-in") && entrance.some(([name]) => name === "rise-in"));
    assert.ok(entrance.every(([, ms]) => (smooth ? ms >= 200 : ms < 1)), JSON.stringify(entrance));
    await until(page, (root) => !root.getAnimations().some((a) => a.animationName));
    // Toggling must not move the artwork within the same frame; it glides there.
    let gap = null;
    for (const open of [true, false]) {
      const move = await inPlayer(page, (root) => {
        const art = root.querySelector(".art-wrap");
        const top = () => art.getBoundingClientRect().top;
        const from = top();
        root.querySelector(".queue-toggle").click();
        const first = top();
        const glide = root.querySelector(".stage").getAnimations().find((a) => !(a instanceof CSSTransition));
        // Part-way, the panel keeps its distance to the artwork.
        const gap = () => root.querySelector(".queue").getBoundingClientRect().top - art.getBoundingClientRect().bottom;
        const moving = [".stage", ".queue"].flatMap((sel) => root.querySelector(sel).getAnimations()).filter((a) => !(a instanceof CSSTransition));
        for (const a of moving) a.currentTime = 100;
        const midGap = gap();
        glide?.finish();
        return { from, first, to: top(), midGap, glides: Boolean(glide) };
      });
      const at = `open ${open} ${JSON.stringify(move)}`;
      assert.ok(Math.abs(move.to - move.from) > 1, at);
      assert.equal(move.glides, smooth, at);
      assert.ok(!smooth || Math.abs(move.first - move.from) < 1, at);
      if (open) {
        await until(page, queueFilled);
        await until(page, settled);
        gap = await inPlayer(
          page,
          (root) => root.querySelector(".queue").getBoundingClientRect().top - root.querySelector(".art-wrap").getBoundingClientRect().bottom
        );
      }
      assert.ok(!smooth || Math.abs(move.midGap - gap) < 1, `${at} gap ${gap}`);
      if (!open) {
        const left = await inPlayer(page, (root) => {
          const zone = root.querySelector(".queue-zone");
          return zone.hidden ? "hidden" : zone.inert && getComputedStyle(zone).position;
        });
        assert.equal(left, smooth ? "fixed" : "hidden");
        await until(page, (root) => root.querySelector(".queue-zone").hidden && !root.querySelector(".queue-row"));
      }
    }
    // Reopening the queue in the middle of its exit brings a working list back.
    await inPlayer(page, (root) => {
      const toggle = root.querySelector(".queue-toggle");
      toggle.click();
      toggle.click();
      toggle.click();
    });
    await until(page, queueFilled);
    assert.equal(await inPlayer(page, (root) => root.querySelector(".queue-zone").matches(".leaving, [inert]")), false);
    // Closing fades an inert player out; opening again meanwhile replaces it.
    const closing = await page.evaluate(() => {
      const { controller } = window.__scxPlayer;
      const hosts = () => document.querySelectorAll("#scx-player-host");
      const old = hosts()[0];
      controller.close();
      const fading = old.isConnected && old.inert;
      controller.open();
      return { fading, replaced: !old.isConnected && hosts().length === 1, open: controller.isOpen() };
    });
    assert.deepEqual(closing, { fading: smooth, replaced: true, open: true });
    await page.waitForTimeout(400); // longer than the old player's exit
    assert.equal(await page.evaluate(() => document.querySelectorAll("#scx-player-host").length), 1);
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "hidden");
    await page.evaluate(() => window.__scxPlayer.controller.close());
    await page.waitForFunction(() => !document.getElementById("scx-player-host"));
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
    noErrors(errors);
  }
});

test("opening and closing with the queue on leaves nothing behind", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerQueue: true } });
  await load(page, 0);
  await page.evaluate(() => window.sim.fillQueue(10));
  let baseline = null;
  for (let i = 0; i < 6; i += 1) {
    await clickLauncher(page);
    await until(page, (root) => root.querySelectorAll(".queue-row").length > 0);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("scx-player-host"));
    const nodes = await page.evaluate(() => document.getElementsByTagName("*").length);
    baseline ??= nodes;
    assert.equal(nodes, baseline);
    assert.equal(await nativeQueueOpen(page), false);
  }
  noErrors(errors);
});

// ---------------------------------------------------------------------------
// Lyrics

const LRC = [0, 10, 20, 30, 40, 50, 60].map((s, i) => `[00:${String(s).padStart(2, "0")}.00] Line ${i}`).join("\n");
const lyricsStub = (page, response, delay = 0) =>
  page.evaluate(([r, d]) => Object.assign(window.__stub, { lyricsResponse: r, lyricsDelay: d }), [response, delay]);
const lyricsMessages = (page) =>
  page.evaluate(() => window.__stub.messages.filter((m) => m.type === "scx-lyrics-fetch"));
/** The lines in view (the list scrolls), the current one marked ">". */
const lyricLines = (page) =>
  inPlayer(page, (root) => {
    const box = root.querySelector(".lyrics-lines").getBoundingClientRect();
    return [...root.querySelectorAll(".lyrics-line")]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        const mid = (r.top + r.bottom) / 2;
        return mid > box.top && mid < box.bottom;
      })
      .map((b) => (b.getAttribute("aria-current") ? `>${b.textContent}` : b.textContent));
  });
/** Waits for the scroll to bring exactly these lines into view. */
async function linesInView(page, expected) {
  let seen;
  for (let i = 0; i < 60; i += 1) {
    seen = await lyricLines(page);
    if (JSON.stringify(seen) === JSON.stringify(expected)) {
      break;
    }
    await page.waitForTimeout(50);
  }
  assert.deepEqual(seen, expected);
}
const lyricsSettled = (root) =>
  [".player", ".fg", ".stage", ".art-wrap", ".lyrics"].every((sel) => root.querySelector(sel).getAnimations().every((a) => a instanceof CSSTransition));

async function openLyrics(page, index = 1, response = { ok: true, synced: LRC, plain: null, instrumental: false }) {
  await lyricsStub(page, response);
  await openPlayer(page, index);
  await clickToggle(page, ".lyrics-toggle");
}

test("the lyrics toggle asks once, follows the song five lines at a time and is remembered", async (t) => {
  const { page, errors } = await setup(t);
  await lyricsStub(page, { ok: true, synced: LRC, plain: null, instrumental: false });
  await openPlayer(page, 1);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".lyrics-zone").hidden), true);
  assert.deepEqual(await lyricsMessages(page), [], "nothing is asked while lyrics are off");
  await clickToggle(page, ".lyrics-toggle");
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  assert.deepEqual(await lyricsMessages(page), [
    { type: "scx-lyrics-fetch", title: "Short Track", artist: await text(page, ".artist"), durationSec: 134 },
  ]);
  await linesInView(page, [">Line 0", "Line 1", "Line 2", "Line 3", "Line 4"]);
  await page.evaluate(() => window.sim.advance(25));
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Line 2");
  await linesInView(page, ["Line 1", ">Line 2", "Line 3", "Line 4", "Line 5"]);
  await page.evaluate(() => window.sim.advance(40));
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Line 6");
  await linesInView(page, ["Line 5", ">Line 6"]);
  assert.equal(await page.locator(".lyrics-toggle").getAttribute("aria-expanded"), "true");
  assert.equal(await text(page, ".lyrics-from > span"), "Lyrics from LRCLIB");
  await until(page, lyricsSettled);
  const foot = await inPlayer(page, (root) => {
    const box = (sel) => root.querySelector(sel).getBoundingClientRect();
    return { above: box(".lyrics-foot").top - box(".lyrics-lines").bottom, below: box(".lyrics").bottom - box(".lyrics-foot").bottom };
  });
  assert.ok(foot.above >= 32 && Math.abs(foot.below) < 1, `the source sits at the bottom of the panel ${JSON.stringify(foot)}`);
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerLyrics === true);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await clickLauncher(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  assert.equal((await lyricsMessages(page)).length, 2, "a new player asks again; nothing is stored");
  await clickToggle(page, ".lyrics-toggle");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerLyrics === false);
  noErrors(errors);
});

test("clicking a lyric line seeks there once", async (t) => {
  const { page, errors } = await setup(t);
  await openLyrics(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await inPlayer(page, (root) => root.querySelectorAll(".lyrics-line")[3].click());
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Line 3");
  await page.waitForTimeout(150);
  const s = await sim(page);
  assert.equal((await counts(page)).seek, 1);
  assert.ok(Math.abs(s.elapsed - 30) <= 2, `elapsed ${s.elapsed}`);
  await linesInView(page, ["Line 2", ">Line 3", "Line 4", "Line 5", "Line 6"]);
  noErrors(errors);
});

test("lyrics and the queue take each other's place", async (t) => {
  const { page, errors } = await setup(t);
  await page.evaluate(() => window.sim.fillQueue(6));
  await openLyrics(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await clickToggle(page, ".queue-toggle");
  await until(page, (root) => root.querySelectorAll(".queue-row").length > 0);
  await until(page, (root) => root.querySelector(".lyrics-zone").hidden);
  assert.equal(await page.locator(".lyrics-toggle").getAttribute("aria-expanded"), "false");
  await page.waitForFunction(() => {
    const s = window.__stub.stores.sync.scxSettings;
    return s.playerQueue === true && s.playerLyrics === false;
  });
  await clickToggle(page, ".lyrics-toggle");
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await until(page, (root) => root.querySelector(".queue-zone").hidden);
  assert.equal(await page.locator(".queue-toggle").getAttribute("aria-expanded"), "false");
  assert.equal(await nativeQueueOpen(page), false);
  await page.waitForFunction(() => {
    const s = window.__stub.stores.sync.scxSettings;
    return s.playerQueue === false && s.playerLyrics === true;
  });
  assert.equal((await lyricsMessages(page)).length, 1, "the same track is not asked for twice in one player");
  noErrors(errors);
});

test("switching between the queue and lyrics never moves the player", async (t) => {
  for (const [width, height] of [[1440, 900], [2000, 1251], [1280, 600], [390, 844]]) {
    for (const [size, response] of [
      [30, { ok: true, synced: LRC, plain: null, instrumental: false }],
      [1, { ok: false, reason: "not-found" }], // nothing in either panel
    ]) {
      const { page, errors } = await setup(t, { viewport: { width, height } });
      await page.evaluate((n) => window.sim.fillQueue(n), size);
      await openLyrics(page, 1, response);
      await until(page, lyricsSettled);
      const box = (sel) => inPlayer(page, (root, _h, s) => root.querySelector(s).getBoundingClientRect().toJSON(), sel);
      const lyricsBox = await box(".lyrics");
      for (const [button, panel] of [[".queue-toggle", ".queue"], [".lyrics-toggle", ".lyrics"]]) {
        // Every frame of the switch, and while the contents load.
        const moved = await inPlayer(
          page,
          async (root, _h, [sel, panel]) => {
            const top = () => root.querySelector(".art-wrap").getBoundingClientRect().top;
            const from = top();
            root.querySelector(sel).click();
            let most = 0;
            // The panel's own entrance outlasts 0.7s where frames are slow.
            const entering = () => root.querySelector(panel).getAnimations().some((a) => a instanceof CSSAnimation);
            for (const start = performance.now(); performance.now() - start < 700 || entering(); ) {
              most = Math.max(most, Math.abs(top() - from));
              await new Promise((resolve) => requestAnimationFrame(resolve));
            }
            return most;
          },
          [button, panel]
        );
        const now = await box(panel);
        const at = JSON.stringify({ width, height, size, panel, moved, now, lyricsBox });
        assert.ok(moved < 1, at);
        assert.ok(Math.abs(now.top - lyricsBox.top) < 1 && Math.abs(now.height - lyricsBox.height) < 1, at);
      }
      noErrors(errors);
    }
  }
});

test("a track change reloads the lyrics and a late answer for the old track is dropped", async (t) => {
  const { page, errors } = await setup(t);
  await openLyrics(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await lyricsStub(page, { ok: true, synced: "[00:00.00] Old and late", plain: null, instrumental: false }, 400);
  await page.evaluate(() => window.sim.skip(1));
  await until(page, (root) => root.querySelector(".lyrics-message").textContent.startsWith("Looking"));
  await lyricsStub(page, { ok: true, synced: null, plain: "Plain one\n\nPlain two", instrumental: false });
  await page.evaluate(() => window.sim.skip(-1));
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await page.waitForTimeout(500);
  // Back on the first track: its remembered lyrics, not the late answer.
  assert.equal((await lyricLines(page))[0], ">Line 0");
  await page.evaluate(() => window.sim.skip(1));
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length === 2);
  assert.deepEqual(await lyricLines(page), ["Plain one", "Plain two"]);
  assert.equal(await text(page, ".lyrics-from > span"), "Lyrics from LRCLIB · not time-synced");
  assert.equal(await inPlayer(page, (root) => root.querySelector(".lyrics-line").disabled), true);
  noErrors(errors);
});

test("missing lyrics, instrumentals and failures are said plainly; a failure can be retried", async (t) => {
  const { page, errors } = await setup(t);
  await openLyrics(page, 1, { ok: false, reason: "not-found" });
  await until(page, (root) => root.querySelector(".lyrics-message").textContent === "No lyrics found for this track.");
  await lyricsStub(page, { ok: true, synced: null, plain: null, instrumental: true });
  await page.evaluate(() => window.sim.skip(1));
  await until(page, (root) => root.querySelector(".lyrics-message").textContent === "This track is instrumental.");
  await lyricsStub(page, { ok: false, reason: "network" });
  await page.evaluate(() => window.sim.load(0));
  await until(page, (root) => root.querySelector(".lyrics-message").textContent === "Lyrics couldn't be loaded.");
  assert.equal(await inPlayer(page, (root) => root.querySelector(".lyrics-retry").hidden), false);
  await lyricsStub(page, { ok: true, synced: LRC, plain: null, instrumental: false });
  await inPlayer(page, (root) => root.querySelector(".lyrics-retry").click());
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".lyrics-retry").hidden), true);
  noErrors(errors);
});

/** Opens a lyrics file with one of the panel's buttons. */
async function chooseLyrics(page, name, content, button = ".lyrics-file") {
  await until(page, lyricsSettled); // a click aims at where the button is, not where it glides to
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), clickInPlayer(page, button)]);
  await chooser.setFiles({ name, mimeType: "", buffer: Buffer.from(content) });
}
const lyricsSource = (page) =>
  inPlayer(page, (root) => ({
    source: root.querySelector(".lyrics-source").textContent,
    buttons: [...root.querySelectorAll(".lyrics-file, .lyrics-open")].filter((b) => !b.hidden).map((b) => b.textContent),
  }));

test("a lyrics file follows the music for its track, outlives the player and can be left for LRCLIB", async (t) => {
  const { page, errors } = await setup(t);
  await openLyrics(page, 1, { ok: false, reason: "not-found" });
  await until(page, (root) => root.querySelector(".lyrics-message").textContent === "No lyrics found for this track.");
  assert.deepEqual(await lyricsSource(page), { source: "Lyrics from LRCLIB", buttons: ["Open lyrics file"] });
  const before = await page.evaluate(() => JSON.stringify(window.__stub.stores));
  await chooseLyrics(page, "<b>mine</b>.lrc", LRC.replaceAll("Line", "Mine"), ".lyrics-open");
  await linesInView(page, [">Mine 0", "Mine 1", "Mine 2", "Mine 3", "Mine 4"]);
  assert.deepEqual(await lyricsSource(page), { source: "Lyrics from <b>mine</b>.lrc", buttons: ["Replace", "Use LRCLIB"] });
  assert.equal(await text(page, ".notice"), "Using this file for this track until the page reloads. It stays on this device.");
  assert.equal(await inPlayer(page, (root) => root.activeElement.textContent), "Replace", "the focus is not lost with the button");
  await page.evaluate(() => window.sim.advance(25));
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Mine 2");
  assert.equal(await page.evaluate(() => JSON.stringify(window.__stub.stores)), before, "nothing is stored");
  // Another track has its own lyrics; coming back finds the file, without asking again.
  await lyricsStub(page, { ok: true, synced: LRC, plain: null, instrumental: false });
  await page.evaluate(() => window.sim.skip(1));
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Line 0");
  assert.deepEqual(await lyricsSource(page), { source: "Lyrics from LRCLIB", buttons: ["Open file"] });
  const asked = (await lyricsMessages(page)).length;
  await page.evaluate(() => window.sim.skip(-1));
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Mine 0");
  await page.evaluate(() => window.__scxPlayer.controller.close());
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await clickLauncher(page);
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Mine 0");
  assert.equal((await lyricsMessages(page)).length, asked, "a track with a file is not looked up");
  await inPlayer(page, (root) => root.querySelectorAll(".lyrics-file")[1].click());
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Line 0");
  assert.deepEqual(await lyricsSource(page), { source: "Lyrics from LRCLIB", buttons: ["Open file"] });
  noErrors(errors);
});

test("a lyrics file that can't be used says why and leaves the lyrics alone", async (t) => {
  // Narrow: each notice lies over the button that is pressed next.
  const { page, errors } = await setup(t, { viewport: { width: 390, height: 844 } });
  await openLyrics(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  for (const [content, notice] of [
    [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff]), "That file couldn't be read. It has to be text saved as UTF-8."],
    [LRC.padEnd(100 * 1024 + 1, " "), "That file is larger than 100 KB."],
    ["No times here", "That file has no timed lines, so it can't follow the music."],
  ]) {
    await chooseLyrics(page, "bad.lrc", content);
    await until(page, (root, arg) => root.querySelector(".notice").textContent === arg, notice);
    assert.deepEqual(await lyricsSource(page), { source: "Lyrics from LRCLIB", buttons: ["Open file"] });
    assert.equal((await lyricLines(page))[0], ">Line 0");
  }
  // Cancelled: the same, and nothing is said.
  await inPlayer(page, (root) => (root.querySelector(".notice").textContent = ""));
  await Promise.all([page.waitForEvent("filechooser"), clickInPlayer(page, ".lyrics-file")]);
  await inPlayer(page, (root) => root.querySelector('.lyrics input[type="file"]').dispatchEvent(new Event("cancel")));
  assert.equal(await text(page, ".notice"), "");
  assert.equal((await lyricLines(page))[0], ">Line 0");
  noErrors(errors);
});

test("a lyrics file's buttons fit a small window, and the focus outlives them", async (t) => {
  const { page, errors } = await setup(t, { viewport: { width: 390, height: 640 }, reducedMotion: "reduce" });
  await openLyrics(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await inPlayer(page, (root) => root.querySelector(".lyrics-foot").scrollIntoView({ block: "end" }));
  await chooseLyrics(page, "a-long-name-for-a-lyrics-file-of-one-song.lrc", LRC);
  await until(page, (root) => root.querySelector(".lyrics-source").textContent.includes("a-long-name"));
  const box = await inPlayer(page, (root) => {
    const rect = (sel) => root.querySelector(sel).getBoundingClientRect();
    return { foot: rect(".lyrics-foot").bottom, zone: rect(".lyrics-zone").bottom, right: rect(".lyrics-from").right };
  });
  assert.ok(box.foot <= box.zone && box.right <= 390, JSON.stringify(box));
  await inPlayer(page, (root) => root.querySelectorAll(".lyrics-file")[1].focus());
  await page.evaluate(() => window.sim.skip(1));
  await until(page, (root) => root.activeElement?.textContent === "Open file");
  noErrors(errors);
});

test("a lyrics file belongs to the track that was playing when its dialog opened", async (t) => {
  const { page, errors } = await setup(t);
  await openLyrics(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await until(page, lyricsSettled);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), clickInPlayer(page, ".lyrics-file")]);
  await page.evaluate(() => window.sim.skip(1));
  await until(page, (root) => root.querySelector(".title").textContent !== "Short Track");
  await chooser.setFiles({ name: "short.lrc", mimeType: "", buffer: Buffer.from("[00:00.00] Mine") });
  await until(page, (root) => root.querySelector(".notice").textContent.startsWith('Using this file for "Short Track"'));
  assert.equal((await lyricsSource(page)).source, "Lyrics from LRCLIB");
  await page.evaluate(() => window.sim.skip(-1));
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Mine");
  noErrors(errors);
});

test("choosing a lyrics file in fullscreen keeps the player and says both things at once", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerLyrics: true } });
  await lyricsStub(page, { ok: true, synced: LRC, plain: null, instrumental: false });
  await load(page, 1);
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.fullscreenElement);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await until(page, lyricsSettled);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), clickInPlayer(page, ".lyrics-file")]);
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError("no user activation"));
  });
  await chooser.setFiles({ name: "short.lrc", mimeType: "", buffer: Buffer.from("[00:00.00] Mine") });
  await until(page, (root) => /^Using this file for this track .* Click anywhere to return to fullscreen\.$/.test(root.querySelector(".notice").textContent));
  assert.equal((await lyricLines(page))[0], ">Mine");
  noErrors(errors);
});

test("timed syllables of one word are drawn without a space between them", async (t) => {
  const { page, errors } = await setup(t);
  const synced = "[00:00.00] Zero\n[00:10.00] <00:10.00>moon<00:10.40>light <00:10.90>ri<00:11.20>ses<00:11.60>\n" + LRC.split("\n").slice(2).join("\n");
  await openLyrics(page, 1, { ok: true, synced, plain: null, instrumental: false });
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await page.evaluate(() => window.sim.advance(11));
  await until(page, (root) => root.querySelectorAll(".lyrics-word").length === 4);
  assert.equal(await inPlayer(page, (root) => root.querySelector("[aria-current]").textContent), "moonlight rises");
  noErrors(errors);
});

test("lyrics that run early or late can be shifted, and a clicked line still lands on its words", async (t) => {
  const { page, errors } = await setup(t);
  await openLyrics(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await inPlayer(page, (root) => root.querySelector(".btn.play").click());
  await page.evaluate(() => {
    window.sim.elapsed = 31;
    window.sim.sync();
  });
  const current = (title) => until(page, (root, arg) => root.querySelector("[aria-current]")?.textContent === arg, title);
  const timing = () => inPlayer(page, (root) => root.querySelector(".lyrics-timing").textContent);
  await current("Line 3");
  assert.equal(await timing(), "In time");
  for (let i = 0; i < 8; i += 1) {
    await inPlayer(page, (root) => root.querySelector('[aria-label="Show lyrics later"]').click());
  }
  assert.equal(await timing(), "2.0 s later");
  await current("Line 2");
  // Line 4 is written at 40 s; with the lyrics two seconds late it is sung at 42.
  await inPlayer(page, (root) => root.querySelectorAll(".lyrics-line")[4].click());
  await page.waitForTimeout(150);
  const s = await sim(page);
  assert.ok(Math.abs(s.elapsed - 42) <= 1, `elapsed ${s.elapsed}`);
  await current("Line 4");
  await inPlayer(page, (root) => root.querySelector(".lyrics-timing").click());
  assert.equal(await timing(), "In time");
  for (let i = 0; i < 12; i += 1) {
    await inPlayer(page, (root) => root.querySelector('[aria-label="Show lyrics earlier"]').click());
  }
  assert.equal(await timing(), "3.0 s earlier");
  noErrors(errors);
});

test("the current word is lit, and a hand scroll is left alone for a moment", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  const synced = "[00:00.00] Zero\n[00:10.00] <00:10.00>One <00:12.00>two <00:14.00>three <00:16.00>\n" + LRC.split("\n").slice(2).join("\n");
  await openLyrics(page, 1, { ok: true, synced, plain: null, instrumental: false });
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await page.evaluate(() => window.sim.advance(13));
  await until(page, (root) => root.querySelector(".lyrics-word.now")?.textContent === "two");
  assert.deepEqual(
    await inPlayer(page, (root) => [...root.querySelectorAll(".lyrics-word")].map((w) => `${w.className.replace("lyrics-word", "").trim()}:${w.textContent}`)),
    ["past:One", "now:two", ":three"]
  );
  assert.equal(await inPlayer(page, (root) => root.querySelector("[aria-current]").textContent), "One two three");
  await linesInView(page, ["Zero", ">One two three", "Line 2", "Line 3", "Line 4"]);
  // Scrolled by hand to the end: the next line does not pull the list back at once.
  await page.locator(".lyrics-lines").hover();
  await page.mouse.wheel(0, 600);
  await until(page, (root) => root.querySelector(".lyrics-lines").scrollTop > 150);
  await page.evaluate(() => window.sim.advance(10));
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Line 2");
  await page.waitForTimeout(300); // a smooth scroll back would be well under way
  assert.ok(await inPlayer(page, (root) => root.querySelector(".lyrics-lines").scrollTop > 150));
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".lyrics-word").length), 2, "only the current line is split into words");
  await tick(page, 3000);
  await linesInView(page, ["One two three", ">Line 2", "Line 3", "Line 4", "Line 5"]);
  noErrors(errors);
});

test("lyrics follow the audio's own position where it agrees with the bar", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await page.evaluate(() => {
    window.__audioTime = 9.2;
    document.addEventListener("scx-audio-clock", () =>
      document.dispatchEvent(new CustomEvent("scx-audio-time", { detail: window.__audioTime }))
    );
  });
  await openLyrics(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await page.evaluate(() => window.sim.advance(9));
  // The bar says 0:09 and its guess would pass 0:10 within a second; the audio says 9.2s.
  await tick(page, 1300);
  assert.equal(await inPlayer(page, (root) => root.querySelector("[aria-current]").textContent), "Line 0");
  // An audio position far from the bar is not believed.
  await page.evaluate(() => (window.__audioTime = 80));
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Line 1");
  noErrors(errors);
});

test("the player keeps its place and size whatever the title", async (t) => {
  const titles = ["A", "Two lines of a title that is long enough to wrap once on every window size", "Very long ".repeat(40).trim(), "W".repeat(300), "第三曲 · Третий трек 🎧 ประเทศไทย"];
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    for (const panel of [null, ".lyrics-toggle", ".queue-toggle"]) {
      const { page, errors } = await setup(t, { viewport, reducedMotion: "reduce" });
      await lyricsStub(page, { ok: true, synced: LRC, plain: null, instrumental: false });
      await openPlayer(page, 1);
      if (panel) {
        await clickToggle(page, panel);
        // Open and at rest: the layout differs for a frame while it applies.
        await until(page, (root) => {
          const at = (sel) => getComputedStyle(root.querySelector(sel));
          const open = root.querySelector(".player").matches(".lyrics-on, .queue-on");
          const still = [".top", ".stage"].every((sel) => root.querySelector(sel).getAnimations().length === 0);
          return open && still && at(".stage").paddingBottom === "0px";
        });
      }
      let first;
      for (const title of titles) {
        await page.evaluate((value) => {
          Object.assign(window.sim.track, { title: value, artist: value });
          window.sim.q(".playbackSoundBadge").dataset.key = ""; // redraw the badge
          window.sim.sync();
        }, title);
        await until(page, (root, want) => root.querySelector(".title").textContent === want, title);
        const boxes = await inPlayer(page, async (root) => {
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return [".art-wrap", ".meta", ".title-row", ".rail", ".controls"].map((sel) => {
            const { x, y, width, height } = root.querySelector(sel).getBoundingClientRect();
            return [sel, x, y, width, height].join(" ");
          });
        });
        first ??= boxes;
        assert.deepEqual(boxes, first, JSON.stringify({ viewport, panel, title: title.slice(0, 30) }));
        assert.equal(await inPlayer(page, (root) => root.querySelector(".title a").title), title, "the full title is in the tooltip");
      }
      noErrors(errors);
    }
  }
});

const scaleOf = (page) => inPlayer(page, (root) => Number(root.querySelector(".player").style.getPropertyValue("--scale")));

test("the player size scales the player and its lyrics together and is saved", async (t) => {
  const { page, errors } = await setup(t);
  await openLyrics(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await until(page, lyricsSettled);
  const sizes = () =>
    inPlayer(page, (root) =>
      [".art-wrap", ".rail", ".lyrics-line", ".lyrics-toggle"].map((sel) => root.querySelector(sel).getBoundingClientRect().height)
    );
  const before = await sizes();
  await inPlayer(page, (root) => {
    const size = root.querySelector("#scx-playerScale");
    size.value = "140";
    size.dispatchEvent(new Event("input", { bubbles: true }));
    size.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // It eases there rather than jumping, and the stage and lyrics stay in step.
  const steps = await inPlayer(page, async (root) => {
    const seen = [];
    for (let i = 0; i < 60; i += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      seen.push([root.querySelector(".stage"), root.querySelector(".lyrics-zone")].map((node) => node.currentCSSZoom));
    }
    return seen;
  });
  assert.ok(steps.filter(([stage]) => stage > 1.01 && stage < 1.39).length >= 3, JSON.stringify(steps));
  assert.ok(steps.every(([stage, zone]) => Math.abs(stage - zone) < 0.01), JSON.stringify(steps));
  await until(page, (root) => !root.querySelector(".player").classList.contains("sizing"));
  (await sizes()).forEach((size, i) => assert.ok(Math.abs(size / before[i] - 1.4) < 0.02, `${i}: ${before[i]} -> ${size}`));
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerScale === 140);
  // The lyrics still scroll to the right place.
  await page.evaluate(() => window.sim.advance(35));
  await until(page, (root) => root.querySelector("[aria-current]")?.textContent === "Line 3");
  await linesInView(page, ["Line 2", ">Line 3", "Line 4", "Line 5", "Line 6"]);
  await inPlayer(page, (root) => root.querySelector(".reset").click());
  assert.equal(await scaleOf(page), 1);
  noErrors(errors);
});

test("an enlarged player never outgrows the window", async (t) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 700 }, { width: 600, height: 900 }, { width: 390, height: 844 }]) {
    const { page, errors } = await setup(t, { viewport, reducedMotion: "reduce", settings: { enabled: true, playerScale: 200 } });
    await openLyrics(page);
    await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
    await until(page, (root) => getComputedStyle(root.querySelector(".stage")).flexGrow === "0");
    const box = await inPlayer(page, (root) => {
      const fg = root.querySelector(".fg");
      return {
        scrollW: fg.scrollWidth,
        clientW: fg.clientWidth,
        scrollH: fg.scrollHeight,
        clientH: fg.clientHeight,
        // The size hint sits right after the Player size slider.
        hint: root.querySelector(".field + .hint:not([hidden])")?.textContent,
      };
    });
    const scale = await scaleOf(page);
    const tag = JSON.stringify({ viewport, scale, box });
    assert.ok(scale >= 1 && scale < 2, tag);
    assert.ok(box.scrollW <= box.clientW, tag);
    assert.ok(scale === 1 || box.scrollH <= box.clientH, tag);
    assert.equal(box.hint, `This window has room for ${Math.floor(scale * 100)}%.`, tag);
    noErrors(errors);
  }
  // Follows the window when it is resized.
  const { page } = await setup(t, { settings: { enabled: true, playerScale: 150 } });
  await openPlayer(page, 1);
  assert.equal(await scaleOf(page), 1.5);
  await page.setViewportSize({ width: 1000, height: 600 });
  await until(page, (root) => Number(root.querySelector(".player").style.getPropertyValue("--scale")) < 1.2);
});

test("a queue row lands where it is dropped in an enlarged player", async (t) => {
  // Tall enough that the drop is clear of the list's edge, where a held row scrolls it.
  const { page, errors } = await setup(t, { viewport: { width: 1440, height: 1000 }, settings: { enabled: true, playerScale: 140 } });
  await openQueue(page, 8, 3);
  await page.waitForFunction(() => window.sim.queueSettled);
  await page.locator(".queue-history").click();
  await inPlayer(page, (root) => (root.querySelector(".queue-list").scrollTop = 0));
  await until(page, queueFilled);
  assert.equal(await scaleOf(page), 1.4);
  await dragRow(page, 2, 4);
  // The held row stays under the pointer.
  const target = await inPlayer(page, (root) => {
    const list = root.querySelector(".queue-list").getBoundingClientRect();
    const row = root.querySelector(".queue-row.dragging").getBoundingClientRect();
    return (row.top - list.top) / row.height;
  });
  assert.ok(Math.abs(target - 3) < 0.1, `row offset ${target}`);
  await page.mouse.up();
  assert.deepEqual(await nativeOrder(page), [1, 3, 4, 2, 5, 6, 7, 8]);
  noErrors(errors);
});

test("lyrics ask for no frames while paused and leave nothing behind", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerLyrics: true, playerMotion: "none" } });
  await lyricsStub(page, { ok: true, synced: LRC, plain: null, instrumental: false });
  await load(page, 1);
  let baseline;
  for (let i = 0; i < 4; i += 1) {
    await clickLauncher(page);
    await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
    await page.evaluate(() => window.__scxPlayer.controller.close());
    await page.waitForFunction(() => !document.getElementById("scx-player-host"));
    const nodes = await page.evaluate(() => document.getElementsByTagName("*").length);
    baseline ??= nodes;
    assert.equal(nodes, baseline);
  }
  await clickLauncher(page);
  await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
  await page.evaluate(() => window.sim.toggle());
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    window.__raf = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) => {
      window.__raf += 1;
      return raf(fn);
    };
  });
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__raf), 0, "paused: no frames");
  await page.evaluate(() => window.sim.toggle());
  await page.waitForFunction(() => window.__raf > 3);
  await page.evaluate(() => window.__scxPlayer.controller.close());
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await page.evaluate(() => (window.__raf = 0));
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__raf), 0, "closed: no frames");
  noErrors(errors);
});

test("the open lyrics fit every window size below the player", async (t) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 700 }, { width: 600, height: 900 }, { width: 390, height: 780 }]) {
    const { page, errors } = await setup(t, { viewport, reducedMotion: "reduce" });
    await lyricsStub(page, {
      ok: true,
      synced: LRC.replace("Line 0", "A very long lyric line that keeps going well past the width of a narrow window, on and on and on"),
      plain: null,
      instrumental: false,
    });
    await openPlayer(page, 1);
    await clickToggle(page, ".lyrics-toggle");
    await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
    await until(page, lyricsSettled);
    const box = await inPlayer(page, (root) => {
      const rect = (sel) => root.querySelector(sel).getBoundingClientRect();
      const fg = root.querySelector(".fg");
      return {
        metaBottom: rect(".meta").bottom,
        linesTop: rect(".lyrics-lines").top,
        linesBottom: rect(".lyrics-lines").bottom,
        stageBottom: rect(".lyrics-zone").top,
        footTop: rect(".lyrics-foot").top,
        footBottom: rect(".lyrics-foot").bottom,
        scrollH: fg.scrollHeight,
        clientH: fg.clientHeight,
        scrollW: fg.scrollWidth,
        clientW: fg.clientWidth,
        widest: Math.max(...[...root.querySelectorAll(".lyrics-line")].map((b) => b.getBoundingClientRect().right)),
      };
    });
    const tag = JSON.stringify({ viewport, box });
    assert.ok(box.linesTop >= box.metaBottom, tag);
    assert.ok(Math.abs(box.linesTop - box.stageBottom - (box.footTop - box.linesBottom)) < 1.5, `halfway between the player and the source ${tag}`);
    assert.ok(box.scrollW <= box.clientW && box.widest <= viewport.width, tag);
    assert.ok(box.footBottom <= box.scrollH + 1, tag);
    if (viewport.height >= 900 && viewport.width >= 1024) {
      assert.ok(box.scrollH <= box.clientH, tag);
    }
    noErrors(errors);
  }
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

test("popup idle switch and delay stay usable with the player button off", async (t) => {
  const { page, errors } = await popup(t, { settings: { enabled: true, playerEnabled: false, playerAutoOpen: true } });
  assert.equal(await page.isChecked("#player-enabled"), false);
  assert.equal(await page.isEnabled("#player-auto-open"), true);
  assert.equal(await page.isChecked("#player-auto-open"), true);
  assert.equal(await page.isVisible("#player-auto-open-delay"), true);
  await page.selectOption("#player-auto-open-delay", "2");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerAutoOpenDelay === 2);
  noErrors(errors);
});

test("popup idle switch shows the delay, writes both settings and fits 800×600", async (t) => {
  const { page, errors } = await popup(t);
  assert.equal(await page.isChecked("#player-auto-open"), false);
  assert.equal(await page.isVisible("#player-auto-open-delay"), false);
  await page.click('label[for="player-auto-open"]');
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings?.playerAutoOpen === true);
  assert.equal(await page.evaluate(() => window.__stub.permissionRequests || 0), 0, "no permission is needed");
  assert.equal(await page.isVisible("#player-auto-open-delay"), true);
  assert.equal(await page.inputValue("#player-auto-open-delay"), "5");
  await page.selectOption("#player-auto-open-delay", "10");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerAutoOpenDelay === 10);
  assert.deepEqual(
    await page.$$eval("#player-auto-open-delay option", (options) => options.map((option) => option.textContent)),
    ["1 min", "2 min", "5 min", "10 min", "15 min", "30 min"]
  );
  await page.selectOption("#player-auto-open-delay", { label: "1 min" });
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerAutoOpenDelay === 1);
  const size = await page.evaluate(() => ({ h: document.body.scrollHeight, w: document.body.scrollWidth }));
  assert.ok(size.h <= 600 && size.w <= 800, JSON.stringify(size));
  noErrors(errors);
});

test("popup enhanced bar switch writes enhancedPlayerBar and fits 800×600", async (t) => {
  const { page, errors } = await popup(t);
  assert.equal(await page.isChecked("#enhanced-player-bar"), true);
  await page.click('label[for="enhanced-player-bar"]');
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.enhancedPlayerBar === false);
  const size = await page.evaluate(() => ({ h: document.body.scrollHeight, w: document.body.scrollWidth }));
  assert.ok(size.h <= 600 && size.w <= 800, JSON.stringify(size));
  if (process.env.SCX_SHOT) await page.screenshot({ path: process.env.SCX_SHOT });
  noErrors(errors);
});

/** A real click on an element of the player, so file choosers are allowed to open. */
async function clickInPlayer(page, selector) {
  const [x, y] = await inPlayer(
    page,
    (root, _h, sel) => {
      const r = root.querySelector(sel).getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    },
    selector
  );
  await page.mouse.click(x, y);
}

/** Opens the player's Visuals panel with a real click. */
async function openVisualsPanel(page) {
  await clickInPlayer(page, '[aria-controls="scx-visuals"]');
  await page.waitForFunction(() => !document.getElementById("scx-player-host").shadowRoot.querySelector(".editor").hidden);
}

/** The same in a player that is really fullscreen: once its entrance and the panel's have played. */
async function openVisualsPanelInFullscreen(page) {
  await page.waitForFunction(() => document.fullscreenElement?.id === "scx-player-host");
  await page.waitForFunction(() => !document.getElementById("scx-player-host").hasAttribute("data-fs-wait"));
  await openVisualsPanel(page);
  await page.waitForTimeout(500);
}

/** Chooses a file through the panel: `selector` is what opens the chooser. */
async function chooseImage(page, selector, file) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), clickInPlayer(page, selector)]);
  await chooser.setFiles(file);
}

const imageStatus = (page) =>
  inPlayer(page, (root) => {
    const el = root.querySelector(".image-status");
    return { text: el.textContent, tone: el.dataset.tone || null };
  });

test("picking Image with none saved opens the file chooser and stores a flattened, resized JPEG with no file name", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await openVisualsPanel(page);
  const big = await makeArtwork(browser, { label: "BIG", size: 3000 });
  await chooseImage(page, ".thumb-image", { name: "my-holiday-photo.png", mimeType: "image/png", buffer: big });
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
  await page.waitForFunction(() => {
    const root = document.getElementById("scx-player-host").shadowRoot;
    return !root.querySelector(".image-row").hidden && root.querySelector(".image-btn").textContent === "Replace";
  });
  assert.match((await imageStatus(page)).text, /Saved/);
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".image-btn")[1].hidden), false, "Remove shows");
  noErrors(errors);
});

test("the file dialog ending fullscreen does not close the player; Escape still does", async (t) => {
  const { page, errors } = await setup(t);
  const isOpen = () => page.evaluate(() => Boolean(document.getElementById("scx-player-host")));
  await load(page, 0);
  await page.click("[data-scx-player-launcher]");
  await openVisualsPanelInFullscreen(page);
  // Chrome leaves fullscreen as its file dialog opens.
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), clickInPlayer(page, ".thumb-image")]);
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.waitForTimeout(200);
  assert.equal(await isOpen(), true, "the player outlives the dialog's fullscreen exit");
  // Minutes may pass in the dialog: by then the browser no longer takes the click as a reason for fullscreen.
  await page.evaluate(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError("no user activation"));
  });
  await chooser.setFiles({ name: "photo.png", mimeType: "image/png", buffer: await makeArtwork(browser, { label: "F" }) });
  // A page can't return to fullscreen unasked: the player says how to. Read first:
  // the notice goes away after a few seconds, and saving the image may take longer.
  await until(page, (root) => /Click anywhere to return to fullscreen/.test(root.querySelector(".notice").textContent));
  await page.waitForFunction(() => window.__stub.stores.local.scxPlayerImage);
  await until(page, (root) => root.querySelector(".image-status").textContent === "Saved.");
  assert.equal(await isOpen(), true);
  assert.equal(await page.evaluate(() => document.fullscreenElement), null);
  // Escape still closes it.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  noErrors(errors);
});

/** The player as it is after a file dialog ended its fullscreen: waiting for a click or key press. */
async function afterFileDialog(t, settings) {
  const { page, errors } = await setup(t, { settings: { enabled: true, ...settings } });
  await lyricsStub(page, { ok: true, synced: LRC, plain: null, instrumental: false });
  if (settings.playerQueue) {
    await page.evaluate(() => window.sim.fillQueue(12, 1));
  }
  await load(page, 1);
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.fullscreenElement);
  // Chrome leaves fullscreen for its dialog, and by its end the click that opened it no longer counts.
  await page.evaluate(() => {
    const real = Element.prototype.requestFullscreen;
    window.__allow = false;
    Element.prototype.requestFullscreen = function (options) {
      return window.__allow ? real.call(this, options).then(() => void window.dispatchEvent(new Event("resize"))) : Promise.reject(new TypeError("no user activation"));
    };
  });
  const zone = settings.playerQueue ? "" : ".lyrics-zone ";
  const open = async () => {
    if (settings.playerQueue) {
      await clickInPlayer(page, ".thumb-image");
    } else {
      await clickInPlayer(page, ".lyrics-file");
    }
  };
  const cancel = async () => {
    await inPlayer(page, (root, host, sel) => root.querySelector(sel).dispatchEvent(new Event("cancel")), `${zone}input[type="file"]`);
    await until(page, (root) => /Click anywhere to return to fullscreen\.$/.test(root.querySelector(".notice").textContent));
    await inPlayer(page, (root) => (root.querySelector(".notice").textContent = ""));
  };
  if (settings.playerQueue) {
    await openVisualsPanelInFullscreen(page);
  } else {
    await until(page, (root) => root.querySelectorAll(".lyrics-line").length > 0);
    await until(page, lyricsSettled);
  }
  await Promise.all([page.waitForEvent("filechooser"), open()]);
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.waitForTimeout(200);
  await cancel();
  return { page, errors, open, cancel, allow: () => page.evaluate(() => (window.__allow = true)) };
}
const isFullscreen = (page) => page.evaluate(() => Boolean(document.fullscreenElement));
const backInFullscreen = (page) => page.waitForFunction(() => document.fullscreenElement, null, { timeout: 2000 });

test("after a file dialog ended fullscreen, one click or key press brings it back", async (t) => {
  for (const act of [
    (page) => page.mouse.click(720, 860),
    async (page) => {
      await clickInPlayer(page, ".lyrics-toggle");
      assert.equal(await inPlayer(page, (root) => root.querySelector(".lyrics-toggle").getAttribute("aria-expanded")), "false", "the button still works");
    },
    (page) => page.keyboard.press("ArrowDown"),
  ]) {
    const { page, errors, open, cancel, allow } = await afterFileDialog(t, { playerLyrics: true });
    // A second dialog opens while the player still waits to go back.
    await Promise.all([page.waitForEvent("filechooser"), open()]);
    await cancel();
    await allow();
    await act(page);
    await backInFullscreen(page);
    // From here on it is an ordinary fullscreen player: leaving it closes it.
    await page.evaluate(() => document.exitFullscreen());
    await page.waitForFunction(() => !document.getElementById("scx-player-host"));
    noErrors(errors);
  }
});

test("Space presses the focused button in a player as sealed as the real one", async (t) => {
  const { page, errors } = await setup(t);
  await page.evaluate(() => {
    window.__scxPlayer.testShadowMode = "closed";
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      return (window.__root = attach.call(this, init));
    };
  });
  await load(page, 0);
  await clickLauncher(page);
  await page.waitForFunction(() => window.__root?.querySelector(".player"));
  assert.equal(await page.evaluate(() => document.getElementById("scx-player-host").shadowRoot), null, "sealed");
  await page.keyboard.press("Tab"); // focus moves by keyboard from here on
  await page.evaluate(() => window.__root.querySelector(".btn.sleep").focus());
  await page.keyboard.press("Space");
  assert.equal(await page.evaluate(() => window.__root.querySelector(".sleep-menu").hidden), false, "it opens the menu");
  assert.equal((await counts(page)).toggle, 0, "and does not pause the music");
  await page.keyboard.press("Escape");
  const [x, y] = await page.evaluate(() => {
    const r = window.__root.querySelector(".lyrics-toggle").getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  await page.mouse.click(x, y);
  await page.keyboard.press("Space");
  assert.equal((await counts(page)).toggle, 1, "after a mouse click on a button it still plays and pauses");
  assert.equal(await page.evaluate(() => window.__root.querySelector(".lyrics-toggle").getAttribute("aria-expanded")), "true");
  // Coming back from another window gives the same button its focus anew, after a key press.
  await page.evaluate(() => {
    const button = window.__root.activeElement;
    button.blur();
    button.focus();
  });
  await page.keyboard.press("Space");
  assert.equal((await counts(page)).toggle, 2, "and still does after a window switch");
  assert.equal(await page.evaluate(() => window.__root.querySelector(".lyrics-toggle").getAttribute("aria-expanded")), "true");
  // Space means nothing to a slider, so it plays and pauses there too.
  await page.keyboard.press("Tab");
  await page.evaluate(() => window.__root.querySelector('[role="slider"]').focus());
  await page.keyboard.press("Space");
  assert.equal((await counts(page)).toggle, 3, "on the seek bar it plays and pauses");
  noErrors(errors);
});

test("waiting to return to fullscreen, Space on a file button still opens its dialog", async (t) => {
  const { page, errors, cancel, allow } = await afterFileDialog(t, { playerLyrics: true });
  await page.keyboard.press("Tab"); // focus moves by keyboard from here on
  await page.waitForTimeout(5200); // the earlier presses no longer count, as after a real dialog
  await allow();
  await inPlayer(page, (root) => root.querySelector(".lyrics-file").focus());
  // The dialog opens only if the key press still counts when the input is asked for it.
  await inPlayer(page, (root) =>
    root.querySelector('.lyrics-zone input[type="file"]').addEventListener("click", () => (window.__asked = navigator.userActivation.isActive))
  );
  await page.keyboard.press("Space");
  await page.waitForFunction(() => window.__asked !== undefined);
  assert.equal(await page.evaluate(() => window.__asked), true, "the press is left for the dialog");
  assert.equal(await isFullscreen(page), false);
  await inPlayer(page, (root) => root.querySelector('.lyrics-zone input[type="file"]').dispatchEvent(new Event("cancel")));
  await page.mouse.click(720, 860);
  await backInFullscreen(page);
  noErrors(errors);
});

test("waiting to return to fullscreen, Shift+Space on a clicked file button is left for its dialog", async (t) => {
  const { page, errors, allow } = await afterFileDialog(t, { playerLyrics: true });
  await page.waitForTimeout(5200);
  await allow();
  await inPlayer(page, (root) => {
    root.querySelector('.lyrics-zone input[type="file"]').addEventListener("click", () => (window.__asked = navigator.userActivation.isActive));
    root.querySelector(".lyrics-file").focus();
  });
  await page.keyboard.press("Shift+Space");
  await page.waitForFunction(() => window.__asked !== undefined);
  assert.equal(await page.evaluate(() => window.__asked), true, "the press is left for the dialog");
  noErrors(errors);
});

test("waiting to return to fullscreen, a click that opens a menu leaves it open", async (t) => {
  const { page, errors, allow } = await afterFileDialog(t, { playerQueue: true });
  await page.keyboard.press("Escape"); // the Visuals panel
  await allow();
  await until(page, (root) => root.querySelector("#scx-visuals").hidden);
  await openRowMenu(page, "Queued track 3");
  await page.waitForTimeout(700);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".track-menu").hidden), false, "the menu stays");
  await page.keyboard.press("Escape");
  await page.mouse.click(720, 20);
  await backInFullscreen(page);
  noErrors(errors);
});

test("waiting to return to fullscreen, picking the Image background still opens its dialog", async (t) => {
  const { page, errors, allow } = await afterFileDialog(t, { playerLyrics: true });
  await openVisualsPanel(page);
  await page.waitForTimeout(5200); // the earlier presses no longer count, as after a real dialog
  await allow();
  await inPlayer(page, (root) =>
    root.querySelector('.editor input[type="file"]').addEventListener("click", () => (window.__asked = navigator.userActivation.isActive))
  );
  const chooser = page.waitForEvent("filechooser");
  await inPlayer(page, (root) => root.querySelector('.editor input[value="image"]').closest("label").setAttribute("data-test-image", ""));
  await clickInPlayer(page, "[data-test-image]");
  await page.waitForFunction(() => window.__asked !== undefined);
  assert.equal(await page.evaluate(() => window.__asked), true, "the click is left for the dialog");
  await chooser;
  assert.equal(await isFullscreen(page), false);
  await inPlayer(page, (root) => root.querySelector('.editor input[type="file"]').dispatchEvent(new Event("cancel")));
  await backInFullscreen(page);
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  noErrors(errors);
});

test("Space presses a queue row reached by keyboard that had to be drawn first", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 60);
  await until(page, settled);
  // SoundCloud draws the rows it is scrolled to only when let, as on a busy page.
  await page.evaluate(() => {
    const held = [];
    window.addEventListener("scroll", (event) => {
      if (event.isTrusted) {
        event.stopImmediatePropagation();
        held.push(event.target);
      }
    }, true);
    window.__draw = () => held.splice(0).forEach((target) => target.dispatchEvent(new Event("scroll")));
  });
  // The last drawn row's menu button, clicked: once the menu is closed the focus is the mouse's.
  const last = await inPlayer(page, (root) => Math.max(...[...root.querySelectorAll(".queue-row")].map((r) => Number(r.getAttribute("aria-posinset")))));
  const row = page.locator(`.queue-row[aria-posinset="${last}"]`);
  await row.hover();
  await row.locator(".queue-more").click();
  await until(page, (root) => !root.querySelector(".track-menu").hidden);
  await page.keyboard.press("Escape");
  await until(page, (root) => root.querySelector(".track-menu").hidden && root.activeElement?.classList.contains("queue-more"));
  const before = (await counts(page)).toggle;
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__draw());
  await until(page, (root, n) => root.activeElement?.closest(".queue-row")?.getAttribute("aria-posinset") === String(n), last + 1);
  // Pressed is what the browser does with a Space the player leaves alone.
  await inPlayer(page, (root) => root.activeElement.addEventListener("click", () => (window.__pressed = true)));
  await page.keyboard.press("Space");
  assert.equal(await page.evaluate(() => window.__pressed), true, "the row is pressed");
  assert.equal((await counts(page)).toggle, before, "and the music is not paused");
  noErrors(errors);
});

test("Space plays and pauses on a button whose clicked menu or panel was walked by keyboard", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 12);
  await until(page, settled);
  const expanded = (sel) => inPlayer(page, (root, _h, s) => root.querySelector(s).getAttribute("aria-expanded"), sel);
  const toggles = async () => (await counts(page)).toggle;
  let before = await toggles();
  // The sleep timer menu, opened with the mouse: its arrows do not make the button the keyboard's.
  await clickToggle(page, ".btn.sleep");
  assert.equal(await expanded(".btn.sleep"), "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await until(page, (root) => root.activeElement?.classList.contains("sleep"));
  await page.keyboard.press("Space");
  await page.waitForTimeout(100);
  assert.equal(await expanded(".btn.sleep"), "false", "the sleep menu stays closed");
  assert.equal((await toggles()) - before, 1, "and the music is paused");
  // A track's menu.
  before = await toggles();
  await openRowMenu(page, "Queued track 3");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await until(page, (root) => root.activeElement?.classList.contains("queue-more"));
  await page.keyboard.press("Space");
  await page.waitForTimeout(100);
  assert.equal(await inPlayer(page, (root) => root.querySelector('.queue-more[aria-expanded="true"]')), null, "the track menu stays closed");
  assert.equal((await toggles()) - before, 1);
  // The Visuals panel.
  before = await toggles();
  await openVisualsPanel(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await until(page, (root) => root.activeElement?.getAttribute("aria-controls") === "scx-visuals");
  await page.keyboard.press("Space");
  await page.waitForTimeout(100);
  assert.equal(await expanded('[aria-controls="scx-visuals"]'), "false", "the Visuals panel stays closed");
  assert.equal((await toggles()) - before, 1);
  // Reached by keyboard, the button still opens its menu, also after the arrows in it.
  before = await toggles();
  await page.keyboard.press("Tab");
  await inPlayer(page, (root) => root.querySelector(".btn.sleep").focus());
  await page.keyboard.press("Space");
  assert.equal(await expanded(".btn.sleep"), "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Space");
  assert.equal(await expanded(".btn.sleep"), "true", "opened by keyboard, it opens again");
  await page.keyboard.press("Escape");
  await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').focus());
  await page.keyboard.press("Space");
  assert.equal(await expanded('[aria-controls="scx-visuals"]'), "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  assert.equal(await expanded('[aria-controls="scx-visuals"]'), "false");
  await page.keyboard.press("Space");
  assert.equal(await expanded('[aria-controls="scx-visuals"]'), "true", "and so does the panel");
  assert.equal(await toggles(), before);
  noErrors(errors);
});

test("Space and Enter wait for a queue row that is still to be drawn, and leave the old one alone", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 60);
  await until(page, settled);
  // SoundCloud draws the rows it is scrolled to only when let, as on a busy page.
  await page.evaluate(() => {
    const held = [];
    window.addEventListener("scroll", (event) => {
      if (event.isTrusted) {
        event.stopImmediatePropagation();
        held.push(event.target);
      }
    }, true);
    window.__draw = () => held.splice(0).forEach((target) => target.dispatchEvent(new Event("scroll")));
  });
  // The last drawn row, reached by keyboard.
  const last = await inPlayer(page, (root) => Math.max(...[...root.querySelectorAll(".queue-row")].map((r) => Number(r.getAttribute("aria-posinset")))));
  await page.keyboard.press("Tab");
  await inPlayer(page, (root, _h, n) => root.querySelector(`.queue-row[aria-posinset="${n}"] button`).focus(), last);
  await inPlayer(page, (root) => root.activeElement.addEventListener("click", () => (window.__old = (window.__old || 0) + 1)));
  const before = (await counts(page)).toggle;
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(100);
  assert.equal(await inPlayer(page, (root) => root.activeElement.closest(".queue-row").getAttribute("aria-posinset")), String(last), "the next row is not drawn yet");
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__old ?? 0), 0, "the row left behind is not pressed");
  assert.equal((await counts(page)).toggle, before, "and the music is not paused");
  await page.evaluate(() => window.__draw());
  await until(page, (root, n) => root.activeElement?.closest(".queue-row")?.getAttribute("aria-posinset") === String(n), last + 1);
  // Counted but not let through: a played track leaves the queue, and on a busy computer Enter then finds another row.
  await inPlayer(page, (root) => {
    const button = root.activeElement;
    root.addEventListener("click", (event) => {
      event.stopPropagation();
      if (event.target === button) window.__new = (window.__new || 0) + 1;
    }, true);
  });
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => window.__new), 2, "once drawn, the row is pressed by both");
  assert.equal(await page.evaluate(() => window.__old ?? 0), 0);
  noErrors(errors);
});

test("a queue row the listener moved on to takes Space and Enter, and keeps the focus", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page, 60);
  await until(page, settled);
  await page.evaluate(() => {
    window.__inView = (root) => {
      const list = root.querySelector(".queue-list").getBoundingClientRect();
      return [...root.querySelectorAll(".queue-row")]
        .filter((row) => row.getBoundingClientRect().top > list.top + 10 && row.getBoundingClientRect().bottom < list.bottom - 10)
        .map((row) => Number(row.getAttribute("aria-posinset")))
        .sort((a, b) => a - b);
    };
  });
  const menuOpen = () => inPlayer(page, (root) => root.querySelector('.queue-more[aria-expanded="true"]') !== null);
  const focusedRow = () => inPlayer(page, (root) => root.activeElement?.closest(".queue-row")?.getAttribute("aria-posinset") ?? null);
  const onRow = (n) => until(page, (root, at) => root.activeElement?.closest(".queue-row")?.getAttribute("aria-posinset") === String(at), n);
  const clickMore = async (n) => {
    const row = page.locator(`.queue-row[aria-posinset="${n}"]`);
    await row.hover({ timeout: 4000 });
    await row.locator(".queue-more").click({ timeout: 4000 });
    await until(page, (root) => root.querySelector('.queue-more[aria-expanded="true"]'));
    await page.keyboard.press("Escape");
    await onRow(n);
  };
  // The focused row scrolls out of what SoundCloud draws: the player waits to put the focus back at its place.
  await clickMore(2);
  const box = await page.locator(".queue-list").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 2400);
  await until(page, (root) => !root.querySelector('.queue-row[aria-posinset="2"]') && root.activeElement === root.querySelector(".player"));
  await until(page, (root) => window.__inView(root).length > 1);
  // The listener goes on to a row in view instead.
  const shown = (await inPlayer(page, (root) => window.__inView(root)))[1];
  await clickMore(shown);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  assert.equal(await menuOpen(), true, "Enter opens its menu");
  await page.keyboard.press("Escape");
  await onRow(shown);

  // The same after a move by keyboard to a row still to be drawn, and a click on another row meanwhile.
  await page.evaluate(() => {
    const held = [];
    window.addEventListener("scroll", (event) => {
      if (event.isTrusted) {
        event.stopImmediatePropagation();
        held.push(event.target);
      }
    }, true);
    window.__draw = () => held.splice(0).forEach((target) => target.dispatchEvent(new Event("scroll")));
  });
  const last = await inPlayer(page, (root) => Math.max(...[...root.querySelectorAll(".queue-row")].map((r) => Number(r.getAttribute("aria-posinset")))));
  await inPlayer(page, (root, _h, n) => root.querySelector(`.queue-row[aria-posinset="${n}"] button`).focus({ preventScroll: true }), last);
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(100);
  assert.equal(await focusedRow(), String(last), "the next row is not drawn yet");
  const other = (await inPlayer(page, (root) => window.__inView(root)))[0];
  assert.ok(other && other !== last, `a row in view: ${other}`);
  await clickMore(other);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  assert.equal(await menuOpen(), true, "Enter opens the menu of the row clicked meanwhile");
  await page.keyboard.press("Escape");
  await onRow(other);
  await page.evaluate(() => window.__draw());
  await page.waitForTimeout(400);
  assert.equal(await focusedRow(), String(other), "and the row drawn late does not take the focus");
  noErrors(errors);
});

test("Shift+Space plays and pauses where no button has the focus", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await page.mouse.click(720, 860); // empty space: the focus is the player's
  assert.equal(await inPlayer(page, (root) => root.activeElement === root.querySelector(".player")), true);
  await page.keyboard.press("Shift+Space");
  await page.waitForFunction(() => window.sim.counts.toggle === 1);
  // Space means nothing to a slider, with Shift or without.
  await page.keyboard.press("Tab");
  await inPlayer(page, (root) => root.querySelector('[role="slider"]').focus());
  await page.keyboard.press("Shift+Space");
  await page.waitForFunction(() => window.sim.counts.toggle === 2);
  // With the focus lost to the page.
  await inPlayer(page, (root) => root.activeElement.blur());
  await page.keyboard.press("Shift+Space");
  await page.waitForFunction(() => window.sim.counts.toggle === 3);
  assert.equal((await counts(page)).hotkey, 0, "SoundCloud's own shortcut never sees it");
  // The browser presses a focused button with Shift+Space, however it got the focus: that is left to it.
  await clickInPlayer(page, '[aria-label="Next track"]');
  await page.keyboard.press("Shift+Space");
  await page.waitForTimeout(100);
  assert.deepEqual([(await counts(page)).next, (await counts(page)).toggle], [2, 3]);
  noErrors(errors);
});

test("waiting to return to fullscreen, Shift+Space with no button focused brings it back", async (t) => {
  const { page, errors, allow } = await afterFileDialog(t, { playerLyrics: true });
  await inPlayer(page, (root) => root.querySelector(".player").focus());
  await allow();
  // Shift stays down: its own release would count as a key press too.
  await page.keyboard.down("Shift");
  await page.keyboard.press("Space");
  await backInFullscreen(page);
  await page.keyboard.up("Shift");
  noErrors(errors);
});

test("who a Space press belongs to is settled when it goes down", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await page.evaluate(() => {
    window.__ups = [];
    document.getElementById("scx-player-host").addEventListener("keyup", (event) => event.key === " " && window.__ups.push(event.defaultPrevented));
  });
  const lastUp = () => page.evaluate(() => window.__ups.at(-1));
  // Shift let go first, on a clicked button: the browser's press of it still happens.
  await clickInPlayer(page, ".queue-toggle");
  await inPlayer(page, (root) => root.querySelector(".queue-toggle").addEventListener("click", () => (window.__presses = (window.__presses || 0) + 1)));
  const before = await counts(page);
  const pressed = async () => [await page.evaluate(() => window.__presses || 0), (await counts(page)).toggle - before.toggle];
  await page.keyboard.down("Shift");
  await page.keyboard.down("Space");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Space");
  await page.waitForTimeout(100);
  assert.deepEqual(await pressed(), [1, 0], "the button is pressed");
  // Space alone on the same button plays and pauses, also with Shift added before its release.
  await page.keyboard.down("Space");
  await page.keyboard.down("Shift");
  await page.keyboard.up("Space");
  await page.keyboard.up("Shift");
  await page.waitForTimeout(100);
  assert.deepEqual(await pressed(), [1, 1], "it plays or pauses, and presses nothing");
  assert.equal(await lastUp(), true, "the release is the player's too ");
  // The focus moves on while the key is down: the release still goes with its press.
  await page.keyboard.press("Tab"); // by keyboard from here on
  await inPlayer(page, (root) => root.querySelector(".player").focus());
  await page.keyboard.down("Space");
  await inPlayer(page, (root) => root.querySelector('.queue-toggle').focus());
  await page.keyboard.up("Space");
  await page.waitForTimeout(100);
  assert.deepEqual(await pressed(), [1, 2]);
  assert.equal(await lastUp(), true, "a press that played is not left to the button the focus went to");
  await page.keyboard.down("Space");
  await inPlayer(page, (root) => root.querySelector(".player").focus());
  await page.keyboard.up("Space");
  assert.equal(await lastUp(), false, "a press on a button is not taken from it on release");
  // A release whose press never reached the player is judged as it comes, as before.
  await page.keyboard.up("Space");
  assert.equal(await lastUp(), true);
  await inPlayer(page, (root) => root.querySelector('.queue-toggle').focus());
  await page.keyboard.up("Space");
  assert.equal(await lastUp(), false);
  assert.equal((await counts(page)).hotkey, 0);
  noErrors(errors);
});

test("waiting to return to fullscreen, a Space release goes by what its press did", async (t) => {
  for (const act of [
    // Space alone on a clicked button, Shift added before its release.
    async (page) => {
      await page.keyboard.down("Space");
      await page.keyboard.down("Shift");
      await page.keyboard.up("Space");
    },
    // A release whose press never reached the player.
    async (page) => {
      await inPlayer(page, (root) => root.querySelector(".player").focus());
      await page.keyboard.up("Space");
    },
    // A press on a button that the window lost, as to a file dialog: the next release is not taken for its own.
    async (page) => {
      await page.keyboard.press("Tab");
      await inPlayer(page, (root) => root.querySelector(".lyrics-toggle").focus());
      await page.keyboard.down("Space");
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await inPlayer(page, (root) => root.querySelector(".player").focus());
      await page.keyboard.up("Space");
    },
  ]) {
    const { page, errors, allow } = await afterFileDialog(t, { playerLyrics: true });
    await clickInPlayer(page, ".lyrics-toggle");
    await page.waitForTimeout(300); // the click has had its try
    await allow();
    await page.waitForTimeout(300);
    assert.equal(await isFullscreen(page), false);
    await act(page);
    await backInFullscreen(page);
    await page.keyboard.up("Shift");
    noErrors(errors);
  }
});

test("a dismissed file dialog leaves the player closing on a fullscreen exit as before", async (t) => {
  const { page, errors } = await setup(t);
  await load(page, 0);
  await page.click("[data-scx-player-launcher]");
  await openVisualsPanelInFullscreen(page);
  await Promise.all([page.waitForEvent("filechooser"), clickInPlayer(page, ".thumb-image")]);
  await inPlayer(page, (root) => root.querySelector('input[type="file"]').dispatchEvent(new Event("cancel")));
  assert.ok(await page.evaluate(() => Boolean(document.getElementById("scx-player-host"))));
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  noErrors(errors);
});

test("the panel rejects fake, oversized or failing images and keeps the previous one", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerBackground: "image" } });
  await openPlayer(page, 0);
  await openVisualsPanel(page);
  const good = art.get("fixtureC");
  await chooseImage(page, ".image-btn", { name: "a.png", mimeType: "image/png", buffer: good });
  await page.waitForFunction(() => window.__stub.stores.local.scxPlayerImage);
  const first = (await localImage(page)).data;
  const status = async (pattern) => {
    await page.waitForFunction(
      (source) => new RegExp(source).test(document.getElementById("scx-player-host").shadowRoot.querySelector(".image-status").textContent),
      pattern.source
    );
    assert.equal((await imageStatus(page)).tone, "error");
  };

  await chooseImage(page, ".image-btn", {
    name: "b.png",
    mimeType: "image/png",
    buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
  });
  await status(/JPEG, PNG or WebP/);

  const huge = Buffer.concat([good.subarray(0, 16), Buffer.alloc(11 * 1024 * 1024)]);
  await chooseImage(page, ".image-btn", { name: "c.png", mimeType: "image/png", buffer: huge });
  await status(/10 MB/);

  const corrupt = Buffer.concat([good.subarray(0, 16), Buffer.alloc(2000, 7)]);
  await chooseImage(page, ".image-btn", { name: "d.png", mimeType: "image/png", buffer: corrupt });
  await status(/could not be read/);

  await page.evaluate(() => {
    window.__stub.failNextSet = "local";
  });
  await chooseImage(page, ".image-btn", { name: "e.png", mimeType: "image/png", buffer: art.get("fixtureA") });
  await status(/previous image is kept/);

  assert.equal((await localImage(page)).data, first);
  noErrors(errors);
});

test("Remove in the panel deletes the image; the synced background preference stays", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerBackground: "image" } });
  await openPlayer(page, 0);
  await openVisualsPanel(page);
  await chooseImage(page, ".image-btn", { name: "a.png", mimeType: "image/png", buffer: art.get("fixtureC") });
  await page.waitForFunction(() => window.__stub.stores.local.scxPlayerImage);
  await page.waitForFunction(() => !document.getElementById("scx-player-host").shadowRoot.querySelectorAll(".image-btn")[1].hidden);
  await clickInPlayer(page, ".image-btn + .image-btn");
  await page.waitForFunction(() => !window.__stub.stores.local.scxPlayerImage);
  await page.waitForFunction(() => /Image removed/.test(document.getElementById("scx-player-host").shadowRoot.querySelector(".image-status").textContent));
  await page.waitForFunction(() => document.getElementById("scx-player-host").shadowRoot.querySelectorAll(".image-btn")[1].hidden);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".image-btn").textContent), "Choose image");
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

const editAccent = async (page, value) => {
  await page.fill("#custom-hex-accent", value);
  await page.press("#custom-hex-accent", "Enter");
  await page.waitForFunction((v) => window.__stub.stores.sync.scxSettings.customPalette?.accent === v, value);
};

test("popup Update preset saves changed colors to the preset they came from", async (t) => {
  const customPresets = savedPresets(6);
  const { page, errors } = await popup(t, { settings: { enabled: true, theme: customPresets[1].id, customPresets } });
  assert.equal(await page.isVisible("#preset-update"), false);
  await editAccent(page, "#ff0000");
  assert.equal(await page.isVisible("#preset-update"), true);
  assert.match(await page.getAttribute("#preset-update", "title"), /Custom 2/);
  assert.equal(await page.isDisabled("#custom-save"), true, "no room for a seventh");
  await page.click("#preset-update");
  await page.waitForFunction((id) => window.__stub.stores.sync.scxSettings.theme === id, customPresets[1].id);
  const saved = (await synced(page)).customPresets;
  assert.deepEqual(saved, customPresets.map((p, i) => (i === 1 ? { ...p, palette: { ...p.palette, accent: "#ff0000" } } : p)));
  assert.equal(await page.isChecked(`#theme-${customPresets[1].id}`), true);
  assert.equal(await page.inputValue("#preset-name"), "Custom 2");
  assert.deepEqual(await page.evaluate(() => window.__stub.stores.session), {}, "nothing left to remember");
  noErrors(errors);
});

test("popup offers Update preset again after it was closed, but only for those colors", async (t) => {
  const customPresets = savedPresets(2);
  const first = await popup(t, { settings: { enabled: true, theme: customPresets[1].id, customPresets } });
  await editAccent(first.page, "#ff0000");
  const { sync, session } = await first.page.evaluate(() => window.__stub.stores);
  const reopen = (settings) =>
    popup(t, { settings, init: `Object.assign(window.__stub.stores.session, ${JSON.stringify(session)});` });
  const again = await reopen(sync.scxSettings);
  assert.equal(await again.page.isVisible("#preset-update"), true);
  await again.page.click("#preset-update");
  await again.page.waitForFunction(() => window.__stub.stores.sync.scxSettings.customPresets[1].palette.accent === "#ff0000");
  // Custom colors that came from elsewhere, such as another computer.
  const other = await reopen({ ...sync.scxSettings, customPalette: { ...savedPalette, accent: "#00ff00" } });
  assert.equal(await other.page.isVisible("#preset-update"), false);
  assert.equal(await other.page.textContent("#custom-save"), "Save preset");
  noErrors([...first.errors, ...again.errors, ...other.errors]);
});

test("popup copies a preset as a code and adds it from one", async (t) => {
  const customPresets = [{ id: "c_a", label: "Night drive", palette: savedPalette }];
  const from = await popup(t, { settings: { enabled: true, theme: "c_a", customPresets } });
  await from.page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => void (window.__copied = text) } });
  });
  await from.page.click("#preset-copy");
  await from.page.waitForFunction(() => document.getElementById("preset-copy").textContent === "Copied");
  const code = await from.page.evaluate(() => window.__copied);
  assert.match(code, /^SCX1-[0-9a-f]{24}-[0-9a-f]{4}-Night drive$/);
  const head = await from.page.$eval(".theme-head", (el) => [el.scrollWidth, el.clientWidth]);
  assert.ok(head[0] <= head[1], `the heading row holds its buttons ${head}`);

  const { page, errors } = await popup(t, { settings: { enabled: true, theme: "matrix" } });
  await page.click("#code-toggle");
  assert.equal(await page.evaluate(() => document.activeElement.id), "code-input");
  assert.equal(await page.isDisabled("#code-add"), true);
  await page.fill("#code-input", code);
  await page.press("#code-input", "Enter");
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.customPresets?.length === 1);
  const { theme, customPresets: added } = await synced(page);
  assert.equal(added[0].label, "Night drive");
  assert.deepEqual(added[0].palette, savedPalette);
  assert.equal(theme, added[0].id);
  assert.equal(await page.isVisible("#preset-code"), false);
  assert.equal(await page.inputValue("#preset-name"), "Night drive");

  // The same one again changes nothing.
  const before = await synced(page);
  await page.click("#code-toggle");
  await page.fill("#code-input", code);
  await page.click("#code-add");
  await page.waitForFunction(() => /already have/.test(document.getElementById("code-label").textContent));
  assert.deepEqual(await synced(page), before);
  // Nor does its code with the name lost.
  await page.fill("#code-input", code.slice(0, 34));
  await page.click("#code-add");
  await page.waitForFunction(() => /already have/.test(document.getElementById("code-label").textContent));
  assert.deepEqual(await synced(page), before);
  noErrors([...errors, ...from.errors]);
});

test("popup says why a preset code can't be added, and changes nothing", async (t) => {
  const { page, errors } = await popup(t, { settings: { enabled: true, theme: "matrix", customPresets: savedPresets(5) } });
  const before = await synced(page);
  await page.click("#code-toggle");
  await page.fill("#code-input", "SCX1-1018201b27-Night dr");
  await page.click("#code-add");
  assert.match(await page.textContent("#code-label"), /isn't a full preset code/);
  assert.equal(await page.inputValue("#code-input"), "SCX1-1018201b27-Night dr");
  await page.press("#code-input", "End");
  await page.type("#code-input", "x");
  assert.equal(await page.textContent("#code-label"), "Preset code", "typing clears the message");
  assert.deepEqual(await synced(page), before);
  await page.press("#code-input", "Escape");
  assert.equal(await page.isVisible("#preset-code"), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), "code-toggle");

  const full = await popup(t, { settings: { enabled: true, theme: "matrix", customPresets: savedPresets(6) } });
  await full.page.click("#code-toggle");
  assert.match(await full.page.textContent("#code-label"), /You have 6 presets/);
  await full.page.fill("#code-input", "SCX1-anything");
  assert.match(await full.page.textContent("#code-label"), /You have 6 presets/);
  assert.equal(await full.page.isDisabled("#code-add"), true);
  await full.page.click("label:has(#theme-tide)");
  assert.equal(await full.page.isVisible("#preset-code"), false, "picking a theme closes the field");

  // Doing what the message says clears it.
  await full.page.click("label:has(#theme-c_fixture5)");
  await full.page.click("#code-toggle");
  assert.match(await full.page.textContent("#code-label"), /You have 6 presets/);
  await full.page.click("#preset-delete");
  await full.page.waitForFunction(() => window.__stub.stores.sync.scxSettings.customPresets.length === 5);
  await full.page.waitForFunction(() => document.getElementById("code-label").textContent === "Preset code");
  assert.equal(await full.page.isVisible("#preset-code"), true);
  noErrors([...errors, ...full.errors]);
});

test("popup fits 800×600 at its fullest: six presets, custom colors, idle opening on", async (t) => {
  const { page, errors } = await popup(t, {
    settings: {
      enabled: true,
      theme: "custom",
      customPalette: savedPalette,
      customPresets: savedPresets(6),
      heroBackgroundStyle: "cover",
      playerAutoOpen: true,
    },
  });
  assert.equal(await page.isVisible("#player-auto-open-delay"), true);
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

// --- Clock -------------------------------------------------------------------

/** 21:05:09 local time, a fixed date; timers keep running (closing the player does not). */
async function fixClock(page) {
  await page.clock.setFixedTime(new Date(2026, 11, 21, 21, 5, 9));
}
const clockText = (page) =>
  inPlayer(page, (root) => {
    const btn = root.querySelector(".clock");
    return btn && !btn.hidden ? btn.textContent : null;
  });
const clockWhere = (page) =>
  inPlayer(page, (root) => {
    const btn = root.querySelector(".clock");
    return btn.hidden ? "hidden" : btn.parentElement.classList.contains("top") ? "bar" : btn.parentElement.className;
  });
const openVisuals = (page) => inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());

test("the clock is off until Show clock is ticked in the Visuals panel, then sits above the title", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 1);
  assert.equal(await clockText(page), null);
  await openVisuals(page);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".clock-options").hidden), true, "the options wait for Show clock");
  await inPlayer(page, (root) => root.querySelector("#scx-clock").click());
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerClock === true);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".clock-options").hidden), false);
  assert.equal(await clockWhere(page), "meta");
  assert.match(await clockText(page), /^\d{1,2}:\d{2}(AM|PM)?$/);
  // Remembered when the player opens again.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await clickLauncher(page);
  await page.waitForFunction(() => document.getElementById("scx-player-host"));
  assert.equal(await clockWhere(page), "meta");
  noErrors(errors);
});

test("clicking the clock switches between 24 and 12-hour, with AM/PM in 12-hour", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerClock: true, playerClockFormat: "24" } });
  await fixClock(page);
  await openPlayer(page, 1);
  await until(page, (root) => root.querySelector(".clock .clock-time").textContent === "21:05");
  assert.equal(await inPlayer(page, (root) => root.querySelector(".clock .clock-marker").hidden), true);
  assert.equal(
    await inPlayer(page, (root) => root.querySelector(".clock").getAttribute("aria-label")),
    "21:05. Switch to 12-hour"
  );
  await inPlayer(page, (root) => root.querySelector(".clock").click());
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerClockFormat === "12");
  assert.equal(await clockText(page), "9:05PM");
  await openVisuals(page);
  assert.equal(await inPlayer(page, (root) => root.querySelector('input[name="scx-playerClockFormat"][value="12"]').checked), true);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".clock-set .current").textContent), "12-hour");
  noErrors(errors);
});

test("Show seconds adds seconds and the clock keeps time", async (t) => {
  const { page, errors } = await setup(t, {
    settings: { enabled: true, playerClock: true, playerClockFormat: "24", playerClockSeconds: true },
  });
  await page.clock.install({ time: new Date(2026, 11, 21, 21, 5, 9) });
  await openPlayer(page, 1);
  await until(page, (root) => root.querySelector(".clock .clock-time").textContent === "21:05:09");
  await page.clock.runFor(2000);
  await until(page, (root) => root.querySelector(".clock .clock-time").textContent === "21:05:11");
  noErrors(errors);
});

test("a clock in the top bar stays while the controls fade, and its size follows the slider", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerClock: true, playerClockPosition: "bar" }, clock: true });
  await openPlayer(page, 1);
  assert.equal(await clockWhere(page), "bar");
  const centre = await inPlayer(page, (root) => {
    const top = root.querySelector(".top").getBoundingClientRect();
    const clock = root.querySelector(".clock").getBoundingClientRect();
    return clock.left + clock.width / 2 - (top.left + top.width / 2);
  });
  assert.ok(Math.abs(centre) < 1, `centred in the bar: ${centre}`);
  await page.mouse.move(8, 300);
  await tick(page, 3600);
  await until(page, (root) => getComputedStyle(root.querySelector(".top-group")).opacity === "0"); // the fade is over
  const faded = await inPlayer(page, (root) => ({
    idle: root.querySelector(".player").classList.contains("idle"),
    clock: getComputedStyle(root.querySelector(".clock")).opacity,
    buttons: getComputedStyle(root.querySelector(".top-group")).opacity,
  }));
  assert.deepEqual(faded, { idle: true, clock: "1", buttons: "0" });
  await openVisuals(page);
  const sizeOf = () => inPlayer(page, (root) => parseFloat(getComputedStyle(root.querySelector(".clock")).fontSize));
  const before = await sizeOf();
  await inPlayer(page, (root) => {
    const size = root.querySelector("#scx-clock-size");
    size.value = "150";
    size.dispatchEvent(new Event("input", { bubbles: true }));
    size.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.ok(Math.abs((await sizeOf()) / before - 1.5) < 0.02);
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerClockScale === 150);
  // Reset restores the visuals and leaves the clock alone.
  await page.evaluate(() => {
    const current = window.__stub.stores.sync.scxSettings;
    window.__stub.externalSet("sync", { scxSettings: { ...current, playerDim: 10 } });
  });
  await until(page, (root) => !root.querySelector(".reset").disabled); // the change has reached the player
  await inPlayer(page, (root) => root.querySelector(".reset").click());
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerDim === 45);
  assert.equal(await page.evaluate(() => window.__stub.stores.sync.scxSettings.playerClockScale), 150);
  noErrors(errors);
});

test("the Idle clock takes over the stage while the controls are faded, never over the lyrics", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerClock: true, playerClockPosition: "idle" }, clock: true });
  await openPlayer(page, 1);
  const look = () =>
    inPlayer(page, (root) => ({
      big: getComputedStyle(root.querySelector(".clock-big")).opacity,
      stage: getComputedStyle(root.querySelector(".stage")).opacity,
      artist: root.querySelector(".clock-track-artist").textContent,
      title: root.querySelector(".clock-track-title").textContent,
      cover: root.querySelector(".clock-art img")?.src || "",
      art: root.querySelector(".art-img")?.src || "",
      coverBox: root.querySelector(".clock-art").getBoundingClientRect().width,
    }));
  assert.equal(await clockWhere(page), "bar", "small in the top bar while the controls are up");
  assert.equal((await look()).big, "0");
  await page.mouse.move(8, 300);
  await tick(page, 3400);
  await until(page, (root) => [".clock-big", ".stage"].map((sel) => getComputedStyle(root.querySelector(sel)).opacity).join() === "1,0");
  const idle = await look();
  assert.equal(idle.big, "1");
  assert.equal(idle.stage, "0");
  assert.match(idle.artist, /^Fixture Artist/);
  assert.ok(idle.title.length > 0);
  // The track's cover sits beside its name.
  assert.ok(idle.cover && idle.cover === idle.art, "the Idle clock shows the track's cover");
  assert.equal(idle.coverBox, 56);
  // Waking the player brings the stage back.
  await page.mouse.move(40, 320);
  await until(page, (root) => !root.querySelector(".player").classList.contains("idle"));
  await until(page, (root) => getComputedStyle(root.querySelector(".stage")).opacity === "1");
  // With the lyrics open the controls still fade, but the stage stays.
  await inPlayer(page, (root) => root.querySelector(".lyrics-toggle").click());
  await page.mouse.move(8, 300);
  await tick(page, 3400);
  await until(page, (root) => root.querySelector(".player").classList.contains("idle"));
  const withLyrics = await inPlayer(page, (root) => ({
    idle: root.querySelector(".player").classList.contains("idle"),
    big: getComputedStyle(root.querySelector(".clock-big")).display,
  }));
  assert.deepEqual(withLyrics, { idle: true, big: "none" });
  noErrors(errors);
});

test("choosing Idle in the panel shows the large clock for a moment, and Position has a thumbnail per place", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerClock: true, playerClockPosition: "bar" }, clock: true });
  await openPlayer(page, 1);
  await openVisuals(page);
  const thumbs = await inPlayer(page, (root) =>
    [...root.querySelectorAll(".clock-positions .choice")].map((choice) => [
      choice.querySelector("input").value,
      Boolean(choice.querySelector(".thumbnail")),
      choice.querySelector(".label").textContent,
    ])
  );
  assert.deepEqual(thumbs, [["bar", true, "Top bar"], ["title", true, "Title"], ["idle", true, "Idle"]]);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".clock-position .current").textContent), "In the top bar");
  await inPlayer(page, (root) => root.querySelector('input[name="scx-playerClockPosition"][value="idle"]').click());
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.playerClockPosition === "idle");
  await until(page, (root) => getComputedStyle(root.querySelector(".clock-big")).opacity === "1"); // previewed with the panel open
  assert.equal(await inPlayer(page, (root) => root.querySelector(".clock-position .current").textContent), "Large when the controls fade");
  await tick(page, 2600);
  await until(page, (root) => getComputedStyle(root.querySelector(".clock-big")).opacity === "0"); // the preview ends
  // Another position cancels a preview at once.
  await inPlayer(page, (root) => root.querySelector('input[name="scx-playerClockPosition"][value="bar"]').click());
  await inPlayer(page, (root) => root.querySelector('input[name="scx-playerClockPosition"][value="idle"]').click());
  await inPlayer(page, (root) => root.querySelector('input[name="scx-playerClockPosition"][value="title"]').click());
  assert.equal(await inPlayer(page, (root) => root.querySelector(".player").classList.contains("clock-preview")), false);
  noErrors(errors);
});

test("with the clock above the title, the column moves down to centre on the cover while the controls are faded", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerClock: true, playerClockPosition: "title" }, clock: true });
  await openPlayer(page, 1);
  const look = () =>
    inPlayer(page, (root) => {
      const box = (selector) => root.querySelector(selector).getBoundingClientRect();
      const art = box(".art");
      // What stays in view once the controls fade: from the clock to the seek bar.
      const visible = (box(".meta > .clock").top + box(".seek").bottom) / 2;
      return {
        shift: getComputedStyle(root.querySelector(".meta")).translate,
        off: Math.abs(visible - (art.top + art.bottom) / 2),
      };
    });
  const shifted = (to) => until(page, (root, want) => getComputedStyle(root.querySelector(".meta")).translate === want, to);
  await until(page, settled);
  const awake = await look();
  assert.equal(awake.shift, "none");
  await page.mouse.move(8, 300);
  await tick(page, 3400);
  await shifted("0px 24px");
  const idle = await look();
  assert.ok(idle.off < 8, `visible column centred on the cover (off by ${idle.off}px)`);
  assert.ok(idle.off < awake.off);
  // Waking the player puts the column back.
  await page.mouse.move(40, 320);
  await until(page, (root) => !root.querySelector(".player").classList.contains("idle"));
  await shifted("none");
  noErrors(errors);
});

test("the cover's buttons arrive together, fade out at full size, and play gives under a press", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  const look = () =>
    inPlayer(page, (root) => ({
      opacity: Number(getComputedStyle(root.querySelector(".cover")).opacity),
      scales: [...root.querySelectorAll(".cover .btn")].map((btn) => Number(getComputedStyle(btn).scale)),
      press: new DOMMatrix(getComputedStyle(root.querySelector(".btn.play")).transform).a,
    }));
  const timing = () =>
    inPlayer(page, (root) => new Set([...root.querySelectorAll(".cover .btn")].map((btn) => getComputedStyle(btn).transitionDelay)).size);
  await page.mouse.move(5, 5);
  await until(page, (root) => {
    const cover = root.querySelector(".cover");
    return getComputedStyle(cover).opacity === "0" && !cover.getAnimations().length;
  });
  assert.equal(await timing(), 1, "one delay for all: no stagger");
  assert.ok(
    await inPlayer(page, (root) => [...root.querySelectorAll(".cover .btn")].every((btn) => getComputedStyle(btn).willChange === "transform")),
    "layers that stay: nothing is redrawn as an animation ends"
  );
  const box = await page.locator(".btn.play").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await until(page, (root) => {
    const at = (node, key) => Number(getComputedStyle(node)[key]);
    const lift = new DOMMatrix(getComputedStyle(root.querySelector(".btn.play")).transform).a;
    return at(root.querySelector(".cover"), "opacity") === 1 && [...root.querySelectorAll(".cover .btn")].every((btn) => at(btn, "scale") === 1) && lift > 1;
  });
  const now = await look();
  assert.equal(now.opacity, 1);
  assert.ok(now.scales.every((scale) => scale === 1), JSON.stringify(now));
  assert.ok(now.press > 1, "hover lifts it");
  await page.mouse.down();
  await until(page, (root) => new DOMMatrix(getComputedStyle(root.querySelector(".btn.play")).transform).a < 0.95);
  await page.mouse.up();
  await until(page, (root) => new DOMMatrix(getComputedStyle(root.querySelector(".btn.play")).transform).a > 1);
  noErrors(errors);
});

// ---------------------------------------------------------------------------
// Easing a settings change (content/page-ease.js, visuals.js)

/** Saves settings the way the popup or another tab does, and lets the page hear of it. */
const change = (page, patch) =>
  page.evaluate(
    (p) => window.__stub.externalSet("sync", { scxSettings: { ...window.__stub.stores.sync.scxSettings, ...p } }),
    patch
  );

/** Counts page fades, and notes what each one's old picture showed. */
const countFades = (page) =>
  page.evaluate(() => {
    window.__fades = [];
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (paint) => {
      const frame = document.querySelector("iframe")?.contentDocument;
      const fade = { kind: document.documentElement.dataset.scxEasing, theme: document.documentElement.className, frame: frame?.documentElement.className };
      const running = start(paint);
      running.finished.then(() => (fade.done = true));
      window.__fades.push(fade);
      return running;
    };
  });

const fades = (page) => page.evaluate(() => window.__fades);
const calmPage = (page) => page.waitForFunction(() => !document.documentElement.hasAttribute("data-scx-easing") && !document.activeViewTransition);

/** Stops the running page fade halfway and returns the colour at a point. */
async function halfway(page, x, y) {
  await page.waitForFunction(() => document.getAnimations().some((a) => a.effect?.pseudoElement?.startsWith("::view-transition")));
  await page.evaluate(() => {
    for (const a of document.getAnimations().filter((one) => one.effect?.pseudoElement?.startsWith("::view-transition"))) {
      a.pause();
      a.currentTime = 120;
    }
  });
  const color = await pixel(page, x, y);
  await page.evaluate(() => document.getAnimations().forEach((a) => a.playState === "paused" && a.play()));
  return color;
}

async function pixel(page, x, y) {
  const shot = (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString("base64");
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    ctx.drawImage(image, 0, 0);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, shot);
}

const between = (value, a, b) => value > Math.min(a, b) + 3 && value < Math.max(a, b) - 3;

const BASE = { enabled: true, theme: "midnight", fullWidth: false, enlargedQueue: false };
const PALETTE = { background: "#101820", surface: "#182430", text: "#f0f4f8", accent: "#ff8800" };

test("a theme change fades the whole page, with its frames, from the old look to the new", async (t) => {
  const { page, errors } = await setup(t, { settings: BASE });
  await page.evaluate(() => {
    const frame = Object.assign(document.createElement("iframe"), { src: "/framed-page" });
    frame.style.cssText = "position:fixed;left:300px;top:200px;width:300px;height:200px";
    document.body.append(frame);
  });
  await page.waitForFunction(() => document.querySelector("iframe").contentDocument?.documentElement.classList.contains("scx-theme-midnight"));
  await page.waitForTimeout(3400); // the frame's own first paints are over
  await countFades(page);
  const before = await pixel(page, 700, 300);
  await change(page, { theme: "custom", customPalette: { background: "#f4f0e8", surface: "#ffffff", text: "#101010", accent: "#c03000" } });
  const mid = await halfway(page, 700, 300);
  await calmPage(page);
  const after = await pixel(page, 700, 300);
  assert.notDeepEqual(before, after);
  assert.ok(between(mid[0], before[0], after[0]), `${mid} between ${before} and ${after}`);
  const [fade, ...more] = await fades(page);
  assert.equal(more.length, 0);
  assert.equal(fade.kind, "fade");
  assert.match(fade.theme, /scx-theme-midnight/);
  assert.match(fade.frame, /scx-theme-midnight/, "the old picture has the frame's old look");
  assert.doesNotMatch(await page.evaluate(() => document.querySelector("iframe").contentDocument.documentElement.className), /midnight/);
  noErrors(errors);
});

test("Enlarged layout and queue glide by name, and the names are gone afterwards", async (t) => {
  const { page, errors } = await setup(t, { settings: BASE });
  await load(page, 0);
  await page.evaluate(() => {
    const block = (className, css) => {
      const node = Object.assign(document.createElement("div"), { className });
      node.style.cssText = css;
      document.body.append(node);
    };
    block("l-main", "position:absolute;left:100px;top:100px;width:500px;height:3000px");
    block("l-sidebar-right", "position:absolute;left:620px;top:100px;width:200px;height:300px");
    block("l-main", "position:absolute;left:0;top:4000px;width:500px;height:100px");
    document.querySelector(".playControls__queue").style.visibility = "visible";
  });
  await page.evaluate(() => {
    window.__names = [];
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (paint) => {
      window.__names.push([...document.querySelectorAll("[style*=view-transition-name]")].map((n) => n.style.viewTransitionName).sort());
      return start(paint);
    };
  });
  await change(page, { fullWidth: true });
  await page.waitForFunction(() => window.__names.length === 1);
  await calmPage(page);
  await change(page, { enlargedQueue: true });
  await page.waitForFunction(() => window.__names.length === 2);
  await calmPage(page);
  assert.deepEqual(await page.evaluate(() => window.__names), [["scx-bar", "scx-main", "scx-side"], ["scx-queue"]]);
  // Under an open dialog nothing is named: a named block would be drawn over it.
  await page.evaluate(() => document.getElementById("fixture-modal").classList.add("showing"));
  await change(page, { fullWidth: false });
  await page.waitForFunction(() => window.__names.length === 3);
  await calmPage(page);
  assert.deepEqual((await page.evaluate(() => window.__names))[2], []);
  assert.equal(await page.locator("[style*=view-transition-name]").count(), 0);
  noErrors(errors);
});

test("quick changes end on the last one, with playback, scroll and focus as they were", async (t) => {
  const { page, errors } = await setup(t, { settings: BASE });
  await load(page, 0);
  await page.evaluate(() => {
    window.scrollTo(0, 500);
    document.querySelector(".playControls__play").focus();
  });
  await countFades(page);
  for (const patch of [{ theme: "blood" }, { fullWidth: true }, { radius: "none" }, { theme: "tide" }, { fullWidth: false }]) {
    await change(page, patch);
    await page.waitForTimeout(70);
  }
  await page.waitForFunction(() => window.__fades.length === 5);
  await calmPage(page);
  const end = await page.evaluate(() => ({
    classes: document.documentElement.className,
    scroll: window.scrollY,
    focus: document.activeElement.classList.contains("playControls__play"),
    playing: document.activeElement.classList.contains("playing"),
  }));
  assert.match(end.classes, /scx-theme-tide/);
  assert.doesNotMatch(end.classes, /scx-full-width|blood/);
  assert.deepEqual([end.scroll, end.focus, end.playing], [500, true, true]);
  noErrors(errors);
});

test("loading, navigating, a colour drag and what the page can't show never fade it", async (t) => {
  const settings = { ...BASE, theme: "custom", customPalette: PALETTE };
  const { page, errors } = await setup(t, { settings });
  await countFades(page);
  await page.evaluate(() => history.pushState({}, "", "/other-page"));
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--scx-accent").trim().toLowerCase());
  for (const color of ["#00ff88", "#0088ff"]) {
    await page.evaluate((s) => window.__stub.send({ type: "scx-settings-live", settings: s }), { ...settings, customPalette: { ...PALETTE, accent: color } });
    assert.equal(await accent(), color, "the page follows the drag at once");
  }
  // The popup saves the drag a moment later.
  await change(page, { customPalette: { ...PALETTE, accent: "#0088ff" } });
  // A second window hears of a drag only through what is saved.
  await change(page, { customPalette: { ...PALETTE, accent: "#8800ff" } });
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--scx-accent").trim().toLowerCase() === "#8800ff");
  await change(page, { playerMotion: "scope" });
  await page.waitForTimeout(300);
  assert.deepEqual(await fades(page), []);
  await change(page, { enabled: false });
  await page.waitForFunction(() => window.__fades.length === 1);
  await calmPage(page);
  await change(page, { theme: "blood", fullWidth: true });
  await page.waitForTimeout(200);
  assert.equal((await fades(page)).length, 1, "with the toolkit off nothing else shows");
  noErrors(errors);
});

test("with reduced motion a change is instant", async (t) => {
  const { page, errors } = await setup(t, { settings: BASE, reducedMotion: "reduce" });
  await countFades(page);
  await change(page, { theme: "blood" });
  await page.waitForFunction(() => document.documentElement.classList.contains("scx-theme-blood"));
  assert.deepEqual(await fades(page), []);
  noErrors(errors);
});

/** Samples colours in the player on every frame until told time is up. */
const watchColors = (page, ms) =>
  inPlayer(
    page,
    async (root, host, time) => {
      const at = (sel) => getComputedStyle(root.querySelector(sel));
      const seen = [];
      const start = performance.now();
      while (performance.now() - start < time) {
        await new Promise(requestAnimationFrame);
        seen.push({
          at: Math.round(performance.now() - start),
          ink: at(".title").color,
          ground: at(".base").backgroundColor,
          button: at(".btn.next, .btn:not(.play)").color,
        });
      }
      return seen;
    },
    ms
  );

const red = (color) => Number(color.match(/[\d.]+/)[0]) * (color.startsWith("color(") ? 255 : 1);

test("a theme change in the open player eases ground and text together, without a page fade", async (t) => {
  const settings = { ...BASE, playerColors: "theme", playerBackground: "clear", playerMotion: "none" };
  const { page, errors } = await setup(t, { settings });
  await countFades(page);
  await openPlayer(page, 0);
  const [first] = await watchColors(page, 30);
  assert.deepEqual([first.ink, first.ground], ["rgb(245, 247, 251)", "rgb(11, 13, 18)"], "the first colours are there from the start");
  await page.waitForTimeout(600);
  for (const [name, patch] of [
    ["pale theme", { theme: "custom", customPalette: { background: "#f4f0e8", surface: "#ffffff", text: "#101010", accent: "#c03000" } }],
    ["cover colours", { playerColors: "cover" }],
    ["theme colours", { playerColors: "theme" }],
  ]) {
    const watching = watchColors(page, 900);
    await change(page, patch);
    const seen = await watching;
    const [from, to] = [seen[0], seen.at(-1)];
    const share = (key, one) => (red(one[key]) - red(from[key])) / (red(to[key]) - red(from[key]));
    const moving = seen.filter((one) => share("ink", one) > 0.05 && share("ink", one) < 0.95);
    assert.ok(moving.length >= 3, `${name}: ${moving.length} frames in between`);
    for (const one of moving) {
      assert.ok(Math.abs(share("ink", one) - share("ground", one)) < 0.12, `${name}: ground keeps up with the text ${JSON.stringify(one)}`);
      assert.ok(Math.abs(share("ink", one) - share("button", one)) < 0.12, `${name}: buttons keep up ${JSON.stringify(one)}`);
    }
  }
  assert.deepEqual(await fades(page), []);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".player").classList.contains("tinting")), false);
  noErrors(errors);
});

test("the motion's colours ease too, and end on the latest theme", async (t) => {
  const settings = { ...BASE, playerColors: "theme", playerBackground: "glow", playerMotion: "contours" };
  const { page, errors } = await setup(t, { settings });
  await openPlayer(page, 0);
  await page.waitForTimeout(300);
  const color = async () => (await debug(page)).session.visuals.motionColor;
  const before = await color();
  await change(page, { theme: "blood" });
  await page.waitForTimeout(120);
  await change(page, { theme: "frost" });
  const seen = new Set();
  for (let i = 0; i < 12; i += 1) {
    seen.add(JSON.stringify(await color()));
    await page.waitForTimeout(50);
  }
  const end = JSON.stringify(await color());
  assert.ok(seen.size > 3, [...seen].join(" "));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await openPlayer(page, 0);
  assert.equal(end, JSON.stringify(await color()), "as if opened with that theme");
  assert.notEqual(end, JSON.stringify(before));
  noErrors(errors);
});

test("a colour drag shows in the open player at once, and so does any change with reduced motion", async (t) => {
  const settings = { ...BASE, theme: "custom", customPalette: PALETTE, playerColors: "theme", playerBackground: "clear", playerMotion: "none" };
  const { page, errors } = await setup(t, { settings });
  await openPlayer(page, 0);
  await page.waitForTimeout(300);
  const ink = () => inPlayer(page, (root) => getComputedStyle(root.querySelector(".title")).color);
  await page.evaluate((s) => window.__stub.send({ type: "scx-settings-live", settings: s }), { ...settings, customPalette: { ...PALETTE, text: "#aabbcc" } });
  assert.equal(await ink(), "rgb(170, 187, 204)");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(async (s) => {
    window.__stub.externalSet("sync", { scxSettings: s });
    await new Promise((resolve) => setTimeout(resolve, 100));
  }, { ...settings, theme: "midnight" });
  assert.equal(await ink(), "rgb(245, 247, 251)");
  noErrors(errors);
});

test("the Visuals panel, the track menu and messages fade out, out of reach at once, and can come back midway", async (t) => {
  const { page, errors } = await setup(t);
  await openQueue(page);
  const state = (sel) =>
    inPlayer(page, (root, _h, s) => {
      const node = root.querySelector(s);
      return { hidden: node.hidden, inert: node.inert, opacity: Number(getComputedStyle(node).opacity) };
    }, sel);
  const toggle = () => inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  await toggle();
  await page.waitForTimeout(450);
  /** Resolves at the first frame drawn of a fade, or once it is over. */
  const fading = (sel) =>
    page.waitForFunction((s) => {
      const node = document.getElementById("scx-player-host").shadowRoot.querySelector(s);
      return node.hidden || Number(getComputedStyle(node).opacity) < 1;
    }, sel);
  await toggle();
  assert.equal((await state(".editor")).inert, true);
  await fading(".editor");
  const leaving = await state(".editor");
  assert.ok(!leaving.hidden && leaving.inert && leaving.opacity > 0 && leaving.opacity < 1, JSON.stringify(leaving));
  assert.equal(await inPlayer(page, (root) => root.activeElement.getAttribute("aria-controls")), "scx-visuals");
  await toggle();
  await page.waitForTimeout(400);
  assert.deepEqual(await state(".editor"), { hidden: false, inert: false, opacity: 1 }, "reopened midway, it stays");
  await toggle();
  await until(page, (root) => root.querySelector(".editor").hidden && !root.querySelector(".editor").getAnimations().length);

  await inPlayer(page, (root) => root.querySelector(".queue-more").click());
  await page.waitForTimeout(250);
  await page.keyboard.press("Escape");
  await fading(".track-menu");
  const menu = await state(".track-menu");
  assert.ok(!menu.hidden && menu.inert && menu.opacity < 1, JSON.stringify(menu));
  await inPlayer(page, (root) => [...root.querySelectorAll(".queue-more")][1].click());
  await page.waitForTimeout(300);
  assert.deepEqual(await state(".track-menu"), { hidden: false, inert: false, opacity: 1 }, "opened for another row midway, it stays");
  await page.keyboard.press("Escape");
  await until(page, (root) => root.querySelector(".track-menu").hidden);
  noErrors(errors);
});

test("a clock given another place fades over while the title glides, and leaves nothing behind", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerClock: true, playerClockPosition: "bar" }, clock: true });
  // Held: once the controls fade, after 3 s, the column shifts under the clock.
  await openPlayerHeld(page, 1);
  const place = async (playerClockPosition) => {
    await change(page, { playerClockPosition });
    await tick(page, 60);
  };
  // Everything the entrance, the title's glide and the clock's own fade can move.
  const still = () => until(page, (root) => !root.querySelector(".clock-copy") && [".art-wrap", ".meta", ".meta > *", ".clock"].every((sel) => [...root.querySelectorAll(sel)].every((node) => !node.getAnimations().length)));
  await still();
  const titleTop = () => inPlayer(page, (root) => root.querySelector(".title").getBoundingClientRect().top);
  const before = await titleTop();
  // Stopped on its way: the old clock is gone in 0.18 s, less than a busy computer takes to look.
  await inPlayer(page, (root) => {
    const midway = new MutationObserver(() => {
      if (root.querySelector(".clock-copy")) {
        midway.disconnect();
        window.__midway = root.querySelector(".player").getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSAnimation || a instanceof CSSTransition) && a.effect.getTiming().iterations === 1);
        for (const a of window.__midway) a.pause();
      }
    });
    midway.observe(root, { childList: true, subtree: true });
  });
  await place("title");
  await until(page, (root) => window.__midway && root.querySelector(".clock-copy"));
  const start = await titleTop();
  assert.equal(await clockWhere(page), "meta");
  await page.evaluate(() => window.__midway.forEach((a) => a.play()));
  await still();
  const end = await titleTop();
  assert.ok(Math.abs(end - before) > 10, "the title makes room");
  assert.ok(Math.abs(start - end) > 2, `it is on its way: ${before} ${start} ${end}`);
  // Quick changes settle on the last one.
  for (const playerClockPosition of ["bar", "title", "idle", "title"]) {
    await place(playerClockPosition);
    await page.waitForTimeout(60);
  }
  await still();
  assert.equal(await clockWhere(page), "meta");
  assert.equal(await titleTop(), end);
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".clock-copy").length), 0);
  noErrors(errors);
});

test("opening, closing and swapping queue and lyrics quickly never leaves a panel stuck or makes the stage jump", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 1);
  await page.waitForTimeout(1000);
  const run = await inPlayer(page, async (root) => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const press = (name) => root.querySelector(`.${name}-toggle`).click();
    const art = root.querySelector(".art-wrap");
    let watching = true;
    let jump = 0;
    let last = art.getBoundingClientRect().top;
    let lastAt = performance.now();
    (async () => {
      while (watching) {
        await new Promise(requestAnimationFrame);
        const now = art.getBoundingClientRect().top;
        const at = performance.now();
        // px a frame of 16 ms; a slow frame may cover more ground
        jump = Math.max(jump, Math.abs(now - last) / Math.max(1, (at - lastAt) / 16));
        last = now;
        lastAt = at;
      }
    })();
    for (const [name, ms] of [["queue", 90], ["queue", 60], ["queue", 120], ["lyrics", 80], ["queue", 50], ["lyrics", 70], ["lyrics", 90], ["queue", 60], ["queue", 1000]]) {
      press(name);
      await wait(ms);
    }
    watching = false;
    const zone = (sel) => {
      const node = root.querySelector(sel);
      return { hidden: node.hidden, leaving: node.classList.contains("leaving"), inert: Boolean(node.inert), style: node.getAttribute("style") || "" };
    };
    return { jump, queue: zone(".queue-zone"), lyrics: zone(".lyrics-zone"), player: root.querySelector(".player").className, resting: art.getBoundingClientRect().top };
  });
  const away = { hidden: true, leaving: false, inert: false, style: "" };
  assert.deepEqual([run.queue, run.lyrics], [away, away], JSON.stringify(run));
  assert.doesNotMatch(run.player, /queue-on|lyrics-on/);
  t.diagnostic(`largest step ${run.jump}px a frame`);
  assert.ok(run.jump < 90, `largest step ${run.jump}px`);
  noErrors(errors);
});

const pickInPanel = (page, name, value) =>
  inPlayer(page, (root, _h, [n, v]) => root.querySelector(`input[name="${n}"][value="${v}"]`).click(), [name, value]);

test("after a colour drag, or just opening the popup, switching Colors still eases", async (t) => {
  const settings = { ...BASE, theme: "custom", customPalette: PALETTE, playerColors: "cover", playerBackground: "clear", playerMotion: "none" };
  const { page, errors } = await setup(t, { settings });
  await openPlayer(page, 0);
  await openVisuals(page);
  await page.waitForTimeout(500);
  const eases = async (value) => {
    const watching = watchColors(page, 700);
    await pickInPanel(page, "scx-colors", value);
    return new Set((await watching).map((one) => one.ground)).size;
  };
  const live = (palette) => page.evaluate((s) => window.__stub.send({ type: "scx-settings-live", settings: s }), { ...settings, customPalette: palette });
  await live(PALETTE); // the popup says this when it opens
  assert.ok((await eases("theme")) > 3, "after the popup opened");
  await live({ ...PALETTE, background: "#402000" });
  await change(page, { customPalette: { ...PALETTE, background: "#402000" } });
  await page.waitForTimeout(700);
  assert.ok((await eases("cover")) > 3, "after a drag");
  noErrors(errors);
});

test("another background chosen while the colours ease doesn't leave the motion between two colours", async (t) => {
  const settings = { ...BASE, theme: "frost", playerColors: "cover", playerBackground: "glow", playerMotion: "contours" };
  const { page, errors } = await setup(t, { settings });
  await openPlayer(page, 0);
  await openVisuals(page);
  await until(page, (root) => root.querySelector(".editor").style.getPropertyValue("--c"));
  await page.waitForTimeout(300);
  const color = async () => JSON.stringify((await debug(page)).session.visuals.motionColor);
  await pickInPanel(page, "scx-colors", "theme");
  await page.waitForTimeout(700);
  const wanted = await color();
  await pickInPanel(page, "scx-colors", "cover");
  await page.waitForTimeout(700);
  assert.notEqual(await color(), wanted);
  await pickInPanel(page, "scx-colors", "theme");
  await page.waitForTimeout(250);
  await pickInPanel(page, "scx-bg", "horizon");
  await page.waitForTimeout(700);
  assert.equal(await color(), wanted);
  noErrors(errors);
});

test("with reduced motion the panel and the clock change at once", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerClock: true, playerClockPosition: "bar" }, reducedMotion: "reduce" });
  await openPlayer(page, 1);
  await openVisuals(page);
  await openVisuals(page);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".editor").hidden), true);
  await pickInPanel(page, "scx-playerClockPosition", "title");
  assert.equal(await inPlayer(page, (root) => root.querySelectorAll(".clock-copy").length), 0);
  assert.equal(await clockWhere(page), "meta");
  noErrors(errors);
});

// ---------------------------------------------------------------------------
// Sleep timer

const sleepLabel = (page) => inPlayer(page, (root) => root.querySelector(".btn.sleep").getAttribute("aria-label"));
const sleepMenu = (page) =>
  inPlayer(page, (root) => {
    const menu = root.querySelector(".sleep-menu");
    return menu.hidden || menu.inert
      ? null
      : [...menu.querySelectorAll(".menu-item:not([hidden])")].map((n) => (n.getAttribute("aria-checked") === "true" ? ">" : "") + n.textContent);
  });
async function pickSleep(page, label) {
  await clickToggle(page, ".btn.sleep");
  await page.locator(".sleep-menu .menu-item", { hasText: label }).click();
}

test("the sleep timer is set, shown and turned off from its menu, also by keyboard", async (t) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const { page, errors } = await setup(t, { viewport, clock: true });
    await openPlayer(page, 0);
    assert.equal(await sleepLabel(page), "Sleep timer");
    await clickToggle(page, ".btn.sleep");
    const choices = ["15 minutes", "30 minutes", "45 minutes", "60 minutes", "End of this track"];
    assert.deepEqual(await sleepMenu(page), choices);
    const [button, menu] = await inPlayer(page, (root) =>
      [".btn.sleep", ".sleep-menu"].map((s) => root.querySelector(s).getBoundingClientRect().toJSON())
    );
    assert.ok(menu.top >= button.bottom && menu.top - button.bottom <= 10, "right below its button");
    assert.ok(menu.left >= 0 && menu.right <= viewport.width && menu.bottom <= viewport.height, "inside the window");
    // Open, it keeps the controls: past the 3 s after which they fade.
    await page.mouse.move(5, 500);
    await tick(page, 3300);
    const faded = (root) => ["idle", "still"].filter((name) => root.querySelector(".player").classList.contains(name));
    assert.deepEqual(await inPlayer(page, faded), [], "controls and cursor stay");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    assert.equal(await sleepMenu(page), null);
    assert.equal(await text(page, ".sleep-left"), "30 min");
    assert.equal(await sleepLabel(page), "Sleep timer, 30 min left");
    // Escape closes the menu, not the player, and focus goes back to the button.
    await page.keyboard.press("Enter");
    assert.deepEqual(await sleepMenu(page), choices.map((c) => (c === "30 minutes" ? ">" + c : c)).concat("Turn off timer"));
    await page.keyboard.press("Escape");
    assert.equal(await sleepMenu(page), null);
    assert.equal(await inPlayer(page, (root) => root.activeElement.classList.contains("sleep")), true);
    await pickSleep(page, "Turn off timer");
    assert.equal(await sleepLabel(page), "Sleep timer");
    assert.equal(await inPlayer(page, (root) => root.querySelector(".sleep-left").hidden), true);
    assert.equal((await counts(page)).toggle, 0);
    noErrors(errors);
  }
});

test("the sleep timer goes on with the player closed and pauses the music once", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await page.evaluate(() => (window.__scxPlayer.sleepMinuteMs = 200));
  await openPlayer(page, 0);
  await pickSleep(page, "15 minutes"); // 3 s
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("scx-player-host"));
  await clickLauncher(page);
  await page.waitForFunction(() => document.getElementById("scx-player-host"));
  assert.match(await sleepLabel(page), /left$/, "reopened, the player still shows it");
  await page.keyboard.press("Escape");
  await tick(page, 3000);
  await page.waitForFunction(() => !window.sim.playing);
  assert.equal((await counts(page)).toggle, 1);
  // Pressing play again is the listener's choice.
  await page.evaluate(() => window.sim.toggle());
  await tick(page, 5000);
  assert.equal((await sim(page)).playing, true);
  noErrors(errors);
});

test("an open player says that the sleep timer ended; switching the player off clears the timer", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await page.evaluate(() => (window.__scxPlayer.sleepMinuteMs = 40));
  await openPlayer(page, 0);
  await pickSleep(page, "15 minutes");
  await until(page, (root) => root.querySelector(".notice").textContent === "Sleep timer ended. Music paused.");
  assert.equal(await sleepLabel(page), "Sleep timer");
  assert.equal((await sim(page)).playing, false);
  await page.evaluate(() => window.sim.toggle());
  await pickSleep(page, "15 minutes");
  await page.evaluate(() => window.__scxPlayer.sync({ ...window.ScxSettings.DEFAULTS, enabled: false }));
  await tick(page, 1200);
  assert.equal((await sim(page)).playing, true);
  noErrors(errors);
});

test("in a hidden tab a notice, a menu and the clock's old place go at once", async (t) => {
  const { page, errors } = await setup(t, { clock: true });
  await page.evaluate(() => (window.__scxPlayer.sleepMinuteMs = 40));
  await openPlayer(page, 0);
  const setClock = (patch) =>
    page.evaluate((patch) => {
      const current = window.__stub.stores.sync.scxSettings || {};
      window.__stub.externalSet("sync", { scxSettings: { ...current, ...patch } });
    }, patch);
  await setClock({ playerClock: true, playerClockPosition: "title" });
  await until(page, (root) => !root.querySelector(".clock").hidden && !root.querySelector(".clock").getAnimations().length);
  await inPlayer(page, (root) => root.querySelector(".sleep").click());
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    // Without frames an animation never finishes: here it is never even started.
    window.__started = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      window.__started.push(this.className);
      return animate.apply(this, args);
    };
  });
  await inPlayer(page, (root) => [...root.querySelectorAll(".sleep-menu .menu-item")].find((b) => b.textContent.includes("15")).click());
  assert.equal(await inPlayer(page, (root) => root.querySelector(".sleep-menu").hidden), true);
  await setClock({ playerClockPosition: "bar" });
  await until(page, (root) => root.querySelector(".notice").textContent === "Sleep timer ended. Music paused.");
  await tick(page, 10500);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".notice").hidden), true);
  assert.deepEqual(await page.evaluate(() => window.__started), []);
  noErrors(errors);
});

test("end of this track pauses before the next one, by the audio's position or by the bar alone", async (t) => {
  for (const audio of [true, false]) {
    const { page, errors } = await setup(t);
    await openPlayer(page, 1); // 134 s
    if (audio) {
      await page.evaluate(() => {
        // As audio-tap.js answers: a position between the bar's whole seconds.
        const start = performance.now();
        const at = () => window.sim.elapsed + Math.min(0.9, (performance.now() - (window.__tick ?? start)) / 1000);
        document.addEventListener("scx-audio-end", () =>
          document.dispatchEvent(new CustomEvent("scx-audio-left", { detail: { at: at(), left: 134 - at() } }))
        );
      });
    }
    await page.evaluate(() => window.sim.advance(130));
    await pickSleep(page, "End of this track");
    assert.equal(await text(page, ".sleep-left"), "This track");
    await page.evaluate(() => {
      window.__tick = performance.now();
      window.__beat = setInterval(() => {
        window.__tick = performance.now();
        window.sim.advance(1);
      }, 1000);
    });
    await page.waitForFunction(() => !window.sim.playing, null, { timeout: 8000 });
    await page.waitForTimeout(1500);
    const now = await sim(page);
    assert.deepEqual([now.index, now.playing], [1, false]);
    assert.equal(now.elapsed, 133, "in the track's last second");
    noErrors(errors);
  }
});

test("a large clock in the top bar keeps clear of a running sleep timer in a narrow window", async (t) => {
  const settings = { enabled: true, playerEnabled: true, playerClock: true, playerClockPosition: "bar", playerClockScale: 150, playerClockSeconds: true, playerClockFormat: "12" };
  for (const width of [360, 390, 560, 700]) {
    const { page, errors } = await setup(t, { viewport: { width, height: 844 }, settings });
    await openPlayer(page, 0);
    await pickSleep(page, "End of this track");
    const [close, clock, sleep] = await inPlayer(page, (root) =>
      ['[aria-label="Close standalone player"]', ".top > .clock", ".btn.sleep"].map((s) => root.querySelector(s).getBoundingClientRect().toJSON())
    );
    assert.ok(clock.left >= close.right && clock.right <= sleep.left, `${width}: ${close.right} | ${clock.left}-${clock.right} | ${sleep.left}`);
    noErrors(errors);
  }
});

test("in a very short window the whole sleep timer menu can be reached", async (t) => {
  const { page, errors } = await setup(t, { viewport: { width: 800, height: 260 } });
  await openPlayer(page, 0);
  await pickSleep(page, "15 minutes");
  await clickToggle(page, ".btn.sleep");
  await page.keyboard.press("End");
  const [menu, off] = await inPlayer(page, (root) =>
    [root.querySelector(".sleep-menu"), root.activeElement].map((n) => n.getBoundingClientRect().toJSON())
  );
  assert.ok(menu.bottom <= 260, `menu ends at ${menu.bottom}`);
  assert.ok(off.top >= menu.top && off.bottom <= menu.bottom, "the last item scrolls into view");
  noErrors(errors);
});

// --- Mini player: a real Document Picture-in-Picture window ---------------------

const BAR_MINI = "[data-scx-mini-launcher]";
/** Evaluate inside the open mini window's (test-open) shadow root. */
const inMini = (page, fn, arg) =>
  page.evaluate(
    ([source, a]) => {
      const pip = window.documentPictureInPicture.window;
      const root = pip && pip.document.querySelector("[data-scx-mini]")?.shadowRoot;
      // eslint-disable-next-line no-new-func
      return root ? new Function("root", "pip", "arg", `return (${source})(root, pip, arg);`)(root, pip, a) : null;
    },
    [fn.toString(), arg]
  );
const miniText = (page, selector) => inMini(page, (root, _pip, s) => root.querySelector(s)?.textContent ?? null, selector);
const miniOpen = (page) => page.waitForFunction(() => window.documentPictureInPicture.window?.document.querySelector("[data-scx-mini]"), null, { timeout: 5000 });
const miniGone = (page) =>
  page.waitForFunction(() => !window.documentPictureInPicture.window && !window.__scxPlayer.controller.debug().mini.open, null, { timeout: 5000 });
async function untilMini(page, fn, arg, message) {
  for (let i = 0; i < 100; i += 1) {
    if (await inMini(page, fn, arg)) {
      return;
    }
    await page.waitForTimeout(50);
  }
  assert.fail(message || `never true in the mini player: ${fn}`);
}
async function openMini(t, opts = {}, index = 0) {
  const fixture = await setup(t, opts);
  await load(fixture.page, index);
  await fixture.page.click(BAR_MINI);
  await miniOpen(fixture.page);
  return fixture;
}
const miniLayout = (page) => inMini(page, (root) => root.querySelector(".mini").dataset.layout);
const pressMini = (page, label) => inMini(page, (root, _pip, l) => root.querySelector(`button[aria-label^="${l}"]`).click(), label);
const setSettings = (page, partial) =>
  page.evaluate(async (p) => window.__stub.externalSet("sync", { scxSettings: { ...(await ScxSettings.getSettings()), ...p } }), partial);

test("the mini player opens from the bar, follows the track, drives SoundCloud and closes again", async (t) => {
  const { page, errors } = await openMini(t);
  assert.equal(await page.getAttribute(BAR_MINI, "aria-pressed"), "true");
  assert.equal(await page.getAttribute(BAR_MINI, "aria-label"), "Close mini player");
  assert.equal(await page.evaluate((s) => document.querySelector(s).previousElementSibling.classList.contains("playControls__soundBadge"), BAR_MINI), true);
  assert.equal(await page.evaluate((s) => document.querySelector(s).nextElementSibling.hasAttribute("data-scx-player-launcher"), BAR_MINI), true);
  assert.equal(await miniLayout(page), "minimal");
  await untilMini(page, (root) => root.querySelector(".m-title").textContent.startsWith("Night Shift"));
  assert.equal(await miniText(page, ".m-artist"), "Fixture Artist A");

  await pressMini(page, "Pause");
  await untilMini(page, (root) => root.querySelector(".play").getAttribute("aria-label") === "Play");
  await pressMini(page, "Next track");
  await untilMini(page, (root) => root.querySelector(".m-title").textContent === "Short Track");
  await pressMini(page, "Like");
  await untilMini(page, (root) => root.querySelector(".like").getAttribute("aria-pressed") === "true");
  assert.deepEqual(await page.evaluate(() => [window.sim.liked, window.sim.counts.toggle, window.sim.counts.next]), [true, 1, 1]);

  await page.click(BAR_MINI);
  await miniGone(page);
  assert.equal(await page.getAttribute(BAR_MINI, "aria-pressed"), "false");
  noErrors(errors);
});

test("the mini player's progress line shows the position and seeks by mouse and keyboard", async (t) => {
  const { page, errors } = await openMini(t, {}, 1);
  const now = () => inMini(page, (root) => Number(root.querySelector(".m-progress").getAttribute("aria-valuenow")));
  await page.evaluate(() => window.sim.advance(30));
  await untilMini(page, (root) => Math.abs(Number(root.querySelector(".m-progress").getAttribute("aria-valuenow")) - 30) <= 1);
  await inMini(page, (root, pip) => {
    const line = root.querySelector(".m-progress");
    const box = line.getBoundingClientRect();
    const at = (type, x) => line.dispatchEvent(new pip.PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: box.left + box.width * x, clientY: box.top + 4 }));
    at("pointerdown", 0.2);
    at("pointermove", 0.5);
    at("pointerup", 0.5);
  });
  assert.ok(Math.abs((await now()) - 67) <= 1, "the target shows at once");
  await page.waitForFunction(() => Math.abs(window.sim.elapsed - 67) <= 1.5);
  assert.equal(await page.evaluate(() => window.sim.counts.seek), 1, "one seek, on release");
  await inMini(page, (root, pip) => root.querySelector(".m-progress").dispatchEvent(new pip.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true, composed: true })));
  await page.waitForFunction(() => Math.abs(window.sim.elapsed - 72) <= 2);
  noErrors(errors);
});

test("a drag on the mini player's progress line ends with its track", async (t) => {
  const { page, errors } = await openMini(t, {}, 2);
  const at = (type, x) =>
    inMini(page, (root, pip, [name, share]) => {
      const line = root.querySelector(".m-progress");
      const box = line.getBoundingClientRect();
      line.dispatchEvent(new pip.PointerEvent(name, { bubbles: true, button: 0, pointerId: 1, clientX: box.left + box.width * share, clientY: box.top + 4 }));
    }, [type, x]);
  await at("pointerdown", 0.8);
  await load(page, 1);
  await untilMini(page, (root) => root.querySelector(".m-title").textContent === "Short Track");
  assert.equal(await inMini(page, (root) => root.querySelector(".m-progress").getAttribute("aria-valuenow")), "0");
  await at("pointerup", 0.8);
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.sim.counts.seek), 0, "the new track is left alone");
  noErrors(errors);
});

test("only a Like that makes SoundCloud ask something brings its tab forward, once", async (t) => {
  const { page, errors } = await openMini(t, { settings: { enabled: true, playerEnabled: true, miniPlayerLayout: "artwork" }, clock: true });
  await page.evaluate(() => {
    window.focused = 0;
    window.focus = () => (window.focused += 1);
    window.ask = () => {
      const modal = document.createElement("div");
      modal.className = "modal showing";
      modal.style.cssText = "position:fixed;inset:0;width:100px;height:100px";
      document.body.append(modal);
    };
    window.ask();
  });
  const focused = () => page.evaluate(() => window.focused);
  // A dialog that was already there has nothing to do with the press.
  await pressMini(page, "Pause");
  await pressMini(page, "Like");
  await tick(page, 1800);
  assert.equal(await focused(), 0);
  await page.evaluate(() => document.querySelector(".modal.showing").remove());
  await pressMini(page, "Like");
  await page.evaluate(() => window.ask());
  await tick(page, 1800);
  assert.equal(await focused(), 1);
  noErrors(errors);
});

test("reloading the SoundCloud tab closes the mini player", async (t) => {
  const { page, context, errors } = await openMini(t);
  const windows = context.pages().length;
  await page.reload();
  await page.waitForFunction((s) => document.querySelector(s), BAR_MINI);
  assert.equal(await page.evaluate(() => window.documentPictureInPicture.window), null);
  assert.equal(await page.getAttribute(BAR_MINI, "aria-pressed"), "false");
  assert.ok(context.pages().length <= windows);
  noErrors(errors);
});

test("in every layout the mini player's controls show for the keyboard and while paused, and rest while it plays", async (t) => {
  const { page, errors } = await openMini(t, { settings: { enabled: true, playerEnabled: true, miniPlayerLayout: "artwork" }, reducedMotion: "reduce" });
  const shown = (value, layout) =>
    untilMini(
      page,
      (root, pip, v) => {
        const groups = [...root.querySelectorAll(".m-ctl")];
        return groups.length > 0 && groups.every((g) => pip.getComputedStyle(g).opacity === v) && [...root.querySelectorAll("button.m-btn")].every((b) => b.closest(".m-ctl"));
      },
      value,
      `${layout}: opacity ${value}`
    );
  for (const layout of ["artwork", "lyrics", "minimal"]) {
    await setSettings(page, { miniPlayerLayout: layout });
    await untilMini(page, (root, _p, l) => root.querySelector(".mini").dataset.layout === l, layout);
    // The test browser gives the window the page's size; a real one opens small.
    await inMini(page, (root) => Object.assign(root.host.style, { right: "auto", bottom: "auto", width: "400px", height: "240px" }));
    await shown("0", layout);
    await page.evaluate(() => document.querySelector(".playControls__play").click());
    await shown("1", layout);
    await page.evaluate(() => document.querySelector(".playControls__play").click());
    await shown("0", layout);
    await inMini(page, (root) => root.querySelector(".play").focus({ focusVisible: true }));
    await shown("1", layout);
    await inMini(page, (root) => root.querySelector(".play").blur());
    // At rest the track is still told: the title is drawn, and never under the progress line.
    const title = await inMini(page, (root, pip) => {
      const node = root.querySelector(".m-title");
      const r = node.getBoundingClientRect();
      return { opacity: pip.getComputedStyle(node).opacity, width: r.width, bottom: r.bottom, line: root.querySelector(".m-progress .rail").getBoundingClientRect().top };
    });
    assert.ok(title.opacity === "1" && title.width > 40 && title.bottom <= title.line, `${layout}: ${JSON.stringify(title)}`);
  }
  noErrors(errors);
});

test("the mini player's backdrop is the cover, and its layout button draws the layout it switches to", async (t) => {
  const { page, errors } = await openMini(t);
  for (const [layout, following] of [["minimal", "artwork"], ["artwork", "lyrics"], ["lyrics", "minimal"]]) {
    await setSettings(page, { miniPlayerLayout: layout });
    await untilMini(page, (root, _p, l) => root.querySelector(".mini").dataset.layout === l, layout);
    assert.equal(await inMini(page, (root) => root.querySelector('button[aria-label^="Layout"] svg').dataset.icon), `layout-${following}`);
    if (layout === "artwork") {
      assert.equal(await inMini(page, (root) => root.querySelector(".m-back")), null, "Artwork shows the cover itself");
      continue;
    }
    // The test browser never finishes a picture in this window, so its arrival is played.
    const look = () =>
      inMini(page, (root, pip) => {
        const back = root.querySelector(".m-back");
        return { hidden: back.hidden, src: back.querySelector("img").getAttribute("src"), blur: pip.getComputedStyle(back.querySelector("img")).filter, under: pip.getComputedStyle(back).zIndex };
      });
    const cover = await inMini(page, (root) => {
      const img = root.querySelector("img.s-cover, img.l-cover");
      img.onload();
      return img.getAttribute("src");
    });
    const loaded = await look();
    assert.ok(cover && !loaded.hidden && loaded.src === cover && /blur/.test(loaded.blur) && loaded.under === "-1", `${layout}: ${JSON.stringify(loaded)}`);
    if (layout !== "lyrics") {
      continue; // once it has failed, this track's picture is not asked for again
    }
    await inMini(page, (root) => {
      const img = root.querySelector("img.s-cover, img.l-cover");
      for (let i = 0; i < 4 && img.getAttribute("src"); i += 1) {
        img.onerror();
      }
    });
    const failed = await look();
    assert.ok(failed.hidden && !failed.src, `${layout}, no picture: ${JSON.stringify(failed)}`);
  }
  noErrors(errors);
});

test("the mini player's layouts change in turn, are remembered and follow a change made elsewhere", async (t) => {
  const { page, errors } = await openMini(t);
  for (const next of ["artwork", "lyrics", "minimal", "artwork"]) {
    await pressMini(page, "Layout");
    assert.equal(await miniLayout(page), next);
    await page.waitForFunction((l) => window.__stub.stores.sync.scxSettings?.miniPlayerLayout === l, next);
  }
  await page.click(BAR_MINI);
  await miniGone(page);
  await page.click(BAR_MINI);
  await miniOpen(page);
  assert.equal(await miniLayout(page), "artwork");
  await setSettings(page, { miniPlayerLayout: "lyrics" });
  await untilMini(page, (root) => root.querySelector(".mini").dataset.layout === "lyrics");
  // Two quick presses: the first one's echo must not undo the second.
  await inMini(page, (root) => {
    root.querySelector('button[aria-label^="Layout"]').click();
    root.querySelector('button[aria-label^="Layout"]').click();
  });
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings.miniPlayerLayout === "artwork");
  await page.waitForTimeout(100);
  assert.equal(await miniLayout(page), "artwork");
  noErrors(errors);
});

test("opened from the player, the mini player takes its place", async (t) => {
  const { page, errors } = await setup(t);
  await openPlayer(page, 0);
  await clickToggle(page, ".mini-toggle");
  await miniOpen(page);
  await playerClosed(page);
  // The player can be opened beside it; its button then closes the window only.
  await clickLauncher(page);
  await page.waitForFunction(() => document.getElementById("scx-player-host")?.shadowRoot?.querySelector(".mini-toggle[aria-pressed=true]"));
  await clickToggle(page, ".mini-toggle");
  await miniGone(page);
  assert.equal(await page.evaluate(() => window.__scxPlayer.controller.isOpen()), true);
  noErrors(errors);
});

test("a mini player the browser refuses leaves the player open and says so", async (t) => {
  const { page, errors } = await setup(t);
  await page.evaluate(() => {
    window.documentPictureInPicture.requestWindow = () => Promise.reject(new DOMException("no", "NotAllowedError"));
  });
  await openPlayer(page, 0);
  await clickToggle(page, ".mini-toggle");
  await until(page, (root) => root.textContent.includes("didn't open the mini player"));
  assert.equal(await page.evaluate(() => window.__scxPlayer.controller.isOpen()), true);
  noErrors(errors);
});

test("closing the mini window, its switch and the toolkit's leave nothing behind", async (t) => {
  const { page, errors } = await openMini(t, { settings: { enabled: true, playerEnabled: true, miniPlayerLayout: "lyrics" } });
  const lyrics = { ok: true, synced: LRC, plain: null, instrumental: false };
  const rest = async () => {
    await miniGone(page);
    const { mini } = await debug(page);
    assert.deepEqual(mini, { open: false, opening: false });
  };
  // The window's own close button.
  await page.evaluate(() => window.documentPictureInPicture.window.close());
  await rest();
  assert.equal(await page.getAttribute(BAR_MINI, "aria-pressed"), "false");

  await lyricsStub(page, lyrics);
  await page.click(BAR_MINI);
  await miniOpen(page);
  await setSettings(page, { miniPlayer: false });
  await rest();
  await page.waitForFunction((s) => !document.querySelector(s), BAR_MINI);
  await openPlayer(page, 0);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".mini-toggle").hidden), true);

  // On without the standalone player: the bar button stands alone.
  await setSettings(page, { miniPlayer: true, playerEnabled: false });
  await page.waitForFunction((s) => document.querySelector(s) && !document.querySelector("[data-scx-player-launcher]"), BAR_MINI);
  await page.click(BAR_MINI);
  await miniOpen(page);
  await untilMini(page, (root) => root.querySelector(".m-title").textContent.startsWith("Night Shift"));
  await setSettings(page, { enabled: false });
  await rest();
  assert.equal(await page.locator(BAR_MINI).count(), 0);
  assert.equal((await debug(page)).adapterObservers, 0);
  noErrors(errors);
});

test("the mini window is asked for at its layout's own size, not the last window's", async (t) => {
  const { page, errors } = await setup(t);
  await load(page, 0);
  await page.evaluate(() => {
    const real = window.documentPictureInPicture.requestWindow.bind(window.documentPictureInPicture);
    window.documentPictureInPicture.requestWindow = (o) => real((window.asked = o));
  });
  await page.click(BAR_MINI);
  await miniOpen(page);
  assert.deepEqual(await page.evaluate(() => window.asked), { width: 400, height: 72, preferInitialWindowPlacement: true });
  noErrors(errors);
});

test("switched off while the mini window is still opening, it closes on arrival", async (t) => {
  const { page, errors } = await setup(t);
  await load(page, 0);
  await page.evaluate(() => {
    const real = window.documentPictureInPicture.requestWindow.bind(window.documentPictureInPicture);
    window.asked = 0;
    window.documentPictureInPicture.requestWindow = async (o) => {
      window.asked += 1;
      const pip = await real(o);
      await new Promise((r) => (window.release = r));
      return pip;
    };
  });
  await page.click(BAR_MINI);
  await page.click(BAR_MINI);
  await page.waitForFunction(() => window.release);
  assert.equal(await page.evaluate(() => window.asked), 1, "a double click asks once");
  await setSettings(page, { miniPlayer: false });
  await page.waitForFunction((s) => !document.querySelector(s), BAR_MINI);
  await page.evaluate(() => window.release());
  await miniGone(page);
  noErrors(errors);
});

test("the mini player wears the theme and font and follows their changes", async (t) => {
  const { page, errors } = await openMini(t, { settings: { enabled: true, playerEnabled: true, theme: "matrix" } });
  const look = () =>
    inMini(page, (root, pip) => {
      const token = (name) => root.host.style.getPropertyValue(name);
      return { background: token("--scx-background"), text: token("--scx-text"), accent: token("--scx-accent"), font: pip.getComputedStyle(root.querySelector(".m-title")).fontFamily };
    });
  const pageTokens = () =>
    page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return ["--scx-background", "--scx-text", "--scx-accent"].map((n) => s.getPropertyValue(n).trim());
    });
  await page.waitForFunction(() => document.documentElement.classList.contains("scx-theme"));
  const first = await look();
  assert.deepEqual([first.background, first.text, first.accent], await pageTokens());
  assert.equal(first.font, await page.evaluate(() => getComputedStyle(document.body).fontFamily));
  const themes = await page.evaluate(() => ScxSettings.THEMES);
  const other = themes.find((id) => !["default", "matrix", "custom"].includes(id));
  await setSettings(page, { theme: other });
  await untilMini(page, (root, _p, old) => root.host.style.getPropertyValue("--scx-background") !== old || root.host.style.getPropertyValue("--scx-accent") === "x", first.background);
  const second = await look();
  assert.deepEqual([second.background, second.text, second.accent], await pageTokens());
  await setSettings(page, { font: await page.evaluate(() => ScxSettings.FONTS.find((font) => font.id !== "default").id) });
  await untilMini(page, (root, pip, old) => pip.getComputedStyle(root.querySelector(".m-title")).fontFamily !== old, first.font, "the font follows");
  assert.equal((await look()).font, await page.evaluate(() => getComputedStyle(document.body).fontFamily));
  // Default: SoundCloud's own light or dark.
  await setSettings(page, { theme: "default" });
  await untilMini(page, (root) => root.host.style.getPropertyValue("--scx-background") === "#111111");
  await page.evaluate(() => document.body.classList.add("theme-light"));
  await untilMini(page, (root) => root.host.style.getPropertyValue("--scx-background") === "#f2f2f2");
  // Over the cover, Artwork is white on dark whatever the theme.
  await setSettings(page, { miniPlayerLayout: "artwork" });
  await untilMini(page, (root) => root.querySelector(".mini").dataset.layout === "artwork");
  assert.deepEqual(await inMini(page, (root, pip) => [".m-title", ".play"].map((s) => pip.getComputedStyle(root.querySelector(s)).color)), ["rgb(255, 255, 255)", "rgb(10, 10, 12)"]);
  noErrors(errors);
});

test("the mini player looks lyrics up only for its Lyrics layout, and shows the line being sung", async (t) => {
  const { page, errors } = await openMini(t, {}, 1);
  await lyricsStub(page, { ok: true, synced: LRC, plain: null, instrumental: false });
  await pressMini(page, "Layout");
  await page.waitForTimeout(100);
  assert.deepEqual(await lyricsMessages(page), [], "nothing is asked for the other layouts");
  await pressMini(page, "Layout");
  await untilMini(page, (root) => root.querySelector(".l-line.now").textContent === "Line 0");
  assert.equal((await lyricsMessages(page)).length, 1);
  await page.evaluate(() => window.sim.advance(25));
  await untilMini(page, (root) => root.querySelector(".l-line.now").textContent === "Line 2");
  assert.deepEqual(await inMini(page, (root) => [...root.querySelectorAll(".l-line")].map((n) => n.textContent)), ["Line 1", "Line 2", "Line 3"]);
  assert.equal((await debug(page)).mini.lyricsTimer, true);
  await pressMini(page, "Pause");
  await page.waitForFunction(() => !window.__scxPlayer.controller.debug().mini.lyricsTimer);

  // The next track has text without times, the one after that has none.
  await lyricsStub(page, { ok: true, synced: null, plain: "Just words", instrumental: false });
  await pressMini(page, "Next track");
  await untilMini(page, (root) => root.querySelector(".l-empty").textContent === "No timed lyrics for this track" && !root.querySelector(".l-empty").hidden);
  assert.equal(await inMini(page, (root) => root.querySelector(".l-line.now").hidden), true);
  assert.equal((await lyricsMessages(page)).length, 2);
  await pressMini(page, "Layout");
  assert.equal((await debug(page)).mini.lyrics, "idle");
  noErrors(errors);
});

test("the mini player's layouts fit from the smallest window to a wide one", async (t) => {
  const { page, errors } = await openMini(t, { reducedMotion: "reduce" });
  for (const layout of ["minimal", "artwork", "lyrics"]) {
    await setSettings(page, { miniPlayerLayout: layout });
    await untilMini(page, (root, _p, l) => root.querySelector(".mini").dataset.layout === l, layout);
    for (const [width, height] of [[240, 52], [384, 72], [400, 72], [640, 72], [384, 232], [320, 320], [240, 120], [900, 120], [283, 190], [640, 400]]) {
      const outside = await inMini(
        page,
        (root, _pip, [w, h]) => {
          Object.assign(root.host.style, { right: "auto", bottom: "auto", width: `${w}px`, height: `${h}px` });
          const box = root.host.getBoundingClientRect();
          return [...root.querySelectorAll("button")]
            .filter((b) => b.getClientRects().length)
            .filter((b) => {
              const r = b.getBoundingClientRect();
              return r.left < box.left - 0.5 || r.right > box.right + 0.5;
            })
            .map((b) => b.getAttribute("aria-label"));
        },
        [width, height]
      );
      assert.deepEqual(outside, [], `${layout} ${width}x${height}`);
      assert.ok(await inMini(page, (root) => root.querySelector(".play").getClientRects().length > 0), `${layout} ${width}x${height} keeps Play`);
      // No two buttons share a place, also in a short Artwork window.
      const clash = await inMini(page, (root) => {
        const shown = [...root.querySelectorAll("button")].filter((b) => b.getClientRects().length && !b.classList.contains("m-progress"));
        const boxes = shown.map((b) => [b.getAttribute("aria-label"), b.getBoundingClientRect()]);
        const hits = [];
        boxes.forEach(([a, r], i) => boxes.slice(i + 1).forEach(([b, q]) => r.left < q.right - 0.5 && q.left < r.right - 0.5 && r.top < q.bottom - 0.5 && q.top < r.bottom - 0.5 && hits.push(`${a} / ${b}`)));
        return hits;
      });
      assert.deepEqual(clash, [], `${layout} ${width}x${height}: buttons overlap`);
      if (layout === "minimal") {
        // Whatever the window's shape, the cover leaves room for the title and the seek line.
        const room = await inMini(page, (root) => [root.querySelector(".m-title").getBoundingClientRect().width, root.querySelector(".m-progress").getBoundingClientRect().width]);
        assert.ok(room[0] >= 60 && room[1] >= width * 0.6, `minimal ${width}x${height}: title ${room[0]}, seek line ${room[1]}`);
        const wide = await inMini(page, (root, pip) => ({ time: root.querySelector(".m-time").getClientRects().length > 0, stay: pip.getComputedStyle(root.querySelector(".s-ctl")).opacity }));
        assert.deepEqual(wide, width >= 600 ? { time: true, stay: "1" } : { time: false, stay: "0" }, `minimal ${width}x${height}: ${JSON.stringify(wide)}`);
      }
      if (layout === "minimal" && height >= 190) {
        // Taller than the row: the cover fills the space above it, and the row keeps the bottom edge.
        const tall = await inMini(page, (root) => {
          const at = (s) => [...root.querySelectorAll(s)].find((n) => n.getClientRects().length).getBoundingClientRect();
          const [cover, text, ctl] = [at(".s-cover"), at(".s-text"), at(".s-ctl")];
          return { cover: [cover.left, cover.top, cover.width, cover.height], text: [text.top, text.bottom], ctl: ctl.top >= cover.bottom, apart: text.right <= ctl.left };
        });
        assert.deepEqual(tall, { cover: [0, 0, width, height - 56], text: [height - 56, height], ctl: true, apart: width >= 600 }, `minimal ${width}x${height}`);
      }
      if ({ minimal: "400x72", artwork: "320x320", lyrics: "384x232" }[layout] === `${width}x${height}`) {
        assert.ok(await inMini(page, (root) => root.querySelector(".like").getClientRects().length > 0), `${layout} opens with Like in sight`);
      }
    }
  }
  noErrors(errors);
});

/** The mini window as a page of its own, for real clicks and keys. */
async function miniPage(context) {
  for (let i = 0; i < 40; i += 1) {
    for (const candidate of context.pages()) {
      if (await candidate.evaluate(() => Boolean(document.querySelector("[data-scx-mini]"))).catch(() => false)) {
        return candidate;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return assert.fail("the mini window is not among the pages");
}

test("in the mini player Space plays and pauses and arrows seek, wherever the mouse clicked", async (t) => {
  const { page, context, errors } = await openMini(t);
  const pip = await miniPage(context);
  const count = async (key) => (await counts(page))[key];
  const reach = (key, value) => page.waitForFunction(([k, v]) => window.sim.counts[k] === v, [key, value], { timeout: 3000 });
  await pip.keyboard.press("Space");
  await reach("toggle", 1);
  // A clicked button does not keep Space for itself.
  await pip.locator('button[aria-label="Next track"]').click();
  await reach("next", 1);
  await pip.keyboard.press("Space");
  await reach("toggle", 2);
  assert.equal(await count("next"), 1);
  // One reached with Tab does.
  await inMini(page, (root) => root.querySelector('button[aria-label="Next track"]').focus());
  await pip.keyboard.press("Space");
  await reach("next", 2);
  assert.equal(await count("toggle"), 2);
  await inMini(page, (root) => root.activeElement?.blur());
  await load(page, 1);
  await untilMini(page, (root) => root.querySelector(".m-title").textContent === "Short Track");
  const before = await count("seek");
  await pip.keyboard.press("ArrowRight");
  await page.waitForFunction(() => Math.abs(window.sim.elapsed - 5) <= 1.5, null, { timeout: 3000 });
  await pip.keyboard.press("PageUp");
  await page.waitForFunction(() => Math.abs(window.sim.elapsed - 35) <= 2, null, { timeout: 3000 });
  await pip.keyboard.press("Home");
  await page.waitForFunction(() => window.sim.elapsed <= 1, null, { timeout: 3000 });
  assert.equal(await count("seek"), before + 3);
  // The browser's own shortcuts, and a held Space, are left alone.
  const toggles = await count("toggle");
  await pip.keyboard.press("Control+ArrowRight");
  await pip.keyboard.press("Alt+Space");
  await pip.keyboard.down("Space");
  await pip.keyboard.down("Space");
  await pip.keyboard.up("Space");
  await reach("toggle", toggles + 1);
  assert.equal(await count("seek"), before + 3);
  assert.equal(await count("hotkey"), 0, "SoundCloud's own shortcut stays out of it");
  noErrors(errors);
});

test("the mini player's Lyrics layout can look a failed track up again", async (t) => {
  const { page, errors } = await setup(t, { settings: { enabled: true, playerEnabled: true, miniPlayerLayout: "lyrics" } });
  await lyricsStub(page, { ok: false, reason: "network" });
  await load(page, 1);
  await page.click(BAR_MINI);
  await miniOpen(page);
  const retry = () => inMini(page, (root) => root.querySelector(".l-retry")?.getClientRects().length > 0);
  await untilMini(page, (root) => root.querySelector(".l-empty").textContent === "Lyrics couldn't be loaded");
  assert.equal(await retry(), true);
  await lyricsStub(page, { ok: true, synced: LRC, plain: null, instrumental: false });
  await inMini(page, (root) => root.querySelector(".l-retry").click());
  await untilMini(page, (root) => root.querySelector(".l-line.now").textContent === "Line 0");
  assert.equal(await retry(), false);
  noErrors(errors);
});

test("a lyrics file opened in the player shows at once in the mini player beside it", async (t) => {
  const { page, errors } = await openMini(t, { settings: { enabled: true, playerEnabled: true, miniPlayerLayout: "lyrics" } }, 1);
  await untilMini(page, (root) => root.querySelector(".l-empty").textContent === "No timed lyrics for this track");
  await clickLauncher(page);
  await clickToggle(page, ".lyrics-toggle");
  await until(page, (root) => !root.querySelector(".lyrics-open").hidden);
  await chooseLyrics(page, "mine.lrc", "[00:00.00] Mine", ".lyrics-open");
  await untilMini(page, (root) => root.querySelector(".l-line.now").textContent === "Mine");
  noErrors(errors);
});

test("with reduced motion nothing in the mini player moves by itself", async (t) => {
  const { page, errors } = await openMini(t, { reducedMotion: "reduce", settings: { enabled: true, playerEnabled: true, miniPlayerLayout: "artwork" } });
  const durations = await inMini(page, (root, pip) => [...root.querySelectorAll(".m-ctl, .m-btn, .rail")].map((n) => pip.getComputedStyle(n).transitionDuration));
  assert.ok(durations.length > 4 && durations.every((d) => d === "0s"), String(durations));
  noErrors(errors);
});

test("in a narrow window the mini player's button leaves the bar to the player's", async (t) => {
  const { page, errors } = await setup(t, { viewport: { width: 360, height: 800 } });
  await load(page, 0);
  assert.equal(await page.locator(BAR_MINI).isVisible(), false);
  await clickLauncher(page);
  await until(page, (root) => Boolean(root.querySelector(".mini-toggle").getClientRects().length));
  const outside = await inPlayer(page, (root) => [...root.querySelectorAll(".top button")].filter((b) => b.getClientRects().length && (b.getBoundingClientRect().right > 360 || b.getBoundingClientRect().left < 0)).length);
  assert.equal(outside, 0);
  await setSettings(page, { playerEnabled: false });
  await playerClosed(page);
  await page.waitForFunction((s) => document.querySelector(s).getClientRects().length > 0, BAR_MINI);
  noErrors(errors);
});

test("without Document Picture-in-Picture there are no mini player buttons", async (t) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  await context.addInitScript(() => delete window.documentPictureInPicture);
  const { page, errors } = await openFixture(context, { origin, art });
  await openPlayer(page, 0);
  assert.equal(await page.locator(BAR_MINI).count(), 0);
  assert.equal(await inPlayer(page, (root) => root.querySelector(".mini-toggle").hidden), true);
  noErrors(errors);
});

test("the toolkit's page scripts do nothing inside the mini window", async (t) => {
  const { page, errors } = await openMini(t);
  // The browser runs the content scripts in the window too; do the same here.
  const ran = await page.evaluate(async (files) => {
    const pip = window.documentPictureInPicture.window;
    pip.chrome = window.chrome;
    const before = pip.document.documentElement.outerHTML.length;
    for (const file of files) {
      pip.eval(await (await fetch(`/${file}`)).text());
    }
    await new Promise((r) => setTimeout(r, 300));
    return { controller: Boolean(pip.__scxPlayer?.controller), grew: pip.document.documentElement.outerHTML.length - before, classes: pip.document.documentElement.className };
  }, contentScripts());
  assert.deepEqual(ran, { controller: false, grew: 0, classes: "" });
  noErrors(errors);
});

test("the control panel switches the mini player buttons", async (t) => {
  const { page, errors } = await popup(t);
  assert.equal(await page.isChecked("#mini-player"), true, "on by default");
  await page.locator('label[for="mini-player"]').click();
  await page.waitForFunction(() => window.__stub.stores.sync.scxSettings?.miniPlayer === false);
  noErrors(errors);
});
