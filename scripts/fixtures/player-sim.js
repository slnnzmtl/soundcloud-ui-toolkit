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
      <div class="playControls__queue"><div class="queue"><div class="queue__panel"></div></div></div>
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
      this.sync();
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
<div class="playbackSoundBadge__actions"><button type="button" class="sc-button-like playbackSoundBadge__like sc-button-secondary sc-button sc-button-small sc-button-icon${this.liked ? " sc-button-selected" : ""}" title="Like" aria-label="Like"><div></div></button></div>`
          : "";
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
