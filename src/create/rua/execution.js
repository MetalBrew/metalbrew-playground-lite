import FileText from '@icon-park/svg/es/icons/FileText';
import Robot from '@icon-park/svg/es/icons/Robot';
import Move from '@icon-park/svg/es/icons/Move';
import Rotation from '@icon-park/svg/es/icons/Rotation';
import Tips from '@icon-park/svg/es/icons/Tips';
import PauseOne from '@icon-park/svg/es/icons/PauseOne';
import Help from '@icon-park/svg/es/icons/Help';
import Info from '@icon-park/svg/es/icons/Info';
import Hourglass from '@icon-park/svg/es/icons/Hourglass';
import Time from '@icon-park/svg/es/icons/Time';
import HandUp from '@icon-park/svg/es/icons/HandUp';
import Target from '@icon-park/svg/es/icons/Target';
import Scan from '@icon-park/svg/es/icons/Scan';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Message from '@icon-park/svg/es/icons/Message';
import Camera from '@icon-park/svg/es/icons/Camera';
import Video from '@icon-park/svg/es/icons/Video';
import Right from '@icon-park/svg/es/icons/Right';
import Check from '@icon-park/svg/es/icons/CheckOne';
import Caution from '@icon-park/svg/es/icons/Caution';
import List from '@icon-park/svg/es/icons/List';
import Picture from '@icon-park/svg/es/icons/Picture';
import { locale, msg } from '../../locales/index.js';
import { button, element } from '../../ui/controls.js';
import { cameraSide } from '../../workspace/cameras.js';
import { isRecording } from './recording.js';
import { lensName } from '../../ui/camera-info.js';
import { glyph } from '../../ui/lite-icons.js';
import {
  edgeViewport,
  horizontalList,
  observeScrollEdges,
  smoothWheel,
  updateKeyedList,
} from '../../ui/list.js';
import { motion } from '../../ui/lite-motion.js';
import { playbackTime } from '../../ui/playback-controls.js';
import { renderFrame } from '../../notebook/image-preview.js';
import { runtime } from '../host.js';
import { teams } from '../storage.js';
import { activityFlow, countMotion, describeAction } from './activity.js';
import { syncPreviews } from './capability-panel.js';
import { teamMessage } from './team-panel.js';
import { textEdges } from './edge-blur.js';
import './execution.css';

const stateIcons = {
  thinking: Tips,
  executing: Terminal,
  waiting: Hourglass,
  completed: Check,
  stopped: PauseOne,
  blocked: Help,
  ended: Info,
  execution: List,
  interrupted: Caution,
};

const activityIcons = {
  message: Message,
  robot: Robot,
  camera: Camera,
  video: Video,
  picture: Picture,
  target: Target,
  scan: Scan,
  read: FileText,
  move: Move,
  rotation: Rotation,
  hand: HandUp,
  time: Time,
};

function scrollArea(parent, name, label) {
  parent.insertAdjacentHTML(
    'beforeend',
    edgeViewport('edge-composite rua-scroll ' + name, '<div><div></div></div>'),
  );
  const list = parent.lastChild.firstChild;
  const content = list.firstChild;
  list.setAttribute('aria-label', label);
  list.role = 'region';
  observeScrollEdges(list);
  if (name !== 'rua-mosaic') textEdges(list);
  const move = smoothWheel(list, 'y', '.studio-messages');
  let follow = true,
    initial = true,
    lastTop = 0;
  list.onscroll = () => {
    if (list.scrollTop < lastTop - 1) follow = false;
    if (list.scrollHeight - list.scrollTop - list.clientHeight <= 1) follow = true;
    lastTop = list.scrollTop;
  };
  const resize = new ResizeObserver(() => {
    if (!follow || !list.clientHeight || content.querySelector('details[open]')) return;
    move(list.scrollHeight, initial);
    initial = false;
    lastTop = list.scrollTop;
  });
  resize.observe(list);
  resize.observe(content);
  return content;
}

