// CSS starts as one #scx-extension-css tag from content.js (not insertCSS /
// manifest css — those stack sheets). This worker strips leftover injected
// sheets from older builds and catch-up-injects JS into frames that missed
// the content script.
const PLAYER_FRAME_JS = [
  "shared/settings/catalogs.js",
  "shared/settings/apply.js",
  "shared/settings.js",
  "content/hero-cover.js",
  "content/page-ease.js",
  "content/player/adapter.js",
  "content/player/styles.js",
  "content/player/queue.js",
  "content/player/queue-view.js",
  "content/player/lyrics.js",
  "content/player/lyrics-view.js",
  "content/player/sleep.js",
  "content/player/sleep-view.js",
  "content/player/image-file.js",
  "content/player/view.js",
  "content/player/winamp.js",
  "content/player/visuals.js",
  "content/player/mini-view.js",
  "content/player/mini.js",
  "content/player/controller.js",
  "content.js",
];
const LEGACY_CSS_FILES = [
  "styles.css",
  "iframe-player.css",
  "shared/tokens.css",
  "themes.css",
];
const NAV_FILTER = {
  url: [
    { hostEquals: "soundcloud.com" },
    { urlEquals: "about:blank" },
    { urlPrefix: "blob:https://soundcloud.com/" },
  ],
};

function isSoundCloudUrl(url) {
  return typeof url === "string" && url.startsWith("https://soundcloud.com/");
}

function isOpaqueChildUrl(url) {
  return (
    url === "about:blank" ||
    (typeof url === "string" &&
      (url.startsWith("about:srcdoc") ||
        url.startsWith("blob:https://soundcloud.com/")))
  );
}

function removeLeftoverCss(tabId, frameIds) {
  const target = frameIds
    ? { tabId, frameIds }
    : { tabId, allFrames: true };
  return chrome.scripting
    .removeCSS({ target, files: LEGACY_CSS_FILES })
    .catch(() => {});
}

function stripLeftoverCssInSoundCloudTabs() {
  chrome.tabs.query({ url: "https://soundcloud.com/*" }, (tabs) => {
    if (chrome.runtime.lastError || !tabs) {
      return;
    }
    for (const tab of tabs) {
      if (tab.id != null) {
        removeLeftoverCss(tab.id);
      }
    }
  });
}

function injectPlayerFrame(tabId, frameId) {
  const target = { tabId, frameIds: [frameId] };
  removeLeftoverCss(tabId, [frameId]);
  chrome.scripting
    .executeScript({
      target,
      injectImmediately: true,
      func: () => Boolean(globalThis.__scxContentLoaded),
    })
    .then((results) => {
      if (results && results[0] && results[0].result) {
        return;
      }
      return chrome.scripting.executeScript({
        target,
        injectImmediately: true,
        files: PLAYER_FRAME_JS,
      });
    })
    .catch(() => {});
}

function injectChildFrames(tabId) {
  removeLeftoverCss(tabId);
  chrome.webNavigation.getAllFrames({ tabId }, (frames) => {
    if (chrome.runtime.lastError || !frames) {
      return;
    }
    const parent = frames.find((frame) => frame.frameId === 0);
    const parentIsSoundCloud = parent && isSoundCloudUrl(parent.url);
    for (const frame of frames) {
      if (frame.frameId === 0) {
        continue;
      }
      if (
        isSoundCloudUrl(frame.url) ||
        (parentIsSoundCloud && isOpaqueChildUrl(frame.url))
      ) {
        injectPlayerFrame(tabId, frame.frameId);
      }
    }
  });
}

function onNavigated(details) {
  if (details.frameId === 0) {
    if (isSoundCloudUrl(details.url)) {
      injectChildFrames(details.tabId);
    }
    return;
  }
  if (isSoundCloudUrl(details.url)) {
    injectPlayerFrame(details.tabId, details.frameId);
    return;
  }
  if (isOpaqueChildUrl(details.url)) {
    injectChildFrames(details.tabId);
  }
}

const COVER_FETCH_MESSAGE = "scx-fetch-cover";
const COVER_HOST_GRANTED_MESSAGE = "scx-cover-host-granted";
const COVER_HOST_SETTLED_MESSAGE = "scx-cover-host-settled";
const COVER_HOST_PERMISSION = "https://*.sndcdn.com/*";
const COVER_PERMISSION_PENDING_KEY = "scxCoverPermissionPending";
const COVER_HOST_DECLINED_KEY = "scxCoverHostDeclined";
const SETTINGS_KEY = "scxSettings";
const COVER_HOST_RE = /^https:\/\/[\w.-]+\.sndcdn\.com\//i;
const COVER_SAMPLE_SIZE = 24;

