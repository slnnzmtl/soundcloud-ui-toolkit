/**
 * Standalone player — sleep timer.
 *
 * Pauses the music after some minutes, or just before the playing track ends.
 * It belongs to the page, not to the open player: it keeps running with the
 * player closed, and a page reload clears it. Nothing is stored.
 *
 * It touches neither the DOM nor SoundCloud: the controller hands it the
 * player bar's snapshot, the audio's own position and a way to pause.
 */
(function (global) {
  if (global.window && global.window !== global.window.top) {
    return;
  }
  const NS = (global.__scxPlayer = global.__scxPlayer || {});

  const MINUTES = Object.freeze([15, 30, 45, 60]);
  /** The pause lands this long before the track's end: a click takes a moment to work. */
  const LEAD_SEC = 0.25;
  /** The same without the audio's own position: the bar only counts whole seconds. */
  const BAR_LEAD_SEC = 1.2;
  /** And in a hidden tab, where Chrome may run a timer up to a second late. */
  const HIDDEN_LEAD_SEC = 1.3;
  /** A track that gives way this close to its expected end has ended, not been skipped. */
  const ENDED_SLACK_MS = 500;
  const RETRY_MS = 1000;
  const RETRIES = 5;
  /** Music that stopped this recently may only be between two tracks. */
  const GAP_MS = 3000;
  /** How far the audio's position and time left may sit from the bar's and still be believed. */
  const AT_SLACK_SEC = 1.5;
  const LEFT_SLACK_SEC = 2.5;

  /**
   * Seconds to the end of the track: the audio's own answer where it agrees
   * with the player bar, else the bar's, else null (not known yet).
   * @param {{ elapsedSec: number|null, durationSec: number|null }|null} snap
   * @param {{ at: number, left: number }|null} audio
   */
  function trackLeft(snap, audio) {
    if (!snap || snap.elapsedSec == null) {
      return null;
    }
    const bar = snap.durationSec == null ? null : snap.durationSec - snap.elapsedSec;
    if (bar !== null && bar < -1) {
      return null; // the bar is changing tracks: one's position, the other's length
    }
    if (
      audio &&
      Number.isFinite(audio.left) &&
      Math.abs(audio.at - snap.elapsedSec) <= AT_SLACK_SEC &&
      (bar === null || Math.abs(audio.left - bar) <= LEFT_SLACK_SEC)
    ) {
      return { sec: Math.max(0, audio.left), exact: true };
    }
    return bar === null ? null : { sec: Math.max(0, bar), exact: false };
  }

  /** "24 min", in the last minute "0:42". */
  function leftText(state) {
    if (state.mode === "track") {
      return "This track";
    }
    if (state.mode !== "time") {
      return "";
    }
    const sec = Math.max(0, Math.ceil(state.leftSec));
    return sec > 60 ? `${Math.ceil(sec / 60)} min` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  }

  /**
   * @param {{
   *   setTimeout: (fn: () => void, ms: number) => any,
   *   clearTimeout: (id: any) => void,
   *   now: () => number,
   *   read: () => ({ identity: string|null, playbackState: string }|null),
   *   trackLeft: () => ({ sec: number, exact: boolean }|null),
   *   hidden: () => boolean,
   *   pause: () => void,
   *   onChange: (state: { mode: "off"|"time"|"track", minutes: number|null, leftSec: number|null }) => void,
   *   onDone: (paused: boolean) => void,
   *   minuteMs?: () => number,
   * }} options
   */
  function createSleepTimer(options) {
    let mode = "off";
    let minutes = null;
    let endsAt = 0;
    let timer = null;
    /** In track mode: which track, and when it should end by itself. */
    let trackId = null;
    let trackEndsAt = null;
    /** After the end: looks still to be taken until SoundCloud has stopped. */
    let looks = 0;
    let pressed = false;
    let wasPlaying = false;
    let stoppedAt = -Infinity;

    function minuteMs() {
      return (options.minuteMs && options.minuteMs()) || 60000;
    }

    function state() {
      return {
        mode,
        minutes,
        leftSec: mode === "time" ? Math.max(0, ((endsAt - options.now()) / minuteMs()) * 60) : null,
      };
    }

    function wake(fn, ms) {
      options.clearTimeout(timer);
      timer = options.setTimeout(() => {
        timer = null;
        fn();
      }, ms);
    }

    function stop() {
      options.clearTimeout(timer);
      timer = null;
      mode = "off";
      minutes = null;
      trackId = null;
      trackEndsAt = null;
      looks = 0;
    }

    function finish() {
      const playing =
        options.read()?.playbackState === "playing" || options.now() - stoppedAt < GAP_MS;
      stop();
      if (playing) {
        looks = RETRIES;
        pressed = false;
        tryPause();
      }
      options.onChange(state());
      options.onDone(playing);
    }

    /** SoundCloud may miss a click between two tracks, or rebuild its bar: look again. */
    function tryPause() {
      const now = options.read()?.playbackState;
      if (now === "playing") {
        options.pause();
        pressed = true;
      } else if (now === "paused" && pressed) {
        looks = 0; // it stopped
        return;
      }
      looks -= 1;
      if (looks > 0) {
        wake(tryPause, RETRY_MS);
      }
    }

    function checkTime() {
      const left = endsAt - options.now();
      if (left <= 0) {
        finish();
        return;
      }
      options.onChange(state());
      // Up to the next change of the text: a minute, in the last one a second.
      const minute = minuteMs();
      const step = left > minute ? minute : minute / 60;
      wake(checkTime, left % step || step);
    }

    function checkTrack() {
      const snap = options.read();
      if (!snap || !snap.identity) {
        wake(checkTrack, RETRY_MS);
        return;
      }
      const now = options.now();
      if (snap.identity !== trackId) {
        const ended = trackId !== null && trackEndsAt !== null && now >= trackEndsAt - ENDED_SLACK_MS;
        trackId = snap.identity;
        trackEndsAt = null;
        if (ended) {
          finish(); // too late for the end, so at the start of the next one
          return;
        }
      }
      if (snap.playbackState !== "playing") {
        if (trackEndsAt !== null && now < trackEndsAt - ENDED_SLACK_MS) {
          trackEndsAt = null; // paused midway; at the very end it may be the gap before the next
        }
        options.clearTimeout(timer);
        timer = null; // onSnapshot goes on when it plays again
        return;
      }
      const left = options.trackLeft();
      if (!left) {
        trackEndsAt = null;
        wake(checkTrack, RETRY_MS);
        return;
      }
      trackEndsAt = now + left.sec * 1000;
      const lead = Math.max(left.exact ? LEAD_SEC : BAR_LEAD_SEC, options.hidden() ? HIDDEN_LEAD_SEC : 0);
      const wait = left.sec - lead;
      if (wait <= 0.02) {
        finish();
        return;
      }
      // Look again well before: the listener may seek, and streams stall.
      wake(checkTrack, wait > 1 ? Math.min(1000, wait * 500) : wait * 1000);
    }

    return {
      /** @param {number|"track"} choice */
      start(choice) {
        stop();
        if (choice === "track") {
          mode = "track";
          options.onChange(state());
          checkTrack();
        } else if (MINUTES.includes(choice)) {
          mode = "time";
          minutes = choice;
          endsAt = options.now() + choice * minuteMs();
          checkTime();
        }
      },
      cancel() {
        const was = mode;
        stop();
        if (was !== "off") {
          options.onChange(state());
        }
      },
      /** The bar changed: a new track, a seek, pause or play. */
      onSnapshot(snap) {
        const playing = snap.playbackState === "playing";
        if (wasPlaying && !playing) {
          stoppedAt = options.now();
        }
        wasPlaying = playing;
        if (mode === "track") {
          checkTrack();
        } else if (looks > 0 && playing && !pressed) {
          tryPause(); // the next track began
        } else if (looks > 0 && snap.playbackState === "paused" && pressed) {
          // It stopped. Playing again from here on is the listener's choice.
          options.clearTimeout(timer);
          timer = null;
          looks = 0;
        }
      },
      state,
    };
  }

  NS.createSleepTimer = createSleepTimer;
  NS.sleepUtil = Object.freeze({ MINUTES, leftText, trackLeft });
})(typeof globalThis !== "undefined" ? globalThis : self);
