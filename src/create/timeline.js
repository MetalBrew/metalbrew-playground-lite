import Message from '@icon-park/svg/es/icons/Message';
import Motion from '@icon-park/svg/es/icons/AssemblyLine';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Camera from '@icon-park/svg/es/icons/Camera';
import Cube from '@icon-park/svg/es/icons/Cube';
import FileText from '@icon-park/svg/es/icons/FileText';
import Edit from '@icon-park/svg/es/icons/FileEditing';
import Search from '@icon-park/svg/es/icons/Search';
import Magic from '@icon-park/svg/es/icons/Magic';
import Experiment from '@icon-park/svg/es/icons/Experiment';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Setting from '@icon-park/svg/es/icons/SettingTwo';
import Right from '@icon-park/svg/es/icons/Right';
import { glyph, renderGlyph } from '../ui/lite-icons.js';
import { renderFrame, renderOutputImage } from '../notebook/image-preview.js';
import { renderAgentMarkdown } from '../notebook/output.js';
import { locale, msg } from '../locales/index.js';
import { sceneEntry } from '../scenes/index.js';
import { runtime, openScene } from './host.js';
import { horizontalList } from '../ui/list.js';
import { motion } from '../ui/lite-motion.js';
import { execution } from './rua/execution.js';
import { button, element } from '../ui/controls.js';

const operations = {
  rua_session: ['rua_session', Message],
  list_motions: ['motions', Motion],
  show_motion: ['motion', Motion],
  deliver_motion: ['regenerate', Motion],
  measure_pose: ['measure', Experiment],
  compose_music: ['music', Magic],
  synthesize_speech: ['speech', Magic],
  inspect_video: ['frames', Camera],
  analyze_video: ['analyze', Camera],
  read_file: ['readFile', FileText],
  write_file: ['writeFile', Edit],
  move_file: ['moveOrDeleteFile', Edit],
  show_run_card: ['showRunCard', Play],
  python: ['runPython', Terminal],
  camera_node: ['cameraNode', Camera],
  run: ['runPython', Terminal],
  job: ['job', Terminal],
  inspect_environment: ['inspectEnvironment', Search],
  workshop: ['workshop', Magic],
  open_scene: ['openScene', Setting],
  playground: ['adjustPlayground', Setting],
  shell: ['runShell', Terminal],
  patch_file: ['patchFile', Edit],
  ask_user: ['askUser', Edit],
  archive: ['archiveProject', FileText],
  web_fetch: ['webFetch', FileText],
  web_search: ['webSearch', Search],
  observe: ['observe', Camera],
  scene: ['customScene', Experiment],
  scene_command: ['sceneCommand', Experiment],
  simulation: ['simulation', Experiment],
  replay: ['replay', Experiment],
};

export function entryCard({ name: tool, card }) {
  const motion = tool !== 'show_run_card';
  const { scene } = card;
  const local = runtime()?.project.id === scene;
  const t = msg.createMode;
  const row = element('div', 'agent-card');
  const title = motion ? t.openMotion : local ? t.openFile : t.openScene;
  const open = button(title + ' · ' + card.name, motion ? Motion : FileText, async () => {
    const { ui } = runtime();
    open.disabled = true;
    try {
      await openScene(scene, AbortSignal.timeout(90000));
      const ctx = runtime();
      if (ctx?.project.id !== scene) return;
      if (motion) await ctx.motion.select(card.id, card.version);
      else if (ctx.project.files.get(card.path) != null) ctx.editor.open(card.path);
      else ui.toast(t.entryMissing);
    } catch (error) {
      ui.toast(error.message);
    } finally {
      open.disabled = false;
    }
  });
  const subtitle = motion
    ? 'V' + card.version + ' · ' + msg.studio.duration(card.duration, card.frames)
    : card.path;
  const info = element('span', '');
  const detail = element('small', '', local ? subtitle : sceneEntry(scene).title + ' · ' + subtitle);
  detail.title = detail.textContent;
  info.append(element('strong', '', card.name), detail);
  open.append(info);
  row.append(open);
  if (motion || !local) {
    open.append(element('b', '', title));
    open.insertAdjacentHTML('beforeend', renderGlyph(Right, 15));
  } else {
    const run = button(
      t.runEntry + ' · ' + card.path,
      Play,
      () => {
        const ctx = runtime();
        if (ctx?.project.id !== scene) return;
        try {
          if (!ctx.editor.run(card.path)) ctx.ui.toast(t.noEntryCode);
        } catch (error) {
          ctx.ui.toast(error.message);
        }
      },
      t.runEntry,
    );
    run.classList.add('agent-run');
    row.append(run);
  }
  return row;
}

