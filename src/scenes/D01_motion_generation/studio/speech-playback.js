import { msg } from '../../../locales/index.js';
import { sampleRate } from './speech-data.js';
import { soundBlob } from './store.js';

export function createSpeechPlayback(onError) {
  const player = new Audio();
  player.preload = 'auto';
  let track,
    url,
    previous,
    revision = 0,
    wanted = false;
  function release() {
    revision++;
    wanted = false;
    player.pause();
    player.removeAttribute('src');
    player.load();
    if (url) URL.revokeObjectURL(url);
    url = track = previous = undefined;
  }
  function cue(nextTrack, action, time) {
    const bytes = action?.mix ?? action?.audio;
    if (!bytes) {
      if (track) release();
      return;
    }
    if (track !== nextTrack) {
      release();
      track = nextTrack;
      url = URL.createObjectURL(soundBlob(bytes));
      player.src = url;
    }
    revision++;
    wanted = false;
    player.pause();
    player.currentTime = time;
    previous = undefined;
  }
  return {
    cue,
    get muted() {
      return player.muted;
    },
    set muted(value) {
      player.muted = value;
    },
    time(state) {
      return wanted && state.track === track ? player.currentTime : state.time;
    },
    sync(state, action) {
      if (!state.track || !(action?.mix ?? action?.audio)) {
        if (track) release();
        return;
      }
      const duration =
        !action.music && action.metadata.speech
          ? action.metadata.speech.sampleCount / sampleRate
          : action.report.metrics.duration;
      const wrapped = state.loop && previous?.advancing && state.time < previous.time;
      if (state.track !== track || wrapped) cue(state.track, action, Math.min(state.time, duration));
      const playing = state.advancing && (wanted || state.time < duration) && !player.ended;
      if (playing) {
        const drift = state.time - player.currentTime;
        const rate = state.rate ?? 1;
        const correction = Math.abs(drift) < 0.035 ? 0 : (drift / rate) * 1.6;
        player.playbackRate = Math.max(0.0625, rate * Math.max(0.4, Math.min(1.2, 1 + correction)));
        if (!wanted) {
          const snapshot = revision;
          wanted = true;
          player.play().catch((error) => {
            if (snapshot === revision && wanted) onError(msg.speech.failed(error.message));
          });
        }
      } else if (wanted || !player.paused) {
        wanted = false;
        player.pause();
      }
      previous = state;
    },
    dispose: release,
  };
}