let coverHostGranted = false;

function originGrantsCoverHost(origins) {
  return (
    Array.isArray(origins) &&
    origins.some(
      (origin) =>
        origin === COVER_HOST_PERMISSION ||
        (typeof origin === "string" && origin.includes("sndcdn.com"))
    )
  );
}

function rememberCoverHostGrant() {
  coverHostGranted = true;
  chrome.storage.local.remove(COVER_HOST_DECLINED_KEY);
}

function rememberCoverHostDecline() {
  chrome.storage.local.set({ [COVER_HOST_DECLINED_KEY]: true });
}

function sendTabMessage(tabId, frameId, message) {
  const options = frameId == null ? undefined : { frameId };
  try {
    const sent = options
      ? chrome.tabs.sendMessage(tabId, message, options)
      : chrome.tabs.sendMessage(tabId, message);
    if (sent && typeof sent.catch === "function") {
      sent.catch(() => {});
    }
  } catch {
    /* tab or frame has no listener */
  }
}

function notifyCoverHostGranted() {
  chrome.tabs.query({ url: "https://soundcloud.com/*" }, (tabs) => {
    if (chrome.runtime.lastError || !tabs) {
      return;
    }
    for (const tab of tabs) {
      if (tab.id == null) {
        continue;
      }
      const tabId = tab.id;
      chrome.webNavigation.getAllFrames({ tabId }, (frames) => {
        if (chrome.runtime.lastError || !frames || !frames.length) {
          sendTabMessage(tabId, null, { type: COVER_HOST_GRANTED_MESSAGE });
          return;
        }
        for (const frame of frames) {
          sendTabMessage(tabId, frame.frameId, {
            type: COVER_HOST_GRANTED_MESSAGE,
          });
        }
      });
    }
  });
}

/** The same function as in shared/settings/apply.js, which this worker does not load; a test keeps them equal. */
function coverColorFromPixels(imageData) {
  if (!imageData || !imageData.data || !imageData.data.length) {
    return null;
  }
  const { data } = imageData;
  const HUE_STEP = 10;
  const STEPS = 360 / HUE_STEP;
  const HUE_REACH = 30;
  /** Below this share of coloured pixels the cover counts as grey. */
  const MIN_SHARE = 0.03;
  const all = { r: 0, g: 0, b: 0, weight: 0 };
  const colored = [];
  const amounts = new Array(STEPS).fill(0);
  const add = (sum, r, g, b, weight) => {
    sum.r += r * weight;
    sum.g += g * weight;
    sum.b += b * weight;
    sum.weight += weight;
  };

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 16) {
      continue;
    }
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    add(all, r, g, b, 1);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const spread = max - min;
    if (max < 24 || min > 232 || spread < 18) {
      continue;
    }
    const sextant =
      max === r ? ((g - b) / spread + 6) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
    const hue = sextant * 60;
    colored.push({ r, g, b, hue, spread });
    amounts[Math.floor(hue / HUE_STEP) % STEPS] += spread;
  }
  if (!all.weight) {
    return null;
  }

  let sum = all;
  if (colored.length >= all.weight * MIN_SHARE) {
    // Neighbours count too, or a hue on the edge of a step would lose to a weaker one.
    const near = (step, away) => amounts[(step + away) % STEPS] + amounts[(step - away + STEPS) % STEPS];
    let best = 0;
    let bestAmount = -1;
    for (let step = 0; step < STEPS; step += 1) {
      const amount = amounts[step] + 0.75 * near(step, 1) + 0.35 * near(step, 2);
      if (amount > bestAmount) {
        best = step;
        bestAmount = amount;
      }
    }
    const center = (best + 0.5) * HUE_STEP;
    sum = { r: 0, g: 0, b: 0, weight: 0 };
    for (const { r, g, b, hue, spread } of colored) {
      if (Math.abs(((hue - center + 540) % 360) - 180) <= HUE_REACH) {
        add(sum, r, g, b, spread);
      }
    }
  }
  return {
    r: Math.round(sum.r / sum.weight),
    g: Math.round(sum.g / sum.weight),
    b: Math.round(sum.b / sum.weight),
  };
}

function sampleCoverBuffer(buffer, contentType) {
  const blob = new Blob([buffer], { type: contentType || "image/jpeg" });
  return createImageBitmap(blob).then((bitmap) => {
    const canvas = new OffscreenCanvas(COVER_SAMPLE_SIZE, COVER_SAMPLE_SIZE);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      bitmap.close();
      return null;
    }
    ctx.drawImage(bitmap, 0, 0, COVER_SAMPLE_SIZE, COVER_SAMPLE_SIZE);
    const rgb = coverColorFromPixels(
      ctx.getImageData(0, 0, COVER_SAMPLE_SIZE, COVER_SAMPLE_SIZE)
    );
    bitmap.close();
    return rgb;
  });
}

