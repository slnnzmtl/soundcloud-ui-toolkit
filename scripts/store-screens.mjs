// The control panel, player and mini player screenshots of the store listing, and
// two close-ups for the product page, taken from the extension's own code with
// invented tracks and generated artwork.
// Output in dist/store-screens/. Look at them, then copy 0*.png (1280×800) over
// the ones in store/screenshots/ and site-*.png over the ones in store/site/.
// Needs the Inter font: installed, or its file given as INTER_FONT=<path>.
import fs from "node:fs";
import path from "node:path";
import { ROOT, chromium, inPlayer, openFixture, openPopup, startServer } from "./fixtures/harness.mjs";

const OUT = path.join(ROOT, "dist", "store-screens");
fs.mkdirSync(OUT, { recursive: true });
const SIZE = { width: 1280, height: 800 };
const file = (name) => path.join(OUT, `${name}.png`);

const FONT = process.env.INTER_FONT
  ? `@font-face { font-family: Inter; font-weight: 100 900; src: url(data:font/woff2;base64,${fs.readFileSync(process.env.INTER_FONT).toString("base64")}); }\n`
  : "";

const { server, origin } = await startServer();
const browser = await chromium.launch();

/** Hills under a moon, 500×500. */
async function cover(top, bottom) {
  const page = await browser.newPage({ viewport: { width: 500, height: 500 } });
  await page.setContent(`<style>body{margin:0}</style><svg width="500" height="500" viewBox="0 0 500 500">
    <linearGradient id="s" x2="0" y2="1"><stop stop-color="${top}"/><stop offset=".7" stop-color="${bottom}"/></linearGradient>
    <rect width="500" height="500" fill="url(#s)"/><circle cx="332" cy="190" r="74" fill="#fff" opacity=".92"/>
    <path d="M0 270C90 330 140 300 210 270S340 200 500 296V500H0Z" fill="#0b0620" opacity=".34"/>
    <path d="M0 340C120 310 180 260 290 294S420 340 500 344V500H0Z" fill="#0b0620" opacity=".45"/>
    <path d="M0 332C160 320 260 440 500 390V500H0Z" fill="#0b0620" opacity=".6"/>
    <path d="M0 470C160 450 320 420 500 428V500H0Z" fill="#0b0620"/></svg>`);
  const png = await page.screenshot();
  await page.close();
  return png;
}

const LYRICS = [
  "Dust on the dashboard, gold in the air",
  "One more hour before the stars are there",
  "Last light over the dunes",
  "Hold it a little longer",
  "We were always leaving too soon",
  "Hold it a little longer",
]
  .map((line, i) => `[0${1 + Math.floor((26 + i * 6) / 60)}:${String((26 + i * 6) % 60).padStart(2, "0")}.00] ${line}`)
  .join("\n");

/** Answers the visuals like audio-tap.js does, with a steady chord. */
const SOUND = () => {
  document.addEventListener("scx-audio-pull", () => {
    const t = performance.now() / 1000;
    const wave = Uint8Array.from({ length: 2048 }, (_, i) => {
      const x = i / 44100 + t;
      return 128 + 46 * Math.sin(x * 691) + 30 * Math.sin(x * 1382 + 1) + 22 * Math.sin(x * 2073 + 2) + 8 * Math.sin(x * 5200);
    });
    const freq = Uint8Array.from({ length: 2048 }, (_, i) => Math.max(0, 215 - 30 * Math.log2(i + 1) + 18 * Math.sin(i / 5 + t)));
    document.dispatchEvent(new CustomEvent("scx-audio-frame", { detail: { id: 1, rate: 44100, freq, wave } }));
  });
};

async function player(name, { track, art, settings, lyrics, run, scale = 1, clip }) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: scale });
  const { page, errors } = await openFixture(context, { origin, art: new Map([["fixtureA", art]]), settings: { enabled: true, ...settings } });
  await page.addStyleTag({ content: `${FONT}body { font-family: Inter, sans-serif; }` }); // SoundCloud's own font
  await page.evaluate(SOUND);
  await page.evaluate(
    ([track, synced]) => {
      window.__stub.lyricsResponse = { ok: true, synced, plain: null, instrumental: false };
      Object.assign(window.sim.tracks[1], track);
      window.sim.load(1);
    },
    [track, lyrics || null]
  );
  await page.waitForFunction(() => !document.querySelector("[data-scx-player-launcher]").disabled);
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.getElementById("scx-player-host")?.shadowRoot?.querySelector(".player"));
  await page.evaluate((at) => {
    window.sim.elapsed = at;
    window.sim.sync();
  }, track.at);
  await run(page);
  await page.screenshot({ path: file(name), clip });
  if (errors.length) throw new Error(`${name}: ${errors}`);
  await context.close();
}

