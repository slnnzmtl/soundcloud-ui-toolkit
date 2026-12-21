// Standalone player screenshots for visual review (fixture + synthetic
// artwork only). Output: dist/player-screens/ (git-ignored, not packed).
import fs from "node:fs";
import path from "node:path";
import { ROOT, chromium, inPlayer, makeArtwork, openFixture, startServer } from "./fixtures/harness.mjs";

const OUT = path.join(ROOT, "dist", "player-screens");
fs.mkdirSync(OUT, { recursive: true });

const { server, origin } = await startServer();
const browser = await chromium.launch();
const art = new Map([
  ["fixtureA", await makeArtwork(browser, { label: "A" })],
  ["fixtureC", await makeArtwork(browser, { label: "C", a: "#003b46", b: "#37e2c4" })],
  ["fixtureBlack", await makeArtwork(browser, { kind: "black" })],
  ["fixtureBright", await makeArtwork(browser, { kind: "bright" })],
]);
const image = await makeArtwork(browser, { label: "", a: "#1d2b64", b: "#f8cdda", size: 1600 });

/** Sample lines, not a real song. */
const LYRICS = [
  "A line that was already sung",
  "The line just before this one",
  "The line being sung right now",
  "Next line, about to come up",
  "A line a little further on",
  "Another upcoming line",
  "The last line of the sample",
]
  // 24s apart: the screenshot (at 0:50) catches the third line partly sung.
  .map((line, i) => `[0${Math.floor((i * 24) / 60)}:${String((i * 24) % 60).padStart(2, "0")}.00] ${line}`)
  .join("\n");

const PALE = { background: "#f4f1ea", surface: "#ffffff", accent: "#d6336c", text: "#1c1917" };

const SHOTS = [
  { name: "glow-drift-1440", viewport: [1440, 900], settings: { playerBackground: "glow", playerMotion: "drift" } },
  { name: "clear-contours-1440", viewport: [1440, 900], settings: { playerBackground: "clear", playerMotion: "contours" } },
  { name: "horizon-still-1440", viewport: [1440, 900], settings: { playerBackground: "horizon", playerMotion: "still" } },
  { name: "horizon-contours-1440", viewport: [1440, 900], settings: { playerBackground: "horizon", playerMotion: "contours", playerIntensity: 70 } },
  { name: "narrow-horizon-contours-390x844", viewport: [390, 844], settings: { playerBackground: "horizon", playerMotion: "contours", playerIntensity: 70 } },
  { name: "blur-still-1440", viewport: [1440, 900], track: 2, settings: { playerBackground: "blur", playerMotion: "still" } },
  { name: "theme-contours-1440", viewport: [1440, 900], settings: { theme: "midnight", playerBackground: "glow", playerColors: "theme", playerMotion: "contours", playerIntensity: 70 } },
  { name: "horizon-drift-1440", viewport: [1440, 900], settings: { playerBackground: "horizon", playerMotion: "drift" } },
  { name: "bright-art-horizon-1440", viewport: [1440, 900], artUrl: "fixtureBright", settings: { playerBackground: "horizon", playerMotion: "drift", playerDim: 0 } },
  { name: "horizon-editor-390x844", viewport: [390, 844], editor: true, settings: { playerBackground: "horizon", playerMotion: "still" } },
  { name: "image-contours-1440", viewport: [1440, 900], image: true, settings: { playerBackground: "image", playerMotion: "contours", playerDim: 30 } },
  { name: "theme-spectrum-1440", viewport: [1440, 900], settings: { theme: "midnight", playerBackground: "glow", playerColors: "theme", playerMotion: "spectrum", playerIntensity: 70 } },
  { name: "glow-scope-1440", viewport: [1440, 900], settings: { playerBackground: "glow", playerMotion: "scope", playerIntensity: 70 } },
  { name: "theme-warp-1440", viewport: [1440, 900], editor: true, settings: { theme: "midnight", playerBackground: "glow", playerColors: "theme", playerMotion: "warp", playerIntensity: 80 } },
  { name: "theme-horizon-drift-1440", viewport: [1440, 900], settings: { theme: "azure", playerBackground: "horizon", playerColors: "theme", playerMotion: "drift" } },
  { name: "theme-blur-still-1440", viewport: [1440, 900], editor: true, settings: { theme: "cyberpunk", playerBackground: "blur", playerColors: "theme", playerMotion: "still" } },
  ...["glow", "horizon", "blur"].map((bg, i) => ({
    name: `pale-theme-${bg}-1440`,
    viewport: [1440, 900],
    editor: true,
    settings: { theme: "custom", customPalette: PALE, playerBackground: bg, playerColors: "theme", playerMotion: ["contours", "scope", "warp"][i], playerIntensity: 70 },
  })),
  { name: "narrow-spectrum-390x844", viewport: [390, 844], settings: { playerBackground: "glow", playerMotion: "spectrum", playerIntensity: 70 } },
  { name: "editor-open-1440", viewport: [1440, 900], editor: true, settings: { playerBackground: "glow", playerMotion: "drift" } },
  { name: "bright-art-glow-1440", viewport: [1440, 900], artUrl: "fixtureBright", settings: { playerBackground: "blur", playerMotion: "still", playerDim: 0 } },
  { name: "black-art-glow-1440", viewport: [1440, 900], artUrl: "fixtureBlack", settings: { playerBackground: "glow", playerMotion: "drift" } },
  { name: "short-landscape-1280x600", viewport: [1280, 600], settings: { playerBackground: "glow", playerMotion: "drift" } },
  { name: "narrow-390x844", viewport: [390, 844], settings: { playerBackground: "blur", playerMotion: "drift" } },
  { name: "narrow-editor-390x844", viewport: [390, 844], editor: true, settings: { playerBackground: "glow", playerMotion: "still" } },
  { name: "lyrics-1440", viewport: [1440, 900], track: 1, lyrics: true, settings: { playerBackground: "glow", playerMotion: "scope", playerLyrics: true } },
  { name: "lyrics-scaled-1440", viewport: [1440, 900], track: 1, lyrics: true, editor: true, settings: { playerBackground: "glow", playerMotion: "scope", playerLyrics: true, playerScale: 150 } },
  { name: "queue-scaled-1440", viewport: [1440, 900], settings: { playerBackground: "glow", playerQueue: true, playerScale: 150 } },
  { name: "lyrics-390x844", viewport: [390, 844], track: 1, lyrics: true, settings: { playerBackground: "glow", playerMotion: "drift", playerLyrics: true } },
  { name: "clock-title-editor-1440", viewport: [1440, 900], editor: true, settings: { playerBackground: "glow", playerMotion: "drift", playerClock: true, playerClockPosition: "title" } },
  { name: "clock-idle-editor-1440", viewport: [1440, 900], editor: true, settings: { theme: "midnight", playerBackground: "clear", playerColors: "theme", playerMotion: "contours", playerClock: true, playerClockPosition: "idle" } },
  { name: "clock-bar-12h-1440", viewport: [1440, 900], settings: { playerBackground: "horizon", playerMotion: "drift", playerClock: true, playerClockPosition: "bar", playerClockFormat: "12" } },
  { name: "clock-idle-1440", viewport: [1440, 900], idle: true, settings: { playerBackground: "glow", playerMotion: "drift", playerClock: true, playerClockPosition: "idle", playerClockSeconds: true } },
  { name: "clock-title-390x844", viewport: [390, 844], settings: { playerBackground: "blur", playerMotion: "still", playerClock: true, playerClockPosition: "title", playerClockFormat: "12" } },
  { name: "zoom-200-720x450", viewport: [720, 450], settings: { playerBackground: "glow", playerMotion: "still" } },
];

