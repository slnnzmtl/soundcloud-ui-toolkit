// Page script for the promo stage. Mounts the test suite's simulated player bar
// (scripts/fixtures/player-sim.js), dresses it in SoundCloud's own classes and
// icons, and keeps the page around it (hero, track list) in step.
(() => {
  const { icons, tracks } = window.__promo;
  const sim = (window.sim = new window.PlayerSim(document.getElementById("app-player")));
  const PAUSE =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>';

  const setIcon = (element, svg) => {
    const old = element && element.querySelector("svg");
    if (old) {
      old.outerHTML = svg;
    }
  };
  const addClasses = (root, classes) => {
    for (const [selector, names] of Object.entries(classes)) {
      root.querySelector(selector).classList.add(...names.split(" "));
    }
  };

  sim.tracks = tracks.map((track) => ({ ...track }));
  for (const [selector, name] of Object.entries({
    ".playControls__prev": "prev",
    ".playControls__next": "next",
    ".playControls__shuffle": "shuffle",
    ".playControls__repeat": "repeat",
    ".volume__speakerIcon": "volume",
  })) {
    setIcon(sim.q(selector), icons[name]);
  }
  addClasses(sim.mount, {
    ".queue__clear": "sc-button sc-button-medium sc-text-h4 sc-px-1.5x sc-py-0.75x sc-mr-1x",
    ".queue__panel": "sc-p-2x sc-pb-1x",
    ".queue__title": "sc-font-light sc-type-medium sc-text-h2 sc-px-2x sc-py-1x",
    ".queue__scrollable": "g-scrollable g-scrollable-v",
    ".queue__scrollableInner": "g-scrollable-inner",
    ".queue__itemsHeight": "sc-px-2x",
  });
  sim
    .q(".queue__clear")
    .insertAdjacentHTML(
      "afterend",
      `<button type="button" class="queue__hide sc-button sc-button-small sc-button-secondary sc-button-icon sc-mr-2x" title="Hide queue"><div>${icons.hide}</div></button>`,
    );

  const sync = sim.sync.bind(sim);
  sim.sync = () => {
    sync();
    const playIcon = sim.playing ? PAUSE : icons.play;
    setIcon(sim.q(".playControls__play"), playIcon);
    setIcon(document.querySelector(".soundTitle__playButtonHero"), playIcon);

    const like = sim.q(".playbackSoundBadge__like div");
    if (like && !like.firstChild) {
      like.innerHTML = icons.like;
    }
    const queue = sim.q(".playbackSoundBadge__showQueue");
    if (queue && !queue.firstChild) {
      queue.className = "playbackSoundBadge__showQueue sc-ir";
      queue.innerHTML = icons.queue.replace(
        "<svg",
        '<svg class="playbackSoundBadge__queueIcon" width="16" height="16" style="position:absolute;left:4px;top:4px"',
      );
    }
    const cover = sim.q(".playbackSoundBadge__avatar .image");
    if (cover) {
      cover.classList.add("image__lightOutline", "sc-artwork-4x");
    }

    document.querySelectorAll(".trackList__item .trackItem").forEach((item, i) => {
      const active = i === sim.index;
      item.classList.toggle("active", active);
      item.classList.toggle("playing", active && sim.playing);
      const button = item.querySelector(".trackItem__play");
      const icon = active && sim.playing ? "pause" : "play";
      if (button.dataset.icon !== icon) {
        button.dataset.icon = icon;
        setIcon(button, icon === "pause" ? PAUSE : icons.play);
      }
    });
    document.querySelector(".fullHero").classList.toggle("m-showTracksSummary", !sim.track);
    drawWaveform();
  };

  const toggleQueue = sim.toggleQueue.bind(sim);
  sim.toggleQueue = () => {
    toggleQueue();
    sim.q(".playControls").classList.toggle("m-queueVisible", sim.queueOpen);
  };

  /** Answer the extension's cover colour request for this track. */
  sim.cover = (i) => {
    const [r, g, b] = tracks[i].rgb;
    window.__stub.coverResponse = { ok: true, r, g, b };
  };

  const queueRow = sim.queueRow.bind(sim);
  sim.queueRow = (data) => {
    const row = queueRow(data);
    row.style.height = "56px";
    const view = row.firstElementChild;
    const q = (selector) => view.querySelector(selector);
    view.style.padding = "0 8px";
    q(".queueItemView__artwork").style.marginRight = "12px";
    q(".queueItemView__username").className =
      "queueItemView__username sc-link-light sc-link-secondary sc-truncate sc-text-h5";
    q(".queueItemView__title a").className = "queueItemView__titleLink sc-link-dark sc-link-primary sc-text-h5";
    q(".queueItemView__duration").classList.add("sc-text-h5", "sc-text-secondary");
    for (const name of ["like", "more"]) {
      const button = q(`.queueItemView__${name}`);
      button.className = `sc-button-${name} queueItemView__${name} sc-button sc-button-secondary sc-button-small sc-button-icon`;
      button.innerHTML = `<div>${icons[name]}</div>`;
    }
    // SoundCloud shows "remove" only in the row's menu.
    q(".queueItemView__remove").remove();
    const remove = document.createElement("button");
    remove.className = "removeFromNextUp queueItemView__remove";
    remove.style.display = "none";
    q(".queueItemView__actions").append(remove);
    return row;
  };
  sim.queueBase = 0;
  sim.queueActive = 0;
  sim.queue = tracks.map((track, i) => {
    sim.queueKey += 1;
    return { key: sim.queueKey, ...track, liked: i === 1 || i === 5 };
  });

  /** The hero's waveform is a canvas on the live page: draw one like it. */
  function drawWaveform() {
    const canvas = document.getElementById("promo-wave");
    const width = Math.round(canvas.parentElement.getBoundingClientRect().width);
    if (!width) {
      return;
    }
    const HEIGHT = 100;
    const scale = devicePixelRatio;
    if (canvas.width !== Math.round(width * scale)) {
      canvas.width = width * scale;
      canvas.height = HEIGHT * scale;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${HEIGHT}px`;
    }
    const context = canvas.getContext("2d");
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, HEIGHT);
    const bars = Math.floor(width / 3);
    const played = sim.track ? sim.elapsed / sim.track.duration : 0;
    for (let i = 0; i < bars; i += 1) {
      const u = i / bars;
      const swell = 0.62 + 0.38 * Math.sin(u * 23 + 1) * Math.cos(u * 9);
      const level = 0.35 + 0.65 * Math.min(1, Math.min(u, 1 - u) * 9) * swell;
      const noise = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
      const height = Math.max(3, 66 * level * (0.55 + 0.45 * noise));
      context.fillStyle = u < played ? "#f50" : "rgba(255,255,255,.92)";
      context.globalAlpha = 1;
      context.fillRect(i * 3, 68 - height, 2, height);
      context.globalAlpha = 0.45;
      context.fillRect(i * 3, 69, 2, height * 0.42);
    }
  }
  window.__drawWaveform = drawWaveform;
  window.addEventListener("resize", () => requestAnimationFrame(drawWaveform));
  sim.sync();
})();