const pickSleep = async (page, label) => {
  await inPlayer(page, (root) => root.querySelector(".btn.sleep").click());
  await inPlayer(page, (root, host, text) => [...root.querySelectorAll(".sleep-menu .menu-item")].find((b) => b.textContent.includes(text)).click(), label);
};

await player("07-player", {
  track: { title: "Neon Tides (Extended Mix)", artist: "Aster Vale", duration: 372, at: 141 },
  art: await cover("#123a34", "#20b46c"),
  settings: { theme: "matrix", playerColors: "theme", playerBackground: "glow", playerMotion: "scope", playerIntensity: 70, playerScale: 130 },
  async run(page) {
    await pickSleep(page, "45");
    await page.mouse.move(640, 700);
    await page.waitForTimeout(1800);
  },
});

const controls = {
  track: { title: "Last Light over the Dunes", artist: "Mira Sol", duration: 268, at: 100 },
  art: await cover("#1c1440", "#a3324f"),
  settings: { playerColors: "cover", playerBackground: "glow", playerMotion: "still", playerLyrics: true, playerScale: 120 },
  lyrics: LYRICS,
  async run(page) {
    // One line back and on again: the list follows a line that changes, and puts it second from the top.
    for (const at of [94, 100]) {
      await page.evaluate((t) => {
        window.sim.elapsed = t;
        window.sim.sync();
      }, at);
      await page.waitForTimeout(500);
    }
    await inPlayer(page, (root) => root.querySelector(".btn.sleep").blur());
    const box = await inPlayer(page, (root) => root.querySelector(".cover").getBoundingClientRect().toJSON());
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.18);
    await page.waitForTimeout(1800);
    await page.waitForFunction(() => document.getElementById("scx-player-host").shadowRoot.querySelector(".lyrics-lines").scrollTop > 35);
  },
};
await player("08-player-controls", controls);
await player("site-lyrics", { ...controls, scale: 2.5, clip: { x: 400, y: 396, width: 480, height: 300 } });