for (const shot of SHOTS) {
  const context = await browser.newContext({
    viewport: { width: shot.viewport[0], height: shot.viewport[1] },
    deviceScaleFactor: 2,
  });
  const { page, errors } = await openFixture(context, {
    origin,
    art,
    settings: { enabled: true, ...shot.settings },
  });
  if (shot.image) {
    await page.evaluate((b64) => {
      window.__stub.stores.local.scxPlayerImage = { v: 1, mime: "image/png", data: b64, width: 1600, height: 1600 };
    }, image.toString("base64"));
  }
  if (shot.lyrics) {
    await page.evaluate((synced) => {
      window.__stub.lyricsResponse = { ok: true, synced, plain: null, instrumental: false };
    }, LYRICS);
  }
  if (shot.artUrl) {
    await page.evaluate((u) => window.sim.setArtwork(1, `https://i1.sndcdn.com/artworks-${u}-t50x50.png`), shot.artUrl);
  }
  const track = shot.track ?? (shot.artUrl ? 1 : 0);
  await page.evaluate((i) => window.sim.load(i), track);
  await page.waitForFunction(() => !document.querySelector("[data-scx-player-launcher]").disabled);
  await page.click("[data-scx-player-launcher]");
  await page.waitForFunction(() => document.getElementById("scx-player-host"));
  await page.evaluate(() => {
    window.sim.elapsed = Math.round(window.sim.track.duration * 0.37);
    window.sim.sync();
  });
  if (shot.editor) {
    await inPlayer(page, (root) => root.querySelector('[aria-controls="scx-visuals"]').click());
  }
  await page.mouse.move(shot.viewport[0] / 2, shot.viewport[1] / 2);
  // Idle: the controls fade after three seconds of rest while playing.
  await page.waitForTimeout(shot.idle ? 4400 : 1600);
  await page.screenshot({ path: path.join(OUT, `${shot.name}.png`) });
  if (errors.length) {
    console.error(shot.name, errors);
  }
  await context.close();
}

await browser.close();
server.close();
console.log(`Wrote ${SHOTS.length} screenshots to ${path.relative(ROOT, OUT)}/`);
