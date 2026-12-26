import Terminal from '@icon-park/svg/es/icons/Terminal';
import Brain from '@icon-park/svg/es/icons/Brain';
import LinkBreak from '@icon-park/svg/es/icons/LinkBreak';
import { createWordmark } from '../ui/wordmark.js';
import { bridge, bridgeId, bridgeTitle, enableBridge, observeBridge, copyBridgePrompt } from './local-bridge.js';
import { loadAPI, modelConfigured, observeAPI } from '../authoring/api-config.js';
import { startDebug } from './debug-mode.js';
import Download from '@icon-park/svg/es/icons/Download';
import Copy from '@icon-park/svg/es/icons/Copy';
import Check from '@icon-park/svg/es/icons/Check';
import Edit from '@icon-park/svg/es/icons/Edit';
import Close from '@icon-park/svg/es/icons/Close';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Scan from '@icon-park/svg/es/icons/Scan';
import Left from '@icon-park/svg/es/icons/Left';
import { captureReferences } from './references.js';
import { renderGlyph } from '../ui/lite-icons.js';
import { copyText } from '../ui/scene-controls.js';
import { imageBytes, mediaThrough } from './media.js';
import { viewImage } from '../workspace/observation.js';
import { edgeViewport, observeScrollEdges } from '../ui/list.js';
import { motion } from '../ui/lite-motion.js';
import { welcome } from './welcome.js';
import { createImagePreview } from '../notebook/image-preview.js';
import { recordActivity, finishActivity, completeMotion } from './rua/activity.js';
import { timeline, showFiles, entryCard } from './timeline.js';
import { taskQuote } from './rua/team-panel.js';
import { syncPreviews } from './rua/camera-panel.js';
import { commandMenu } from './commands.js';
import { updateBadges } from './occupancy.js';
import { chatControls } from './chat-controls.js';
import { conversations, directories, activeId, turns, directory, chooseChat, resetChat, ruaId } from './storage.js';
import { showChanges } from './diff.js';
import { activeProject, runtime } from './host.js';
import { sceneEntry } from '../scenes/index.js';
import './style.css';
import './agent.css';
import '../notebook/style.css';
import { isGiftCode, decodeCode } from '../authoring/gift-format.js';
import { redeemGift } from '../authoring/gifts.js';
import { openSettings } from '../ui/settings.js';
import { createMentions, highlight, selectedSkills, boundProject } from './mentions.js';
import { importAttachments, attachmentImages } from './attachments.js';
import { attachmentComposer, renderAttachments, sendButton } from '../authoring/panels.js';
import { createComposerControls } from './composer.js';
import { button, element } from '../ui/controls.js';
import { locale, msg } from '../locales/index.js';
import { randomUUID } from '../authoring/uuid.js';
import { requestPanel } from './request.js';
import { ask } from '../ui/prompt.js';
import { draftField } from './draft.js';
import { download, downloadWorkspace, beginChanges, finishChanges, undoChanges } from '../workspace/store.js';

function copyButton(label, value) {
  let timer;
  const copy = button(label, Copy, async () => {
    try {
      await copyText(value);
      copy.innerHTML = renderGlyph(Check, 16);
      clearTimeout(timer);
      timer = setTimeout(() => {
        copy.innerHTML = renderGlyph(Copy, 16);
      }, 1400);
    } catch {
      runtime().ui.toast(msg.ui.copyFailed);
    }
  });
  return copy;
}

