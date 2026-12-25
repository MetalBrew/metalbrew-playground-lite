import { escape } from '../../../ui/escape.js';
import Down from '@icon-park/svg/es/icons/Down';
import Motion from '@icon-park/svg/es/icons/AssemblyLine';
import { glyph } from '../../../ui/lite-icons.js';
import Repair from '@icon-park/svg/es/icons/Repair';
import Share from '@icon-park/svg/es/icons/Share';
import Close from '@icon-park/svg/es/icons/Close';
import Cycle from '@icon-park/svg/es/icons/PlayCycle';
import Next from '@icon-park/svg/es/icons/Next';
import Volume from '@icon-park/svg/es/icons/VolumeNotice';
import VolumeMute from '@icon-park/svg/es/icons/VolumeMute';
import { button } from '../../../authoring/panels.js';
import { msg } from '../../../locales/index.js';
import { motion } from '../../../ui/lite-motion.js';
import { bindPlaybackControls, playbackControls } from '../../../ui/playback-controls.js';
import { minimaxModel } from './minimax-spec.js';
import { bindCaptions } from './captions.js';
import { scoreView } from './music.js';

export const trackFor = (action) =>
  `${action.id}:${action.metadata.version}:${action.metadata.updatedAt ?? ''}`;
export function motionBadges(action, version = action.metadata.version, full = false) {
  const example = action.readonly
    ? `<span class="studio-badge studio-example">${msg.studio.example}</span>`
    : '';
  const advanced = (action.metadata.speech?.model ?? action.example?.speechModel) === minimaxModel;
  const speech = advanced
    ? `<span class="studio-badge studio-advanced-speech-badge">${msg.studio.advancedDialogue}</span>`
    : action.metadata.speech || action.example?.speech
      ? `<span class="studio-badge studio-speech-badge">${msg.studio.dialogue}</span>`
      : '';
  const music =
    action.music || action.example?.music ? '<span class="studio-badge studio-music-badge">BGM</span>' : '';
  const revision = full || !example ? `<span class="studio-badge studio-version">V${version}</span>` : '';
  return `<span class="studio-badges">${revision}${example}${music}${speech}</span>`;
}
export function soundButton(muted) {
  return button(
    'mute',
    muted ? msg.video.unmute : msg.video.mute,
    muted ? VolumeMute : Volume,
    'studio-icon',
  );
}