function actionRow(section, call) {
  const row = element('details', 'agent-action disclosure');
  const title = element('summary', '');
  const detail = element('pre', '');
  const [key, icon] =
    call.name === 'run' && call.language === 'javascript'
      ? ['runJavaScript', Terminal]
      : operations[call.name] || [call.name, Terminal];
  const fallback =
    call.name === 'rua_session'
      ? locale === 'zh'
        ? '管理 RUA 会话'
        : 'Manage RUA session'
      : (msg.createMode[key] ?? msg.studio[key] ?? call.name);
  const hint = call.path || call.hint || '';
  title.innerHTML = renderGlyph(icon, 16);
  title.append(element('span', '', fallback), element('small', '', hint));
  title.title = [fallback, hint].filter(Boolean).join(' · ');
  function details() {
    detail.textContent = [call.code, call.result || call.progress].filter(Boolean).join('\n\n');
  }
  title.onclick = details;
  row.append(title, detail);
  section.append(row);
  return () => {
    row.classList.toggle('failed', !!call.failed);
    if (row.open) details();
    return title.title;
  };
}

function frameStrip(box, animate = false) {
  return horizontalList(box, 'agent-frames', {
    blur: true,
    fade: 44,
    onAppend(list, first) {
      const before = list.scrollLeft;
      list.scrollLeft = list.scrollWidth;
      if (!animate || motion.reduced()) return;

      const shift = list.scrollLeft - before;
      if (shift > 0) {
        for (let image = first.previousElementSibling; image; image = image.previousElementSibling) {
          if (image.offsetLeft + image.offsetWidth <= before && !image.getAnimations().length) break;
          image.animate([{ transform: `translateX(${shift}px)` }, { transform: 'none' }], {
            ...motion.panel,
            composite: 'add',
          });
        }
      }
      let delay = shift > 0 ? 120 : 0;
      for (let image = first; image; image = image.nextElementSibling) {
        if (image.offsetLeft + image.offsetWidth <= list.scrollLeft) continue;
        image.animate(
          [
            { translate: '0 -100%', opacity: 0 },
            { translate: '0 0', opacity: 1 },
          ],
          { ...motion.layout, delay, fill: 'backwards' },
        );
        delay += 45;
      }
    },
  });
}

function group(box, animate) {
  const section = element('details', 'agent-steps disclosure');
  const heading = element('summary', '');
  const status = element('span', '');
  heading.innerHTML = glyph(Right, 14);
  heading.append(status);
  section.open = true;
  section.append(heading);
  box.append(section);
  let strip,
    pending = 0;
  function append(call) {
    pending++;
    let shown = false;
    const row = actionRow(section, call);
    function update() {
      const name = row();
      if (call.result && !shown) {
        shown = true;
        pending--;
        for (const frame of call.frames || []) {
          const image = renderFrame(frame);
          image.querySelector('img').alt = name;
          strip ??= frameStrip(box, animate);
          strip.append(image);
        }
        if (call.card) box.append(entryCard(call));
      }
      section.classList.toggle('running', pending > 0);
      if (!pending)
        status.textContent = msg.createMode.actions(
          section.childElementCount - 1,
          section.querySelectorAll('.failed').length,
        );
      else if (!call.result) status.textContent = [name, call.progress].filter(Boolean).join(' · ');
    }
    update();
    return update;
  }
  append.collapse = () => {
    section.open = false;
  };
  return append;
}

function thinkingIndicator() {
  const label = msg.createMode.thinking;
  const node = element('div', 'agent-thinking');
  node.setAttribute('role', 'status');
  node.setAttribute('aria-label', label);
  Array.from(label).forEach((letter, i) => {
    const span = element('span', '', letter);
    span.setAttribute('aria-hidden', 'true');
    span.style.setProperty('--phase', i * 105 - 1800 + 'ms');
    node.append(span);
  });
  return node;
}