{
  const context = await browser.newContext({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
  const preset = (id, label, background, surface, text, accent) => ({ id, label, palette: { background, surface, text, accent } });
  const customPresets = [
    preset("c_01", "Ultraviolet", "#0d0716", "#1a1029", "#f1eafd", "#b69cff"),
    preset("c_02", "Night drive", "#101820", "#1b2733", "#f3efe6", "#ff7a59"),
    preset("c_03", "Mint", "#0c1512", "#15231e", "#e9f5ef", "#5ad1a4"),
  ];
  const { page, errors } = await openPopup(context, { origin, settings: { enabled: true, theme: "c_01", customPresets } });
  if (FONT) await page.addStyleTag({ content: FONT });
  await page.waitForTimeout(600);
  const shot = (await page.screenshot()).toString("base64");
  if (errors.length) throw new Error(`04-control-panel: ${errors}`);
  await context.close();
  const frame = await browser.newPage({ viewport: SIZE });
  await frame.setContent(`<style>body{margin:0;height:800px;display:grid;place-items:center;background:
    radial-gradient(620px 420px at 28% 14%,rgb(120 70 200/34%),transparent),radial-gradient(760px 460px at 84% 88%,rgb(90 30 90/30%),transparent),#050308}
    img{width:800px;height:600px;border-radius:12px;box-shadow:0 0 0 1px rgb(255 255 255/14%),0 24px 70px rgb(0 0 0/70%)}</style><img src="data:image/png;base64,${shot}">`);
  await frame.waitForFunction(() => document.querySelector("img").complete);
  await frame.screenshot({ path: file("04-control-panel") });
}

// The mini player's three layouts, each taken from its own window and set on one sheet.
{
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 3 });
  const art = await cover("#1c1440", "#a3324f");
  const { page, errors } = await openFixture(context, { origin, art: new Map([["fixtureA", art]]), settings: { enabled: true } });
  await page.evaluate(
    ([track, synced]) => {
      window.__stub.lyricsResponse = { ok: true, synced, plain: null, instrumental: false };
      Object.assign(window.sim.tracks[1], track);
      window.sim.load(1);
    },
    [{ title: "Last Light over the Dunes", artist: "Mira Sol", duration: 268 }, LYRICS]
  );
  await page.waitForFunction(() => !document.querySelector("[data-scx-mini-launcher]").disabled);
  await page.click("[data-scx-mini-launcher]");
  let mini = null;
  for (let i = 0; i < 60 && !mini; i += 1) {
    for (const candidate of context.pages()) {
      if (await candidate.evaluate(() => Boolean(document.querySelector("[data-scx-mini]"))).catch(() => false)) mini = candidate;
    }
    if (!mini) await page.waitForTimeout(50);
  }
  if (!mini) throw new Error("09-mini-player: the mini window did not open");
  await mini.addStyleTag({ content: `${FONT}[data-scx-mini] { font-family: Inter, sans-serif; }` });
  await page.evaluate(() => {
    window.sim.elapsed = 100;
    window.sim.sync();
  });
  const shots = {};
  for (const [layout, width, height, pointer] of [["minimal", 400, 72, true], ["artwork", 320, 320, true], ["lyrics", 384, 232, false]]) {
    await page.evaluate(async (l) => window.__stub.externalSet("sync", { scxSettings: { ...(await ScxSettings.getSettings()), miniPlayerLayout: l } }), layout);
    await mini.waitForFunction((l) => document.querySelector("[data-scx-mini]").shadowRoot.querySelector(".mini").dataset.layout === l, layout);
    // This browser never finishes a picture in the mini window, so it gets the cover directly.
    await mini.evaluate(
      ([w, h, data]) => {
        const host = document.querySelector("[data-scx-mini]");
        Object.assign(host.style, { right: "auto", bottom: "auto", width: `${w}px`, height: `${h}px` });
        const img = host.shadowRoot.querySelector("img.s-cover, img.a-cover, img.l-cover");
        if (!img.src.startsWith("data:")) img.src = data;
      },
      [width, height, `data:image/png;base64,${art.toString("base64")}`]
    );
    await mini.mouse.move(pointer ? width * 0.7 : width + 300, pointer ? height * 0.3 : height + 300);
    await mini.waitForTimeout(700);
    shots[layout] = (await mini.screenshot({ clip: { x: 0, y: 0, width, height } })).toString("base64");
  }
  if (errors.length) throw new Error(`09-mini-player: ${errors}`);
  await context.close();
  const K = 1.4;
  const win = (layout, w, h) => `<figure style="width:${w * K}px"><div class="win"><div class="bar"><span>soundcloud.com</span><span>×</span></div><img src="data:image/png;base64,${shots[layout]}" style="width:${w * K}px;height:${h * K}px"></div></figure>`;
  const frame = await browser.newPage({ viewport: SIZE });
  await frame.setContent(`<style>${FONT}body{margin:0;height:800px;display:flex;align-items:center;justify-content:center;gap:72px;font:13px Inter,system-ui,sans-serif;background:
    radial-gradient(620px 420px at 28% 14%,rgb(120 70 200/34%),transparent),radial-gradient(760px 460px at 84% 88%,rgb(90 30 90/30%),transparent),#050308}
    .col{display:flex;flex-direction:column;gap:56px}figure{margin:0}img{display:block}
    .win{border-radius:12px;overflow:hidden;box-shadow:0 0 0 1px rgb(255 255 255/14%),0 24px 70px rgb(0 0 0/70%)}
    .bar{height:34px;display:flex;align-items:center;justify-content:space-between;padding:0 14px;background:#2a2a2e;color:#c4c4ce}.bar span+span{font-size:18px}</style>
    <div class="col">${win("minimal", 400, 72)}${win("lyrics", 384, 232)}</div>${win("artwork", 320, 320)}`);
  await frame.waitForFunction(() => [...document.querySelectorAll("img")].every((img) => img.complete));
  await frame.screenshot({ path: file("09-mini-player") });

  const row = await browser.newPage({ viewport: { width: 400, height: 98 }, deviceScaleFactor: 3 });
  await row.setContent(`<style>${FONT}body{margin:0;font:11px Inter,system-ui,sans-serif}img{display:block;width:400px;height:72px}
    .win{border-radius:10px;overflow:hidden}.bar{height:26px;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;padding:0 10px;background:#2a2a2e;color:#c4c4ce}.bar span+span{font-size:15px}</style>
    <div class="win"><div class="bar"><span>soundcloud.com</span><span>×</span></div><img src="data:image/png;base64,${shots.minimal}"></div>`);
  await row.waitForFunction(() => document.querySelector("img").complete);
  await row.screenshot({ path: file("site-mini-row"), omitBackground: true });
}

await browser.close();
server.close();
console.log(`Wrote 6 pictures to ${path.relative(ROOT, OUT)}/`);