function fetchCoverRgb(url, sendResponse) {
  fetch(url, {
    cache: "reload",
    credentials: "omit",
    referrer: "https://soundcloud.com/",
    referrerPolicy: "origin",
  })
    .then(async (response) => {
      if (!response.ok) {
        sendResponse({ ok: false });
        return;
      }
      const buffer = await response.arrayBuffer();
      const rgb = await sampleCoverBuffer(
        buffer,
        response.headers.get("content-type") || "image/jpeg"
      );
      if (!rgb) {
        sendResponse({ ok: false });
        return;
      }
      sendResponse({ ok: true, r: rgb.r, g: rgb.g, b: rgb.b });
    })
    .catch(() => {
      sendResponse({ ok: false });
    });
}

function withCoverHost(callback) {
  if (coverHostGranted) {
    callback(true);
    return;
  }
  chrome.permissions.contains({ origins: [COVER_HOST_PERMISSION] }, (granted) => {
    if (granted) {
      coverHostGranted = true;
      callback(true);
      return;
    }
    callback(false);
  });
}

chrome.permissions.contains({ origins: [COVER_HOST_PERMISSION] }, (granted) => {
  if (granted) {
    coverHostGranted = true;
  }
});

function mergeHeroPatchFromPending(patch) {
  const next = {};
  if (patch && typeof patch === "object") {
    if (typeof patch.theme === "string") {
      next.theme = patch.theme;
    }
    if (typeof patch.heroWaveformStyle === "string") {
      next.heroWaveformStyle = patch.heroWaveformStyle;
    }
    if (typeof patch.heroBackgroundStyle === "string") {
      next.heroBackgroundStyle = patch.heroBackgroundStyle;
    }
  }
  return next;
}

function patchSettings(partial, then) {
  chrome.storage.sync.get(SETTINGS_KEY, (stored) => {
    const current =
      stored[SETTINGS_KEY] && typeof stored[SETTINGS_KEY] === "object"
        ? stored[SETTINGS_KEY]
        : {};
    chrome.storage.sync.set(
      {
        [SETTINGS_KEY]: { ...current, ...partial },
      },
      then
    );
  });
}

function completeCoverHostRequest(granted) {
  chrome.storage.local.get(COVER_PERMISSION_PENDING_KEY, (result) => {
    const pending = result[COVER_PERMISSION_PENDING_KEY];
    if (!pending) {
      if (granted) {
        const alreadyKnown = coverHostGranted;
        rememberCoverHostGrant();
        if (!alreadyKnown) {
          notifyCoverHostGranted();
        }
      }
      return;
    }
    chrome.storage.local.remove(COVER_PERMISSION_PENDING_KEY);
    const next = mergeHeroPatchFromPending(pending.patch);
    if (granted) {
      next.heroBackgroundStyle = "cover";
      rememberCoverHostGrant();
      patchSettings(next, notifyCoverHostGranted);
      return;
    }
    rememberCoverHostDecline();
    if (pending.fallbackHeroBackgroundStyle) {
      next.heroBackgroundStyle = pending.fallbackHeroBackgroundStyle;
    }
    if (Object.keys(next).length) {
      patchSettings(next);
    }
  });
}

chrome.permissions.onAdded.addListener((permissions) => {
  if (!originGrantsCoverHost(permissions && permissions.origins)) {
    return;
  }
  completeCoverHostRequest(true);
});

// Honour revocation: forget the cached grant so artwork fetches stop.
chrome.permissions.onRemoved.addListener((permissions) => {
  if (originGrantsCoverHost(permissions && permissions.origins)) {
    coverHostGranted = false;
  }
});

// --- Lyrics (LRCLIB) -----------------------------------------------------------
// Asked for by the standalone player only while its lyrics are shown. The
// worker builds the request itself from a title, an artist and a length;
// LRCLIB allows any origin, so no host permission is needed.

const LYRICS_FETCH_MESSAGE = "scx-lyrics-fetch";
/** The player opened on its own: show its tab fullscreen with no bars, then put it back on close. */
const PLAYER_WINDOW_MESSAGE = "scx-player-window";
/** Asked before the player opens on its own: does the tab's window have the focus? */
const WINDOW_FOCUS_MESSAGE = "scx-window-focus";
const RESTORABLE_WINDOW_STATES = ["normal", "maximized", "minimized"];
const FULLSCREEN_TRIES = 5;
const FULLSCREEN_SETTLE_MS = 250;
/** Looks, FULLSCREEN_SETTLE_MS apart, a window gets to grow once it says it is fullscreen: 3 s, longer than macOS takes. */
const FULLSCREEN_LOOKS = 12;
// macOS slides a fullscreen window's Space away after it reports leaving it.
const SPACE_SETTLE_MS = 400;
const FOCUS_TRIES = 3;
// The time a slide from one Space to another is given before anything else is asked.
const SPACE_SWITCH_MS = 1000;

