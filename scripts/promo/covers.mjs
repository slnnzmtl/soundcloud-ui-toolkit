// Draws the invented covers and works out the average colour of each one with
// the extension's own function, the way the background worker would.
// Output: dist/promo/covers.json
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, launch, work, write } from "./paths.mjs";
import { AVATAR, SIDEBAR, TRACKS } from "./tracks.mjs";

/** A wavy line across the 500×500 cover, closed down to the bottom edge. */
function ridge(y, height, frequency, phase, close = true) {
  const points = [];
  for (let x = 0; x <= 500; x += 10) {
    const u = (x / 500) * frequency;
    const v = y + Math.sin(u + phase) * height + Math.sin(u * 2.3 + phase * 2) * height * 0.35;
    points.push(`${x.toFixed(1)} ${v.toFixed(1)}`);
  }
  return `M${points.join("L")}${close ? "L500 500L0 500Z" : ""}`;
}

const range = (n) => Array.from({ length: n }, (_, i) => i);
const fill = (paint) => `<rect width="500" height="500" fill="${paint}"/>`;

/** Each cover takes four colours, dark to light, and returns SVG shapes. */
const KINDS = {
  hills: ([a, b, , d]) =>
    `${fill("url(#sky)")}<circle cx="330" cy="190" r="74" fill="${d}"/>` +
    [
      [b, 300, 34, 5, 1, 0.55],
      [a, 350, 30, 6, 3, 0.55],
      [a, 400, 24, 5, 5, 0.75],
      [a, 450, 16, 7, 2, 1],
    ]
      .map(([paint, y, h, f, p, o]) => `<path d="${ridge(y, h, f, p)}" fill="${paint}" opacity="${o}"/>`)
      .join(""),
  waves: ([, , c, d]) =>
    fill("url(#sky)") +
    range(13)
      .map(
        (i) =>
          `<path d="${ridge(120 + i * 30, 16 + i * 1.6, 7, i * 0.55, false)}" fill="none" stroke="${i % 3 ? c : d}" stroke-width="${3 + i * 0.7}" opacity="${0.3 + i * 0.055}"/>`,
      )
      .join(""),
  rings: ([a, b, c, d]) =>
    fill(a) +
    range(9)
      .map((i) => 9 - i)
      .map(
        (i) =>
          `<circle cx="${250 + i * 7}" cy="${250 - i * 5}" r="${i * 27}" fill="${i % 2 ? b : c}" opacity="${0.25 + 0.07 * (10 - i)}"/>`,
      )
      .join("") +
    `<circle cx="254" cy="246" r="20" fill="${d}"/>`,
  grid: ([, b, c, d]) =>
    fill("url(#sky)") +
    range(36)
      .map((i) => {
        const x = i % 6;
        const y = Math.floor(i / 6);
        const v = ((x * 7 + y * 13 + x * y * 3) % 9) / 9;
        return `<rect x="${50 + x * 68}" y="${50 + y * 68}" width="58" height="58" rx="${v > 0.6 ? 29 : 8}" fill="${v > 0.75 ? d : v > 0.35 ? c : b}" opacity="${0.3 + v * 0.65}"/>`;
      })
      .join(""),
  bars: ([a, , c, d]) =>
    fill(a) +
    range(17)
      .map((i) => {
        const h = 60 + Math.abs(Math.sin(i * 0.7) * Math.cos(i * 0.31)) * 330;
        const box = `x="${42 + i * 25}" y="${250 - h / 2}" width="14" height="${h}" rx="7"`;
        return `<rect ${box} fill="url(#sky)"/><rect ${box} fill="${i > 10 ? d : c}" opacity=".85"/>`;
      })
      .join(""),
  orb: ([a, , , d]) =>
    `${fill(a)}<circle cx="250" cy="250" r="235" fill="url(#glow)"/>` +
    `<circle cx="250" cy="250" r="96" fill="${a}" stroke="${d}" stroke-width="3"/>`,
  sunset: ([a, b, c]) =>
    `${fill("url(#sky)")}<circle cx="250" cy="270" r="140" fill="${c}"/>` +
    range(7)
      .map((i) => `<rect x="90" y="${270 + i * 21}" width="320" height="${4 + i * 2}" fill="${b}"/>`)
      .join("") +
    `<rect y="400" width="500" height="100" fill="${a}"/>`,
  peaks: ([a, b, , d]) =>
    `${fill("url(#sky)")}<circle cx="150" cy="130" r="46" fill="${d}"/>` +
    `<path d="M-20 430L150 200L250 330L360 160L520 400V500H-20Z" fill="${b}"/>` +
    `<path d="M360 160L300 252L345 235L372 262L402 236L420 250Z" fill="${d}"/>` +
    `<path d="M-20 500V400L90 320L210 430L330 330L520 470V500Z" fill="${a}"/>`,
  stripes: ([, , c, d]) =>
    fill("url(#sky)") +
    range(18)
      .map((n) => n - 6)
      .map(
        (i) =>
          `<path d="M${i * 62} 500L${i * 62 + 290} 0h30L${i * 62 + 30} 500Z" fill="${i % 3 ? c : d}" opacity="${0.25 + ((i + 6) % 5) * 0.14}"/>`,
      )
      .join(""),
  burst: ([a, b, c, d]) =>
    fill(b) +
    range(24)
      .map((i) => {
        const at = (angle) => `${250 + Math.cos(angle) * 500} ${270 + Math.sin(angle) * 500}`;
        const from = (i * Math.PI) / 12;
        return `<path d="M250 270L${at(from)}L${at(from + Math.PI / 24)}Z" fill="${c}" opacity=".7"/>`;
      })
      .join("") +
    `<circle cx="250" cy="270" r="88" fill="${d}"/><circle cx="250" cy="270" r="62" fill="${a}"/>`,
};

export function coverSvg({ kind, colors }) {
  const [a, b, c, d] = colors;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500" viewBox="0 0 500 500"><defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>
    <radialGradient id="glow"><stop offset="0" stop-color="${d}"/><stop offset=".45" stop-color="${c}"/><stop offset="1" stop-color="${b}" stop-opacity="0"/></radialGradient>
  </defs>${KINDS[kind](colors)}</svg>`;
}

/** Runs in the page: same 24×24 average as the extension takes from a cover. */
async function averageColor(source) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 24;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, 24, 24);
  const rgb = window.ScxSettings.averageRgbFromCoverPixels(context.getImageData(0, 0, 24, 24));
  return Array.isArray(rgb) ? rgb : [rgb.r, rgb.g, rgb.b];
}

async function main() {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 500, height: 500 } });
  const png = {};
  for (const item of [...TRACKS, ...SIDEBAR, AVATAR]) {
    await page.setContent(`<body style="margin:0">${coverSvg(item)}`);
    png[item.cover] = (await page.screenshot()).toString("base64");
  }
  await page.goto("about:blank");
  for (const file of ["catalogs.js", "apply.js"]) {
    await page.addScriptTag({ path: path.join(ROOT, "shared", "settings", file) });
  }
  const rgb = [];
  for (const track of TRACKS) {
    rgb.push(await page.evaluate(averageColor, `data:image/png;base64,${png[track.cover]}`));
  }
  await browser.close();
  write(work("covers.json"), JSON.stringify({ png, rgb }));
  console.log(`covers: ${Object.keys(png).length}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