export function createMotionPlayer(sidebar) {
  const root = sidebar.parentElement,
    left = root.querySelector('.left-panels');
  const panel = document.createElement('section');
  panel.className = 'studio-player glass';
  panel.hidden = true;
  panel.setAttribute('aria-label', msg.studio.motion);
  root.append(panel);
  const layout = new ResizeObserver(() => {
    const height = panel.offsetHeight;
    if (height) root.style.setProperty('--studio-playback-height', height + 'px');
    root.dispatchEvent(new Event('playbackresize'));
    const start = left.offsetLeft + left.offsetWidth;
    const end = sidebar.offsetLeft;
    root.style.setProperty('--studio-player-center', (start + end) / 2 + 'px');
    root.style.setProperty('--studio-player-space', Math.max(0, end - start) + 'px');
  });
  for (const node of [sidebar, left, root, panel]) layout.observe(node);
  let key, controls, transition, captions, beat, loopTime, clipLoops;
  function render(clip, playlist, muted, busy) {
    const next = clip && trackFor(clip) + ':' + playlist + ':' + clip.metadata.name;
    if (key === next) {
      const save = panel.querySelector('[data-studio="export"]');
      if (save) save.disabled = busy;
      return;
    }
    key = next;
    captions?.dispose();
    captions = beat = null;
    const hidden = panel.hidden;
    const before = panel.getBoundingClientRect().height;
    transition?.cancel();
    panel.inert = !clip;
    const enter = { opacity: 0, transform: 'translateY(18px) scale(.97)' };
    const rest = { opacity: 1, transform: 'translateY(0) scale(1)' };
    if (!clip) {
      controls = null;
      if (root.dataset.sheet === 'collapsed')
        root.dispatchEvent(new CustomEvent('sheetrequest', { detail: 'half' }));
      const clear = () => {
        panel.hidden = true;
        panel.replaceChildren();
      };
      if (hidden || motion.reduced()) clear();
      else {
        transition = panel.animate([rest, enter], motion.loadingExit);
        transition.onfinish = clear;
      }
      return;
    }
    const title = escape(clip.metadata.name);
    const tools = playlist
      ? button('next', msg.studio.nextMotion, Next, 'studio-icon')
      : button('source', msg.studio.jointData, Repair, 'studio-icon') +
        button('export', msg.studio.export, Share, 'studio-export', busy);
    const media =
      clip.music || clip.metadata.speech
        ? button(
            'media',
            [clip.music && 'BGM', clip.metadata.speech && msg.studio.dialogue].filter(Boolean).join(' · '),
            Down,
            'studio-icon studio-media-toggle',
          )
        : '';
    panel.hidden = false;
    if (hidden && sidebar.querySelector('.studio-library:not([hidden])'))
      root.dispatchEvent(new CustomEvent('sheetrequest', { detail: 'collapsed' }));
    panel.innerHTML = `<header class="studio-player-title"><span class="studio-motion-label" title="${msg.studio.motion}">${glyph(Motion, 16)}</span><h2 title="${title}" translate="${clip.readonly ? 'yes' : 'no'}">${title}</h2>${motionBadges(clip, undefined, true)}${media}${button('close-player', msg.studio.closePlayer, Close, 'studio-icon')}</header>
      ${playbackControls(clip.report.metrics.duration, playlist ? msg.studio.playlist : msg.studio.motion, { step: 0.01 })}
      <div class="studio-player-media">${clip.music ? '<section class="studio-score" role="img"></section>' : ''}${clip.metadata.speech ? `<section class="studio-captions"><div class="studio-speech-voice"></div><div class="studio-speech-lines" tabindex="0" dir="auto" translate="no" role="region" aria-label="${msg.studio.dialogue}"></div></section>` : ''}</div>`;
    if (media) {
      const toggle = panel.querySelector('.studio-media-toggle');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.onclick = () =>
        toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
    }
    if (clip.metadata.speech)
      captions = bindCaptions(panel.querySelector('.studio-captions'), clip.metadata.speech);
    if (clip.music) {
      scoreView(panel.querySelector('.studio-score'), clip.music.timeline);
      beat = panel.querySelector('.studio-beat');
      loopTime = clip.music.timeline.seconds;
      clipLoops = clip.music.timeline.loop;
    }
    const bar = panel.querySelector('.demo-controls');
    bar.insertAdjacentHTML('afterbegin', tools);
    if (!playlist)
      bar.insertAdjacentHTML('beforeend', button('loop', msg.studio.loop, Cycle, 'studio-icon studio-loop'));
    if (playlist || clip.music || clip.audio || clip.metadata.effects)
      bar.insertAdjacentHTML('beforeend', soundButton(muted));
    controls = bindPlaybackControls(bar);
    controls.loop = bar.querySelector('[data-studio="loop"]');
    if (motion.reduced()) return;
    if (hidden) transition = panel.animate([enter, rest], motion.layout);
    else {
      const after = panel.getBoundingClientRect().height;
      transition = panel.animate([{ height: before + 'px' }, { height: after + 'px' }], motion.layout);
      for (const child of panel.children)
        child.animate(
          [
            { opacity: 0, translate: '0 7px' },
            { opacity: 1, translate: '0' },
          ],
          motion.panel,
        );
    }
  }
  return {
    panel,
    render,
    get controls() {
      return controls;
    },
    position(time, playing, audioTime) {
      controls.position(time, { whileSeeking: false });
      captions?.position(audioTime, playing);
      if (beat)
        beat.style.transform =
          'translateX(' +
          ((clipLoops ? audioTime % loopTime : Math.min(audioTime, loopTime)) / loopTime) * 100 +
          '%)';
    },
    dispose() {
      captions?.dispose();
      transition?.cancel();
      layout.disconnect();
      for (const property of ['--studio-playback-height', '--studio-player-center', '--studio-player-space'])
        root.style.removeProperty(property);
      panel.remove();
    },
  };
}