const PLAYER_TABS_KEY = "scxPlayerTabs";
/** Set once this browser has left a player window small; gone when the browser closes. */
const NO_PLAYER_WINDOW_KEY = "scxNoPlayerWindow";

async function playerWindowFails() {
  try {
    return (await chrome.storage.session.get(NO_PLAYER_WINDOW_KEY))[NO_PLAYER_WINDOW_KEY] === true;
  } catch {
    return false;
  }
}

async function rememberPlayerWindowFails() {
  try {
    await chrome.storage.session.set({ [NO_PLAYER_WINDOW_KEY]: true });
  } catch {
    /* the next opening finds out again */
  }
}

/**
 * Where each tab now in a player window came from, by tab id. The page that
 * asked keeps this too, but a page can lose it: reloaded, it starts over, and
 * after an update of the extension Chrome cuts the old page off from it. Kept
 * here, the tab can still be sent home. Device-local; a tab's entry goes when
 * the tab does, and all of them when the browser starts (tab ids start over).
 */
async function playerTabs() {
  try {
    const stored = await chrome.storage.local.get(PLAYER_TABS_KEY);
    const tabs = stored && stored[PLAYER_TABS_KEY];
    return tabs && typeof tabs === "object" ? tabs : {};
  } catch {
    return {};
  }
}

async function writePlayerTabs(tabs) {
  try {
    if (Object.keys(tabs).length) {
      await chrome.storage.local.set({ [PLAYER_TABS_KEY]: tabs });
    } else {
      await chrome.storage.local.remove(PLAYER_TABS_KEY);
    }
  } catch {
    /* the page still knows the way home */
  }
}

async function rememberPlayerTab(tabId, previous) {
  const tabs = await playerTabs();
  tabs[tabId] = previous;
  await writePlayerTabs(tabs);
}

async function forgetPlayerTab(tabId) {
  const tabs = await playerTabs();
  if (tabId in tabs) {
    delete tabs[tabId];
    await writePlayerTabs(tabs);
  }
}

/**
 * Sends home a tab left in a player window with no page to ask for it: its
 * page was loaded again, or belongs to a copy of the extension that is gone.
 */
async function sendPlayerTabHome(tabId) {
  const previous = (await playerTabs())[tabId];
  if (!previous) {
    return;
  }
  try {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    // Still in the window made for the player (not dragged somewhere since).
    if (win.type === "popup") {
      await restorePlayerTab(tab, previous);
    }
  } catch {
    /* the tab is gone */
  }
  await forgetPlayerTab(tabId);
}

async function sendStrandedPlayerTabsHome() {
  for (const id of Object.keys(await playerTabs())) {
    await sendPlayerTabHome(Number(id));
  }
}

/**
 * Fullscreens the window; answers how to put it back ({ state, left, top,
 * width, height }), or null if it already was fullscreen.
 */
async function fullscreenWindow(windowId) {
  const win = await chrome.windows.get(windowId);
  if (win.state === "fullscreen") {
    return { ok: true, previous: null };
  }
  const previous = { state: win.state, left: win.left, top: win.top, width: win.width, height: win.height };
  await chrome.windows.update(windowId, { state: "fullscreen" });
  return { ok: true, previous };
}

/**
 * A rectangle centred in the window, smaller than it: macOS puts a new window
 * on the screen it lies on, but Chrome refuses one that fills the whole screen
 * (a maximized or fullscreen window's bounds) and opens it on the main screen.
 */
function insideOf(bounds) {
  if (!bounds) {
    return null;
  }
  const width = Math.max(200, Math.min(1000, bounds.width - 160));
  const height = Math.max(150, Math.min(700, bounds.height - 160));
  return {
    left: bounds.left + Math.round((bounds.width - width) / 2),
    top: bounds.top + Math.round((bounds.height - height) / 2),
    width,
    height,
  };
}

/** A window's place and size, or null when any of it is unknown. */
function boundsOf(win) {
  if (!win) {
    return null;
  }
  const bounds = { left: win.left, top: win.top, width: win.width, height: win.height };
  return Object.values(bounds).every(Number.isInteger) ? bounds : null;
}

