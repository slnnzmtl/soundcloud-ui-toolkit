// Records the promo video's scenes as JPEG frames, on virtual time.
//   node scripts/promo/record.mjs [scene ...]    (default: all, four at a time)
// Output: dist/promo/frames/<scene>/00000.jpg … and <scene>.json, the pointer's
// place in every frame (compose.py draws it). Times are in seconds of the video,
// which are also seconds of the song; scenes.json holds each scene's range.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openPopup, startServer } from "../fixtures/harness.mjs";
import { HERE, launch, readJson, work, write } from "./paths.mjs";
import { openStage } from "./stage.mjs";

const { fps: FPS, scenes: SCENES } = readJson(path.join(HERE, "scenes.json"));
const PAGE = { width: 1680, height: 945, scale: 1920 / 1680 };
const PLAYER = { width: 1440, height: 810, scale: 1920 / 1440 };
const LOOK = {
  theme: "cyberpunk",
  heroBackgroundStyle: "cover",
  heroWaveformStyle: "accent",
  font: "unbounded",
  playerColors: "theme",
  playerBackground: "glow",
  playerIntensity: 100,
  playerDim: 40,
  playerScale: 115,
};

const ease = (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
const frameFile = (scene, i) => work("frames", scene, `${String(i).padStart(5, "0")}.jpg`);
const capture = (page, file) => page.screenshot({ path: file, type: "jpeg", quality: 96 });
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

function emptyFrames(scene) {
  fs.rmSync(work("frames", scene), { recursive: true, force: true });
  fs.mkdirSync(work("frames", scene), { recursive: true });
}

/** The pointer: glides between places and remembers clicks for the ripple. */
class Pointer {
  constructor(x, y, surface = "page") {
    this.at = { x, y, surface };
    this.pressed = 0;
    this.path = null;
  }
  glide(to, from, until) {
    this.path = { start: { ...this.at }, to, from, until };
  }
  press() {
    this.pressed = 1;
  }
  /** Until its first glide the pointer rests, and the page has no hover. */
  get moving() {
    return this.path !== null;
  }
  step(time) {
    if (this.path && time >= this.path.from - 1e-6) {
      const { start, to, from, until } = this.path;
      const u = ease(Math.min(1, Math.max(0, (time - from) / (until - from))));
      this.at.x = start.x + (to.x - start.x) * u;
      this.at.y = start.y + (to.y - start.y) * u;
    }
    this.pressed = Math.max(0, this.pressed - 5 / FPS);
    const { x, y, surface } = this.at;
    return { x: +x.toFixed(1), y: +y.toFixed(1), surface, pressed: +this.pressed.toFixed(2) };
  }
}

/** Play a scene. events: [time, action]; hover: move the page's real mouse too. */
async function record(stage, scene, { pointer, events = [], hover = false, each }) {
  const { from, to } = SCENES[scene];
  const queue = [...events].sort((a, b) => a[0] - b[0]);
  const track = [];
  emptyFrames(scene);
  await stage.play(from, to - from, FPS, async (i, time) => {
    const due = queue.filter(([at]) => at <= time + 1e-6);
    for (const [, action] of due) {
      queue.shift();
      await action(time);
    }
    if (pointer) {
      track.push(pointer.step(time));
      if (hover && pointer.moving) {
        await stage.page.mouse.move(pointer.at.x, pointer.at.y);
      }
    }
    if (due.length) {
      await stage.settle();
    }
    if (each) {
      await each(i);
    }
    await capture(stage.page, frameFile(scene, i));
  });
  write(work("frames", `${scene}.json`), JSON.stringify(track));
  if (stage.errors.length) {
    throw new Error(`${scene}: ${stage.errors.join("; ")}`);
  }
}

/** Open the player a little before the scene, so the visuals are under way. */
async function openPlayerScene(browser, scene, { settings, track = 0, warmUp = 7 }) {
  const stage = await openStage(browser, { ...PLAYER, settings });
  await stage.start(track);
  await stage.openPlayer();
  await stage.page.mouse.move(720, 760);
  await stage.play(SCENES[scene].from - warmUp, warmUp, 24);
  return stage;
}

const RECORDERS = {
  // SoundCloud as it is, then with the toolkit, then the larger queue.
  async page(browser) {
    const stage = await openStage(browser, { ...PAGE, settings: { enabled: false } });
    await stage.start();
    await stage.play(-1, 1, 10);
    await stage.page.waitForTimeout(600); // real time: images decode
    const pointer = new Pointer(1200, 700);
    await record(stage, "page", {
      pointer,
      hover: true,
      events: [
        [2, () => stage.set({ enabled: true })],
        [
          3.6,
          async () => {
            const button = stage.page.locator(".playbackSoundBadge__showQueue");
            pointer.glide(centre(await button.evaluate((e) => e.getBoundingClientRect().toJSON())), 3.6, 4.45);
          },
        ],
        [
          4.5,
          async () => {
            pointer.press();
            await stage.page.evaluate(() => window.sim.toggleQueue());
          },
        ],
        [5.2, () => pointer.glide({ x: 1240, y: 330 }, 5.2, 6.4)],
      ],
    });
  },

  // The real popup, recorded next to the page that its settings go to.
  async panel(browser) {
    const { server, origin } = await startServer();
    const context = await browser.newContext({
      viewport: { width: 800, height: 600 },
      deviceScaleFactor: 1.15,
    });
    await context.addInitScript(fs.readFileSync(path.join(HERE, "page", "virtual-time.js"), "utf8"));
    // openPopup() waits in real time, which must move the popup's virtual time.
    const newPage = context.newPage.bind(context);
    context.newPage = async () => {
      const page = await newPage();
      const wait = page.waitForTimeout.bind(page);
      page.waitForTimeout = async (ms) => {
        for (let i = 0; i < 10; i += 1) {
          await page.evaluate(() => window.__tick(50));
        }
        await wait(ms / 3);
      };
      return page;
    };
    const { page: popup, errors } = await openPopup(context, { origin, settings: { enabled: true } });
    await popup.waitForTimeout(100);

    const stage = await openStage(browser, PAGE);
    await stage.start();
    await stage.play(6, 1, 10);
    await stage.page.waitForTimeout(500);

    const pointer = new Pointer(456, 233, "popup");
    const place = async (selector) =>
      centre(
        await popup.locator(selector).evaluate((element) => {
          return (element.closest("label") || element).getBoundingClientRect().toJSON();
        }),
      );
    /** Send what the popup saved to the page, as chrome.storage would. */
    const applySettings = async () => {
      for (let i = 0; i < 3; i += 1) {
        await popup.evaluate(() => window.__tick(1));
      }
      const saved = await popup.evaluate(() => window.__stub.stores.sync.scxSettings);
      const { theme, heroBackgroundStyle, heroWaveformStyle, font } = saved;
      await stage.set({ theme, heroBackgroundStyle, heroWaveformStyle, font });
    };

    const events = [];
    ["purple", "tide", "flamingo", "matrix", "cyberpunk"].forEach((theme, i) => {
      const at = 8 + i;
      events.push(
        [at - 0.6, async () => pointer.glide(await place(`#theme-${theme}`), at - 0.6, at - 0.08)],
        [
          at,
          async () => {
            pointer.press();
            await popup.evaluate((id) => document.getElementById(id).click(), `theme-${theme}`);
            await applySettings();
          },
        ],
      );
    });
    events.push(
      [12.3, async () => pointer.glide(await place("#ui-font"), 12.3, 12.75)],
      [
        12.8,
        async () => {
          pointer.press();
          await popup.evaluate(() => {
            const select = document.getElementById("ui-font");
            select.value = "unbounded";
            select.dispatchEvent(new Event("input", { bubbles: true }));
            select.dispatchEvent(new Event("change", { bubbles: true }));
          });
          await applySettings();
          await stage.page.evaluate(() => document.fonts.ready.then(() => {}));
          await stage.page.waitForTimeout(500); // real time: the font loads
        },
      ],
    );

    emptyFrames("popup");
    await record(stage, "panel", {
      pointer,
      events,
      each: async (i) => {
        await popup.evaluate((ms) => window.__tick(ms), 1000 / FPS);
        await capture(popup, frameFile("popup", i));
      },
    });
    server.close();
    if (errors.length) {
      throw new Error(`popup: ${errors.join("; ")}`);
    }
  },

  async contours(browser) {
    const stage = await openPlayerScene(browser, "contours", { settings: LOOK, warmUp: 1.4 });
    await record(stage, "contours", {});
  },

  // The Visuals panel: another background, then three other motions.
  async visuals(browser) {
    const stage = await openPlayerScene(browser, "visuals", { settings: LOOK });
    const pointer = new Pointer(1040, 560);
    const place = async (selector) =>
      centre(
        await stage.inPlayer((root, host, wanted) => {
          const element = root.querySelector(wanted);
          return (element.closest("label") || element).getBoundingClientRect().toJSON();
        }, selector),
      );
    const click = (selector, at, travel = 0.55) => [
      [at - travel - 0.05, async () => pointer.glide(await place(selector), at - travel - 0.05, at - 0.05)],
      [
        at,
        async () => {
          pointer.press();
          await stage.page.mouse.down();
          await stage.page.mouse.up();
        },
      ],
    ];
    await record(stage, "visuals", {
      pointer,
      hover: true,
      events: [
        ...click('[aria-controls="scx-visuals"]', 20.75, 0.6),
        ...click('input[name="scx-bg"][value="horizon"]', 21.75),
        ...click('input[name="scx-motion"][value="spectrum"]', 22.75),
        ...click('input[name="scx-motion"][value="scope"]', 24),
        ...click('input[name="scx-motion"][value="warp"]', 25),
      ],
    });
  },

  async lyrics(browser) {
    const settings = {
      ...LOOK,
      theme: "flamingo",
      font: "default",
      playerLyrics: true,
      playerDim: 50,
      playerScale: 135,
    };
    await record(await openPlayerScene(browser, "lyrics", { settings }), "lyrics", {});
  },

  // Next up in the player; the colours follow the cover through three skips.
  async queue(browser) {
    const settings = {
      playerColors: "cover",
      playerBackground: "glow",
      playerIntensity: 100,
      playerDim: 15,
      playerScale: 115,
      playerQueue: true,
    };
    const stage = await openPlayerScene(browser, "queue", { settings });
    const pointer = new Pointer(1180, 560);
    const skip = async (time) => {
      pointer.press();
      stage.offset = -time; // the next track starts at 0:00
      // The simulator keeps the bar and Next up apart: move both.
      await stage.page.evaluate(() => {
        const { sim } = window;
        const next = sim.index + 1;
        sim.cover(next);
        sim.queueActive = next;
        window.__song.id += 1;
        sim.skip(1);
        sim.renderQueue();
      });
    };
    const firstRow = () =>
      stage.inPlayer((root) => {
        const rows = [...root.querySelectorAll("li")].map((row) => row.getBoundingClientRect());
        const row = rows.find((rect) => rect.height > 20);
        return { x: row.x + row.width * 0.36, y: row.y + row.height / 2 };
      });
    await record(stage, "queue", {
      pointer,
      hover: true,
      events: [
        [34.7, async () => pointer.glide(await firstRow(), 34.7, 35.7)],
        [36, skip],
        [37.5, skip],
        [39, skip],
      ],
    });
  },

  async clock(browser) {
    const settings = {
      theme: "azure",
      playerColors: "theme",
      playerBackground: "horizon",
      playerIntensity: 100,
      playerDim: 15,
      playerScale: 115,
      playerClock: true,
      playerClockPosition: "idle",
      playerClockFormat: "24",
      playerClockScale: 130,
    };
    await record(await openPlayerScene(browser, "clock", { settings, track: 5, warmUp: 8 }), "clock", {});
  },

  // Only the moving background: the end card goes over it.
  async outro(browser) {
    const stage = await openPlayerScene(browser, "outro", { settings: { ...LOOK, playerDim: 45 }, warmUp: 8 });
    await stage.inPlayer((root) => {
      root.querySelector(".fg").style.visibility = "hidden";
    });
    await record(stage, "outro", {});
  },
};

/** One process per scene: a scene keeps about one core busy. */
async function recordAll(scenes) {
  const waiting = [...scenes];
  const worker = async () => {
    while (waiting.length) {
      const scene = waiting.shift();
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), scene], { stdio: "inherit" });
      const code = await new Promise((done) => child.on("exit", done));
      if (code !== 0) {
        throw new Error(`Recording "${scene}" failed.`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

const wanted = process.argv.slice(2);
const unknown = wanted.filter((scene) => !RECORDERS[scene]);
if (unknown.length) {
  throw new Error(`Unknown scene: ${unknown.join(", ")}. Scenes: ${Object.keys(RECORDERS).join(", ")}`);
}
if (wanted.length === 1) {
  const started = Date.now();
  const browser = await launch();
  await RECORDERS[wanted[0]](browser);
  await browser.close();
  console.log(`${wanted[0]}: ${((Date.now() - started) / 1000).toFixed(0)} s`);
} else {
  // Longest first, so that the last ones do not leave cores idle.
  const all = ["lyrics", "visuals", "queue", "outro", "contours", "panel", "clock", "page"];
  await recordAll(wanted.length ? wanted : all);
}
