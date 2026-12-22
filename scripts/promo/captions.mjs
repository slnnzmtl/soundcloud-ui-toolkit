// Captions, end card, cursor and backdrop for the promo video, as PNGs that
// compose.py lays over the recorded frames. Output: dist/promo/ui/*.png
import fs from "node:fs";
import path from "node:path";
import { ROOT, launch, work } from "./paths.mjs";

const FULL = { x: 0, y: 0, width: 1920, height: 1080 };
/** Next to the window, above it. */
const TITLES = {
  stock: "SoundCloud, as it comes",
  wide: "A wider layout",
  queue: "A larger queue, with room for long titles",
  themes: "22 themes, or make your own",
  fonts: "38 fonts",
};
/** Over the fullscreen player, bottom left. */
const CAPTIONS = {
  player: ["Fullscreen player", "One click from SoundCloud’s bottom bar"],
  contours: ["Contours", "The last few seconds of the music, drawn as ridges"],
  visuals: ["Make it yours", "5 backgrounds and 6 motions"],
  karaoke: ["Karaoke lyrics", "Lit word by word"],
  cover: ["Colors from every cover", "With the queue in the player"],
  clock: ["A clock when you step away", ""],
};

const STYLE = `
body { margin: 0; font-family: "Inter Display", Inter, sans-serif; -webkit-font-smoothing: antialiased; color: #f6f7fb }
.fill { position: absolute; inset: 0 }
.mark { width: 44px; height: 8px; border-radius: 4px; background: #f50 }

.title { position: absolute; left: 160px; top: 0; height: 130px; display: flex; align-items: center; font-size: 46px; font-weight: 650; letter-spacing: -.02em }
.title .mark { margin: -8px 22px 0 0 }

.caption { position: absolute; left: 72px; bottom: 60px; text-shadow: 0 2px 18px rgba(0,0,0,.7) }
.caption .mark { margin-bottom: 18px }
.caption h2 { margin: 0; font-size: 52px; font-weight: 680; letter-spacing: -.025em; line-height: 1.1 }
.caption p { margin: 9px 0 0; font-size: 27px; font-weight: 450; color: #cfd3df; letter-spacing: -.005em }
.shade { position: absolute; left: 0; bottom: 0; width: 1300px; height: 330px; background: radial-gradient(ellipse 100% 100% at 0% 100%, rgba(0,0,0,.72), rgba(0,0,0,.42) 45%, transparent 75%) }
.shade.wide { width: 1920px; background: linear-gradient(transparent, rgba(5,6,10,.93) 34%, rgba(5,6,10,.97)) }

.end { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; background: rgba(6,6,12,.5) }
.end img { width: 128px; height: 128px; margin-bottom: 34px }
.end h1 { margin: 0; font-size: 104px; font-weight: 760; letter-spacing: -.04em; line-height: 1 }
.end p { margin: 26px 0 0; font-size: 42px; font-weight: 450; color: #d5d8e4 }
.end b { margin-top: 54px; padding: 20px 38px; border-radius: 44px; background: #f50; color: #fff; font-size: 30px; font-weight: 600 }
.end small { position: absolute; bottom: 44px; font-size: 20px; color: #a9adbb }

.backdrop { background: radial-gradient(900px 700px at 4% 100%, rgba(214,51,132,.34), transparent 70%), radial-gradient(1000px 800px at 100% 0%, rgba(0,214,120,.2), transparent 70%), radial-gradient(900px 700px at 100% 100%, rgba(104,58,210,.34), transparent 70%), #0b0d12 }
.window { position: absolute; left: 160px; top: 130px; width: 1600px; height: 900px; border-radius: 16px; box-shadow: 0 30px 90px rgba(0,0,0,.65) }
.cursor { position: absolute; left: 0; top: 0; filter: drop-shadow(0 2px 3px rgba(0,0,0,.55)) }
`;

const browser = await launch();
const page = await browser.newPage({ viewport: { width: FULL.width, height: FULL.height } });
fs.mkdirSync(work("ui"), { recursive: true });

async function snap(name, html, clip = FULL) {
  await page.setContent(`<style>${STYLE}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: work("ui", `${name}.png`), omitBackground: true, clip });
}

const mark = '<div class="mark"></div>';
for (const [name, title] of Object.entries(TITLES)) {
  await snap(`title-${name}`, `<div class="title">${mark}${title}</div>`, { ...FULL, height: 130 });
}
for (const [name, [title, note]] of Object.entries(CAPTIONS)) {
  // The queue runs behind its caption: that one needs a darker ground.
  const shade = `${name === "cover" ? '<div class="shade wide"></div>' : ""}<div class="shade"></div>`;
  const words = `<h2>${title}</h2>${note ? `<p>${note}</p>` : ""}`;
  await snap(`caption-${name}`, `${shade}<div class="caption">${mark}${words}</div>`, {
    ...FULL,
    y: 750,
    height: 330,
  });
}
const icon = fs.readFileSync(path.join(ROOT, "icons", "icon-128.png")).toString("base64");
await snap(
  "end",
  `<div class="fill end"><img src="data:image/png;base64,${icon}"><h1>SoundCloud UI Toolkit</h1>
  <p>More space. Your own style.</p><b>Get it on the Chrome Web Store</b>
  <small>Independent extension. Not affiliated with SoundCloud. Tracks and artwork shown are invented.</small></div>`,
);
await snap("backdrop", '<div class="fill backdrop"></div><div class="window"></div>');
await snap(
  "cursor",
  '<svg class="cursor" width="44" height="52" viewBox="0 0 22 26"><path d="M2 2v18.2l4.6-4.3 3 7.1 3.4-1.4-3-7h6.4z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  { x: 0, y: 0, width: 48, height: 58 },
);
await browser.close();
console.log(`captions: ${Object.keys(TITLES).length + Object.keys(CAPTIONS).length}`);