function actionDetails(entries) {
  const lines = [];
  for (const { step } of entries) {
    if (!step.method || step.method === 'python') continue;
    const time = step.start == null ? '' : 't=' + step.start + (step.end == null ? '' : '–' + step.end) + ' ';
    lines.push(
      [step.action, step.event, time + step.method, JSON.stringify(step.args ?? {})]
        .filter(Boolean)
        .join(' '),
    );
    const result = step.outcome ?? step.result;
    if (result != null) lines.push('→ ' + JSON.stringify(result));
    if (step.failed) lines.push('⚠ ' + (step.error || msg.createMode.actionFailed));
    else if (step.motion) lines.push(step.motion);
    else if (step.done && (entries.length > 1 || result == null)) lines.push(msg.createMode.actionSucceeded);
  }
  for (const call of new Set(entries.map((entry) => entry.call))) {
    lines.push(call.code);
    if (call.result !== 'OK') lines.push(call.result);
  }
  return lines.filter(Boolean).join('\n');
}

let sequence = 0;

function actionRow(list, group) {
  const t = msg.createMode;
  const row = element('details', 'agent-action disclosure');
  row.name = group.name;
  const title = element('summary', '');
  const marker = element('i', 'rua-marker');
  const name = element('span', 'rua-action-name');
  const hint = element('small', '');
  const count = element('b', '');
  const status = element('span', 'rua-result');
  const code = element('pre', '');
  title.append(marker, name, count, hint, status);
  title.insertAdjacentHTML('beforeend', glyph(Right, 13));
  row.append(title, code);
  let draft, asyncTag;
  function details() {
    const text = draft?.code ?? actionDetails(view.entries);
    if (code.textContent !== text) code.textContent = text;
  }
  row.ontoggle = () => {
    if (row.open) {
      group.refresh = details;
      details();
    } else if (group.refresh === details) group.refresh = undefined;
  };

  let block = list.lastElementChild;
  if (!block || block.childElementCount === 16) {
    block = element('div', 'rua-action-block');
    list.append(block);
  }
  block.append(row);
  const view = {
    entries: [],
    count: 0,
    failed: 0,
    remove() {
      if (group.refresh === details) group.refresh = undefined;
      row.remove();
      if (!block.childElementCount) block.remove();
    },
    paint(source, call) {
      draft = call;
      const { entries, failed, count: completed } = view;
      const pending = !!source || completed < entries.length;
      const first = entries[0]?.step;
      const previews = entries.length > 1 && first.args?.dry_run;
      const [label, icon = 'terminal', hintText] = source
        ? [source.slice(source.lastIndexOf('\n') + 1)]
        : previews
          ? [t.motionPreviews, 'move']
          : (describeAction(first, locale) ?? [
              first.method === 'python' ? t.runPython : first.method || t.runPython,
            ]);
      const launched = first?.method === 'launch';
      const interrupted = first?.motion === 'interrupted';
      const extra = launched || entries.length === 1 ? hintText : failed ? t.failedActions(failed) : '';
      if (marker.dataset.icon !== icon) {
        marker.dataset.icon = icon;
        marker.innerHTML = glyph(activityIcons[icon] ?? Terminal, 15);
      }
      if (name.textContent !== label) name.textContent = label;
      if (launched && !asyncTag) {
        asyncTag = element('b', 'rua-async', 'asyn');
        asyncTag.title = t.asyncMotion;
        asyncTag.setAttribute('aria-label', t.asyncMotion);
        name.after(asyncTag);
      }
      const amount = !launched && entries.length > 1 ? '×' + entries.length : '';
      if (count.textContent !== amount) count.textContent = amount;
      const detail = previews
        ? t.previewResults(completed - failed, failed)
        : [first?.action, extra].filter(Boolean).join(' ');
      if (hint.textContent !== detail) hint.textContent = detail;
      row.classList.toggle('robot-motion', !!view.robot);
      row.classList.toggle('source', !!source);
      row.classList.toggle('pending', pending);
      row.classList.toggle('failed', !!failed);
      const progress = view.waiting ? t.waiting : t.executing;
      const state = pending ? progress : interrupted ? t.interrupted : failed ? t.actionFailed : t.actionSucceeded;
      if (status.title !== state) {
        status.title = state;
        status.setAttribute('aria-label', state);
        if (pending) status.textContent = state;
        else {
          status.innerHTML = glyph(interrupted ? PauseOne : failed ? Caution : Check, 15);
          if (interrupted) status.append(element('span', 'rua-interrupted', state));
        }
      }
      const tooltip = [label, detail, state].filter(Boolean).join('\n');
      if (title.title !== tooltip) title.title = tooltip;
    },
  };
  return view;
}