export function createChat() {
  let chat = turns();
  const title = () => sceneEntry(directory())?.title ?? 'Playground';
  const locked = () => bridge.connected && !chat.binding;
  const node = element('aside', 'cr-chat glass');
  const header = element('header', 'cr-heading');
  const badges = element('div', 'agent-badges');
  const messages = element('div', 'studio-messages');
  messages.setAttribute('aria-live', 'polite');
  let following = true;
  createImagePreview(messages, () => {
    following = false;
  });
  function follow(conversation) {
    if (
      chat === conversation &&
      following &&
      !messages.querySelector('.rua-execution[open] .agent-action[open]')
    )
      messages.scrollTop = messages.scrollHeight;
  }
  messages.addEventListener(
    'load',
    (event) => {
      if (!event.target.closest('.rua-mosaic')) follow(chat);
    },
    true,
  );
  messages.onscroll = () => {
    following = messages.scrollHeight - messages.clientHeight - messages.scrollTop < 48;
  };
  const template = document.createElement('template');
  template.innerHTML = attachmentComposer({ attach: msg.createMode.attach });
  const form = template.content.firstElementChild;
  const input = draftField(form.querySelector('.agent-field'), (message) => runtime()?.ui.toast(message));
  const picker = form.querySelector('.studio-media');
  const upload = picker.cloneNode();
  upload.className = 'agent-upload';
  picker.after(upload);
  picker.accept = 'image/png,image/jpeg,image/webp,image/gif,video/*';
  const actions = form.querySelector('.studio-compose-row');
  actions.before(input.host);
  const plus = actions.querySelector('[data-studio=attach]');
  const shot = button(locale === 'zh' ? '截图标注' : 'Capture & mark', Scan, () => attach([]));
  shot.classList.add('rua-shot');
  shot.setAttribute('aria-haspopup', 'dialog');
  plus.after(shot);
  plus.onclick = event => {
    if (!chat.binding) return;
    event.preventDefault();
    picker.click();
  };
  let attachments = [],
    uploading;
  const empty = () => !!uploading || (!input.value.trim() && !isGiftCode(input.value) && !attachments.length);
  async function selectFile(path) {
    const id = '/workspace/' + directory() + '/' + path;
    if (chat.binding) return;
    if (attachments.some((a) => a.id === id)) return;
    const item = { id, path, folder: directory(), file: { name: path.split('/').pop() } };
    attachments.push(item);
    controls();
    if (!/\.(png|jpe?g|gif|webp)$/i.test(path)) return;
    try {
      const project = await boundProject();
      item.bytes = project.files.get(path);
      item.preview = (await viewImage(item.bytes, 720)).image;
      if (attachments.includes(item)) controls();
    } catch (error) {
      runtime().ui.toast(error.message);
    }
  }
  createMentions(form, input, selectFile, (name) => command(name, input.value));
  const hideCommands = commandMenu(form, input, command);
  function command(name, draft = '') {
    hideCommands();
    if (bridge.connected && name === 'new') return false;
    input.value = '';
    if (name === 'delete') void menus.removeChat();
    else if (name === 'stop') stop();
    else if (['compact', 'reset', 'download'].includes(name)) void executeCommand(name);
    else if (name === 'rua' || name === 'new') {
      if (name === 'new') menus.newChat();
      else if (!menus.openRua()) {
        input.value = draft;
        return false;
      }
      if (draft) input.value = draft;
    } else runtime().ui.toast(msg.createMode.unknownCommand);
    controls();
    input.focus();
  }
  const anyEditing = () => [...conversations.values()].some((c) => !c.binding && c.task);
  let compacting = false;
  async function executeCommand(name) {
    if (compacting) return runtime().ui.toast(msg.createMode.compacting);
    const ctx = runtime(),
      item = chat.findLast((entry) => entry.messages);
    try {
      if (name === 'download') return await downloadWorkspace(ctx.project, ctx.exportNotebook);
      if (task || ctx.status().busy) throw Error(msg.studio.busy);
      if (name === 'reset') {
        if (!ctx.resetScene) throw Error(msg.kernel.resetSim);
        const result = await ctx.resetScene();
        if (result?.error) throw Error(result.error);
        return;
      }
      if (!item) return ctx.ui.toast(msg.createMode.noContext);
      const config = composer.config();
      if (!modelConfigured(config)) return configure();
      const history = item.messages;
      compacting = true;
      ctx.ui.toast(msg.createMode.compacting);
      const { compactHistory } = await import('./engine.js');
      const next = await compactHistory(item, await composer.withReasoning(config), !chat.binding);
      if (!next || item.messages !== history || chat.at(-1) !== item || task) return;
      item.debug?.record('context.compacted', { manual: true, before: history.length, after: next.length });
      if (item.debug && item.debug.recording !== 'off') (item.contexts ??= []).push(history);
      item.messages = next;
      if (item.usage) delete item.usage.totalTokens;
      composer.refreshUsage();
      ctx.ui.toast(msg.createMode.compacted);
    } catch (error) {
      ctx.ui.toast(error.message.replaceAll(loadAPI().apiKey || '\0', '[key]'));
    } finally {
      compacting = false;
    }
  }
  const isVideo = file => file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v|ogv)$/i.test(file.name);
  async function attach(files, editIndex, field) {
    if (locked() || task || uploading) return;
    uploading = new AbortController();
    const { signal } = uploading;
    const batch = [...files];
    controls();
    try {
      let projectFiles = [];
      if (field === upload) projectFiles = batch;
      else if (!field && !chat.binding && editIndex == null) {
        projectFiles = batch.filter(file => !isVideo(file) && !/^image\/(png|jpeg|webp|gif)$/.test(file.type) && !/\.(png|jpe?g|gif|webp)$/i.test(file.name));
      }
      const paths = projectFiles.length ? await importAttachments(await boundProject(), projectFiles, signal) : [];
      if (!batch.length) batch.push(null);
      let next = 0;
      for (const source of batch) {
        signal.throwIfAborted();
        if (source === projectFiles[next]) {
          selectFile(paths[next++]);
          continue;
        }
        const video = source && isVideo(source);
        const captures = !source || video || editIndex != null
          ? await captureReferences({
              live: runtime(), binding: chat.binding, file: source, isVideo: video, signal,
              previous: attachments[editIndex]?.frame.reference,
              history: [...messages.querySelectorAll('.notebook-output-image img')].filter(img => img.naturalWidth).reverse(),
            })
          : [{ file: source, reference: { kind: 'photo', name: source.name } }];
        signal.throwIfAborted();
        for (const { file, reference, original } of captures) {
          const frame = imageBytes({ data: new Uint8Array(await file.arrayBuffer()) });
          frame.reference = reference;
          const { image } = await viewImage(frame.data, 720);
          signal.throwIfAborted();
          const item = { id: file.name + '-' + randomUUID(), file, frame, preview: image, original: original ?? file };
          if (editIndex == null) attachments.push(item);
          else attachments[editIndex] = item;
        }
      }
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
  form.onclick = (event) => {
    const removal = event.target.closest('[data-remove-media]');
    if (removal && !task) {
      attachments = attachments.filter((media) => media.id !== removal.dataset.removeMedia);
      controls();
    }
  };
  for (const field of [picker, upload]) field.onchange = () => {
    if (field.files.length) attach(field.files, undefined, field);
    field.value = '';
  };
  input.host.addEventListener(
    'paste',
    (event) => {
      if (!task && event.clipboardData.files.length) {
        event.stopImmediatePropagation();
        event.preventDefault();
        attach(event.clipboardData.files);
      }
    },
    true,
  );
  node.ondragover = (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (!locked() && !task) node.classList.add('is-dropping');
  };
  node.ondragleave = (event) => {
    if (!node.contains(event.relatedTarget)) node.classList.remove('is-dropping');
  };
  node.ondrop = (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    node.classList.remove('is-dropping');
    if (event.dataTransfer.files.length) attach(event.dataTransfer.files);
  };
  let cancelEdit;
  function edit(item, user, trigger) {
    if (locked()) return;
    if (task || uploading) return;
    cancelEdit?.();
    const editor = element('form', 'agent-editor');
    const field = draftField(element('div', 'agent-field'), (message) => runtime()?.ui.toast(message));
    field.value = item.prompt;
    field.placeholder = msg.createMode.editPrompt;
    const buttons = element('div', '');
    const cancel = button(msg.createMode.cancel, Close, () => cancelEdit());
    buttons.append(cancel);
    buttons.insertAdjacentHTML('beforeend', sendButton(false));
    const send = buttons.lastElementChild;
    editor.append(field.host);
    showFiles(editor, item);
    editor.append(buttons);
    user.append(editor);
    cancelEdit = () => {
      field.destroy();
      editor.remove();
      cancelEdit = undefined;
      trigger.focus({ preventScroll: true });
    };
    field.host.addEventListener('draftchange', () => {
      send.disabled = !field.value.trim() && !isGiftCode(field.value) && !item.paths.length;
    });
    field.host.addEventListener(
      'keydown',
      (event) => {
        if (event.target.closest('.rich-tools')) return;
        if (event.isComposing || event.shiftKey || !['Enter', 'Escape'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') cancelEdit();
        else send.click();
      },
      true,
    );
    editor.onsubmit = (event) => {
      event.preventDefault();
      if (send.disabled) return;
      return dispatchDraft(field, item);
    };
    field.focus();
    editor.scrollIntoView({ block: 'nearest' });
  }
  function changes(item, box) {
    showChanges(item, box, async () => {
      const current = runtime();
      if (
        anyEditing() ||
        !(await ask(msg.createMode.undoTurn, msg.createMode.undoConfirm, msg.createMode.undoTurn))
      )
        return;
      try {
        const { resolveProject } = await import('./tree.js');
        await undoChanges(
          item.diff,
          resolveProject,
          () => !anyEditing() && current === runtime() && !current.status().busy,
        );
        current.permission.revoke();
        item.debug?.record('workspace.undo');
        item.undone = true;
        delete item.diff;
        item.messages?.push({
          role: 'user',
          content:
            'Workspace files restored to the start of the last turn. Runtime state and external effects were not reverted.',
        });
        render();
      } catch (error) {
        current.ui.toast(error.message);
      }
    });
  }
  let task,
    shown = false;
  const configure = () => openSettings('models');
  const heading = element('strong', 'agent-title');
  const subject = element('span', '');
  const tags = element('small', 'chat-tags');
  const global = element('span', 'cr-badge');
  const example = element('span', 'chat-example');
  const full = element('span', 'cr-badge');
  const short = element('span', 'cr-badge');
  example.append(full, short);
  tags.append(global, example);
  const fitExample = new ResizeObserver(() => {
    example.classList.toggle('is-short', full.offsetWidth > example.clientWidth);
  });
  fitExample.observe(example);
  fitExample.observe(full);
  const rua = element('span', 'cr-badge', 'RUA');
  heading.append(subject, rua, tags);
  const exportChat = button(msg.createMode.exportChat, Download, async () => {
    const conversation = chat,
      id = activeId;
    try {
      const { debugFile } = await import('./debug-export.js');
      const name = id.replace(/[^a-zA-Z0-9_-]/g, '-');
      download('lite-' + name + '-' + Date.now() + '.zip', debugFile(conversation, id, loadAPI().apiKey));
    } catch (error) {
      runtime()?.ui.toast(error.message);
    }
  });
  exportChat.classList.add('agent-export');
  exportChat.append(element('span', '', msg.createMode.exportChat));
  header.append(heading, badges, exportChat);
  function indicators() {
    rua.hidden = !chat.binding;
    if (chat.binding) {
      const active = chat.robots?.has(chat.binding.id);
      rua.classList.toggle('is-idle', !active);
      rua.title = locale === 'zh' ? (active ? '控制中' : '空闲') : active ? 'In control' : 'Idle';
    }
    if (task) updateSend();
    updateBadges(badges, chat, runtime()?.status().backend, node);
    menus.updateHistory();
  }
  function visible(conversation) {
    return chat === conversation && !node.hidden && node.isConnected && !document.hidden;
  }
  function markRead() {
    if (chat.unread && visible(chat)) {
      chat.unread = false;
      indicators();
    }
  }
  document.addEventListener('visibilitychange', markRead);
  function updateSubject() {
    const topic = chat[0]?.subject || (chat[0]?.prompt ?? input.value).trim().slice(0, 64);
    if (activeId === bridgeId) {
      subject.textContent = title();
      heading.title = runtime().project.id;
      return;
    }
    subject.textContent = chat.binding?.id || topic || msg.createMode.newChat;
    heading.title = chat.binding
      ? [chat.binding.id, topic].filter(Boolean).join(' · ')
      : subject.textContent + ' · /workspace/' + directory();
  }
  function updateTitle() {
    exportChat.disabled = !chat.length;
    if (exportChat.title !== msg.createMode.exportChat) {
      exportChat.title = exportChat.lastChild.textContent = msg.createMode.exportChat;
      exportChat.setAttribute('aria-label', exportChat.title);
    }
    updateSubject();
    tags.hidden = !!chat.binding || activeId === bridgeId;
    global.hidden = !chat.length;
    global.textContent = msg.createMode.globalTag;
    if (!chat.binding) {
      const scene = sceneEntry(directory());
      const code = scene ? scene.id[0] + scene.number : directory();
      short.textContent = '@' + code;
      example.title = full.textContent = scene ? short.textContent + '-' + scene.title : short.textContent;
    }
    indicators();
  }
  const menus = chatControls(header, actions, (previousId) => {
    hideCommands();
    if (chat !== turns()) {
      if (chat.binding) runtime()?.warmRua?.();
      uploading?.abort();
      uploading = null;
      if (!chat.length && input.value && input.value !== chat.draft) chat.activity = Date.now();
      chat.draft = input.value;
      chat.attachments = attachments;
      if (
        previousId !== bridgeId &&
        !chat.binding &&
        !chat.length &&
        !chat.draft &&
        !attachments.length &&
        conversations.get(previousId) === chat
      )
        resetChat(previousId);
      chat = turns();
      composer.refresh();
      task = chat.task;
      input.value = chat.draft ?? '';
      attachments = chat.attachments ?? [];
      if (visible(chat)) chat.unread = false;
      for (const panel of node.querySelectorAll('.cr-request')) panel.hidden = panel !== chat.request;
    }
    render(true);
  });
  const composer = createComposerControls({ actions, configure });
  const top = element('div', 'chat-top');
  top.append(header, menus.shortcuts);
  node.append(top);
  node.insertAdjacentHTML('beforeend', edgeViewport('agent-stream', ''));
  node.lastElementChild.prepend(messages);
  observeScrollEdges(messages, top);
  const hint = element('div', 'bridge-hint');
  const pause = element('div', 'bridge-pause');
  pause.innerHTML = renderGlyph(Terminal, 16);
  pause.append(element('span', ''));
  node.append(hint, pause, form);
  let firstVisit = true, showHint = false, hintLanguage;
  function setupHint() {
    hint.hidden = !showHint || bridge.connected || modelConfigured(loadAPI());
    if (hint.hidden || hintLanguage === locale) return;
    hintLanguage = locale;
    const t = msg.settings;
    const close = button(t.close, Close, () => {
      showHint = false;
      hint.hidden = true;
    });
    const copy = button(t.bridgeSend, Copy, () => copyBridgePrompt(copy), t.bridgeSend);
    const links = element('div', 'bridge-links');
    links.append(button(t.bridgeModel, Brain, configure, t.bridgeModel), copy);
    hint.replaceChildren(close, element('strong', '', t.bridgeNotice), element('p', '', t.bridgeAlternative), links);
  }
  observeAPI(setupHint);
  function connectionPage() {
    const t = msg.settings;
    const panel = element('section', 'cr-welcome bridge-info');
    const diagram = element('div', 'bridge-diagram');
    diagram.setAttribute('aria-hidden', 'true');
    const terminal = element('div', 'bridge-icon');
    terminal.innerHTML = renderGlyph(Terminal, 29, { strokeWidth: 3 });
    diagram.append(terminal, element('i', ''), createWordmark());
    const summary = element('div', 'bridge-summary');
    summary.append(element('h2', '', bridgeTitle()), element('p', '', t.bridgeDetail));
    const end = button(t.bridgeDisconnect, LinkBreak, () => enableBridge(false), t.bridgeDisconnect);
    panel.append(diagram, summary, element('p', '', t.bridgeMode), end);
    for (const call of chat.cards?.values() ?? []) panel.append(entryCard(call));
    return panel;
  }
  function controls() {
    menus.refresh();
    form.inert = locked();
    form.hidden = activeId === bridgeId;
    pause.hidden = !locked() || activeId === bridgeId;
    if (!pause.hidden) pause.lastChild.textContent = bridgeTitle() + ' · ' + msg.settings.bridgeMode;
    node.classList.toggle('bridge-locked', locked());
    setupHint();
    updateTitle();
    composer.refreshUsage();
    input.placeholder = chat.binding ? msg.createMode.ruaPrompt(chat.binding.id) : msg.createMode.placeholder;
    shot.disabled = !!task || !!uploading;
    plus.title = chat.binding ? msg.studio.attach : msg.createMode.attach;
    plus.setAttribute('aria-label', plus.title);
    renderAttachments(form, attachments, !!task || !!uploading);
    let imageNumber = 0;
    form.querySelectorAll('[data-remove-media]').forEach((button, i) => {
      const attachment = attachments[i];
      if (!attachment.preview) return;
      const thumbnail = element('img', '');
      thumbnail.src = attachment.preview;
      thumbnail.alt = attachment.file.name;
      const number = ++imageNumber;
      if (!attachment.frame) return button.firstElementChild.replaceWith(thumbnail);
      const group = element('div', 'rua-reference');
      button.before(group);
      button.firstElementChild.remove();
      const { reference } = attachment.frame;
      const label = reference.seconds == null ? attachment.file.name : `${reference.name} · ${reference.seconds.toFixed(3)} s`;
      const mark = element('button', '');
      mark.type = 'button';
      mark.disabled = button.disabled;
      mark.title = `${number} · ${label}`;
      mark.setAttribute('aria-label', (locale === 'zh' ? '标注图片 ' : 'Mark image ') + number);
      mark.append(element('b', '', number), thumbnail);
      if (reference.seconds != null) mark.append(element('small', '', reference.seconds.toFixed(2) + ' s'));
      mark.onclick = () => attach([attachment.original], i);
      if (i) {
        const earlier = element('button', '');
        earlier.type = 'button';
        earlier.disabled = button.disabled;
        earlier.title = locale === 'zh' ? '向前移动' : 'Move earlier';
        earlier.setAttribute('aria-label', earlier.title);
        earlier.innerHTML = renderGlyph(Left, 14);
        earlier.onclick = () => {
          attachments.splice(i - 1, 0, ...attachments.splice(i, 1));
          controls();
        };
        group.append(earlier);
      }
      group.append(mark, button);
    });
    form.querySelectorAll('.studio-send').forEach((button) => button.remove());
    if (task) {
      actions.insertAdjacentHTML('beforeend', sendButton(true));
      form.querySelector('.studio-stop').onclick = () => stop();
    }
    actions.insertAdjacentHTML('beforeend', sendButton(false));
    updateSend();
  }
  function interruptsTask() {
    return task && !task.wake && (chat.binding || chat.robots?.values().next().value?.backend === 'real');
  }
  function updateSend() {
    const send = form.querySelector('.studio-send[type=submit]');
    let label = msg.studio.send;
    if (interruptsTask()) label = msg.createMode.interruptAndSend;
    else if (task && !chat.binding) label = msg.createMode.steer;
    if (send.title !== label) {
      send.title = label;
      send.setAttribute('aria-label', label);
    }
    send.hidden = !!task && !input.value.trim();
    send.disabled = locked() || empty();
  }
  function responseActions(item, box) {
    const actions = element('div', 'agent-actions');
    if (item.answer.trim()) actions.append(copyButton(msg.createMode.copyAnswer, item.answer));
    if (!item.sender) {
      const retry = button(msg.createMode.retryTurn, Refresh, () => submit(item.prompt, item));
      retry.classList.add('agent-retry');
      retry.disabled = locked();
      actions.append(retry);
    }
    if (actions.childElementCount) box.append(actions);
  }
  function userMessage(item) {
    const user = element('article', 'studio-message user');
    const bubble = element('div', 'agent-prompt');
    const prompt = item.prompt ?? item.text;
    highlight(bubble, prompt);
    if (item.sender) bubble.prepend(element('strong', 'agent-sender', item.sender));
    if (item.userTask) bubble.append(taskQuote(item.userTask));
    if (item.photo) showFiles(bubble, { paths: ['photo'], previews: [item.photo] });
    const tools = element('div', 'agent-actions');
    const sent = new Date(item.sent);
    const time = element('time', '', sent.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }));
    time.dateTime = sent.toISOString();
    time.title = sent.toLocaleString(locale);
    tools.append(time, copyButton(msg.createMode.copyPrompt, prompt));
    if (item.state) {
      const status = element('span', 'agent-delivery', msg.createMode[item.state]);
      if (item.state === 'queued')
        item.update = (state) => {
          item.state = state;
          status.textContent = msg.createMode[state];
        };
      tools.append(status);
    } else if (!item.sender) {
      showFiles(bubble, item);
      const change = button(msg.createMode.editPrompt, Edit, () => edit(item, user, change));
      change.classList.add('agent-change');
      change.disabled = locked();
      tools.append(change);
    }
    user.append(bubble, tools);
    return user;
  }
  function message(item, conversation = chat) {
    const user = userMessage(item);
    const turn = element('section', 'agent-turn');
    if (conversation === chat) messages.append(user, turn);
    const flow = timeline(turn, item, userMessage, conversation.binding, () => follow(conversation));
    function finish() {
      const box = flow.finish();
      if (item.error) box.append(element('p', 'cr-error', item.error));
      changes(item, box);
      responseActions(item, box);
    }
    if (item.elapsed != null) finish();
    return { ...flow, user, turn, bubble: user.firstElementChild, finish };
  }
  let leaving;
  function render(switching = false) {
    cancelEdit?.();
    controls();
    if (!switching || motion.reduced() || !visible(chat) || !messages.offsetHeight) return renderMessages();
    if (leaving) return;
    messages.inert = true;
    leaving = messages.animate([{ opacity: 1 }, { opacity: 0, translate: '0 -6px' }], {
      duration: 115,
      easing: 'ease-in',
      fill: 'forwards',
    });
    leaving.onfinish = renderMessages;
  }
  function renderMessages() {
    if (leaving) {
      leaving.onfinish = null;
      leaving.cancel();
      leaving = null;
      messages.inert = false;
    }
    following = true;
    messages.replaceChildren();
    if (activeId === bridgeId) messages.append(connectionPage());
    else if (!chat.length) {
      messages.append(
        welcome(title(), chat.binding ? null : runtime()?.motion?.welcome, input, chat.binding),
      );
    } else
      for (const item of chat) {
        if (item === task?.item) messages.append(task.view.user, task.view.turn);
        else message(item);
      }
    if (chat.binding && task) syncPreviews(messages);
    messages.scrollTop = chat.length ? messages.scrollHeight : 0;
  }
  function finish(turn, error) {
    const { item, view, conversation } = turn;
    if (conversation.task !== turn) return;
    if (turn.diff && turn.diff === finishChanges()) {
      item.diff = turn.diff;
      if (turn.diff.size) item.changes = new Map(turn.diff);
    }
    cancelAnimationFrame(turn.frame);
    for (const call of item.calls)
      if (!call.result) {
        delete call.planned;
        call.failed = true;
        call.result = error || msg.createMode.interrupted;
        finishActivity(call);
        turn.updates.get(call)?.();
      }
    if (conversation.binding && error) item.outcome = turn.cancelled ? 'stopped' : 'interrupted';
    item.debug?.record('turn.end', {
      cancelled: turn.cancelled,
      reason: item.reason,
      outcome: item.outcome,
      error,
    });
    item.error = error;
    item.elapsed = Math.round((Date.now() - item.sent) / 1000);
    view.finish();
    for (const note of item.notes) {
      if (note.state === 'queued') note.update('unsent');
      delete note.update;
    }
    const unsent = item.notes.filter((n) => !n.sender && n.state === 'unsent').map((n) => n.text);
    if (unsent.length) {
      const draft = [...unsent, chat === conversation ? input.value : conversation.draft]
        .filter(Boolean)
        .join('\n');
      if (chat === conversation) input.value = draft;
      else conversation.draft = draft;
    }
    delete conversation.task;
    conversation.robots.clear();
    conversation.unread = !turn.cancelled && !visible(conversation);
    if (conversation.unread) conversation.activity = Date.now();
    if (chat !== conversation) return menus.updateHistory();
    task = null;
    controls();
    if (following) messages.scrollTop = messages.scrollHeight;
  }
  function stop(turn = task, reason) {
    if (!turn) return;
    turn.cancelled = true;
    turn.controller.abort();
    runtime()?.endAgentTask?.(turn.controller.signal);
    finish(turn, msg.createMode.agentStopped + (reason ? ' · ' + reason : ''));
  }
  function stopAll({ except, keepGlobal, reason } = {}) {
    uploading?.abort();
    uploading = null;
    for (const conversation of conversations.values()) {
      if (!conversation.task || conversation.task.controller.signal === except) continue;
      if (!conversation.binding && keepGlobal?.(conversation)) continue;
      stop(conversation.task, reason);
    }
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    if (locked() || empty()) return;
    const code = decodeCode(input.value);
    const slash = input.value.trim().match(/^\/([a-z]*)(?:\s+([\s\S]*))?$/i);
    if (slash && !isGiftCode(code)) {
      const [, name, draft] = slash;
      if (draft && !/^(rua|new)$/i.test(name)) return runtime().ui.toast(msg.createMode.unknownCommand);
      if (command(name.toLowerCase(), draft) === false) return;
      if (draft) send(draft);
      return;
    }
    return dispatchDraft(input, null, code);
  };
  async function dispatchDraft(field, editing, code = decodeCode(field.value)) {
    const draft = field.value;
    if (/^\/stop$/i.test(draft)) {
      if (!editing) return command('stop');
      cancelEdit();
      return stop();
    }
    if (isGiftCode(code)) {
      const owner = chat,
        editor = cancelEdit;
      const redeemed = await redeemGift(code, loadAPI(), runtime().ui.toast);
      if (owner !== chat) {
        if (redeemed && !editing && owner.draft === draft) delete owner.draft;
        return;
      }
      if ((editing && editor !== cancelEdit) || field.value !== draft) return;
      if (redeemed === undefined) return;
      if (redeemed) {
        if (editing) cancelEdit();
        else {
          input.value = '';
          controls();
        }
        return;
      }
    }
    return editing ? submit(draft, editing) : send(draft);
  }
  function send(draft) {
    if (locked()) return;
    if (!task) return submit(draft);
    const text = draft.trim();
    if (!text) return;
    if (interruptsTask()) {
      stop();
      return submit(text);
    }
    following = true;
    enqueue(task, { text });
    input.value = '';
    controls();
  }
  function enqueue(turn, note) {
    const { item, view } = turn;
    const entry = {
      ...note,
      state: 'queued',
      sent: Date.now(),
      at: item.answer.length,
      after: item.calls.length,
    };
    item.debug?.record('message.queued', { sent: entry.sent, sender: entry.sender, text: entry.text });
    item.notes.push(entry);
    view.note(entry);
    turn.wake?.(entry);
    follow(turn.conversation);
  }
  function ruaSession({ action, robot, text, photo }, sender = 'Agent', userTask) {
    const live = runtime();
    const { backend, robots, ready, switching } = live.status();
    if (!ready || switching) throw Error('Robot runtime unavailable');
    const status = (c) => (c.task?.wake ? 'sleeping' : c.task ? 'running' : 'idle');
    const lookup = (id) => {
      const target = conversations.get(ruaId(id, backend));
      if (
        !target ||
        target.binding.project !== live.project.id ||
        !robots.some((r) => r.id === id && r.identity === target.binding.identity)
      )
        throw Error('RUA unavailable: ' + id);
      return target;
    };
    if (action === 'list') return robots.map(({ id }) => ({ id, backend, status: status(lookup(id)) }));
    const target = lookup(robot);
    if (action === 'read')
      return {
        robot,
        backend,
        status: status(target),
        turns: target.slice(-5).map((item) => ({
          sender: item.sender ?? 'user',
          prompt: item.prompt,
          userTask: item.userTask,
          answer: item.answer,
          outcome: item.outcome,
          error: item.error,
          notes: item.notes.map((n) => ({ sender: n.sender ?? 'user', text: n.text, userTask: n.userTask })),
        })),
      };
    if (action === 'stop') {
      target.task?.stop();
      return { robot, status: status(target) };
    }
    if (action !== 'send' || !text?.trim()) throw Error('Expected a message');
    const config = composer.config(target);
    if (!modelConfigured(config)) throw Error('Configure a model first');
    if (target.task) enqueue(target.task, { text, sender, photo, userTask });
    else void launch(target, text, config, [], { sender, photo, userTask });
    return { robot, status: status(target) };
  }
  async function submit(draft, editing) {
    if (locked() || task || uploading) return;
    if (leaving) renderMessages();
    const project = activeProject();
    if (chat.binding) {
      const { backend, robots } = runtime().status();
      const { id, identity } = chat.binding;
      if (
        backend !== chat.binding.backend ||
        project.id !== chat.binding.project ||
        !robots?.some((r) => r.id === id && r.identity === identity)
      )
        return runtime().ui.toast(msg.createMode.ruaUnavailable);
    }
    const prompt = draft.trim() || msg.createMode.attachmentPrompt,
      config = composer.config(chat);
    if (!modelConfigured(config)) {
      configure();
      return;
    }
    let pending = attachments;
    if (editing) {
      pending =
        editing.photos ??
        editing.paths.map((id) => {
          const [, , folder, ...parts] = id.split('/');
          return { id, folder, path: parts.join('/') };
        });
      const branch = chat.slice(0, chat.indexOf(editing));
      branch.modelChoice = chat.modelChoice;
      if (chat.binding) {
        branch.binding = chat.binding;
        branch.keyik = chat.keyik;
      }
      branch.media = mediaThrough(chat.media, branch.length);
      const id = chat.binding ? activeId : randomUUID();
      conversations.set(id, branch);
      chooseChat(id, directory());
      chat = branch;
      render();
    } else {
      cancelEdit?.();
      attachments = [];
      delete chat.draft;
      delete chat.attachments;
      input.value = '';
    }
    return launch(chat, prompt, config, pending, { editing });
  }
  async function launch(conversation, prompt, config, pending, { editing, sender, photo, userTask }) {
    if (bridge.connected && !conversation.binding) return;
    const project = activeProject();
    const focused = chat === conversation;
    if (focused) {
      messages.querySelector('.cr-welcome')?.remove();
      for (const group of messages.querySelectorAll('.agent-steps[open]')) group.open = false;
      for (const toggle of messages.querySelectorAll('.agent-duration[aria-expanded=true]')) toggle.click();
      messages.querySelector('.agent-diff')?.remove();
    }
    const item = {
      prompt,
      sender,
      userTask,
      photo,
      sent: Date.now(),
      directory: conversation.binding?.project ?? directory(),
      paths: [],
      scene: project.id,
      backend: runtime().status().backend,
      calls: [],
      notes: [],
      answer: '',
    };
    if (conversation.binding) {
      item.executions = [];
      item.skills = conversation.at(-1)?.skills;
      item.keyik = !!conversation.keyik;
    }
    item.model = config.model;
    item.debug = startDebug(conversation);
    item.debug?.record('turn.start', { model: config.model, editing: !!editing });
    conversation.push(item);
    conversation.activity = item.sent;
    const agent = import('./agent.js');
    if (!conversation.binding && conversation.length === 1) {
      void agent
        .then(({ generateTitle }) => generateTitle(config, item))
        .then((subject) => {
          if (!subject || !runtime()) return;
          item.subject = subject;
          if (chat[0] === item) updateTitle();
          else menus.updateHistory();
        })
        .catch((error) => runtime()?.ui.toast(error.message.replaceAll(config.apiKey, '[key]')));
    }
    const diff = conversation.binding ? null : beginChanges(!anyEditing());
    const view = message(item, conversation);
    conversation.robots = new Map();
    const turn = (conversation.task = {
      item,
      view,
      conversation,
      diff,
      stop: (reason) => stop(turn, reason),
      controlError: (text) => enqueue(turn, { sender: 'Runtime', text }),
      changed: indicators,
      controller: new AbortController(),
      updates: new Map(),
    });
    const { signal } = turn.controller;
    if (focused) {
      task = turn;
      following = true;
      controls();
      messages.scrollTop = messages.scrollHeight;
    } else menus.updateHistory();
    function report(name, args, toolCallId) {
      const hint =
        args.command ||
        (Array.isArray(args.activate) && args.activate.join(', ')) ||
        args.query ||
        args.action ||
        args.id ||
        args.camera ||
        args.panel;
      const call = {
        name,
        toolCallId,
        at: item.answer.length,
        path: args.path,
        hint: String(hint ?? '').slice(0, 160),
        code:
          conversation.binding && typeof args.code === 'string'
            ? args.code
            : String(args.source || args.code || args.command || JSON.stringify(args, null, 2)).slice(
                0,
                2500,
              ),
        result: '',
      };
      item.calls.push(call);
      const render = view.operation(call);
      let frame;
      const update = () => {
        cancelAnimationFrame(frame);
        frame = undefined;
        render();
      };
      turn.updates.set(call, update);
      follow(conversation);
      const doneCall = (output, failed, card, frames) => {
        if (conversation.task !== turn) return;
        turn.updates.delete(call);
        delete call.planned;
        Object.assign(call, { card, frames, result: output, failed });
        finishActivity(call);
        update();
        view.resume();
        follow(conversation);
      };
      doneCall.source = (code) => {
        call.code = code;
        schedule();
      };
      function schedule() {
        frame ??= requestAnimationFrame(() => {
          update();
          follow(conversation);
        });
      }
      doneCall.progress = (value) => {
        if (conversation.task !== turn) return;
        if (conversation.binding) {
          item.debug?.record('rua.activity', { toolCallId, ...value });
          recordActivity(call, value);
        } else call.progress = value;
        schedule();
      };
      if (conversation.binding) {
        doneCall.progress.motion = (outcome) => {
          const step = call.steps?.at(-1);
          if (step?.method !== 'launch') return;
          step.motion = 'running';
          outcome.then((event) => {
            completeMotion(step, event);
            update();
          });
        };
        doneCall.progress.reserve = (sizes) => {
          if (conversation.task !== turn) return;
          call.planned = sizes;
          schedule();
        };
        doneCall.progress.frame = (image) => {
          if (conversation.task !== turn) return;
          if (call.planned?.length) call.planned = call.planned.slice(1);
          (call.frames ??= []).push(image);
          schedule();
        };
      }
      return doneCall;
    }
    try {
      const workspaces = new Map();
      for (const { folder } of pending) {
        if (!folder) continue;
        if (!workspaces.has(folder)) workspaces.set(folder, await boundProject(folder));
        signal.throwIfAborted();
      }
      if (pending.length) {
        if (pending.some(a => a.frame)) item.photos = pending;
        item.attachments = pending.map(({ id, folder, path, frame, file }) => ({
          id,
          name: file?.name ?? path,
          data: frame?.data ?? workspaces.get(folder).files.get(path),
          mediaType: frame?.mediaType ?? file?.type,
          reference: frame?.reference,
        }));
      }
      const images = photo
        ? [photo]
        : pending.flatMap(
            ({ folder, path, frame }) => frame ?? attachmentImages(workspaces.get(folder), [path]),
          );
      item.previews = await Promise.all(
        pending.map(async (attachment) => {
          if (attachment.frame) return attachment.preview;
          const bytes = workspaces.get(attachment.folder).files.get(attachment.path);
          if (!images.some((part) => part.data === bytes)) return null;
          if (attachment.bytes === bytes && attachment.preview) return attachment.preview;
          return (await viewImage(bytes, 720)).image;
        }),
      );
      signal.throwIfAborted();
      item.paths = pending.map(a => a.frame ? a.file.name : a.id);
      showFiles(view.bubble, item);
      const [{ runAgent }, settings] = await Promise.all([
        agent,
        composer.withReasoning(config, !!conversation.binding),
      ]);
      signal.throwIfAborted();
      function usage({ totalTokens, inputTokens, outputTokens }) {
        item.usage = {
          totalTokens,
          input: inputTokens == null ? undefined : (item.usage?.input || 0) + inputTokens,
          output: outputTokens == null ? undefined : (item.usage?.output || 0) + outputTokens,
          model: config.model,
          baseUrl: config.baseUrl,
        };
        if (chat === conversation) composer.refreshUsage();
      }
      await runAgent(
        { item, chat: conversation, images, usage, selected: selectedSkills(prompt) },
        settings,
        signal,
        report,
        (delta) => {
          item.answer += delta;
          if (!turn.frame)
            turn.frame = requestAnimationFrame(() => {
              turn.frame = null;
              view.markdown();
              follow(conversation);
            });
        },
      );
      signal.throwIfAborted();
      finish(
        turn,
        item.reason === 'length'
          ? msg.createMode.truncated
          : item.reason === 'content-filter'
            ? msg.createMode.filtered
            : item.reason !== 'stop'
              ? msg.createMode.interrupted
              : item.final?.trim() || item.outcome
                ? null
                : msg.createMode.noReply,
      );
    } catch (error) {
      if (signal.aborted) return;
      turn.controller.abort(error);
      if (chat === conversation && !editing && pending.length && !item.paths.length) {
        attachments = pending;
        if (!input.value) input.value = prompt;
      }
      const request = error.responseHeaders?.['x-request-id'];
      const message = [error.statusCode && 'HTTP ' + error.statusCode, error.message || error, request]
        .filter(Boolean)
        .join(' · ');
      finish(turn, message.replaceAll(config.apiKey, '[key]').slice(0, 500));
    }
  }
  input.host.addEventListener('draftchange', () => {
    updateSend();
    if (!chat.binding && !chat.length) updateSubject();
    if (chat.binding && !task) runtime()?.warmRua(input.value.trim() ? chat.binding : undefined);
  });
  input.host.addEventListener(
    'keydown',
    (event) => {
      if (event.target.closest('.rich-tools')) return;
      if (!event.defaultPrevented && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        form.requestSubmit();
      }
    },
    true,
  );
  function local() {
    if (bridge.connected && activeId !== bridgeId) menus.activate(bridgeId);
  }
  let previousGlobal;
  function syncConnection() {
    if (!runtime()) return;
    if (bridge.connected === conversations.has(bridgeId)) {
      if (bridge.connected) {
        const heading = messages.querySelector('.bridge-summary h2');
        if (heading && heading.textContent !== bridgeTitle()) heading.textContent = bridgeTitle();
        controls();
      }
      return;
    }
    if (bridge.connected) {
      conversations.set(bridgeId, Object.assign([], { robots: new Map() }));
      for (const conversation of conversations.values()) {
        if (!conversation.binding) conversation.task?.stop();
      }
      showHint = false;
      if (!chat.binding) {
        previousGlobal = activeId;
        return local();
      }
    } else {
      if (activeId === bridgeId) {
        if (conversations.has(previousGlobal) && directories.get(previousGlobal) === runtime().project.id)
          menus.activate(previousGlobal);
        else menus.newChat();
      }
      resetChat(bridgeId);
      previousGlobal = undefined;
    }
    if (chat.binding) controls();
    else render();
  }
  observeBridge(syncConnection);
  function refresh() {
    if (!runtime()) return;
    if (bridge.connected !== conversations.has(bridgeId)) syncConnection();
    menus.robots();
    if (!task) render();
    else controls();
  }
  window.addEventListener('languagechange', refresh);
  render();
  return {
    node,
    local(call) {
      local();
      if (!call || activeId !== bridgeId) return;
      chat.cards ??= new Map();
      const { scene, path, id } = call.card;
      chat.cards.set(JSON.stringify([scene, path ?? id]), call);
      renderMessages();
      messages.scrollTop = messages.scrollHeight;
    },
    stop: stopAll,
    ruaSession,
    async sleep(conversation, signal) {
      const turn = conversation.task;
      signal.throwIfAborted();
      if (!turn || turn.controller.signal !== signal) throw Error('RUA turn ended');
      let incoming = turn.item.notes.find((n) => n.state === 'queued');
      if (!incoming) {
        const { promise, resolve } = Promise.withResolvers();
        turn.wake = resolve;
        indicators();
        signal.addEventListener('abort', resolve, { once: true });
        incoming = await promise;
        signal.removeEventListener('abort', resolve);
        delete turn.wake;
        indicators();
        signal.throwIfAborted();
      }
      incoming.wake = true;
      return 'Awake. Read the incoming message before continuing.';
    },
    requestPanel(title, done, conversation) {
      const panel = requestPanel(form, title, (value) => {
        delete conversation.request;
        done(value);
      });
      conversation.request = panel.dialog;
      panel.dialog.hidden = conversation !== chat;
      return panel;
    },
    newChat: menus.newChat,
    running: () => !!task,
    refresh,
    suggest(text, general = false) {
      if (bridge.connected && (general || !chat.binding)) return local();
      if (directory() !== runtime().project.id || (general && chat.binding)) menus.newChat();
      if (text && input.value.trim() !== text) {
        input.value = [input.value.trimEnd(), text].filter(Boolean).join('\n');
        input.host.dispatchEvent(new Event('draftchange'));
      }
      input.focus();
    },
    show() {
      if (firstVisit) {
        firstVisit = false;
        showHint = !bridge.connected && !modelConfigured(loadAPI());
        setupHint();
      }
      markRead();
      void input.load();
      if (!shown) {
        shown = true;
        composer.open();
      }
      if (following && chat.length) messages.scrollTop = messages.scrollHeight;
    },
    backend() {
      menus.robots();
      menus.refresh();
      indicators();
    },
  };
}
