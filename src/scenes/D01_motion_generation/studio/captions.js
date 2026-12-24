import { msg } from '../../../locales/index.js';
import { motion } from '../../../ui/lite-motion.js';
import { escape } from '../../../authoring/panels.js';
import { styleLabels, voices } from './speech-data.js';

function writtenSyllables(word) {
  if (word.syllables.map(({ text }) => text).join('') !== word.text) return word.parts;
  let start = 0,
    part = 0,
    end = word.parts[0].text.length;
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
    const t = i / (samples.length - 1) - 0.5;
    return level + offset + glide * t + bend * (4 * t ** 2 - 1 / 3);
  });
  const moved = pitches.some((value) => Math.abs(value) >= 0.05);
  const points = pitches
    .map((value, i) => {
      const y = Math.min(18, Math.max(2, 10 - value * 1.1));
      return `${((i * 100) / (pitches.length - 1)).toFixed(1)},${y.toFixed(2)}`;
    })
    .join(' ');
  const whisper = Math.max(line.whisper, line.style.whisper ?? 0, prosody.whisper ?? 0);
  const breathiness = line.breathiness + (prosody.breathy ?? 0);
  return `<span class="studio-speech-syllable${moved ? ' has-pitch' : ''}${emph > 0 ? ' has-stress' : ''}${whisper > 0 ? ' is-whispered' : breathiness > 0 ? ' is-breathy' : ''}"><span class="studio-speech-pitch"><svg viewBox="0 0 100 20" preserveAspectRatio="none"><polyline points="${points}" vector-effect="non-scaling-stroke"/></svg></span><span class="studio-speech-lettering">${escape(text)}</span></span>`;
}

function speaker(line) {
  if (line.sentences) {
    const name = line.voice ?? line.timbre_weights.map((item) => item.voice_id).join(' + ');
    return [name.replaceAll('_', ' '), msg.speech[line.emotion], line.speed && `${line.speed}×`]
      .filter(Boolean)
      .join(' · ');
  }
  const styles = Object.entries(line.style)
    .filter(([name, weight]) => name !== 'neutral' && weight > 0)
    .map(([name]) => styleLabels[name]);
  if (line.breathiness > 0) styles.push(msg.speech.breathy);
  if (line.tilt) styles.push(line.tilt < 0 ? msg.speech.darkTone : msg.speech.brightTone);
  if (line.whisper > 0 && !styles.includes(msg.speech.whisper)) styles.push(msg.speech.whisper);
  return [voices[line.voice], ...styles].join(' · ');
}

function phrase(word, line, gap, compact) {
  const node = document.createElement('span');
  node.className = 'studio-speech-word';
  if (compact || line.sentences) node.textContent = word.text;
  else
    node.innerHTML = writtenSyllables(word)
      .map((part) => syllableHTML(part, line))
      .join('');
  if (!compact && gap >= 140)
    node.insertAdjacentHTML(
      'beforeend',
      `<span class="studio-speech-gap" title="${escape(msg.speech.pause(gap))}"></span>`,
    );
  return node;
}

const cues =
  /\((?:laughs|chuckle|coughs|clear-throat|groans|breath|pant|inhale|exhale|gasps|sniffs|sighs|snorts|burps|lip-smacking|humming|hissing|emm|sneezes)\)|<#[\d.]+#>/gi;
function captionWords(line) {
  if (!line.sentences) return line.words;
  const stamps = line.words.length ? line.words : line.sentences;
  const plain = stamps
    .map((w) => w.text)
    .join('')
    .replace(cues, (tag) => ' '.repeat(tag.length));
  let offset = 0;
  return stamps
    .map((word) => {
      const text = plain.slice(offset, offset + word.text.length).trim();
      offset += word.text.length;
      return { ...word, text };
    })
    .filter((word) => word.text);
}

