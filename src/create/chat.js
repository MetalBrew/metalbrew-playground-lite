import BookOpen from '@icon-park/svg/es/icons/BookOpen';
import Terminal from '@icon-park/svg/es/icons/Terminal';
import Experiment from '@icon-park/svg/es/icons/Experiment';
import CheckOne from '@icon-park/svg/es/icons/CheckOne';
import CloseOne from '@icon-park/svg/es/icons/CloseOne';
import Loading from '@icon-park/svg/es/icons/Loading';
import { renderGlyph } from '../ui/lite-icons.js';
import { ask } from './dialog.js';
import Settings from '@icon-park/svg/es/icons/Setting';
import Delete from '@icon-park/svg/es/icons/Delete';
import Undo from '@icon-park/svg/es/icons/Undo';
import { loadAPI } from '../authoring/api-config.js';
import { createModelSettings } from '../authoring/api-settings.js';
import { randomUUID } from '../authoring/uuid.js';
import { importAttachments } from './attachments.js';
import { attachmentComposer, renderAttachments, sendButton } from '../authoring/panels.js';
import { renderMarkdown } from '../notebook/output.js';
import { button, element } from './controls.js';
import { msg } from '../locales/index.js';
import { mainFile, parseDocument } from './workspace.js';

function difference(before, after) {
  if ([before, after].some(v => v instanceof Uint8Array)) return msg.createMode.binaryFile;
  const a = before?.split('\n') || [], b = after?.split('\n') || [];
  let from = 0, tail = 0;
  while (from < Math.min(a.length, b.length) && a[from] === b[from]) from++;
  while (tail + from < Math.min(a.length, b.length) && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  return [...a.slice(from, a.length - tail).map(line => '- ' + line), ...b.slice(from, b.length - tail).map(line => '+ ' + line)].join('\n');
}

export function createChat(context, editor) {
  const { project, ui, execution, entry } = context;
  const { chat } = project.state;
  function operation(call) {
    const names = {
      list_files: msg.createMode.listFiles, read_file: msg.createMode.readFile, search: msg.createMode.search,
      write_file: msg.createMode.writeFile, move_file: msg.createMode.moveOrDeleteFile, read_sdk: msg.createMode.readSdk,
      read_notebook: msg.createMode.readNotebook, edit_cell: msg.createMode.editCell,
      run_notebook: msg.createMode.runNotebook, run_python: msg.createMode.runPython, run_file: msg.createMode.runFile,
      inspect_environment: msg.createMode.inspectEnvironment, reset_scene: msg.createMode.resetScene,
    };
    const output = [call.code, call.result || '…'].filter(Boolean).join('\n\n');
    const row = details(names[call.name] + (call.path ? ' · ' + call.path : ''), output);
    row.classList.toggle('failed', !!call.failed);
    const icon = call.failed ? CloseOne : call.result ? CheckOne : Loading;
    row.firstChild.insertAdjacentHTML('afterbegin', renderGlyph(icon, 15));
    return row;
  }
  const node = element('aside', 'cr-chat glass');
  const header = element('header', 'cr-heading');
  const badge = element('span', 'cr-badge', context.status().backend.toUpperCase());
  const messages = element('div', 'studio-messages');
  messages.setAttribute('aria-live', 'polite');
  let following = true;
  messages.onscroll = () => {
    following = messages.scrollHeight - messages.clientHeight - messages.scrollTop < 48;
  };
  const template = document.createElement('template');
  template.innerHTML = attachmentComposer({ attach: msg.createMode.attach, placeholder: msg.createMode.placeholder, draft: project.state.view.draft });
  const form = template.content.firstElementChild;
  const input = form.querySelector('textarea');
  const picker = form.querySelector('.studio-media');
  let attachments = project.state.view.attachments || [];
  delete project.state.view.attachments;
  const empty = () => !input.value.trim() && !attachments.length;
  function attach(files) {
    if (task || !settings.hidden) return;
    for (const file of files) attachments.push({ file, id: randomUUID() });
    controls();
    input.focus();
  }
  form.onclick = event => {
    if (event.target.closest('[data-studio=attach]')) picker.click();
    const removal = event.target.closest('[data-remove-media]');
    if (removal && !task) {
      attachments = attachments.filter(media => media.id !== removal.dataset.removeMedia);
      controls();
    }
  };
  picker.onchange = () => { attach(picker.files); picker.value = ''; };
  input.onpaste = event => {
    if (!task && event.clipboardData.files.length) {
      event.preventDefault();
      attach(event.clipboardData.files);
    }
  };
  node.ondragover = event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (!task && settings.hidden) node.classList.add('is-dropping');
  };
  node.ondragleave = event => {
    if (!node.contains(event.relatedTarget)) node.classList.remove('is-dropping');
  };
  node.ondrop = event => {
    event.preventDefault();
    node.classList.remove('is-dropping');
    attach(event.dataTransfer.files);
  };
  const settings = element('div', 'studio-settings');
  let model, task;
  settings.hidden = true;
  function configure() {
    if (!model) {
      model = createModelSettings();
      settings.append(element('p', '', msg.createMode.sharedWithMotionGeneration), model.fields,
        button(msg.createMode.done, null, configure));
    }
    settings.hidden = !settings.hidden;
    messages.hidden = form.hidden = !settings.hidden;
    if (!settings.hidden) model.open();
  }
  const clear = button(msg.createMode.clearChat, Delete, async () => {
    if (!chat.length || !await ask(msg.createMode.clearQuestion, msg.createMode.clearHint, msg.createMode.clear)) return;
    stop();
    project.clearChat();
    render();
  });
  header.append(element('strong', '', 'Agent'), badge, button(msg.createMode.modelSettings, Settings, configure), clear);
  node.append(header, messages, form, settings);
  function controls() {
    clear.disabled = !chat.length;
    renderAttachments(form, attachments, !!task);
    form.querySelector('.studio-send')?.remove();
    input.insertAdjacentHTML('afterend', sendButton(!!task));
    const send = form.querySelector('.studio-send');
    if (task) send.onclick = () => stop();
    else send.disabled = empty();
  }
  function details(label, value) {
    const row = element('details', 'cr-operation');
    row.append(element('summary', '', label), element('pre', '', value));
    return row;
  }
  function changes(item, box) {
    if (!item.diff?.size || item.undone || item.scene !== project.id) return;
    for (const [path, { before, after }] of item.diff) {
      let target, diff;
      if (path === mainFile) {
        const previous = parseDocument(before).cells, next = parseDocument(after).cells;
        const code = cells => cells.map(cell => cell.source).join('\n\n');
        diff = difference(code(previous), code(next));
        target = next.find((cell, index) => cell.id !== previous[index]?.id || cell.source !== previous[index]?.source);
      } else diff = difference(before, after);
      const row = details(path, diff);
      if (after != null) row.append(button(msg.createMode.openFile, null, () => {
        editor.open(path);
        if (target) context.detail.querySelector(`[data-cell="${target.id}"], [data-markdown="${target.id}"]`)?.scrollIntoView({ block: 'center' });
      }));
      box.append(row);
    }
    box.append(button(msg.createMode.undoChanges, Undo, () => {
      if (task) { ui.toast(msg.createMode.stopFirst); return; }
      const conflicts = project.undo(item.diff);
      if (conflicts.length) { ui.toast(msg.createMode.conflict + conflicts.join(', ')); return; }
      item.undone = true;
      delete item.diff;
      render();
    }, msg.createMode.undoChanges));
  }
  function message(item) {
    const box = element('article', 'studio-message assistant');
    const body = element('div', 'notebook-markdown');
    const calls = element('div', 'cr-operations');
    box.append(calls, body);
    if (item.scene !== project.id) messages.append(element('small', 'cr-previous', item.title));
    for (const call of item.calls) calls.append(operation(call));
    body.innerHTML = renderMarkdown(item.answer);
    if (item.error) box.append(element('p', 'cr-error', item.error));
    changes(item, box);
    const user = element('article', 'studio-message user', item.prompt);
    showPaths(user, item.paths);
    messages.append(user, box);
    return { box, calls, body, user };
  }
  function showPaths(user, paths) {
    for (const path of paths) {
      const name = element('small', '', path);
      name.translate = false;
      user.append(name);
    }
  }
  function render() {
    messages.replaceChildren();
    if (!chat.length) {
      const welcome = element('div', 'cr-welcome');
      welcome.append(element('small', '', entry.title), element('h2', '', msg.createMode.welcome));
      const suggestions = element('div', 'studio-suggestions');
      for (const [icon, text] of [[BookOpen, msg.createMode.explainThisExample], [Terminal, msg.createMode.checkTheRunOutput], [Experiment, msg.createMode.writeTestsForThisCode]]) {
        suggestions.append(button(text, icon, () => { input.value = text; controls(); input.focus(); }, text));
      }
      welcome.append(suggestions); messages.append(welcome);
    } else chat.forEach(message);
    controls();
    messages.scrollTop = messages.scrollHeight;
  }
  function finish(turn, error) {
    if (task !== turn) return;
    const { item, view } = turn;
    item.diff = project.finish();
    for (const [index, call] of item.calls.entries()) if (!call.result) {
      call.failed = true; call.result = error || msg.createMode.interrupted;
      view.calls.children[index]?.replaceWith(operation(call));
    }
    item.error = error;
    if (error) view.box.append(element('p', 'cr-error', error));
    view.body.innerHTML = renderMarkdown(item.answer);
    changes(item, view.box);
    task = null;
    controls();
    if (following) messages.scrollTop = messages.scrollHeight;
  }
  function stop(notify = false) {
    if (!task) return;
    task.controller.abort();
    if (execution.owner === 'agent') context.stop();
    const reason = msg.createMode.agentStopped;
    finish(task, reason);
    if (notify) ui.toast(reason);
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (task || empty()) return;
    const prompt = input.value.trim() || msg.createMode.attachmentPrompt, config = loadAPI();
    if (!config.apiKey || !config.model) { configure(); return; }
    const pending = attachments;
    const draft = input.value;
    attachments = [];
    input.value = ''; input.style.height = '';
    messages.querySelector('.cr-welcome')?.remove();
    const item = { prompt, paths: [], scene: project.id, title: entry.title, calls: [], answer: '' };
    chat.push(item); project.signal(); project.begin();
    const view = message(item);
    following = true;
    const turn = task = { item, view, controller: new AbortController() };
    const { signal } = turn.controller;
    controls();
    view.body.textContent = msg.createMode.thinking;
    messages.scrollTop = messages.scrollHeight;
    function report(name, args) {
      const call = { name, path: args.path, code: args.source?.slice(0, 2500), result: '' };
      item.calls.push(call);
      const row = operation(call);
      view.calls.append(row);
      if (following) messages.scrollTop = messages.scrollHeight;
      return (output, failed) => {
        call.result = output; call.failed = failed;
        const done = operation(call);
        done.open = row.open;
        row.replaceWith(done);
      };
    }
    try {
      const { paths, images } = await importAttachments(project, pending, signal);
      item.paths = paths;
      showPaths(view.user, paths);
      const { runAgent } = await import('./agent.js');
      signal.throwIfAborted();
      await runAgent({ ...context, editor, images }, config, signal, report, delta => {
        item.answer += delta;
        view.body.textContent = item.answer;
        if (following) messages.scrollTop = messages.scrollHeight;
      });
      finish(turn, item.answer.trim() ? null : msg.createMode.noReply);
    } catch (error) {
      if (signal.aborted) return;
      if (pending.length && !item.paths.length) {
        attachments = pending;
        if (!input.value) input.value = draft;
      }
      finish(turn, String(error.message || error).replaceAll(config.apiKey, '[key]').slice(0, 500));
    }
  };
  input.oninput = () => {
    input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px';
    if (!task) form.querySelector('.studio-send').disabled = empty();
  };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  };
  render();
  return {
    node, stop,
    backend(value) { badge.textContent = value.toUpperCase(); },
    reset() { stop(); input.value = ''; attachments = []; project.clearChat(); render(); },
    dispose() { stop(true); model?.dispose(); project.state.view.draft = input.value; project.state.view.attachments = attachments; },
  };
}
