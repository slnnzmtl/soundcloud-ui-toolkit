(function () {
  const WHATS_NEW_SEEN_KEY = "scxWhatsNewSeen";
  const WHATS_NEW_BY_VERSION = {
    "1.8.2": [
      "Fixed dragging in the player's queue: when you press Esc to cancel, letting go of the mouse no longer plays the track.",
      "The mini player now opens at the size made for its layout, in the browser's usual corner, instead of where you last moved or resized it. This needs version 130 or later of Chrome or a browser based on it.",
      "In the mini player's one-row layout, the cover fills the space above the row when the window is much taller than the row.",
      "New to the mini player? Open this small always-on-top window with the button in SoundCloud's bottom bar, left of the player button, or at the top right of the player.",
    ],
    "1.8.1": [
      "Fixed the mini player's size: it now always opens at the size made for its layout, in the browser's usual corner, instead of where you last moved or resized it. This needs version 130 or later of Chrome or a browser based on it.",
      "Fixed the mini player's one-row layout in a much taller window: the cover now fills the space above the row.",
      "New to the mini player? Open this small always-on-top window with the button in SoundCloud's bottom bar, left of the player button, or at the top right of the player.",
    ],
    "1.8.0": [
      "Added a mini player: a small window with the playing track that stays on top of your other tabs and apps. Open it with the new button in SoundCloud's bottom bar, left of the player button, or at the top right of the player.",
      "Point at the mini player to see its controls: like, play and next, plus previous in the row and cover layouts. While a track plays and the pointer is elsewhere, it shows only the track.",
      "The button at the end of the mini player's controls switches between three layouts: one row, the cover, and the lyrics line being sung.",
      "With the mini player focused, Space plays and pauses and the arrow keys move 5 seconds.",
      "Don't want the buttons? Turn off Mini player buttons in this popup.",
      "In the player, Space now plays and pauses more reliably after you used a menu, a panel or the queue with the keyboard. Shift+Space plays and pauses when no button has the focus.",
    ],
    "1.7.0": [
      "Added a sleep timer to the player: press the moon at the top right to pause the music after 15 to 60 minutes, or at the end of the track.",
      "Open your own lyrics: with lyrics on in the player, press Open file under them and choose an .lrc file. It stays on your computer.",
      "Share your colors: select a saved preset here and press Copy code. Press the + tile to add one from a code.",
      "Changed a saved preset's colors? Press Update preset to keep them.",
      "Themes, layout, queue and the player's panels now change smoothly.",
      "Cover colors now use the artwork's strongest color.",
      "Open the player when idle now opens only while SoundCloud is the window you used last, after 1 minute or more.",
    ],
    "1.6.5": [
      "Added a clock to the player: turn it on under Clock in the Visuals panel, pick 12 or 24-hour, and show it in the top bar, above the title, or large while the controls are faded. Click the clock to switch formats.",
      "Turn on Open the player when idle in this popup to have the player open after a few minutes without the mouse or keyboard while music plays and the SoundCloud window is the one you used last. It stays closed while you use another window. It opens fullscreen in a window of its own on the same screen, and the tab moves back when you close the player. If you are still there, move the mouse or press a key in the first 5 seconds: it closes and stays closed for at least the time you chose. It works with or without the player button in the bottom bar.",
      "Choose your own background image right in the player's Visuals panel, under Background.",
      "The player now opens straight in fullscreen, with no browser bars. Press Esc to close it.",
      "Contours is now the motion the player starts with. It begins empty, clears while the track is paused, and its lines keep their colours when the track changes.",
      "Contours now light each ridge by its sound: bass in the middle, mids on the shoulders and treble at the sides, so kicks, claps and hi-hats look different.",
      "Hide artist tools now also hides the bar asking you to upgrade or reactivate Artist Pro.",
    ],
    "1.6.4": [
      "Refreshed the player's visuals: Horizon is now a dark curve with a rim of light, and the motions are smoother and follow the beat more clearly.",
      "Contours keep the last few seconds of the track in view as ridges moving to the middle, with each beat lit.",
      "Drift now floats at its own pace and no longer reads the track's sound.",
      "The cover leans towards the mouse, slides the way the track changed, and settles when paused.",
      "Motion is brighter by default, and a click outside the Visuals panel closes it.",
    ],
    "1.6.3": [
      "Added a standalone player: open the playing track from the button in the bottom bar.",
      "Pick a background, motion and dimming in the player's Visuals panel, or use your own image from this popup.",
      "See what plays next in the player's queue, or follow along with live lyrics. If the words run early or late, shift them with − and +.",
      "Point at the player's seek bar to see the time there, and hold Shift while dragging to seek finely.",
      "Turn on Keep controls visible in the Visuals panel to stop the controls from fading.",
      "Fixed Play next for tracks that already played, hard-to-read grey text in 11 themes, and lyrics that split words.",
    ],
    "1.6.2": [
      "Added a standalone player: open the playing track from the button in the bottom bar.",
      "Pick a background, motion and dimming in the player's Visuals panel, or use your own image from this popup.",
      "See what plays next in the player's queue, or follow along with live lyrics.",
      "The player's volume follows the slider as you drag, and the mouse wheel over it.",
      "Fixed Play next for tracks that already played, hard-to-read grey text in 11 themes, and lyrics that split words.",
    ],
    "1.6.1": [
      "Added a standalone player: open the playing track from the button in the bottom bar.",
      "Pick a background, motion and dimming in the player's Visuals panel, or use your own image from this popup.",
      "See what plays next in the player's queue, or follow along with live lyrics.",
      "Lyrics match the right artist and version more reliably, and sit centered below the player.",
    ],
    "1.6.0": [
      "Added a standalone player: open the playing track from the button in the bottom bar.",
      "Pick a background, motion and dimming in the player's Visuals panel, or use your own image from this popup.",
      "See what plays next in the player's queue, or follow along with live lyrics.",
    ],
    "1.5.4": [
      "Added a new Hero background style: Cover matching tints the hero from the current track.",
    ],
  };

  function getSeenVersion() {
    return new Promise((resolve) => {
      chrome.storage.local.get(WHATS_NEW_SEEN_KEY, (result) => {
        const value = result[WHATS_NEW_SEEN_KEY];
        resolve(typeof value === "string" ? value : null);
      });
    });
  }

  function setSeenVersion(version) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [WHATS_NEW_SEEN_KEY]: version }, resolve);
    });
  }

  function hideWhatsNew() {
    const root = document.getElementById("whats-new-prompt");
    if (root) {
      root.hidden = true;
    }
  }

  function fillWhatsNew(version, notes) {
    const versionEl = document.getElementById("whats-new-version");
    const list = document.getElementById("whats-new-list");
    if (!versionEl || !list) {
      return;
    }
    versionEl.textContent = version;
    list.replaceChildren();
    notes.forEach((note) => {
      const item = document.createElement("li");
      item.textContent = note;
      list.appendChild(item);
    });
  }

  function showWhatsNew() {
    const root = document.getElementById("whats-new-prompt");
    const dismissBtn = document.getElementById("whats-new-dismiss");
    if (!root || !dismissBtn) {
      return;
    }
    root.hidden = false;
    dismissBtn.focus();
  }

  function coverPermissionPromptVisible() {
    const root = document.getElementById("cover-permission-prompt");
    return Boolean(root && !root.hidden);
  }

  function bindWhatsNew() {
    const root = document.getElementById("whats-new-prompt");
    const backdrop = document.getElementById("whats-new-backdrop");
    const dismissBtn = document.getElementById("whats-new-dismiss");
    if (!root || !backdrop || !dismissBtn) {
      return;
    }

    dismissBtn.addEventListener("click", hideWhatsNew);
    backdrop.addEventListener("click", hideWhatsNew);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !root.hidden) {
        hideWhatsNew();
      }
    });
  }

  function maybeShowWhatsNew() {
    const version = chrome.runtime.getManifest().version;
    bindWhatsNew();
    return getSeenVersion().then((seen) => {
      if (seen == null) {
        return setSeenVersion(version).then(() => false);
      }
      if (seen === version) {
        return false;
      }
      const notes = WHATS_NEW_BY_VERSION[version];
      return setSeenVersion(version).then(() => {
        if (!notes || !notes.length || coverPermissionPromptVisible()) {
          return false;
        }
        fillWhatsNew(version, notes);
        showWhatsNew();
        return true;
      });
    });
  }

  globalThis.__scxMaybeShowWhatsNew = maybeShowWhatsNew;
})();
