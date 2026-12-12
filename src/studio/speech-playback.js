import { msg } from '../language.js';
import { motion } from '../lite-motion.js';
import { escape } from './panels.js';
import { styleLabels, voices } from './speech-data.js';

function writtenSyllables(word) {
  if (word.syllables.map(({ text }) => text).join('') !== word.text) return word.parts;
  let start = 0, part = 0, end = word.parts[0].text.length;
  return word.syllables.map(({ text }) => {
    const letter = start + Math.max(0, text.search(/[\p{L}\p{N}]/u));
    while (letter >= end && part + 1 < word.parts.length) end += word.parts[++part].text.length;
    start += text.length;
    return { text, prosody: word.parts[part].prosody };
  });
}

function syllableHTML({ text, prosody }, line) {
  const { emph = 0, pitch = 0, glide = 0, bend = 0, curve } = prosody;
  const level = line.pitch + pitch + 3 * emph;
  const samples = curve ?? Array(9).fill(0);
  const pitches = samples.map((offset, i) => {
    const t = i / (samples.length - 1) - .5;
    return level + offset + glide * t + bend * (4 * t ** 2 - 1 / 3);
  });
  const moved = pitches.some((value) => Math.abs(value) >= .05);
  const points = pitches.map((value, i) => {
    const y = Math.min(18, Math.max(2, 10 - value * 1.1));
    return `${(i * 100 / (pitches.length - 1)).toFixed(1)},${y.toFixed(2)}`;
  }).join(' ');
  const whisper = Math.max(line.whisper, line.style.whisper ?? 0, prosody.whisper ?? 0);
  const breathiness = line.breathiness + (prosody.breathy ?? 0);
  return `<span class="studio-speech-syllable${moved ? ' has-pitch' : ''}${emph > 0 ? ' has-stress' : ''}${whisper > 0 ? ' is-whispered' : breathiness > 0 ? ' is-breathy' : ''}"><span class="studio-speech-pitch"><svg viewBox="0 0 100 20" preserveAspectRatio="none"><polyline points="${points}" vector-effect="non-scaling-stroke"/></svg></span><span class="studio-speech-lettering">${escape(text)}</span></span>`;
}

export function speechCard(action, track, compact = false) {
  const meta = action.metadata.speech;
  if (!meta) return '';
  return `<section class="studio-speech${compact ? ' is-compact' : ''}" data-speech-track="${escape(track)}" data-speech-rate="${meta.sampleRate}"><header><strong>${msg.studio.dialogue}</strong></header><div class="studio-speech-lines" tabindex="0" role="region" aria-label="${msg.speech.english}">${meta.lines.map((line) => {
    const styles = Object.entries(line.style).filter(([name, weight]) => name !== 'neutral' && weight > 0).map(([name]) => styleLabels[name]);
    if (line.breathiness > 0) styles.push(msg.speech.breathy);
    if (line.tilt) styles.push(line.tilt < 0 ? msg.speech.darkTone : msg.speech.brightTone);
    if (line.whisper > 0 && !styles.includes(msg.speech.whisper)) styles.push(msg.speech.whisper);
    const words = line.words.map((word, index) => {
      const next = line.words[index + 1];
      const milliseconds = next ? Math.round((next.startSample - word.endSample) * 1000 / meta.sampleRate) : 0;
      const pause = milliseconds >= 140 ? `<span class="studio-speech-gap" title="${msg.speech.pause(milliseconds)}"></span>` : '';
      const syllables = writtenSyllables(word).map((syllable) => syllableHTML(syllable, line)).join('');
      return `<span class="studio-speech-phrase"><span class="studio-speech-word" data-start="${word.startSample}" data-end="${word.endSample}"><span class="studio-speech-syllables">${syllables}</span></span>${pause}</span>`;
    });
    const transcript = line.words.map(({ text }) => text).join(' ');
    return `<div class="studio-speech-line" data-start="${line.startSample}" data-end="${line.endSample}" data-voice="${escape(line.voice)}"><div class="studio-speech-voice">${escape(voices[line.voice])}${styles.length ? `<span>${escape(styles.join(' · '))}</span>` : ''}</div><span class="visually-hidden studio-speech-transcript" lang="en">${escape(transcript)}</span><div class="studio-speech-text" lang="en" aria-hidden="true">${words.join(' ')}</div></div>`;
  }).join('')}</div></section>`;
}

export function updateSpeechCards(root, track, time, playing) {
  for (const card of root.querySelectorAll('[data-speech-track]')) {
    const viewport = card.querySelector('.studio-speech-lines');
    const matches = card.dataset.speechTrack === track;
    const sample = (matches ? time : 0) * Number(card.dataset.speechRate);
    const lines = [...viewport.children];
    const active = matches && lines.find((row) => sample >= +row.dataset.start && sample < +row.dataset.end);
    const focus = active || (matches && lines.findLast((row) => sample >= +row.dataset.start)) || lines[0];
    card.classList.toggle('is-performing', matches && playing);
    for (const line of lines) {
      for (const word of line.querySelectorAll('.studio-speech-word')) {
        word.classList.toggle('is-current', line === active && sample >= +word.dataset.start && sample < +word.dataset.end);
        word.classList.toggle('is-spoken', line === active && sample >= +word.dataset.end);
      }
    }
    if (viewport.focusedLine !== focus) {
      const focusIndex = lines.indexOf(focus);
      lines.forEach((line, index) => {
        const distance = Math.abs(index - focusIndex);
        line.classList.toggle('is-focus', distance === 0);
        line.style.setProperty('--line-distance', distance / (distance + 3));
      });
      viewport.focusedLine = focus;
      const inset = Math.max(lines[0].offsetTop, (viewport.clientHeight - focus.offsetHeight) / 2);
      viewport.scrollTo({ top: focus.offsetTop - inset, behavior: matches && playing && !motion.reduced() ? 'smooth' : 'instant' });
    }
  }
}

export function createSpeechPlayback(onError) {
  const player = new Audio();
  player.preload = 'auto';
  let track, url, previous, revision = 0, wanted = false;
  function release() {
    revision++;
    wanted = false;
    player.pause();
    player.removeAttribute('src');
    player.load();
    if (url) URL.revokeObjectURL(url);
    url = track = previous = undefined;
  }
  function cue(nextTrack, bytes, time) {
    if (!bytes) { if (track) release(); return; }
    if (track !== nextTrack) {
      release();
      track = nextTrack;
      url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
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
    time(state) { return state.track === track && track ? player.currentTime : state.time; },
    sync(state, action) {
      if (!action?.audio || !state.track) { if (track) release(); return; }
      const duration = action.metadata.speech.sampleCount / action.metadata.speech.sampleRate;
      const wrapped = state.loop && previous?.advancing && state.time < previous.time;
      if (state.track !== track || wrapped) cue(state.track, action.audio, Math.min(state.time, duration));
      const playing = state.advancing && (wanted || state.time < duration) && !player.ended;
      if (playing) {
        const drift = state.time - player.currentTime;
        const rate = state.rate ?? 1;
        const correction = Math.abs(drift) < .035 ? 0 : drift / rate * 1.6;
        player.playbackRate = Math.max(.0625, rate * Math.max(.4, Math.min(1.2, 1 + correction)));
        if (!wanted) {
          const snapshot = revision;
          wanted = true;
          player.play().catch((error) => { if (snapshot === revision && wanted) onError(msg.speech.failed(error.message)); });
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