/**
 * Shows the player's tab with no browser bars: moves it into a fullscreen
 * window of its own (a popup-type window has no tab strip or toolbar; the tab
 * is moved, not reloaded, so the music keeps playing). Answers how to put it
 * back: { mode: "moved", windowId, index, pinned, groupId, window }. Moving a
 * window's only tab closes that window, so its state and bounds are kept in
 * `window` to open one like it again.
 *
 * Some browsers (Dia) leave the new window small, and blank. Then the tab goes
 * back and its own window goes fullscreen instead, straight away from then on.
 */
async function fullscreenPlayerTab(tab) {
  if (await playerWindowFails()) {
    return fullscreenWindow(tab.windowId);
  }
  let from = null;
  try {
    const win = await chrome.windows.get(tab.windowId);
    from = { state: win.state, left: win.left, top: win.top, width: win.width, height: win.height };
  } catch {
    /* put back without the window's bounds */
  }
  const previous = {
    mode: "moved",
    windowId: tab.windowId,
    index: tab.index,
    pinned: tab.pinned === true,
    groupId: Number.isInteger(tab.groupId) ? tab.groupId : -1,
    window: from,
  };
  // A new window opens on the screen its bounds lie on, so it opens inside the
  // old one and goes fullscreen there. Chrome takes bounds or a fullscreen
  // state, not both: without bounds it opens fullscreen on the main screen.
  const place = insideOf(boundsOf(from));
  let stayedSmall = false;
  try {
    const created = await chrome.windows.create(
      place
        ? { tabId: tab.id, type: "popup", focused: true, ...place }
        : { tabId: tab.id, type: "popup", state: "fullscreen", focused: true }
    );
    if (created && Number.isInteger(created.id)) {
      if (place) {
        await chrome.windows.update(created.id, { state: "fullscreen" }).catch(() => {});
      }
      const small = place ? [place, boundsOf(created)] : [];
      // No answer: the window is gone, or can't be looked at.
      stayedSmall = !(await settleFullscreen(created.id, small).catch(() => true));
    }
    // Also before the tab is sent back: should that fail, it can still be later.
    await rememberPlayerTab(tab.id, previous);
    if (!stayedSmall) {
      return { ok: true, previous };
    }
    await rememberPlayerWindowFails();
    await restorePlayerTab({ ...tab, windowId: created.id }, previous);
    await forgetPlayerTab(tab.id);
  } catch {
    if (stayedSmall) {
      return { ok: true, previous };
    }
    // Could not move: fullscreen the window it is in.
    return fullscreenWindow(tab.windowId);
  }
  // Its old window, or the one opened in its place.
  return fullscreenWindow((await chrome.tabs.get(tab.id)).windowId);
}

/**
 * A new window does not always open in the state it was asked for (on macOS it
 * can stay an ordinary window): looks once it has opened, and asks again until
 * it is fullscreen. A window that says so at one of its `small` bounds is not.
 * @returns {Promise<boolean>} whether it got there
 */
async function settleFullscreen(windowId, small = []) {
  let asked = 0;
  for (let i = 0; i < FULLSCREEN_LOOKS; i += 1) {
    await wait(FULLSCREEN_SETTLE_MS);
    const now = await chrome.windows.get(windowId);
    if (now.state === "fullscreen") {
      if (!small.some((bounds) => sameBounds(bounds, boundsOf(now)))) {
        return true;
      }
    } else if (asked === FULLSCREEN_TRIES) {
      return false;
    } else {
      asked += 1;
      await chrome.windows.update(windowId, { state: "fullscreen" }).catch(() => {});
    }
  }
  return false;
}

function sameBounds(a, b) {
  return Boolean(a && b) && Object.keys(a).every((key) => a[key] === b[key]);
}

/** A window for a tab whose own window is gone, like the one it had: on its screen, at its place and size, in its state. */
async function reopenPlayerWindow(tabId, from) {
  // Chrome refuses a place that is mostly off every screen (a display since
  // unplugged): then the window opens wherever Chrome puts it.
  const plain = { tabId, type: "normal", focused: true };
  const placed = { ...plain, ...boundsOf(from) };
  const created = await chrome.windows.create(placed).catch(() => chrome.windows.create(plain));
  if (created && from && (from.state === "maximized" || from.state === "fullscreen")) {
    await chrome.windows.update(created.id, { state: from.state }).catch(() => {});
  }
}

/**
 * Takes the player's own window out of fullscreen and waits for macOS to leave
 * its Space. Emptied while still fullscreen and in view, the window would
 * close with its Space, and macOS would land on a bare desktop.
 */
async function leaveFullscreen(windowId) {
  const win = await chrome.windows.get(windowId);
  if (win.state !== "fullscreen") {
    return;
  }
  await chrome.windows.update(windowId, { state: "normal" });
  for (let i = 0; i < 20; i += 1) {
    await wait(150);
    if ((await chrome.windows.get(windowId)).state !== "fullscreen") {
      break;
    }
  }
  await wait(SPACE_SETTLE_MS);
}

