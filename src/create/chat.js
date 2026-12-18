import { edgeViewport, observeScrollEdges } from '../ui/list.js';
import { welcome, leaveWelcome } from './welcome.js';
import { createImagePreview } from '../notebook/image-preview.js';
import { timeline, showFiles } from './timeline.js';
import { chatControls } from './chat-controls.js';
import { conversations, turns, directory } from './storage.js';
import { showChanges } from './diff.js';
import { activeProject, runtime } from './host.js';
import { sceneEntry } from '../scenes/index.js';
import './style.css';
import './agent.css';
import '../notebook/style.css';
import { isDemoPIN, redeemDemoAPI } from '../demos/config.js';
import { loadAPI } from '../authoring/api-config.js';
import { openSettings } from '../ui/settings.js';
import { createMentions, highlight, selectedSkills, boundProject } from './mentions.js';
import { importAttachments, attachmentImages } from './attachments.js';
import { attachmentComposer, renderAttachments, sendButton } from '../authoring/panels.js';
import { createComposerControls } from './composer.js';
import { button, element } from './controls.js';
import { msg } from '../locales/index.js';
import { beginChanges, finishChanges } from './workspace.js';

export function createChat() {
  let chat = turns();
  const title = () => sceneEntry(directory())?.title ?? 'Playground';
  const node = element('aside', 'cr-chat glass');
  const header = element('header', 'cr-heading');
  const badge = element('span', 'cr-badge', '');
  const messages = element('div', 'studio-messages');
  messages.setAttribute('aria-live', 'polite');
  let following = true;
  createImagePreview(messages, () => { following = false; });
  messages.addEventListener('load', () => { if (following) messages.scrollTop = messages.scrollHeight; }, true);
  messages.onscroll = () => {
    following = messages.scrollHeight - messages.clientHeight - messages.scrollTop < 48;
  };
  const template = document.createElement('template');
  template.innerHTML = attachmentComposer({ attach: msg.createMode.attach, placeholder: msg.createMode.placeholder });
  const form = template.content.firstElementChild;
  const input = form.querySelector('textarea');
  const picker = form.querySelector('.studio-media');
  const actions = form.querySelector('.studio-compose-row');
  input.rows = 3;
  actions.before(input);
  let attachments = [], uploading;
  const empty = () => !!uploading || (!input.value.trim() && !attachments.length);
  async function selectFile(path) {
    // Keep draft attachments tied to the file the user picked across scene changes.
    const id = '/workspace/' + directory() + '/' + path;
    if (attachments.some(a => a.id === id)) return;
    const item = { id, path, folder: directory(), file: { name: path.split('/').pop() } };
    attachments.push(item);
    controls();
    if (!/\.(png|jpe?g|gif|webp)$/i.test(path)) return;
    try {
      const project = await boundProject();
      const { viewImage } = await import('./observation.js');
      item.bytes = project.files.get(path);
      item.preview = (await viewImage(item.bytes, 720)).image;
      if (attachments.includes(item)) controls();
    } catch { /* Keep an ordinary file chip when the browser cannot decode the image. */ }
  }
  const mentions = createMentions(form, input, selectFile);
  async function attach(files) {
    if (task || uploading || !files.length) return;
    uploading = new AbortController();
    const { signal } = uploading;
    const batch = [...files];
    controls();
    try {
      const workspace = await boundProject();
      signal.throwIfAborted();
      const paths = await importAttachments(workspace, batch, signal);
      if (!signal.aborted) for (const path of paths) selectFile(path);
    } catch (error) {
      if (!signal.aborted) runtime()?.ui.toast(error.message);
    } finally {
      if (!signal.aborted) {
        uploading = null;
        controls();
        input.focus();
      }
    }
  }
  form.onclick = event => {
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
    if (!task) node.classList.add('is-dropping');
  };
  node.ondragleave = event => {
    if (!node.contains(event.relatedTarget)) node.classList.remove('is-dropping');
  };
  node.ondrop = event => {
    event.preventDefault();
    node.classList.remove('is-dropping');
    attach(event.dataTransfer.files);
  };
  let task, shown = false;
  const configure = () => openSettings('models');
  const heading = element('strong', 'agent-title');
  const subject = element('span', '');
  const example = element('small', '');
  heading.append(subject, example);
  header.append(heading, badge);
  function updateTitle() {
    subject.textContent = chat[0]?.subject || chat[0]?.prompt.slice(0, 64) || 'Agent';
    example.textContent = title();
    menus.updateHistory(subject.textContent);
    heading.title = subject.textContent + ' · /workspace/' + directory();
  }
  const menus = chatControls(header, actions, stop, () => {
    if (chat !== turns()) {
      chat = turns();
      input.value = '';
      mentions.update();
      attachments = [];
    }
    render();
  });
  const composer = createComposerControls({ actions, configure, attachments: () => attachments });
  node.append(header);
  node.insertAdjacentHTML('beforeend', edgeViewport('agent-stream', ''));
  node.lastElementChild.prepend(messages);
  observeScrollEdges(messages);
  node.append(form);
  function controls() {
    menus.refresh();
    updateTitle();
    badge.textContent = (runtime()?.status().backend ?? 'SIM').toUpperCase();
    composer.refreshUsage();
    renderAttachments(form, attachments, !!task || !!uploading);
    form.querySelectorAll('[data-remove-media]').forEach((button, i) => {
      const attachment = attachments[i];
      if (!attachment.preview) return;
      const thumbnail = element('img', '');
      thumbnail.src = attachment.preview;
      thumbnail.alt = attachment.file.name;
      button.firstElementChild.replaceWith(thumbnail);
    });
    form.querySelector('.studio-send')?.remove();
    actions.insertAdjacentHTML('beforeend', sendButton(!!task));
    const send = form.querySelector('.studio-send');
    form.querySelector('.agent-add')?.remove();
    if (task) {
      send.onclick = () => stop();
      const add = button(msg.createMode.steer, null, () => form.requestSubmit());
      add.classList.add('agent-add');
      add.hidden = !input.value.trim();
      send.before(add);
    }
    else send.disabled = empty();
  }
  function message(item, index = chat.length - 1) {
    const box = element('article', 'studio-message assistant');
    const flow = timeline(box, item, index === chat.length - 1);
    const thinking = element('div', 'agent-thinking', msg.createMode.thinking);
    thinking.hidden = true;
    box.append(thinking);
    if (item.error) box.append(element('p', 'cr-error', item.error));
    showChanges(item, box);
    const user = element('article', 'studio-message user');
    highlight(user, item.prompt);
    showFiles(user, item);
    for (const note of item.notes || []) user.append(element('small', '', '↳ ' + note));
    messages.append(user, box);
    return { box, thinking, user, ...flow };
  }
  function render() {
    following = true;
    leaveWelcome(messages);
    messages.replaceChildren();
    if (!chat.length) {
      messages.append(welcome(title(), runtime()?.motion?.welcome, input));
    } else chat.forEach(message);
    controls();
    messages.scrollTop = chat.length ? messages.scrollHeight : 0;
  }
  function finish(turn, error) {
    if (task !== turn) return;
    const { item, view } = turn;
    item.diff = finishChanges();
    cancelAnimationFrame(turn.frame);
    for (const call of item.calls) if (!call.result) {
      call.failed = true; call.result = error || msg.createMode.interrupted;
      turn.refreshCall?.();
    }
    view.thinking.hidden = true;
    item.error = error;
    if (error) view.box.append(element('p', 'cr-error', error));
    view.markdown();
    showChanges(item, view.box);
    task = null;
    controls();
    if (following) messages.scrollTop = messages.scrollHeight;
  }
  function stop(notify = false) {
    uploading?.abort();
    uploading = null;
    if (!task) return;
    task.controller.abort();
    if (runtime()?.execution.owner === 'agent') runtime().stop();
    const reason = msg.createMode.agentStopped;
    finish(task, reason);
    if (notify) runtime()?.ui.toast(reason);
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (empty()) return;
    // Redeem before creating a turn or forwarding a steering message.
    if (isDemoPIN(input.value)) {
      const pin = input.value;
      input.value = '';
      mentions.update();
      controls();
      return redeemDemoAPI(pin, runtime().ui.toast);
    }
    if (task) {
      const note = input.value.trim();
      if (note) {
        task.item.notes.push(note);
        task.steering?.steer(note);
        task.view.user.append(element('small', '', '↳ ' + note));
        input.value = '';
        mentions.update();
        controls();
      }
      return;
    }
    const project = activeProject();
    const prompt = input.value.trim() || msg.createMode.attachmentPrompt, config = { ...loadAPI(), ...composer.reasoning };
    if (!config.apiKey || !config.model) { configure(); return; }
    const pending = attachments;
    const draft = input.value;
    attachments = [];
    input.value = ''; mentions.update();
    leaveWelcome(messages);
    for (const group of messages.querySelectorAll('.agent-steps[open]')) group.open = false;
    const item = { prompt, directory: directory(), paths: [], scene: project.id, calls: [], notes: [], answer: '' };
    for (const thread of conversations.values()) for (const turn of thread) delete turn.diff;
    messages.querySelector('.agent-diff')?.remove();
    chat.push(item);
    beginChanges();
    const view = message(item);
    following = true;
    const turn = task = { item, view, controller: new AbortController() };
    const { signal } = turn.controller;
    controls();
    view.thinking.hidden = false;
    messages.scrollTop = messages.scrollHeight;
    function report(name, args) {
      const hint = args.command || args.symbol || args.query || args.action || args.id || args.camera || args.panel;
      const call = { name, at: item.answer.length, path: args.path, hint: String(hint ?? '').slice(0, 160),
        code: (args.source || args.command || JSON.stringify(args, null, 2)).slice(0, 2500), result: '' };
      item.calls.push(call);
      view.thinking.hidden = true;
      const update = turn.refreshCall = view.operation(call);
      if (following) messages.scrollTop = messages.scrollHeight;
      const doneCall = (output, failed, image, card, frames) => {
        Object.assign(call, { image, card, frames, result: output, failed });
        update();
        view.box.append(view.thinking);
        view.thinking.hidden = false;
        if (following) messages.scrollTop = messages.scrollHeight;
      };
      doneCall.progress = value => { call.progress = value; update(); };
      return doneCall;
    }
    try {
      const workspaces = new Map();
      for (const { folder } of pending) {
        if (!workspaces.has(folder)) workspaces.set(folder, await boundProject(folder));
        signal.throwIfAborted();
      }
      const images = pending.flatMap(({ folder, path }) => attachmentImages(workspaces.get(folder), [path]));
      item.previews = await Promise.all(pending.map(async attachment => {
        const bytes = workspaces.get(attachment.folder).files.get(attachment.path);
        if (!images.some(part => part.data === bytes)) return null;
        if (attachment.bytes === bytes && attachment.preview) return attachment.preview;
        const { viewImage } = await import('./observation.js');
        return (await viewImage(bytes, 720).catch(() => null))?.image;
      }));
      signal.throwIfAborted();
      item.paths = pending.map(a => a.id);
      showFiles(view.user, item);
      const { runAgent, generateTitle } = await import('./agent.js');
      signal.throwIfAborted();
      function usage({ totalTokens }) {
        item.usage = { totalTokens, model: config.model, baseUrl: config.baseUrl };
        composer.refreshUsage();
      }
      await runAgent({ item, chat, images, usage, selected: selectedSkills(prompt), turn }, config, signal, report, delta => {
        view.thinking.hidden = true;
        const last = item.calls.at(-1);
        if (last?.at && last.at === item.answer.length) item.answer += '\n\n';
        item.answer += delta;
        if (!turn.frame) turn.frame = requestAnimationFrame(() => {
          turn.frame = null;
          view.markdown();
          if (following) messages.scrollTop = messages.scrollHeight;
        });
      });
      signal.throwIfAborted();
      finish(turn, item.answer.trim() ? null : msg.createMode.noReply);
      const first = chat[0];
      if (!item.error && chat.find(turn => !turn.error && turn.answer.trim()) === item) {
        void generateTitle(config, item).then(subject => {
          if (!subject) return;
          first.subject = subject;
          if (chat[0] === first) updateTitle();
        }).catch(() => { /* The first message remains a searchable title. */ });
      }
    } catch (error) {
      if (signal.aborted) return;
      if (pending.length && !item.paths.length) {
        attachments = pending;
        if (!input.value) input.value = draft;
        mentions.update();
      }
      finish(turn, String(error.message || error).replaceAll(config.apiKey, '[key]').slice(0, 500));
    }
  };
  input.oninput = () => {
    if (!task) form.querySelector('.studio-send').disabled = empty();
    else form.querySelector('.agent-add').hidden = empty();
  };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  };
  function refresh() {
    if (!task) render();
    else controls();
  }
  window.addEventListener('languagechange', refresh);
  render();
  return {
    node, stop, newChat: menus.newChat, running: () => !!task, refresh,
    show() {
      if (!shown) { shown = true; composer.open(); }
      if (following && chat.length) messages.scrollTop = messages.scrollHeight;
    },
    backend(value) {
      menus.refresh();
      badge.textContent = value.toUpperCase();
      if (value === '…') stop(true);
    },
  };
}