function available(binding, item) {
  const live = runtime();
  const state = live?.status();
  if (
    !live?.cameraNodes ||
    live.project.id !== item.scene ||
    state.switching ||
    state.backend !== binding.backend ||
    !state.robots.some((r) => r.id === binding.id && r.identity === binding.identity)
  )
    return [];
  const nodes = live.cameraNodes;
  return [
    ...nodes.onboard(binding.id, item.capabilities).map((key) => ({ id: binding.id + '/' + key, key })),
    ...nodes.visible(binding.id, item.capabilities),
  ];
}

function frameStream(mosaic, signal) {
  const waiting = [];
  const fades = new WeakMap();

  const deferred = new WeakMap();
  const preload = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) if (isIntersecting) load(target);
    },
    { root: mosaic.parentElement, rootMargin: '320px 0px' },
  );
  function load(tile) {
    const frame = deferred.get(tile);
    if (!frame) return;
    preload.unobserve(tile);
    deferred.delete(tile);
    renderFrame(frame, tile);
  }
  function reveal(tile) {
    load(tile);
    const fade = fades.get(tile);
    if (!fade || tile.inert) return;
    fades.delete(tile);
    const image = tile.querySelector('img');
    if (!image) {
      fade.cancel();
      tile.classList.remove('developing');
      return;
    }
    Promise.allSettled([fade.finished, image.decode()]).then(() => {
      fade.cancel();
      if (!signal.aborted && !motion.reduced() && tile.contains(image))
        image.animate({ opacity: [0, 1] }, { duration: 340, easing: 'ease-in-out' });
      tile.classList.remove('developing');
    });
  }
  const observer =
    signal &&
    new IntersectionObserver(
      (entries) => {
        for (const { target: tile, intersectionRatio } of entries) {
          if (intersectionRatio < 0.25 || !mosaic.contains(tile)) continue;
          observer.unobserve(tile);
          if (motion.reduced() || signal.aborted) {
            tile.classList.remove('developing');
            continue;
          }
          const fade = tile.animate(
            { opacity: [0, 1] },
            { duration: 110, easing: 'ease-out', fill: 'forwards' },
          );
          fades.set(tile, fade);
          reveal(tile);
        }
      },
      { threshold: 0.25 },
    );
  if (observer)
    signal.addEventListener('abort', () => {
      observer.disconnect();
      reserve([]);
      for (const tile of mosaic.querySelectorAll('.developing')) tile.classList.remove('developing');
    });
  function add(frame, slot) {
    const tile = slot ?? renderFrame({ width: frame.width, height: frame.height });
    if (frame.data) {
      deferred.set(tile, frame);
      if (fades.has(tile)) reveal(tile);
      else preload.observe(tile);
    }
    tile.style.setProperty('--ratio', frame.width / frame.height);
    if (!slot) {
      mosaic.append(tile);
      if (observer && !signal.aborted && !motion.reduced()) {
        tile.classList.add('developing');
        observer.observe(tile);
      }
    }
    return tile;
  }
  function reserve(sizes) {
    while (waiting.length > sizes.length) {
      const tile = waiting.pop();
      observer.unobserve(tile);
      tile.remove();
    }
    sizes.forEach(([width, height], i) => {
      const tile = waiting[i];
      if (!tile) waiting.push(add({ width, height }));
      else tile.style.setProperty('--ratio', width / height);
    });
  }
  return {
    append: (frame) => add(frame, waiting.shift()),
    reserve,
    get count() {
      return mosaic.childElementCount - waiting.length;
    },
  };
}