/** Focuses the window, again if a Space switch still under way took the focus away. */
async function focusWindow(windowId) {
  for (let i = 0; i < FOCUS_TRIES; i += 1) {
    await chrome.windows.update(windowId, { focused: true });
    await wait(FULLSCREEN_SETTLE_MS);
    if ((await chrome.windows.get(windowId)).focused !== false) {
      return;
    }
  }
}

let onMac = null;

/** On macOS a fullscreen window has a Space (a desktop) to itself. */
async function hasOwnSpace(windowId) {
  if (onMac === null) {
    try {
      onMac = (await chrome.runtime.getPlatformInfo()).os === "mac";
    } catch {
      onMac = false;
    }
  }
  if (!onMac) {
    return false;
  }
  const win = await chrome.windows.get(windowId).catch(() => null);
  return Boolean(win && win.state === "fullscreen");
}

/**
 * Puts a moved tab back where it was (window, place, pin, group) and shows it;
 * else restores the window.
 *
 * macOS drops a request that arrives while one Space is sliding to another,
 * and the original window may be on another desktop or fullscreen in a Space
 * of its own. Nothing says when a slide has ended (Chrome reports a window's
 * new state as the slide begins, and a page on a Space out of view still calls
 * itself visible), so there is one slide and it is given its time: the
 * original window is shown first, straight from the player's Space, and only
 * then does the tab move, which closes the player's emptied window out of
 * sight.
 */
