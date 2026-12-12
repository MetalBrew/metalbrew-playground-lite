import { msg } from '../language.js';
import { playbackControls, playbackTime, updatePlaybackButton } from '../playback-controls.js';
import { createSampler } from '../trajectory.js';
import { escape, pageHeading } from '../studio/panels.js';

const sampleInterval = 1 / 30;
const frameLimit = 5401;
const demoRoot = `${import.meta.env.BASE_URL}scenes/D02_roboapi/recordings/`;
const label = msg.replay.title;

export const roboRunStatus = { success: msg.replay.complete, stopped: msg.replay.stopped, interrupted: msg.replay.interrupted, error: msg.replay.failed, limit: msg.replay.limit };

export function createRoboRecording() {
  const frames = [], calls = [];
  let interval = sampleInterval;
  return { frames, calls,
    capture(frame, at, force = false) {
      const last = frames.at(-1), t = last ? at / 1000 : 0;
      if (!frame.qpos || last && (t <= last.t || !force && t - last.t < interval - .001)) return;
      if (frames.length >= frameLimit) {
        frames.splice(0, frames.length, ...frames.filter((_, i) => i % 2 === 0));
        interval *= 2;
      }
      frames.push({ t, poses: frame.poses.slice(), qpos: frame.qpos.slice(), skins: frame.skins.map((skin) => skin.slice()) });
    },
  };
}

export async function loadRoboDemo(demo, signal) {
  const response = await fetch(`${demoRoot}${demo.file}`, { signal });
  if (!response.ok) throw new Error(msg.replay.loadFailed);
  const decoded = response.headers.get('Content-Encoding')?.split(',').some((value) => value.trim() === 'gzip');
  const source = decoded ? response : new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
  return { ...demo, ...await source.json() };
}

function sampleAt(samples, time) {
  let low = 0, high = samples.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (samples[middle].at <= time) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export function createRoboReplay(page, { onBack, canvas, render, poseCount, jointCount }) {
  let active;
  function open(record) {
    const { frames, calls, duration } = record;
    if (!frames.length || frames[0].poses.length !== poseCount || frames[0].qpos.length !== jointCount) throw new Error(msg.replay.missing);
    const sampler = createSampler(record);
    active?.dispose();
    const original = record.english && record.original !== record.english ? `<small>${escape(record.original)}</small>` : '';
    const seconds = Math.max(.01, Math.ceil(duration) / 1000);
    page.innerHTML = pageHeading(msg.replay.replay, msg.roboapi.back) + `<div class="studio-body robo-execution-body">
      <div class="robo-camera-frame robo-replay-frame"><span class="robo-camera-indicator" aria-hidden="true">${msg.roboapi.captured}</span></div>
      <section class="robo-execution-card robo-replay-card"><div class="robo-command"><p${record.english ? ' lang="en"' : ''}>${escape(record.english || record.text)}</p>${original}</div>
      ${playbackControls(seconds, label, { playing: true })}<div class="robo-replay-calls"><span>${msg.replay.calls} <b>0</b>${msg.replay.callsSuffix(calls.length)}</span><span data-call-state></span></div></section></div>`;
    page.querySelector('[data-studio="back"]').addEventListener('click', onBack);
    const camera = page.querySelector('.robo-camera-frame');
    camera.prepend(canvas);
    const toggle = page.querySelector('.demo-toggle'), seek = page.querySelector('.demo-seek'), clock = page.querySelector('.demo-time');
    const step = page.querySelector('.robo-replay-calls b'), state = page.querySelector('[data-call-state]');
    let playing = false, time = 0, started = 0, request, lastCamera = -Infinity;
    function paint(forceCamera = false) {
      const now = performance.now(), updateCamera = forceCamera || now - lastCamera >= 1000 / 15;
      render(sampler.sample(time / 1000), updateCamera);
      if (updateCamera) lastCamera = now;
      const index = sampleAt(calls, time), pending = index >= 0 && calls[index].end > time;
      camera.classList.toggle('is-capturing', pending);
      if (step.textContent !== String(index + 1)) step.textContent = index + 1;
      const phase = time >= duration ? msg.replay.finished : pending ? msg.replay.inference : index < 0 ? msg.replay.waiting : calls[index].actions ? msg.replay.received : msg.replay.noAction;
      if (state.textContent !== phase) state.textContent = phase;
      seek.value = time >= duration ? seconds : time / 1000; clock.textContent = playbackTime(time / 1000);
      updatePlaybackButton(toggle, label, playing, time >= duration);
    }
    function tick(now) {
      if (!playing) return;
      time = Math.min(duration, now - started);
      if (time < duration) request = requestAnimationFrame(tick);
      else playing = false;
      paint(!playing);
    }
    function pause() { playing = false; cancelAnimationFrame(request); paint(true); }
    function play() {
      if (time >= duration) time = 0;
      playing = true; started = performance.now() - time; request = requestAnimationFrame(tick); paint(true);
    }
    toggle.onclick = () => { if (playing) pause(); else play(); };
    seek.oninput = () => { time = Math.min(duration, Math.round(1000 * Number(seek.value))); pause(); };
    active = { pause, dispose() { cancelAnimationFrame(request); } };
    play();
  }
  return { open, pause() { active?.pause(); }, close() { active?.dispose(); active = null; page.replaceChildren(); } };
}
