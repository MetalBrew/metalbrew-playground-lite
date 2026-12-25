import Message from '@icon-park/svg/es/icons/Message';
import Robot from '@icon-park/svg/es/icons/Robot';
import Move from '@icon-park/svg/es/icons/Move';
import Rotation from '@icon-park/svg/es/icons/Rotation';
import Time from '@icon-park/svg/es/icons/Time';
import HandUp from '@icon-park/svg/es/icons/HandUp';
import Target from '@icon-park/svg/es/icons/Target';
import Scan from '@icon-park/svg/es/icons/Scan';
import Motion from '@icon-park/svg/es/icons/AssemblyLine';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Camera from '@icon-park/svg/es/icons/Camera';
import FileText from '@icon-park/svg/es/icons/FileText';
import Edit from '@icon-park/svg/es/icons/FileEditing';
import Search from '@icon-park/svg/es/icons/Search';
import Magic from '@icon-park/svg/es/icons/Magic';
import Experiment from '@icon-park/svg/es/icons/Experiment';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Setting from '@icon-park/svg/es/icons/SettingTwo';
import Right from '@icon-park/svg/es/icons/Right';
import { glyph, renderGlyph } from '../ui/lite-icons.js';
import { renderOutputImage } from '../notebook/image-preview.js';
import { renderAgentMarkdown } from '../notebook/output.js';
import { locale, msg } from '../locales/index.js';
import { sceneEntry } from '../scenes/index.js';
import { runtime, openScene } from './host.js';
import { horizontalList } from '../ui/list.js';
import { describeAction } from './rua/activity.js';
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
  list_files: ['listFiles', Search],
  read_file: ['readFile', FileText],
  search: ['search', Search],
  write_file: ['writeFile', Edit],
  move_file: ['moveOrDeleteFile', Edit],
  read_sdk: ['readSdk', Search],
  read_notebook: ['readNotebook', FileText],
  edit_cell: ['editCell', Edit],
  run_notebook: ['runNotebook', Terminal],
  show_run_card: ['showRunCard', Play],
  python: ['runPython', Terminal],
  run_python: ['runPython', Terminal],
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
  simulation: ['simulation', Experiment],
  replay: ['replay', Experiment],
};

function entryCard({ name: tool, card }) {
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

const activityIcons = {
  message: Message,
  robot: Robot,
  camera: Camera,
  target: Target,
  scan: Scan,
  read: FileText,
  move: Move,
  rotation: Rotation,
  hand: HandUp,
  time: Time,
};

function actionRow(section, call) {
  const row = element('details', 'agent-action disclosure');
  const title = element('summary', '');
  const detail = element('pre', '');
  const [key, icon] = operations[call.name] || [call.name, Terminal];
  const fallback =
    call.name === 'rua_session'
      ? locale === 'zh'
        ? '管理 RUA 会话'
        : 'Manage RUA session'
      : (msg.createMode[key] ?? msg.studio[key] ?? call.name);
  let step;
  function describe() {
    const [name = fallback, type, hint = call.path || call.hint || ''] =
      (step && describeAction(step, locale)) ?? [];
    title.innerHTML = renderGlyph(activityIcons[type] || icon, 16);
    title.append(element('span', '', name), element('small', '', hint));
    title.title = [name, hint].filter(Boolean).join(' · ');
  }
  function details() {
    const args = step && step.method !== 'python' && step.method + ' ' + JSON.stringify(step.args);
    const feedback = step?.result == null ? '' : '→ ' + JSON.stringify(step.result);
    detail.textContent = [args, feedback, step?.error, call.code, call.result || call.progress]
      .filter(Boolean)
      .join('\n\n');
  }
  title.onclick = (event) => {
    if (step?.method === 'previews') event.preventDefault();
    else if (!row.open) details();
  };
  row.append(title, detail);
  section.append(row);
  return (current) => {
    if (current !== step || !title.childNodes.length || current?.method === 'previews') {
      step = current;
      if (step?.method === 'previews') {
        row.open = false;
        title.ariaDisabled = 'true';
        title.tabIndex = -1;
      }
      describe();
    }
    row.classList.toggle('failed', !!(step || call).failed);
    if (row.open) details();
    return title.title;
  };
}

function group(box) {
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
    const rows = [];
    function update() {
      const steps = call.steps;
      const size = steps?.length || 1;
      let name;
      for (let i = Math.max(0, rows.length - 1); i < size; i++) {
        rows[i] ??= actionRow(section, call);
        name = rows[i](steps?.[i]);
      }
      if (call.result && !shown) {
        for (let i = 0; i < size - 1; i++) rows[i](steps[i]);
        shown = true;
        pending--;
        for (const { data, mediaType, width, height, shared } of call.frames || []) {
          const url = URL.createObjectURL(new Blob([data], { type: mediaType }));
          const image = renderOutputImage(url);
          image.classList.add('agent-image');
          if (shared) image.classList.add('agent-shared-image');
          const img = image.querySelector('img');
          if (!steps) img.alt = name;
          img.width = width;
          img.height = height;
          img.onload = img.onerror = () => URL.revokeObjectURL(url);
          strip ??= horizontalList(box, 'agent-frames', { autoFollow: true, blur: true, fade: 32 });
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

export function timeline(turn, item, userMessage) {
  const thinking = thinkingIndicator();
  let offset = 0,
    append,
    body,
    box;
  function section() {
    box = element('article', 'studio-message assistant');
    turn.append(box);
  }
  function markdown(end = item.answer.length) {
    const text = item.answer.slice(offset, end);
    if (!text.trim()) {
      body?.remove();
      body = undefined;
      return;
    }
    if (!body) {
      append?.collapse();
      body = element('div', 'notebook-markdown');
      box.append(body);
    }
    body.innerHTML = renderAgentMarkdown(text);
  }
  function split(at) {
    markdown(at);
    offset = at;
    append = body = undefined;
  }
  function operation(call) {
    if (call.at > offset) split(call.at);
    append ??= group(box);
    return append(call);
  }
  function note(entry) {
    append?.collapse();
    split(entry.at);
    turn.append(userMessage(entry));
    section();
    box.append(thinking);
  }
  function resume() {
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
          if (!frame.shared) continue;
          strip ??= frameStrip(box);
          strip.append(renderFrame(frame));
        }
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
    const photos = turn.querySelectorAll('.agent-shared-image');
    if (photos.length) {
      const strip = horizontalList(box, 'agent-frames', { autoFollow: true, blur: true, fade: 32 });
      for (const photo of photos) strip.append(photo);
    }
    body = element('div', 'notebook-markdown');
    body.innerHTML = renderAgentMarkdown(item.final);
    box.append(body);
    return box;
  }
  section();
  let count = 0;
  for (const entry of item.notes) {
    while (count < entry.after) operation(item.calls[count++]);
    note(entry);
  }
  while (count < item.calls.length) operation(item.calls[count++]);
  resume();
  return { operation, markdown, note, resume, thinking, finish };
}

export function showFiles(user, item) {
  if (!item.paths.length) return;
  const files = element('div', 'agent-files');
  for (const [i, path] of item.paths.entries()) {
    if (item.previews?.[i]) {
      const photo = renderOutputImage(item.previews[i]);
      photo.title = path;
      photo.querySelector('img').alt = path.split('/').pop();
      files.append(photo);
    } else {
      const tile = element('div', 'agent-file');
      tile.innerHTML = renderGlyph(FileText, 21);
      tile.title = path;
      tile.translate = false;
      tile.append(element('span', '', path.split('/').pop()));
      files.append(tile);
    }
  }
  user.append(files);
}