async function restorePlayerTab(tab, previous) {
  if (!previous || previous.mode !== "moved") {
    return restoreWindow(tab.windowId, previous);
  }
  if (!Number.isInteger(previous.windowId) || tab.windowId === previous.windowId) {
    return { ok: true };
  }
  const index = Number.isInteger(previous.index) && previous.index >= 0 ? previous.index : -1;
  let home = true;
  if (await hasOwnSpace(tab.windowId)) {
    home = await chrome.windows.update(previous.windowId, { focused: true }).then(
      () => true,
      () => false
    );
    if (home) {
      await wait(SPACE_SWITCH_MS);
    }
  } else {
    await leaveFullscreen(tab.windowId).catch(() => {});
  }
  if (home) {
    try {
      await chrome.tabs.move(tab.id, { windowId: previous.windowId, index: previous.pinned ? -1 : index });
    } catch {
      home = false;
    }
  }
  if (!home) {
    // Its window is gone (it was the only tab there, or the window was closed):
    // one like it opens once the player's window has left its Space.
    await leaveFullscreen(tab.windowId).catch(() => {});
    await reopenPlayerWindow(tab.id, previous.window);
  }
  if (previous.pinned) {
    await chrome.tabs.update(tab.id, { pinned: true }).catch(() => {});
    if (home) {
      await chrome.tabs.move(tab.id, { index }).catch(() => {});
    }
  }
  if (!home) {
    return { ok: true };
  }
  if (Number.isInteger(previous.groupId) && previous.groupId >= 0 && chrome.tabs.group) {
    await chrome.tabs.group({ tabIds: tab.id, groupId: previous.groupId }).catch(() => {});
  }
  await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  await focusWindow(previous.windowId).catch(() => {});
  return { ok: true };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Leaves fullscreen only if the window is still in it (the user may have left
 * already), then puts back its state and, for a normal window, its size and
 * place: leaving fullscreen alone lands on a default size on macOS.
 */
async function restoreWindow(windowId, previous) {
  const win = await chrome.windows.get(windowId);
  if (win.state !== "fullscreen") {
    return { ok: true };
  }
  const prev = previous && typeof previous === "object" ? previous : { state: previous };
  const state = RESTORABLE_WINDOW_STATES.includes(prev.state) ? prev.state : "normal";
  await chrome.windows.update(windowId, { state });
  const bounds = {};
  for (const key of ["left", "top", "width", "height"]) {
    if (Number.isInteger(prev[key])) {
      bounds[key] = prev[key];
    }
  }
  if (state !== "normal" || Object.keys(bounds).length !== 4) {
    return { ok: true };
  }
  // Leaving fullscreen is animated; size the window once it has left.
  for (let i = 0; i < 20; i += 1) {
    await wait(150);
    const now = await chrome.windows.get(windowId);
    if (now.state === "normal") {
      if (now.left !== bounds.left || now.top !== bounds.top || now.width !== bounds.width || now.height !== bounds.height) {
        await chrome.windows.update(windowId, bounds);
      }
      break;
    }
  }
  return { ok: true };
}

const LYRICS_API = "https://lrclib.net/api/";
const LYRICS_TIMEOUT_MS = 8000;
const LYRICS_DURATION_SLACK_SEC = 3;
const LYRICS_MAX_CHARS = 100000;

async function lyricsRequest(path, params) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LYRICS_TIMEOUT_MS);
  try {
    return await fetch(`${LYRICS_API}${path}?${new URLSearchParams(params)}`, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function lyricsText(value) {
  return typeof value === "string" && value.trim() ? value.slice(0, LYRICS_MAX_CHARS) : null;
}

function lyricsAnswer(record) {
  if (!record || typeof record !== "object") {
    return null;
  }
  const answer = {
    ok: true,
    synced: lyricsText(record.syncedLyrics),
    plain: lyricsText(record.plainLyrics),
    instrumental: record.instrumental === true,
  };
  return answer.synced || answer.plain || answer.instrumental ? answer : null;
}

/** Words that make a recording another version of the song, in folded form. */
const LYRICS_VERSIONS = [
  /\b(live|unplugged)\b|(?<!\p{L})(живьем|концерт\p{L}*)(?!\p{L})/u,
  /\bacoustic\b|(?<!\p{L})акустик\p{L}*/u,
  /\b(remix(es|ed)?|rmx|bootleg)\b|(?<!\p{L})ремикс\p{L}*/u,
  /\bcover(s|ed)?\b|(?<!\p{L})кавер\p{L}*/u,
  /\b(instrumental|karaoke)\b|(?<!\p{L})(инструментал|караоке)\p{L}*/u,
  /\b(sped up|speed up|nightcore)\b/u,
  /\bslowed\b/u,
  /\bdemo\b|(?<!\p{L})демо(?!\p{L})/u,
];
const LYRICS_CREDIT = /\b(feat|ft|featuring|remaster(ed)?)\b/u;
const LYRICS_JOINERS = new Set(["the", "and", "x", "vs", "with", "feat", "ft", "featuring"]);

/** Lower case, without accents or punctuation. */
function lyricsFold(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\p{M}'’‘`]/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** 0: the same name, 1: one holds every word of the other, 2: different names. */
function lyricsNameGap(a, b) {
  const words = (folded) => {
    const all = folded.split(" ");
    const telling = all.filter((word) => !LYRICS_JOINERS.has(word));
    return telling.length ? telling : all;
  };
  const left = words(a);
  const right = words(b);
  if (left.join("") === right.join("")) {
    return 0;
  }
  const [few, many] = left.length <= right.length ? [left, right] : [right, left];
  return few.every((word) => many.includes(word)) ? 1 : 2;
}

/** The song's name without "(Live)", "- Remastered 2011" or "(feat. X)". */
function lyricsBaseTitle(title) {
  const isNote = (text) => {
    const folded = lyricsFold(text);
    return LYRICS_CREDIT.test(folded) || LYRICS_VERSIONS.some((version) => version.test(folded));
  };
  const base = String(title || "")
    .replace(/[([{][^)\]}]*[)\]}]/g, (group) => (isNote(group) ? " " : group))
    .replace(/\s+[-\u2013\u2014]\s+(.*)$/, (tail) => (isNote(tail) ? " " : tail))
    .replace(/\s+(feat|ft|featuring)\b.*$/i, "");
  return lyricsFold(base) || lyricsFold(title);
}

function lyricsVersion(...names) {
  const folded = names.map(lyricsFold);
  return LYRICS_VERSIONS.map((version) => (folded.some((name) => version.test(name)) ? "1" : "0")).join("");
}

/**
 * The search result for the same song: never another artist's or title's, then
 * the nearest title, the same version, a time-synced one and the closest length.
 */
function pickLyrics(records, { title, artist, durationSec }) {
  const wantedArtist = lyricsFold(artist);
  const wantedTitle = lyricsBaseTitle(title);
  const wantedVersion = lyricsVersion(title);
  let best = null;
  let bestRank = null;
  for (const record of Array.isArray(records) ? records : []) {
    const answer = lyricsAnswer(record);
    if (!answer) {
      continue;
    }
    const off = durationSec && typeof record.duration === "number" ? Math.abs(record.duration - durationSec) : 0;
    if (off > LYRICS_DURATION_SLACK_SEC) {
      continue;
    }
    // A name that is missing or only punctuation says nothing either way.
    const foundArtist = lyricsFold(record.artistName);
    if (wantedArtist && foundArtist && lyricsNameGap(wantedArtist, foundArtist) === 2) {
      continue;
    }
    const foundTitle = lyricsBaseTitle(record.trackName);
    const titleGap = wantedTitle && foundTitle ? lyricsNameGap(wantedTitle, foundTitle) : 1;
    if (titleGap === 2) {
      continue;
    }
    const sameVersion = lyricsVersion(record.trackName, record.albumName) === wantedVersion;
    const rank = [titleGap, sameVersion ? 0 : 1, answer.synced ? 0 : 1, off];
    const at = bestRank ? rank.findIndex((value, i) => value !== bestRank[i]) : 0;
    if (!bestRank || (at !== -1 && rank[at] < bestRank[at])) {
      best = answer;
      bestRank = rank;
    }
  }
  return best;
}

