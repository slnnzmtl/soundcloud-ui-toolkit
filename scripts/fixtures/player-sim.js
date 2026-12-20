/*
 * Synthetic SoundCloud bottom-bar simulator for development tests only.
 * Not shipped (scripts/ is outside pack.sh). Markup mirrors the live bar as
 * captured on 2026-12-18 (see SELECTORS.md); all track data is invented and
 * artwork is generated locally as data-free SVG served by the test server.
 *
 * Deterministic: time only moves when tests call sim.advance(seconds).
 */
(function () {
  const TRACKS = [
    {
      path: "/fixture-artist-a/long-mix",
      artistPath: "/fixture-artist-a",
      title: "Night Shift — a very long continuous DJ mix recorded live at the warehouse, part one",
      artist: "Fixture Artist A",
      art: "https://i1.sndcdn.com/artworks-fixtureA-t50x50.png",
      duration: 8020, // 2:13:40
    },
    {
      path: "/fixture-artist-b/short-track",
      artistPath: "/fixture-artist-b",
      title: "Short Track",
      artist: "Fixture Artist B",
      art: "https://i1.sndcdn.com/artworks-fixtureA-t50x50.png", // shares A's art
      duration: 134,
    },
    {
      path: "/fixture-artist-c/третий-трек",
      artistPath: "/fixture-artist-c",
      title: "第三曲 · Третий трек",
      artist: "Fixture Artist C",
      art: "https://i1.sndcdn.com/artworks-fixtureC-t50x50.jpg",
      duration: 245,
    },
  ];

  function esc(text) {
    return String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  }

  function fmt(sec) {
    const t = Math.floor(sec);
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = String(t % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  }

  const BAR_HTML = `
<div class="playControls g-z-index-control-bar m-visible">
  <section class="playControls__inner" role="contentinfo" aria-label="miniplayer">
    <div class="l-container l-fullwidth playControls__wrapper">
      <div class="playControls__queue"><div class="queue"><div class="queue__panel"><div class="queue__title">Next up</div><button type="button" class="queue__clear">Clear</button></div><div class="queue__scrollable"><div class="queue__scrollableInner"><div class="queue__itemsHeight"><div class="queue__itemsContainer"></div></div></div></div></div></div>
      <div class="playControls__bg"></div>
      <div class="playControls__elements">
        <button class="skipControl sc-ir playControls__control playControls__prev sc-button sc-button-secondary sc-button-large sc-button-icon sc-mr-2x skipControl__previous"><div><svg viewBox="0 0 16 16"></svg></div></button>
        <button type="button" class="playControl sc-ir playControls__control playControls__play sc-button-play sc-button-large sc-mr-2x disabled" tabindex="-1" title="Play current" aria-label="Play current"><div><div><svg viewBox="0 0 16 16"></svg></div><span class="sc-button-label"></span></div></button>
        <button class="skipControl sc-ir playControls__control playControls__next sc-button sc-button-secondary sc-button-large sc-button-icon sc-mr-3x skipControl__next disabled" tabindex="-1"><div><svg viewBox="0 0 16 16"></svg></div></button>
        <div class="playControls__control playControls__shuffle"><button title="Shuffle" class="shuffleControl sc-ir sc-button sc-button-secondary sc-button-small sc-button-icon sc-mr-1x"><div><svg class="shuffleControl" viewBox="0 0 16 16"></svg></div></button></div>
        <div class="playControls__control playControls__repeat"><button title="Repeat" class="repeatControl sc-ir sc-button sc-button-secondary sc-button-small sc-button-icon m-none"><div><div><svg class="playControls__repeatIcon" viewBox="0 0 16 16"></svg></div></div></button></div>
        <div class="playControls__timeline sc-ml-3x">
          <div class="playbackTimeline is-scrubbable">
            <div class="playbackTimeline__timePassed sc-text-h5 sc-text-primary"></div>
            <div class="playbackTimeline__progressWrapper sc-mx-1x" role="progressbar">
              <div class="playbackTimeline__progressBackground"></div>
              <div class="playbackTimeline__progressBar" style="width:0%"></div>
              <div class="playbackTimeline__progressHandle sc-ir" style="left:0%"></div>
            </div>
            <div class="playbackTimeline__duration sc-text-h5 sc-text-primary"></div>
          </div>
        </div>
        <div class="playControls__castControl"></div>
        <div class="playControls__volume">
          <div class="volume" data-level="10">
            <div></div>
            <div class="volume__iconWrapper"><button type="button" class="volume__button volume__speakerIcon sc-button sc-button-secondary sc-button-small sc-button-icon"><div><div><svg viewBox="0 0 16 16"></svg></div></div></button></div>
            <div id="volume__sliderDescription" class="sc-hidden"></div>
            <div class="volume__sliderWrapper" role="slider" aria-valuemin="0" aria-valuemax="1" aria-label="Volume" aria-valuenow="1">
              <div class="volume__sliderBackground"></div><div class="volume__sliderProgress"></div><div class="volume__sliderHandle"></div>
            </div>
          </div>
        </div>
        <div class="playControls__soundBadge sc-ml-3x"><div class="playbackSoundBadge"></div></div>
      </div>
      <div class="m-upsell-styling playControls__panel"></div>
    </div>
  </section>
</div>`;

  class PlayerSim {
    constructor(mount) {
      this.mount = mount;
      this.tracks = TRACKS.map((t) => ({ ...t }));
      this.index = -1;
      this.playing = false;
      this.elapsed = 0;
      this.volume = 1;
      this.muted = false;
      this.repeat = "none";
      this.shuffle = false;
      this.liked = false;
      /** Next up, independent of the bar's track list. Rows: { key, title, … } */
      this.queue = [];
      this.queueActive = 0;
      this.queueKey = 0;
      this.queueBase = 0;
      this.queuePaged = false;
      this.queueLoaded = 0;
      this.queueLoads = 0;
      this.queueOwnScrolls = 0;
      this.queueTaken = 0;
      this.queueEdge = 0;
      this.queueLog = [];
      this.queueNodes = new Map();
      this.counts = { toggle: 0, next: 0, prev: 0, seek: 0, volume: 0, hotkey: 0 };
      this.render();
      // SoundCloud's own global Space hotkey (bubble phase on document).
      document.addEventListener("keydown", (event) => {
        if (event.key !== " " || event.defaultPrevented) {
          return;
        }
        const t = event.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))) {
          return;
        }
        this.counts.hotkey += 1;
        this.toggle();
      });
    }

    get track() {
      return this.index >= 0 ? this.tracks[this.index] : null;
    }

    q(sel) {
      return this.mount.querySelector(sel);
    }

    render() {
      this.mount.innerHTML = BAR_HTML;
      const el = this.q(".playControls__elements");
      this.q(".playControls__play").addEventListener("click", () => this.toggle());
      this.q(".playControls__next").addEventListener("click", (e) => {
        if (!e.currentTarget.classList.contains("disabled")) {
          this.counts.next += 1;
          this.skip(1);
        }
      });
      this.q(".playControls__prev").addEventListener("click", () => {
        this.counts.prev += 1;
        if (this.elapsed > 3) {
          this.elapsed = 0;
          this.sync();
        } else {
          this.skip(-1);
        }
      });
      this.q("button.shuffleControl").addEventListener("click", () => {
        this.shuffle = !this.shuffle;
        this.sync();
      });
      this.q("button.repeatControl").addEventListener("click", () => {
        this.repeat = { none: "one", one: "all", all: "none" }[this.repeat];
        this.sync();
      });
      this.q(".volume__button").addEventListener("click", () => {
        this.muted = !this.muted;
        this.sync();
      });
      const vol = this.q(".volume");
      vol.addEventListener("mouseover", () => vol.classList.add("expanded", "hover"));
      vol.addEventListener("mouseout", () => vol.classList.remove("expanded", "hover"));
      this.dragSlider(this.q(".playbackTimeline__progressWrapper"), (x, rect) => {
        if (!this.track) return;
        this.counts.seek += 1;
        this.elapsed = Math.round(((x - rect.left) / rect.width) * this.track.duration);
        this.sync();
      });
      this.dragSlider(this.q(".volume__sliderWrapper"), (_x, _rect, y) => {
        // Like the live bar, a drag lands even while the slider is collapsed.
        const rect = this.q(".volume__sliderBackground").getBoundingClientRect();
        if (!rect.height) return;
        this.counts.volume += 1;
        this.volume = Math.round(Math.min(1, Math.max(0, (rect.bottom - y) / rect.height)) * 100) / 100;
        this.muted = false;
        this.sync();
      });
      void el;
      /** Live: the scroll area keeps the height measured while the panel was enlarged. */
      this.queueStaleHeight = 0;
      /** Live: the scroll area is sized from the panel when first opened, and never again. */
      this.queueMeasures = false;
      this.queueMeasured = "";
      /** Rows kept on the page beyond the window; 0 keeps all (see renderQueue). */
      this.queuePool = 0;
      this.queueNodes = new Map();
      this.q(".queue__scrollable").addEventListener("dragover", (event) => this.queueDragOver(event));
      document.addEventListener("drop", () => this.queueDrag && (this.queueDrag.dropped = true));
      // Live: rows are drawn only once scrolling pauses; then more load near the ends.
      let pause = null;
      this.q(".queue__scrollableInner").addEventListener("scroll", () => {
        clearTimeout(pause);
        pause = setTimeout(() => {
          this.renderQueue();
          this.loadMoreQueue();
        }, 80);
      });
      this.q(".queue__clear").addEventListener("click", () => {
        this.queueLog.push("clear");
        this.queue = this.queue.slice(this.queueActive, this.queueActive + 1);
        this.queueActive = 0;
        this.renderQueue();
      });
      this.sync();
    }

    /** Fill Next up with n invented tracks; `active` is the playing row. */
    fillQueue(n, active = 0, base = 0) {
      this.queueBase = base;
      this.queue = Array.from({ length: n }, (_, i) => ({
        key: (this.queueKey += 1),
        title: `Queued track ${i + 1}`,
        artist: `Fixture Artist ${"ABC"[i % 3]}`,
        path: `/fixture-artist-${"abc"[i % 3]}/queued-${i + 1}`,
        duration: 180 + i * 7,
        art: "https://i1.sndcdn.com/artworks-fixtureA-t120x120.png",
        liked: false,
      }));
      this.queueActive = active;
      this.renderQueue();
    }

    /**
     * Live (page script, 2026-12-18): starting a drag takes the row out of the
     * queue, dragover picks an index from the pointer, ending puts the row back
     * there (or where it was, without a drop). The list is redrawn 250 ms later
     * and then also scrolls up by the row taken out, if earlier ones are loaded.
     */
    queueDragStart(row) {
      const from = this.queue.indexOf(row);
      this.queueDrag = { row, from, cursor: from, dropped: false, playing: this.queue[this.queueActive] };
      this.queue.splice(from, 1);
      this.queueTaken += 1;
    }

    queueDragOver(event) {
      if (!this.queueDrag) return;
      const box = this.q(".queue__scrollable").getBoundingClientRect();
      // Live: page coordinates, and the index is not checked for being negative.
      const y = event.pageY - box.top - window.pageYOffset;
      const at = y + this.q(".queue__scrollableInner").scrollTop - 28;
      this.queueDrag.cursor = Math.min(Math.round(at / 56 + 0.5), this.queue.length);
      this.queueEdge = y < 140 ? ((y - 140) / 140) * 2 : y > box.height - 140 ? 2 * (1 - (box.height - y) / 140) : 0;
      event.preventDefault();
    }

    /** Live: goes on after the drop until the list is redrawn. */
    scrollQueueAtEdge() {
      clearInterval(this.queueEdgeTimer);
      const edge = this.queueEdge;
      if (Math.abs(edge) < 0.01) return;
      this.queueEdgeTimer = setInterval(() => (this.q(".queue__scrollableInner").scrollTop += 10 * edge), 25);
    }

    queueDragEnd() {
      const { row, from, cursor, dropped, playing } = this.queueDrag;
      this.queueDrag = null;
      const to = dropped && !this.queueRefusesDrops ? cursor : from;
      this.scrollQueueAtEdge();
      this.queue.splice(to, 0, row);
      this.queueActive = this.queue.indexOf(playing);
      this.queueLog.push(`move:${row.title}:${from}>${to}`);
      clearTimeout(this.queueRedraw);
      this.queueRedraw = setTimeout(() => {
        clearInterval(this.queueEdgeTimer);
        const up = Math.min(this.queueTaken, this.queueBase);
        this.queueTaken = 0;
        this.queueBase -= up;
        this.renderQueue();
        if (this.queueOpen) this.q(".queue__scrollableInner").scrollTop -= up * 56;
      }, 250);
    }

    /**
     * Live: earlier tracks are put above the first row by shifting the
     * container, and the list scrolls along to keep its place.
     */
    loadMoreQueue() {
      const scroll = this.q(".queue__scrollableInner");
      if (!this.queuePaged || !this.queueOpen) return;
      const make = (i) => ({ ...this.queue[0], key: (this.queueKey += 1), title: `Loaded track ${i}`, path: `/fixture-artist-a/loaded-${i}` });
      const page = Array.from({ length: 20 }, () => make((this.queueLoaded += 1)));
      if (scroll.scrollTop < 112) {
        this.queueLoads += 1;
        this.queue.unshift(...page);
        this.queueBase += 20;
        this.queueActive += 20;
        this.renderQueue();
        scroll.scrollTop += 20 * 56;
      } else if (scroll.scrollTop + scroll.clientHeight > scroll.scrollHeight - 112) {
        this.queueLoads += 1;
        this.queue.push(...page);
        this.renderQueue();
      }
    }

    get queueOpen() {
      return this.q(".queue").classList.contains("m-visible");
    }

    toggleQueue() {
      const open = this.q(".queue").classList.toggle("m-visible");
      const scroll = this.q(".queue__scrollableInner");
      // Live: the list is laid out before it can scroll, then SoundCloud
      // moves it near the playing row by itself.
      const kept = this.queueStaleHeight || this.queueMeasures;
      const was = scroll.style.height;
      if (open || !kept) scroll.style.height = open ? "0px" : "";
      this.renderQueue();
      if (open) {
        setTimeout(() => {
          if (this.queueMeasures) {
            this.queueMeasured = this.queueMeasured ? was : `${this.q(".queue__scrollable").clientHeight}px`;
            scroll.style.height = this.queueMeasured;
          } else {
            scroll.style.height = this.queueStaleHeight ? `${this.queueStaleHeight}px` : "";
          }
          this.renderQueue();
          const from = scroll.scrollTop;
          const to = Math.max(0, (this.queueActive - 1) * 56);
          let step = 0;
          const animate = () => {
            step += 1;
            scroll.scrollTop = from + ((to - from) * step) / 10;
            this.queueOwnScrolls += 1;
            if (step < 10) setTimeout(animate, 13);
            else this.queueSettled = true;
          };
          animate();
        }, 60);
      }
    }

    /*
     * Live (2026-12-18): nothing renders or updates while the panel is hidden,
     * only rows near the scroll window are positioned (others keep stale
     * transforms), and DOM order is not list order.
     */
    renderQueue() {
      const box = this.q(".queue__itemsContainer");
      if (!box || !this.queueOpen) return;
      const scroll = this.q(".queue__scrollableInner");
      box.style.transform = `translateY(${this.queueBase * 56}px)`;
      this.q(".queue__itemsHeight").style.height = `${this.queue.length * 56 + 80}px`;
      const keys = new Set(this.queue.map((row) => row.key));
      for (const [key, node] of this.queueNodes) {
        if (!keys.has(key)) {
          // Live: a leaving row stays in place while it animates out.
          setTimeout(() => node.remove(), 250);
          this.queueNodes.delete(key);
        }
      }
      const from = scroll.scrollTop - 56;
      // Live (2026-12-20): placed only about this far down, however tall the scroll area is.
      const to = scroll.scrollTop + Math.min(scroll.clientHeight, 472) + 56;
      this.queue.forEach((row, i) => {
        if (i * 56 < from || i * 56 > to) return;
        let node = this.queueNodes.get(row.key);
        if (!node) {
          node = this.queueRow(row);
          this.queueNodes.set(row.key, node);
          box.prepend(node);
        }
        node.style.transform = `translate(0px, ${(i - this.queueBase) * 56}px)`;
        const item = node.firstElementChild;
        item.classList.toggle("m-active", i === this.queueActive);
        item.draggable = i !== this.queueActive;
        item.classList.toggle("m-dimmed", i < this.queueActive);
        item.classList.toggle("m-upcoming", i > this.queueActive);
        item.querySelector(".queueItemView__like").classList.toggle("sc-button-selected", row.liked);
      });
      if (this.queuePool) {
        // Live (2026-12-20): rows further than about ten from the window leave the page.
        const index = new Map(this.queue.map((row, i) => [row.key, i]));
        for (const [key, node] of this.queueNodes) {
          const y = index.get(key) * 56;
          if (y < from - this.queuePool * 56 || y > to + this.queuePool * 56) {
            node.remove();
            this.queueNodes.delete(key);
          }
        }
      }
      let fallback = box.querySelector(".queue__fallback");
      if (!fallback) {
        fallback = document.createElement("div");
        fallback.className = "queue__itemWrapper queue__fallback";
        fallback.style.height = "80px";
        box.append(fallback);
      }
      fallback.style.transform = `translate(0px, ${(this.queue.length - this.queueBase) * 56}px)`;
    }

    queueRow(row) {
      const node = document.createElement("div");
      node.className = "queue__itemWrapper";
      node.innerHTML = `<div draggable="true" class="queueItemView">
  <div class="queueItemView__artwork"><div class="image queueItemView__artworkImage"><span style="background-image: url(&quot;${esc(row.art)}&quot;); opacity: 1;" class="sc-artwork image__full"></span></div><div class="queueItemView__playButton"></div></div>
  <div class="queueItemView__details"><div class="queueItemView__meta"><a class="queueItemView__username" href="/fixture-artist-a">${esc(row.artist)}</a></div><div class="queueItemView__title sc-truncate"><a href="${esc(row.path)}">${esc(row.title)}</a></div></div>
  <div class="queueItemView__duration">
  ${fmt(row.duration)}
  </div>
  <div class="queueItemView__actions"><button type="button" class="sc-button-like queueItemView__like"></button><button type="button" class="removeFromNextUp queueItemView__remove"></button><button type="button" class="sc-button-more queueItemView__more" aria-haspopup="true" aria-owns="queue-dropdown-${row.key}"></button></div>
</div>`;
      const at = () => this.queue.indexOf(row);
      const log = (name) => this.queueLog.push(`${name}:${row.title}`);
      const on = (sel, fn) => node.querySelector(sel).addEventListener("click", fn);
      on(".queueItemView__playButton", () => {
        log("play");
        this.queueActive = at();
        this.renderQueue();
      });
      on(".queueItemView__like", () => {
        log("like");
        row.liked = !row.liked;
        this.renderQueue();
      });
      on(".queueItemView__remove", () => {
        log("remove");
        this.queue.splice(at(), 1);
        this.renderQueue();
      });
      on(".queueItemView__more", () => this.toggleQueueMenu(row, log));
      node.addEventListener("dragstart", () => this.queueDragStart(row));
      node.addEventListener("dragend", () => this.queueDragEnd());
      return node;
    }

    /** The native dropdown lands in <body> a little later and takes focus. */
    toggleQueueMenu(row, log) {
      const id = `queue-dropdown-${row.key}`;
      const existing = document.getElementById(id);
      if (existing) {
        existing.remove();
        return;
      }
      setTimeout(() => {
        const menu = document.createElement("div");
        menu.id = id;
        menu.className = "dropdownMenu";
        menu.tabIndex = -1;
        menu.innerHTML = `<button class="sc-button-repost" aria-owns="repost-${row.key}"></button><button class="sc-button-share"></button><button class="addToNextUp"></button><button class="sc-button-addtoset"></button><button class="sc-button-startstation"></button>`;
        const on = (sel, fn) => menu.querySelector(sel).addEventListener("click", fn);
        on(".sc-button-repost", () => {
          log("repost");
          if (this.repostPopup) {
            const popup = document.createElement("div");
            popup.id = `repost-${row.key}`;
            document.body.appendChild(popup);
          }
        });
        const modal = (name) => () => {
          log(name);
          menu.remove();
          document.getElementById("fixture-modal").classList.add("showing");
        };
        on(".sc-button-share", modal("share"));
        on(".sc-button-addtoset", modal("playlist"));
        on(".sc-button-startstation", () => log("station"));
        on(".addToNextUp", () => {
          log("add-next");
          menu.remove();
          this.queue.push({ ...row, key: (this.queueKey += 1) });
          this.renderQueue();
        });
        document.body.appendChild(menu);
        menu.focus();
      }, 40);
    }

    dragSlider(target, apply) {
      target.addEventListener("mousedown", (down) => {
        const rect = target.getBoundingClientRect();
        let x = down.clientX;
        let y = down.clientY;
        const move = (e) => {
          x = e.clientX;
          y = e.clientY;
        };
        const up = (e) => {
          document.removeEventListener("mousemove", move);
          document.removeEventListener("mouseup", up);
          apply(e.clientX ?? x, rect, e.clientY ?? y);
        };
        document.addEventListener("mousemove", move);
        document.addEventListener("mouseup", up);
      });
    }

    load(index, play = true) {
      this.index = index;
      this.elapsed = 0;
      this.playing = play;
      this.liked = false;
      this.sync();
    }

    toggle() {
      if (!this.track || this.q(".playControls__play").classList.contains("disabled")) return;
      this.counts.toggle += 1;
      this.playing = !this.playing;
      this.sync();
    }

    skip(dir) {
      if (!this.tracks.length) return;
      const next = this.index + dir;
      if (next < 0 || next >= this.tracks.length) {
        this.index = this.index < 0 ? 0 : this.index;
      } else {
        this.index = next;
      }
      this.elapsed = 0;
      this.sync();
    }

    advance(sec) {
      if (!this.track || !this.playing) return;
      this.elapsed += sec;
      if (this.elapsed >= this.track.duration) {
        if (this.index + 1 < this.tracks.length) {
          this.index += 1;
          this.elapsed = 0;
        } else {
          this.elapsed = this.track.duration;
          this.playing = false;
        }
      }
      this.sync();
    }

    setArtwork(index, url) {
      this.tracks[index].art = url;
      this.sync();
    }

    unknownDuration(on) {
      this.hideDuration = on;
      this.sync();
    }

    disableNext(on) {
      this.forceNextDisabled = on;
      this.sync();
    }

    clear() {
      this.index = -1;
      this.playing = false;
      this.sync();
    }

    replaceRoot() {
      this.render();
    }

    removeRoot() {
      this.mount.innerHTML = "";
    }

    sync() {
      const track = this.track;
      const play = this.q(".playControls__play");
      if (!play) return;
      const has = Boolean(track);
      play.classList.toggle("disabled", !has);
      play.classList.toggle("playing", has && this.playing);
      play.setAttribute("tabindex", has ? "" : "-1");
      play.setAttribute("aria-label", this.playing ? "Pause current" : "Play current");
      const next = this.q(".playControls__next");
      const nextDisabled = !has || this.forceNextDisabled || this.index >= this.tracks.length - 1;
      next.classList.toggle("disabled", nextDisabled);
      this.q("button.shuffleControl").classList.toggle("m-shuffling", this.shuffle);
      const rep = this.q("button.repeatControl");
      rep.classList.remove("m-none", "m-one", "m-all");
      rep.classList.add(`m-${this.repeat}`);
      const vol = this.q(".volume");
      const level = this.muted ? 0 : this.volume;
      vol.dataset.level = String(Math.round(level * 10));
      vol.classList.toggle("muted", this.muted);
      this.q(".volume__sliderWrapper").setAttribute("aria-valuenow", String(level));

      const timeline = this.q(".playbackTimeline");
      timeline.classList.toggle("has-sound", has);
      const progress = this.q(".playbackTimeline__progressWrapper");
      const passed = this.q(".playbackTimeline__timePassed");
      const dur = this.q(".playbackTimeline__duration");
      if (!has) {
        progress.removeAttribute("aria-valuenow");
        progress.removeAttribute("aria-valuemax");
        passed.textContent = "";
        dur.textContent = "";
      } else {
        progress.setAttribute("aria-valuenow", String(Math.floor(this.elapsed)));
        if (this.hideDuration) {
          progress.removeAttribute("aria-valuemax");
          dur.innerHTML = "";
        } else {
          progress.setAttribute("aria-valuemax", String(track.duration));
          dur.innerHTML = `<span class="sc-visuallyhidden">Duration</span><span aria-hidden="true">${fmt(track.duration)}</span>`;
        }
        passed.innerHTML = `<span class="sc-visuallyhidden">Current time</span><span aria-hidden="true">${fmt(this.elapsed)}</span>`;
        this.q(".playbackTimeline__progressBar").style.width = `${(this.elapsed / track.duration) * 100}%`;
      }

      const badge = this.q(".playbackSoundBadge");
      badge.classList.toggle("paused", has && !this.playing);
      const key = has ? `${this.index}|${track.art}|${this.liked}` : "";
      if (badge.dataset.key !== key) {
        badge.dataset.key = key;
        badge.innerHTML = has
          ? `<a href="${esc(track.path)}" class="playbackSoundBadge__avatar sc-media-image sc-mr-2x" tabindex="-1"><div class="image sc-artwork m-loaded"><span style="background-image: url(&quot;${esc(track.art || "")}&quot;); opacity: 1;" class="sc-artwork image__full" aria-label="${esc(track.title)}" aria-role="img"></span></div></a>
<div class="playbackSoundBadge__titleContextContainer sc-mr-3x">
  <a href="${esc(track.artistPath)}" class="playbackSoundBadge__lightLink sc-link-light sc-link-secondary sc-truncate sc-text-h5" title="${esc(track.artist)}">${esc(track.artist)}</a>
  <div class="playbackSoundBadge__title"><a href="${esc(track.path)}" class="playbackSoundBadge__titleLink sc-truncate sc-text-h5 sc-link-primary" title="${esc(track.title)}"><span class="sc-visuallyhidden">Current track: ${esc(track.title)}</span><span aria-hidden="true">${esc(track.title)}</span></a></div>
</div>
<div class="playbackSoundBadge__actions"><button type="button" class="sc-button-like playbackSoundBadge__like sc-button-secondary sc-button sc-button-small sc-button-icon${this.liked ? " sc-button-selected" : ""}" title="Like" aria-label="Like"><div></div></button><a class="playbackSoundBadge__showQueue" title="Next up"></a></div>`
          : "";
        badge.querySelector(".playbackSoundBadge__showQueue")?.addEventListener("click", () => this.toggleQueue());
        const like = badge.querySelector(".playbackSoundBadge__like");
        if (like) {
          like.addEventListener("click", () => {
            this.liked = !this.liked;
            this.sync();
          });
        }
      }
    }
  }

  window.PlayerSim = PlayerSim;
  window.PLAYER_SIM_TRACKS = TRACKS;
})();