export function timeline(turn, item, userMessage, binding, follow) {
  const thinking = binding ? null : thinkingIndicator();
  let phase = 0,
    offset = 0,
    append,
    body,
    box;
  function section() {
    box = element('article', 'studio-message assistant');
    turn.append(box);
  }
  function start() {
    append = binding ? execution(box, item, binding, phase++, follow) : group(box, item.elapsed == null);
  }
  function markdown(end = item.answer.length) {
    if (thinking) thinking.hidden = true;
    const text = item.answer.slice(offset, end);
    if (!text.trim()) {
      body?.remove();
      body = undefined;
      return;
    }
    if (!body) {
      append?.collapse?.();
      body = element('div', 'notebook-markdown');
      box.append(body);
    }
    const formatted = item.citations?.length
      ? text.replace(/\[image:([^\]]+)\]/g, (tag, label) => {
          const index = item.citations.findIndex(frame => frame.label === label);
          if (index < 0) return tag;
          return (locale === 'zh' ? '图 ' : 'Image ') + (index + 1) + ' (' + label + ')';
        })
      : text;
    body.innerHTML = renderAgentMarkdown(formatted);
  }
  function split(at) {
    markdown(at);
    append?.finish?.();
    offset = at;
    append = body = undefined;
  }
  function operation(call) {
    if (thinking) thinking.hidden = true;
    if (call.at > offset) split(call.at);
    if (!append) start();
    return append(call);
  }
  function note(entry) {
    append?.collapse?.();
    split(entry.at);
    turn.append(userMessage(entry));
    section();
    if (binding) start();
    else box.append(thinking);
  }
  function resume() {
    if (!thinking) return;
    box.append(thinking);
    thinking.hidden = false;
  }
  function finish() {
    thinking?.remove();
    if (binding) {
      append?.finish(item.outcome ?? (item.error ? 'interrupted' : 'ended'));
      markdown();
      if (item.error) return box;
      let strip;
      for (const call of item.calls) {
        for (const frame of call.frames || []) {
          if (!frame.shared || item.citations?.some(c => c.data === frame.data)) continue;
          strip ??= frameStrip(box);
          strip.append(renderFrame(frame));
        }
      }
      for (const [index, frame] of (item.citations ?? []).entries()) {
        strip ??= frameStrip(box);
        const image = renderFrame(frame);
        image.dataset.reference = index + 1;
        image.title = image.querySelector('img').alt = frame.label;
        strip.append(image);
      }
      return box;
    }
    if (item.error) {
      markdown();
      return box;
    }
    markdown(item.finalAt);
    const cards = turn.querySelectorAll('.agent-card');
    for (const card of cards) card.remove();
    const seconds = item.elapsed;
    const time = msg.createMode.workedFor(
      Math.floor(seconds / 3600),
      Math.floor(seconds / 60) % 60,
      seconds % 60,
    );
    const process = turn.querySelectorAll('.assistant:not(:empty)');
    if (process.length) {
      const toggle = element('button', 'agent-duration');
      toggle.type = 'button';
      toggle.innerHTML = glyph(Right, 14);
      toggle.append(time);
      toggle.ariaExpanded = 'false';
      toggle.onclick = () => {
        const expanded = toggle.ariaExpanded !== 'true';
        toggle.ariaExpanded = String(expanded);
        for (const part of process) part.hidden = !expanded;
      };
      process[0].before(toggle);
      for (const part of process) {
        part.classList.add('agent-process');
        part.hidden = true;
      }
    } else turn.append(element('span', 'agent-duration', time));
    section();
    box.append(...cards);
    body = element('div', 'notebook-markdown');
    body.innerHTML = renderAgentMarkdown(item.final);
    box.append(body);
    return box;
  }
  section();
  if (binding) start();
  let count = 0;
  for (const entry of item.notes) {
    while (count < entry.after) operation(item.calls[count++]);
    note(entry);
  }
  while (count < item.calls.length) operation(item.calls[count++]);
  resume();
  return { operation, markdown, note, resume, finish };
}

export function showFiles(user, item) {
  if (!item.paths.length) return;
  const files = element('div', 'agent-files');
  let imageNumber = 0;
  for (const [i, path] of item.paths.entries()) {
    if (item.previews?.[i]) {
      const photo = renderOutputImage(item.previews[i]);
      photo.title = path;
      if (item.references) photo.dataset.reference = ++imageNumber;
      photo.querySelector('img').alt = path.split('/').pop();
      files.append(photo);
    } else {
      const tile = element('div', 'agent-file');
      const object = item.attachments?.[i]?.object;
      const video = item.references?.[i]?.video;
      const poster = item.references?.[i]?.poster;
      tile.innerHTML = renderGlyph(object ? Cube : video ? Play : FileText, 21);
      if (poster) {
        const image = element('img', 'video-poster');
        image.src = poster;
        image.alt = '';
        tile.prepend(image);
      }
      tile.title = path;
      tile.translate = false;
      tile.append(element('span', '', object?.name ?? path.split('/').pop()));
      files.append(tile);
    }
  }
  user.append(files);
}
