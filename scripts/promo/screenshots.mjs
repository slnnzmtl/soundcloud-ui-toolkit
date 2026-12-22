// The three 1280×800 store screenshots, rendered at 2× or more and scaled down.
// Output: dist/promo/shots/*.png; compose.py --screenshots writes the final files.
import fs from "node:fs";
import { launch, work } from "./paths.mjs";
import { openStage } from "./stage.mjs";

const PLAYER = { playerColors: "theme", playerBackground: "glow", playerIntensity: 100 };
fs.mkdirSync(work("shots"), { recursive: true });

async function shoot(browser, name, options, run) {
  const stage = await openStage(browser, options);
  await stage.start();
  await run(stage);
  await stage.page.screenshot({ path: work("shots", `${name}.png`) });
  if (stage.errors.length) {
    console.error(name, stage.errors);
    process.exitCode = 1;
  }
  await stage.context.close();
}

/** Let the visuals fill up with the music before `at`, then stop there. */
const playerAt = (at) => async (stage) => {
  await stage.openPlayer();
  await stage.play(at - 6, 6, 24);
};

const browser = await launch();
await Promise.all([
  shoot(
    browser,
    "01-playlist-page",
    {
      width: 1440,
      height: 900,
      scale: 2,
      settings: { theme: "purple", heroBackgroundStyle: "cover", heroWaveformStyle: "accent" },
    },
    async (stage) => {
      await stage.play(26, 3.2, 20);
      await stage.page.waitForTimeout(700); // real time: images decode
      await stage.play(29.2, 0.3, 20);
    },
  ),
  shoot(
    browser,
    "02-standalone-player-contours",
    {
      width: 1280,
      height: 800,
      scale: 2,
      settings: { ...PLAYER, theme: "cyberpunk", playerDim: 35, playerScale: 130 },
    },
    playerAt(20.16),
  ),
  shoot(
    browser,
    "03-karaoke-lyrics",
    {
      width: 1280,
      height: 800,
      scale: 2,
      settings: { ...PLAYER, theme: "flamingo", playerDim: 45, playerScale: 125, playerLyrics: true },
    },
    playerAt(31.2),
  ),
]);
await browser.close();
console.log("screenshots: 3");