function executionBody(panel, phase, binding, item, signal) {
  const t = msg.createMode;
  const body = element('div', 'rua-run-body');
  const { track } = horizontalList(body, 'rua-lenses', { fade: 18 });
  const buttons = new Map();
  function recording() {
    for (const { id, key } of phase.cameras) {
      const chip = buttons.get(id);
      if (!chip) continue;
      const camera = key ? cameraSide(key) : 'external/' + id;
      const active = signal && !signal.aborted && isRecording(item.capabilities, camera);
      const badge = chip.querySelector('.rua-rec');
      if (!!badge === !!active) continue;
      if (active) chip.append(element('small', 'rua-rec', 'REC'));
      else badge.remove();
      chip.setAttribute('aria-label', active ? chip.title + ' REC' : chip.title);
    }
  }
  function cameras() {
    updateKeyedList(
      track,
      buttons,
      phase.cameras,
      (c) => c.id,
      ({ id, key, note }, previous) => {
        const label = key ? lensName(key) : note || id;
        if (previous?.title === label) return previous;
        const chip = button(
          label,
          Camera,
          () => {
            const live = runtime();
            if (!available(binding, item).some((c) => c.id === id))
              return live?.ui.toast(t.previewUnavailable);
            try {
              live.cameraPreviews.toggle(id);
            } catch (error) {
              live.ui.toast(error.message);
            }
          },
          element('span', '', label),
        );
        chip.dataset.camera = id;
        return chip;
      },
      'x',
    );
    syncPreviews(body);
    if (item.capabilities?.recording) recording();
  }
  cameras();
  if (item.capabilities?.recording) signal?.addEventListener('abort', recording, { once: true });
  panel.ontoggle = () => {
    if (panel.open) syncPreviews(body);
  };

  const mosaic = scrollArea(body, 'rua-mosaic', t.observations);
  const stream = frameStream(mosaic, signal);
  const list = scrollArea(body, 'rua-log', t.execution);
  list.className = 'agent-steps';

  list.onclick = (event) => {
    if (!event.target.closest('summary') || list.querySelector('[open]')) return;
    const height = mosaic.parentElement.getBoundingClientRect().height;
    body.style.setProperty('--mosaic-height', height ? height + 'px' : 'auto');
  };
  const group = { name: 'rua-action-' + ++sequence };
  const actions = activityFlow(() => actionRow(list, group));
  let posts;
  function post(message) {
    posts ??= scrollArea(body, 'rua-posts', t.teamChat);
    posts.append(teamMessage(message, binding.backend, true));
  }
  let current;
  function append(call) {
    current = call;
    let shown = 0,
      planned;
    const update = actions(call);
    return () => {
      const totals = update();
      group.refresh?.();
      while (shown < call.frames?.length) stream.append(call.frames[shown++]);
      if (current === call && planned !== call.planned && signal && !signal.aborted) {
        planned = call.planned;
        stream.reserve(planned ?? []);
      }
      return { ...totals, frames: stream.count };
    };
  }
  panel.append(body);
  return { cameras, append, post, recording };
}

export function executionPanel() {
  const t = msg.createMode;
  const panel = element('details', 'rua-execution disclosure');
  panel.setAttribute('aria-label', t.execution);
  const header = element('summary', '');
  const title = element('strong', '');
  function showState(state) {
    if (title.dataset.state === state) return;
    title.dataset.state = state;
    title.innerHTML = glyph(stateIcons[state], 18, { strokeWidth: 3.2 });
    title.append(element('span', '', t[state]));
    if (title.isConnected && !motion.reduced()) {
      title.getAnimations().forEach((a) => a.cancel());
      title.animate(
        [
          { opacity: 0, translate: '0 4px' },
          { opacity: 1, translate: '0 0' },
        ],
        motion.panel,
      );
    }
  }
  return { panel, header, title, showState };
}

