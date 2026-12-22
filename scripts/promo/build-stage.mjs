// Turns the saved SoundCloud page into the stage for the promo pack: takes out
// the sign-in prompts and fills it with the invented playlist. Finds things by
// SoundCloud's class names, and stops when one is missing.
// Output: dist/promo/{stage.html,icons.json}
import fs from "node:fs";
import { launch, work, write } from "./paths.mjs";
import { AVATAR, PLAYLIST, SIDEBAR, TRACKS } from "./tracks.mjs";

/** Runs in the saved page. */
function fillPage({ playlist, tracks, sidebar, avatar }) {
  const one = (selector, root = document) => {
    const element = root.querySelector(selector);
    if (!element) {
      throw new Error(`The saved page has no ${selector}: SoundCloud's markup changed.`);
    }
    return element;
  };
  const text = (selector, value, root) => {
    one(selector, root).textContent = value;
  };
  const image = (root, url, label) => {
    const span = one(".image__full", root);
    span.style.backgroundImage = `url("${url}")`;
    span.setAttribute("aria-label", label);
  };
  const stat = (root, kind, value) => {
    const link = one(`.sc-ministats-${kind}`, root);
    link.closest("li").title = `${value} ${kind}`;
    text("[aria-hidden='true']:not(svg)", value, link);
  };
  const time = (s) => [Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
  const icon = (selector) => one(`${selector} svg`).outerHTML;

  // The bar comes from the test simulator; it gets SoundCloud's icons.
  const icons = {
    prev: icon(".playControls__prev"),
    play: icon(".trackItem__play"),
    next: icon(".playControls__next"),
    shuffle: icon(".playControls__shuffle"),
    repeat: icon(".playControls__repeat"),
    volume: icon(".volume__speakerIcon"),
    hide: icon(".queue__hide"),
    like: icon(".sc-button-like"),
    queue: icon(".sc-button-queue"),
    more: icon(".header__moreButton"),
  };
  const bar = document.createElement("div");
  bar.id = "app-player";
  one(".playControls").replaceWith(bar);

  // Prompts for signed-out visitors, and dialogs next to the app.
  for (const element of [...document.body.children]) {
    if (element.id !== "app") {
      element.remove();
    }
  }
  const noise = ".l-product-banners, .listenDetails__login, .verifiedBadge, .waveformWrapper__empty";
  document.querySelectorAll(noise).forEach((element) => element.remove());

  // Header: a signed-in visitor's avatar, notifications and messages.
  const glyph = (d) =>
    `<span class="sc-text-secondary" style="height:20px"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="${d}"/></svg></span>`;
  one(".header__loginMenu").outerHTML =
    '<div class="left" style="display:flex;align-items:center;height:46px;gap:16px;margin:0 14px 0 6px">' +
    `<img alt="" src="${avatar.art}" style="width:28px;height:28px;border-radius:50%">` +
    glyph("M6 10a6 6 0 0112 0c0 5 2 6 2 7H4c0-1 2-2 2-7zM10 20h4") +
    glyph("M3.5 6h17v12h-17zM4 6.5l8 6.5 8-6.5") +
    "</div>";

  // Hero.
  const hero = one(".fullHero");
  const owner = one(".soundTitle__username a", hero).getAttribute("href");
  one(".soundTitle", hero).title = playlist.title;
  text(".soundTitle__title span", playlist.title, hero);
  text(".soundTitle__username a", playlist.user, hero);
  text(".sc-tagContent", playlist.tag, hero);
  text(".relativeTime", playlist.updated, hero);
  image(one(".fullHero__artwork", hero), tracks[0].art, playlist.title);
  text(".genericTrackCount__title", tracks.length, hero);
  const total = tracks.reduce((sum, track) => sum + track.duration, 0);
  text(".genericTrackCount__duration", `${Math.floor(total / 3600)}:${time(total)}`, hero);
  one(".backgroundGradient__buffer[style]", hero).style.background =
    "linear-gradient(135deg, rgb(122,58,160) 0%, rgb(38,22,72) 100%)";
  one(".waveform__scene", hero).innerHTML = '<canvas id="promo-wave" class="g-box-full sceneLayer"></canvas>';

  // Below the hero.
  const stats = one(".listenEngagement__stats");
  stat(stats, "likes", playlist.likes);
  stat(stats, "reposts", playlist.reposts);
  const artist = one(".listenArtistInfo");
  image(artist, avatar.art, playlist.user);
  text(".userBadge__usernameLink span", playlist.user, artist);
  one(".userBadge__usernameLink", artist).title = playlist.user;
  stat(artist, "followers", playlist.followers);
  text(".truncatedAudioInfo__content p", playlist.description);

  const list = one(".trackList__list");
  const row = one(".trackList__item", list);
  list.replaceChildren(
    ...tracks.map((track, i) => {
      const item = row.cloneNode(true);
      image(item, track.art, track.title);
      text(".trackItem__numberWrapper .trackItem__separator", i + 1, item);
      text(".trackItem__username", track.artist, item);
      one(".trackItem__username", item).setAttribute("href", track.artistPath);
      text(".trackItem__trackTitle", track.title, item);
      one(".trackItem__trackTitle", item).setAttribute("href", track.path);
      one(".trackItem__playCount", item).lastChild.data = track.plays;
      one(".trackItem", item).classList.toggle("active", i === 0);
      one(".trackItem", item).classList.toggle("playing", i === 0);
      return item;
    }),
  );

  // Sidebar: only the module with this user's playlists.
  const modules = [...document.querySelectorAll(".l-sidebar-right .sidebarModule")];
  const keep = modules.find((element) => element.querySelector(".soundBadgeList__item"));
  if (!keep) {
    throw new Error("The saved page has no playlists in its sidebar: capture another one.");
  }
  modules.filter((element) => element !== keep).forEach((element) => element.remove());
  const badges = one(".soundBadgeList ul", keep);
  const badge = one(".soundBadgeList__item", badges);
  badges.replaceChildren(
    ...sidebar.map((set) => {
      const item = badge.cloneNode(true);
      image(item, set.art, set.title);
      one(".soundTitle", item).title = set.title;
      text(".soundTitle__usernameText", playlist.user, item);
      text(".soundTitle__title span", set.title, item);
      one(".soundTitle__title", item).title = set.title;
      stat(item, "likes", set.likes);
      stat(item, "reposts", set.reposts);
      return item;
    }),
  );

  // Nothing in the stage leads to, or names, the page it was made from.
  document.querySelectorAll(`a[href^="${owner}"]`).forEach((link) => link.setAttribute("href", "#"));
  document.querySelectorAll(".sc-visuallyhidden").forEach((element) => {
    if (/\d/.test(element.textContent)) {
      element.remove();
    }
  });
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) {
    comments.push(walker.currentNode);
  }
  comments.forEach((comment) => comment.remove());
  return { body: document.body.innerHTML, icons };
}

