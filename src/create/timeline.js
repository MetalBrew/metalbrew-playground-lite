import Motion from '@icon-park/svg/es/icons/AssemblyLine';
import { runtime, openScene } from './host.js';
import Camera from '@icon-park/svg/es/icons/Camera';
import FileText from '@icon-park/svg/es/icons/FileText';
import Edit from '@icon-park/svg/es/icons/FileEditing';
import Search from '@icon-park/svg/es/icons/Search';
import Magic from '@icon-park/svg/es/icons/Magic';
import Experiment from '@icon-park/svg/es/icons/Experiment';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Setting from '@icon-park/svg/es/icons/SettingTwo';
import Right from '@icon-park/svg/es/icons/Right';
import { renderGlyph } from '../ui/lite-icons.js';
import { renderOutputImage } from '../notebook/image-preview.js';
import { renderAgentMarkdown } from '../notebook/output.js';
import { msg } from '../locales/index.js';
import { element } from './controls.js';

const operations = {
  list_motions: ['motions', Motion], show_motion: ['motion', Motion], deliver_motion: ['regenerate', Motion],
  measure_pose: ['measure', Experiment], compose_music: ['music', Magic], synthesize_speech: ['speech', Magic],
  inspect_video: ['frames', Camera], analyze_video: ['analyze', Camera],
  list_files: ['listFiles', Search], read_file: ['readFile', FileText], search: ['search', Search],
  write_file: ['writeFile', Edit], move_file: ['moveOrDeleteFile', Edit], read_sdk: ['readSdk', Search],
  read_notebook: ['readNotebook', FileText], edit_cell: ['editCell', Edit], run_notebook: ['runNotebook', Terminal],
  run_python: ['runPython', Terminal], run_file: ['runFile', Terminal], inspect_environment: ['inspectEnvironment', Search],
  list_scenes: ['listScenes', Search], open_scene: ['openScene', Setting], playground: ['adjustPlayground', Setting],
  skill: ['useSkill', Magic], shell: ['runShell', Terminal], patch_file: ['patchFile', Edit],
  check_python: ['checkPython', Search], archive: ['archiveProject', FileText], view_image: ['viewImage', Camera],
  observe: ['observe', Camera], detect_tags: ['detectTags', Camera], scene: ['customScene', Experiment],
  simulation: ['simulation', Experiment], experiment: ['experiment', Experiment], replay: ['replay', Experiment],
};
function group(box) {
  const section = element('details', 'agent-steps');
  const heading = element('summary', '');
  const status = element('span', '');
  heading.innerHTML = renderGlyph(Right, 14);
  heading.append(status);
  section.open = true;
  section.append(heading);
  box.append(section);
  const calls = [];
  function append(call) {
    calls.push(call);
    const [key, icon] = operations[call.name] || [call.name, Terminal];
    const name = msg.createMode[key] ?? msg.studio[key] ?? call.name;
    const row = element('details', 'agent-action');
    const title = element('summary', '');
    title.innerHTML = renderGlyph(icon, 16);
    const hint = call.path || call.hint || '';
    title.append(element('span', '', name), element('small', '', hint));
    title.title = [name, hint].filter(Boolean).join(' · ');
    const detail = element('pre', '');
    row.append(title, detail);
    section.append(row);
    let shown = false;
    function update() {
      const failed = calls.filter(c => c.failed).length;
      section.classList.toggle('running', !call.result);
      row.classList.toggle('failed', !!call.failed);
      status.textContent = call.result ? msg.createMode.actions(calls.length, failed)
        : [name, hint, call.progress].filter(Boolean).join(' · ');
      detail.textContent = [call.code, call.result || call.progress].filter(Boolean).join('\n\n');
      if (!call.result || shown) return;
      shown = true;
      for (const src of call.frames || (call.image ? [call.image] : [])) {
        const image = renderOutputImage(src);
        image.classList.add('agent-image');
        image.querySelector('img').alt = title.title;
        box.append(image);
      }
      if (call.card) {
        const { id, version, name, duration, frames } = call.card;
        const card = element('button', 'agent-card');
        card.type = 'button';
        card.innerHTML = renderGlyph(Motion, 24);
        const info = element('span', '');
        info.append(element('strong', '', name), element('small', '', 'V' + version + ' · ' + msg.studio.duration(duration, frames)));
        card.append(info);
        card.insertAdjacentHTML('beforeend', renderGlyph(Right, 17));
        card.onclick = async () => {
          const ui = runtime().ui;
          try {
            await openScene('D01_motion_generation', AbortSignal.timeout(90000));
            await runtime().motion.select(id, version);
          } catch (error) { ui.toast(error.message); }
        };
        box.append(card);
      }
    }
    update();
    return update;
  }
  append.collapse = () => { section.open = false; };
  return append;
}

// Keep the original order of streamed text, tool groups and observations on reload.
export function timeline(box, item, latest = true) {
  let offset = 0, append, body;
  function markdown(end = item.answer.length) {
    const text = item.answer.slice(offset, end);
    if (!body && text.trim()) {
      append?.collapse();
      body = element('div', 'notebook-markdown');
      box.append(body);
    }
    if (body) body.innerHTML = renderAgentMarkdown(text);
  }
  function operation(call) {
    const at = call.at ?? 0;
    if (at > offset) {
      markdown(at);
      offset = at;
      append = body = undefined;
    }
    append ??= group(box);
    return append(call);
  }
  item.calls.forEach(operation);
  markdown();
  if (!latest) append?.collapse();
  return { operation, markdown };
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
