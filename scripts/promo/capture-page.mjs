// Saves a public SoundCloud playlist page: its rendered markup and its styles.
// The copy is SoundCloud's own code, so it stays in dist/ and out of git; run
// this again to get the current page. No sign-in, nothing is played.
// Output: dist/promo/page/{page.html,page.css}
import { launch, work, write } from "./paths.mjs";

const URL_ = process.argv[2] || "https://soundcloud.com/buzzing-playlists/sets/buzzing-electronic";

/** Styles SoundCloud's bundles add only when a view opens (queue, waveform). */
function lazyStyles(source) {
  const wanted = /queueItemView|\.queue|fullHero|waveform/;
  const found = [];
  const modules = /\[e\.(?:i|id),\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
  for (const [, literal] of source.matchAll(modules)) {
    const json =
      literal[0] === '"' ? literal : `"${literal.slice(1, -1).replaceAll("\\'", "'").replaceAll('"', '\\"')}"`;
    try {
      const css = JSON.parse(json);
      if (wanted.test(css)) {
        found.push(css);
      }
    } catch {
      // Not a plain string literal: not a style module.
    }
  }
  return found;
}

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const bundles = [];
page.on("response", (response) => {
  const url = new URL(response.url());
  if (url.hostname === "a-v2.sndcdn.com" && url.pathname.endsWith(".js") && response.ok()) {
    bundles.push(response.text().catch(() => ""));
  }
});

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".trackList__item", { timeout: 30_000 });
// The sidebar and the waveform load once they have been near the screen.
await page.mouse.wheel(0, 900);
await page.waitForTimeout(1500);
await page.mouse.wheel(0, -900);
await page.waitForTimeout(1500);

const { html, css } = await page.evaluate(async () => {
  const sheets = [...document.styleSheets, ...document.adoptedStyleSheets];
  const parts = [];
  for (const sheet of sheets) {
    try {
      parts.push([...sheet.cssRules].map((rule) => rule.cssText).join("\n"));
    } catch {
      parts.push(
        await fetch(sheet.href).then(
          (r) => r.text(),
          () => "",
        ),
      );
    }
  }
  return { html: document.documentElement.outerHTML, css: parts.join("\n") };
});
const lazy = (await Promise.all(bundles)).flatMap(lazyStyles);
await browser.close();

if (!lazy.some((sheet) => sheet.includes("queueItemView"))) {
  throw new Error("No queue styles found in SoundCloud's bundles: lazyStyles() needs an update.");
}
write(work("page", "page.html"), html);
write(work("page", "page.css"), `${css}\n${lazy.join("\n")}`);
console.log(`page: ${html.length} bytes of markup, ${css.length} of styles, ${lazy.length} lazy sheets`);