async function fetchLyrics({ title, artist, durationSec }) {
  const names = { track_name: title };
  if (artist) {
    names.artist_name = artist;
  }
  if (artist && durationSec) {
    const exact = await lyricsRequest("get", { ...names, duration: String(durationSec) });
    if (exact.ok) {
      const answer = lyricsAnswer(await exact.json());
      if (answer) {
        return answer;
      }
    } else if (exact.status !== 404) {
      return { ok: false, reason: "network" };
    }
  }
  const search = await lyricsRequest("search", names);
  if (!search.ok) {
    return { ok: false, reason: search.status === 404 ? "not-found" : "network" };
  }
  return pickLyrics(await search.json(), { title, artist, durationSec }) || { ok: false, reason: "not-found" };
}

function lyricsName(value) {
  return typeof value === "string" ? value.trim().slice(0, 200) : "";
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) {
    return undefined;
  }
  if (message.type === PLAYER_WINDOW_MESSAGE) {
    // Only the SoundCloud page itself (top frame) can ask, and only for its own tab and window.
    const tab = sender && sender.frameId === 0 ? sender.tab : null;
    if (!tab || typeof tab.id !== "number" || typeof tab.windowId !== "number" || !chrome.windows || !chrome.tabs) {
      sendResponse({ ok: false });
      return undefined;
    }
    (message.fullscreen
      ? fullscreenPlayerTab(tab)
      : playerTabs()
          .then((tabs) => restorePlayerTab(tab, message.restore || tabs[tab.id]))
          .finally(() => forgetPlayerTab(tab.id))
    )
      .catch(() => ({ ok: false }))
      .then(sendResponse);
    return true;
  }
  if (message.type === WINDOW_FOCUS_MESSAGE) {
    if (!sender || !sender.tab) {
      sendResponse({ ok: false });
      return undefined;
    }
    chrome.windows.get(sender.tab.windowId).then(
      (win) => sendResponse({ ok: true, focused: win.focused === true }),
      () => sendResponse({ ok: false })
    );
    return true;
  }
  if (message.type === LYRICS_FETCH_MESSAGE) {
    const title = lyricsName(message.title);
    const duration = Number(message.durationSec);
    if (!title) {
      sendResponse({ ok: false, reason: "not-found" });
      return undefined;
    }
    fetchLyrics({
      title,
      artist: lyricsName(message.artist),
      durationSec: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : null,
    })
      .catch(() => ({ ok: false, reason: "network" }))
      .then(sendResponse);
    return true;
  }
  if (message.type === COVER_HOST_SETTLED_MESSAGE) {
    completeCoverHostRequest(Boolean(message.granted));
    return undefined;
  }
  if (message.type !== COVER_FETCH_MESSAGE) {
    return undefined;
  }
  const url = message.url;
  if (typeof url !== "string" || !COVER_HOST_RE.test(url)) {
    sendResponse({ ok: false });
    return undefined;
  }
  withCoverHost((granted) => {
    if (!granted) {
      sendResponse({ ok: false });
      return;
    }
    fetchCoverRgb(url, sendResponse);
  });
  return true;
});

chrome.runtime.onInstalled.addListener(stripLeftoverCssInSoundCloudTabs);
chrome.runtime.onStartup.addListener(stripLeftoverCssInSoundCloudTabs);

chrome.webNavigation.onCommitted.addListener(onNavigated, NAV_FILTER);
chrome.webNavigation.onCompleted.addListener(onNavigated, NAV_FILTER);
chrome.webNavigation.onDOMContentLoaded.addListener(onNavigated, NAV_FILTER);
chrome.webNavigation.onHistoryStateUpdated.addListener(onNavigated, NAV_FILTER);

// A page loaded again inside a player window has no player and no memory of
// where its tab came from: the tab goes home.
chrome.webNavigation.onCommitted.addListener(
  (details) => (details.frameId === 0 ? sendPlayerTabHome(details.tabId) : undefined),
  { url: [{ hostEquals: "soundcloud.com" }] }
);
// After an update of the extension the pages already open can no longer ask.
chrome.runtime.onInstalled.addListener(sendStrandedPlayerTabsHome);
// Tab ids start over with the browser: what was kept means nothing now.
chrome.runtime.onStartup.addListener(() => {
  writePlayerTabs({});
});