const STAGE_CSS = `
html { scrollbar-width: none }
::-webkit-scrollbar { display: none }
body { overflow-x: hidden }
.header { top: 0 }
.playControls { transform: none !important; bottom: 0 !important }
.playControls__panel { display: none !important }
.queueItemView__artworkImage { width: 36px; height: 36px; border-radius: 4px; overflow: hidden }
.queueItemView__artworkImage > span { display: block; width: 100%; height: 100%; background-size: cover }
.queueItemView__actions button, .playbackSoundBadge__actions a { background: none; border: 0; color: inherit }
`;

const saved = fs
  .readFileSync(work("page", "page.html"), "utf8")
  .replace(/<(script|style|noscript|iframe)\b.*?<\/\1>|<(link|meta)\b[^>]*>/gs, "");
const css = fs.readFileSync(work("page", "page.css"), "utf8");

const browser = await launch();
const page = await browser.newPage();
await page.route("**/*", (route) => route.abort());
await page.setContent(saved, { waitUntil: "domcontentloaded" });
const original = await page.locator(".fullHero h1").innerText();
const { body, icons } = await page.evaluate(fillPage, {
  playlist: PLAYLIST,
  tracks: TRACKS,
  sidebar: SIDEBAR,
  avatar: AVATAR,
});
await browser.close();

if (body.includes(original.trim())) {
  throw new Error(`"${original.trim()}" is still on the stage: fillPage() missed a place.`);
}
write(work("icons.json"), JSON.stringify(icons));
write(
  work("stage.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${PLAYLIST.title}</title>
<style>${css}</style><style>${STAGE_CSS}</style></head><body class="theme-dark">${body}
<script src="/__sim.js"></script><script src="/__boot.js"></script></body></html>`,
);
console.log(`stage: ${TRACKS.length} tracks, ${Object.keys(icons).length} icons`);