export function bindCaptions(container, speech) {
  const viewport = container.querySelector('.studio-speech-lines');
  const voice = container.querySelector('.studio-speech-voice');
  const compact = container.previousElementSibling?.classList.contains('studio-score');
  container.classList.toggle('has-sentences', !!speech.lines[0].sentences);
  const lines = speech.lines.map((line) =>
    captionWords(line).map((word, index, stamps) => {
      const next = stamps[index + 1];
      const gap = next ? Math.round(((next.startSample - word.endSample) * 1000) / speech.sampleRate) : 0;
      return { word, line, node: phrase(word, line, gap, compact) };
    }),
  );
  const words = lines.flat();
  let rows = [],
    focus,
    current,
    sample = 0,
    playing = false,
    timer,
    frame;
  function follow(smooth) {
    if (!focus || timer) return;
    cancelAnimationFrame(frame);
    const height = focus.node.offsetHeight;
    const above = viewport.clientHeight >= 3 * height ? height : 0;
    const target = focus.node.offsetTop - rows[0].node.offsetTop - above;
    const top = Math.max(0, Math.min(target, viewport.scrollHeight - viewport.clientHeight));
    const start = viewport.scrollTop;
    if (!smooth || motion.reduced() || start === top) {
      viewport.scrollTop = top;
      return;
    }
    const began = performance.now();
    function step(now) {
      const fraction = Math.min(1, Math.max(0, (now - began) / motion.layout.duration));
      viewport.scrollTop = start + (top - start) * (1 - (1 - fraction) ** 3);
      if (fraction < 1) frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
  }
  function resume() {
    clearTimeout(timer);
    timer = undefined;
    container.classList.remove('is-browsing');
    follow(true);
  }
  function browse(event) {
    if (
      event.type === 'keydown' &&
      !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)
    )
      return;
    if (event.ctrlKey || viewport.scrollHeight <= viewport.clientHeight) return;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    container.classList.add('is-browsing');
    timer = setTimeout(resume, 3000);
  }
  for (const type of ['wheel', 'touchmove', 'keydown'])
    viewport.addEventListener(type, browse, { passive: true });
  function position(seconds, isPlaying) {
    const started = isPlaying && !playing;
    if (playing !== isPlaying) container.classList.toggle('is-playing', isPlaying);
    playing = isPlaying;
    sample = seconds * speech.sampleRate;
    if (!rows.length) return;
    const row = rows.findLast((item) => item.start <= sample) ?? rows[0];
    if (focus !== row) {
      const smooth = !!focus;
      focus?.node.classList.remove('is-focus');
      focus = row;
      row.node.classList.add('is-focus');
      voice.dataset.voice = row.line.voice ?? 'mix';
      voice.textContent = speaker(row.line);
      follow(smooth);
    }
    if (started && timer) resume();
    const active = row.words.find(({ word }) => sample >= word.startSample && sample < word.endSample);
    if (current !== active) {
      current?.node.classList.remove('is-current');
      current = active;
      current?.node.classList.add('is-current');
    }
  }

  function layout() {
    const width = viewport.clientWidth;
    if (!width) return;
    viewport.replaceChildren(...words.map((item) => item.node));
    const widths = new Map(words.map(({ node }) => [node, node.getBoundingClientRect().width]));
    const gap = parseFloat(getComputedStyle(viewport).columnGap);
    rows = [];
    for (const lineWords of lines) {
      let row,
        used = 0;
      for (const item of lineWords) {
        const size = widths.get(item.node);
        if (!row || used + gap + size > width - 2) {
          const node = document.createElement('div');
          node.className = 'studio-speech-line';
          node.dataset.voice = item.line.voice ?? 'mix';
          row = {
            node,
            line: item.line,
            start: row ? item.word.startSample : item.line.startSample,
            words: [],
          };
          rows.push(row);
          used = 0;
        }
        used += (used ? gap : 0) + size;
        row.words.push(item);
        row.node.append(item.node);
      }
    }
    viewport.replaceChildren(...rows.map((row) => row.node));
    focus = null;
    position(sample / speech.sampleRate, playing);
  }
  const observer = new ResizeObserver(layout);
  observer.observe(viewport);
  return {
    position,
    dispose() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const type of ['wheel', 'touchmove', 'keydown']) viewport.removeEventListener(type, browse);
    },
  };
}