export function execution(box, item, binding, index, follow) {
  const t = msg.createMode;
  const live = item.elapsed == null;
  const phase = (item.executions[index] ??= {
    start: index ? Date.now() : item.sent,
    messages: [],
    cameras: [],
    count: 0,
    failed: 0,
    frames: 0,
  });
  const { panel, header, title, showState } = executionPanel();
  if (live) showState('thinking');
  const primary = element('span', 'rua-primary');
  header.append(title, primary);
  function metric(icon, cls = '', label) {
    const metric = element('span', 'rua-metric ' + cls);
    const value = element('span', 'rua-value');
    metric.innerHTML = glyph(icon, 15);
    if (label) metric.append(element('small', '', label));
    metric.append(value);
    (label ? primary : header).append(metric);
    return (text, tooltip) => {
      if (value.textContent === String(text) && metric.title === tooltip) return;
      metric.hidden = text === 0;
      value.textContent = text;
      metric.title = tooltip;
      metric.setAttribute('aria-label', tooltip);
    };
  }
  const clock = metric(Time, '', t.elapsed);
  const actions = metric(List, '', t.actionCount);
  const errors = metric(Caution, 'rua-errors');
  const images = metric(Picture, 'rua-extra');
  const chat = metric(Message, 'rua-extra');
  function stats() {
    actions(String(phase.count), t.actionCount + ' · ' + phase.count);
    errors(phase.failed, t.failedActions(phase.failed));
    images(phase.frames, t.observations + ' ' + phase.frames);
    chat(phase.messages.length, t.teamChat + ' ' + phase.messages.length);
  }
  function tick() {
    if (item.capabilities?.recording) body?.recording();
    const seconds = phase.elapsed ?? Math.max(0, Math.floor((Date.now() - phase.start) / 1000));
    clock(
      playbackTime(seconds),
      t.workedFor(Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60),
    );
  }
  panel.append(header);
  box.append(panel);
  let body;
  stats();
  tick();
  const calls = [];
  function populate() {
    body = executionBody(panel, phase, binding, item, lifetime?.signal);
    for (const call of calls) body.append(call)();
    for (const message of phase.messages) body.post(message);
  }
  const lifetime = live ? new AbortController() : null;
  if (live) {
    const { signal } = lifetime;
    panel.open = true;
    header.ariaDisabled = 'true';
    header.tabIndex = -1;
    header.addEventListener('click', (event) => event.preventDefault(), { signal });
    phase.cameras = available(binding, item);
    populate();
    const timer = setInterval(tick, 1000);
    signal.onabort = () => clearInterval(timer);
    runtime()?.cameraNodes?.events.addEventListener(
      'change',
      () => {
        phase.cameras = available(binding, item);
        body.cameras();
        follow();
      },
      { signal },
    );
    teams[binding.backend].subscribe(binding, signal, (message) => {
      phase.messages.push(message);
      body.post(message);
      stats();
      follow();
    });
  } else {
    header.addEventListener('click', populate, { once: true });
  }
  function append(call) {
    if (!live) {
      calls.push(call);
      return;
    }
    const paint = body.append(call);
    function update() {
      const { state, ...totals } = paint();
      Object.assign(phase, totals);
      if (!lifetime.signal.aborted) showState(state);
      stats();
    }
    update();
    return update;
  }
  append.finish = (outcome = 'execution') => {
    if (live) {
      lifetime.abort();
      header.removeAttribute('aria-disabled');
      header.removeAttribute('tabindex');
      phase.elapsed = Math.round((Date.now() - phase.start) / 1000);
      tick();
    } else {
      phase.count = phase.failed = 0;
      for (const call of calls) {
        for (const step of call.steps ?? []) countMotion(phase, step);
      }
      stats();
    }
    panel.open = false;
    header.classList.add('rua-summary');
    panel.classList.toggle('interrupted', outcome === 'interrupted');
    showState(outcome);
    header.insertAdjacentHTML('beforeend', glyph(Right, 18));
  };
  return append;
}
