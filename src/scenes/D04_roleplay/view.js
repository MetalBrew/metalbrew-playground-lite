import Microphone from '@icon-park/svg/es/icons/Microphone';
import Video from '@icon-park/svg/es/icons/VideoOne';
import Pause from '@icon-park/svg/es/icons/PauseOne';
import PlayCycle from '@icon-park/svg/es/icons/PlayCycle';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Reset from '@icon-park/svg/es/icons/Refresh';
import Edit from '@icon-park/svg/es/icons/FileEditing';
import { roleCatalog } from './catalog.js';
import Settings from '@icon-park/svg/es/icons/SettingTwo';
import Left from '@icon-park/svg/es/icons/Left';
import Robot from '@icon-park/svg/es/icons/Robot';
import { setPressed } from '../../ui/choice-state.js';
import Right from '@icon-park/svg/es/icons/Right';
import { executionPanel } from '../../create/rua/execution.js';
import { button, element } from '../../ui/controls.js';
import { robotAvatar } from '../../ui/robot-avatar.js';
import { glyph } from '../../ui/lite-icons.js';
import { edgeViewport, observeScrollEdges } from '../../ui/list.js';
import { openSettings } from '../../ui/settings.js';
import { listModels } from '../../authoring/api.js';
import { loadAPI, modelConfigured, observeAPI } from '../../authoring/api-config.js';
import { composer, sendButton, insertStudioLibrary } from '../../authoring/panels.js';
import { t } from '../../workshop/common.js';
import { locale } from '../../locales/index.js';
import './style.css';

export function view(panels, host) {
  const title = t('项目会话', 'Session');
  const root = insertStudioLibrary(panels.interaction, title, '');
  root.id = 'role-library';
  root.classList.add('is-rua');
  panels.library = root;
  panels.libraryTitle = title;
  panels.libraryIcon = Robot;
  const catalog = roleCatalog(panels.interaction, host);
  const head = element('div', 'role-head');
  const heading = element('strong', 'role-heading');
  const back = button(t('返回项目', 'Back to projects'), Left, host.back);
  const edit = button(t('编辑人设', 'Edit persona'), Edit, () => host.edit());
  head.append(back, robotAvatar('var(--accent-ink)'), heading, edit);
  const tabs = element('div', 'role-tabs segmented choice-group');
  tabs.role = 'group';
  tabs.ariaLabel = t('项目内容', 'Project views');
  const kiosk = element('section', 'role-kiosk');
  const stream = element('div', 'role-stream');
  const about = element('div', 'role-about');
  about.innerHTML = edgeViewport('role-details', '<section class="role-info"></section>');
  const info = about.querySelector('.role-info');
  const uninfo = observeScrollEdges(info);
  const pages = [stream, kiosk, about];
  const buttons = [t('会话', 'Chat'), 'Kiosk', t('简介', 'About')].map((name, i) =>
    button(name, null, () => switchTab(i)),
  );
  for (const tab of buttons) tab.className = '';
  tabs.append(...buttons);
  function switchTab(active) {
    pages.forEach((page, i) => {
      setPressed(buttons[i], i === active);
      page.hidden = i !== active;
    });
  }
  const controls = element('div', 'role-controls');
  const status = element('span', 'role-status');
  status.role = 'status';
  const start = button(t('开始会话', 'Start session'), Microphone, host.voice);
  start.className = 'role-start';
  const cam = button(t('摄像头', 'Camera'), Video, host.camera);
  const reset = button(t('重置', 'Reset'), Reset, host.reset);
  const settings = button(t('Live 设置', 'Live settings'), Settings, () => openSettings('models', 'live'));
  const apply = button(t('应用编辑', 'Apply edits'), null, host.reset);
  apply.hidden = true;
  head.append(settings);
  controls.append(status, cam, reset, start);
  root.replaceChildren(head, tabs, apply, stream, kiosk, about, controls);
  stream.insertAdjacentHTML(
    'beforeend',
    edgeViewport('role-scroll', '<div class="studio-messages" role="log"></div>'),
  );
  const messages = root.querySelector('.studio-messages');
  const unscroll = observeScrollEdges(messages);
  const video = element('video', 'role-camera');
  video.autoplay = video.playsInline = video.muted = video.hidden = true;
  const audio = element('audio', '');
  audio.autoplay = true;
  stream.append(video, audio);
  const track = element('div', 'role-actions');
  const field = t('发给 Live，角色将用语音回复…', 'Type here for a spoken reply…');
  stream.insertAdjacentHTML(
    'beforeend',
    composer(
      `<input placeholder="${field}" aria-label="${field}" maxlength="300" autocomplete="off" required>`,
      sendButton(false),
    ),
  );
  const form = stream.querySelector('form'),
    input = form.querySelector('input');
  form.hidden = true;
  const modelField = element(
    'label',
    'role-model-field',
    t('后台推理模型 · 低推理', 'Background model · low effort'),
  );
  const model = element('input', 'role-model');
  model.ariaLabel = model.title = t('推理模型 · 默认低推理', 'Reasoning model · low effort by default');
  const options = element('datalist', '');
  options.id = 'role-models';
  model.setAttribute('list', options.id);
  let provider, available, request;
  function models(event) {
    const config = loadAPI();
    if (provider?.baseUrl !== config.baseUrl || provider?.apiKey !== config.apiKey) {
      request?.abort();
      request = available = null;
      model.value = '';
      provider = config;
    }
    if (event?.detail instanceof Map) available = event.detail;
    const ids = new Set(available?.keys());
    if (config.model) ids.add(config.model);
    model.placeholder = config.model || t('推理模型', 'Reasoning model');
    options.replaceChildren(...[...ids].sort().map((id) => new Option(id, id)));
  }
  models();
  const unwatch = observeAPI(models);
  model.onfocus = async () => {
    models();
    const config = loadAPI();
    if (available || request || !modelConfigured(config)) return;
    const current = (request = new AbortController());
    try {
      const result = await listModels(config, AbortSignal.any([current.signal, AbortSignal.timeout(15000)]));
      if (!current.signal.aborted) {
        available = result;
        models();
      }
    } catch {
      // Providers without model discovery still support a manually typed model ID.
    } finally {
      if (request === current) request = null;
    }
  };
  modelField.append(model, options);
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    if (host.send(input.value.trim())) input.value = '';
  };
  let pinned = true;
  messages.onscroll = () => {
    pinned = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 48;
  };
  function follow() {
    if (messages.childElementCount > 120) messages.firstChild.remove();
    if (pinned) messages.scrollTop = messages.scrollHeight;
  }
  const welcome = element('div', 'role-welcome');
  function line(role) {
    if (role !== 'error') welcome.remove();
    const row = element('article', 'studio-message ' + role);
    messages.append(row);
    return (text) => {
      row.textContent = text;
      follow();
    };
  }
  function trace(name, args) {
    welcome.remove();
    const { panel, header, title, showState } = executionPanel();
    showState('executing');
    header.className = 'rua-summary';
    const method =
      name === 'express'
        ? args.actions.map(actionLabel).join(' + ')
        : name === 'gesture'
          ? args.sequence.map((group) => group.map(actionLabel).join(' + ')).join(' → ') ||
            t('停止动作', 'Stop gesture')
          : toolNames[name]?.[locale];
    header.append(title, element('span', 'role-method', method || name));
    header.insertAdjacentHTML('beforeend', glyph(Right, 16));
    const body = element('pre', '', name + ' ' + JSON.stringify(args, null, 2));
    panel.append(header, body);
    messages.append(panel);
    follow();
    return (result, failed) => {
      body.textContent += '\n→ ' + JSON.stringify(result, null, 2);
      panel.classList.toggle('interrupted', !!failed);
      showState(failed ? 'interrupted' : 'completed');
      follow();
    };
  }
  const labels = {
    breathe: '呼吸',
    nod: '点头',
    shake: '摇头',
    wave: '挥手',
    bow: '鞠躬',
    listen: '倾听',
    talk: '说话',
    explain_left: '左手讲解',
    explain_right: '右手讲解',
    unfold: '双手展开',
    emphasize: '强调',
    invite: '邀请',
    ponder: '思考',
    present: '展示',
    usher: '引导',
    orbit: '环绕',
  };
  const actionLabel = (key) =>
    locale === 'zh' && Object.hasOwn(labels, key) ? labels[key] : key.replaceAll('_', ' ');
  let toolNames;
  function project({ id, role }) {
    toolNames = Object.fromEntries(Object.entries(role.tools).map(([key, spec]) => [key, spec.label]));
    heading.textContent = role.name;
    heading.title = role.name;
    buttons[1].hidden = !role.panel;
    switchTab(0);
    apply.hidden = true;
    const hint = role.hints?.[locale];
    const summary = role.about?.[locale] || role.persona;
    const art = element('span', 'role-art');
    art.dataset.design = role.set || 'custom';
    welcome.replaceChildren(art, element('strong', '', role.name), element('p', '', summary));
    if (hint) welcome.append(element('small', '', t('试着说「', 'Try saying “') + hint + t('」', '”')));
    pinned = true;
    messages.replaceChildren(welcome);
    input.value = '';
    info.replaceChildren(element('h3', '', t('项目简介', 'Project')), element('p', '', summary));
    const features = role.features?.[locale];
    if (features?.length) {
      const items = element('ul', '');
      items.append(...features.map((item) => element('li', '', item)));
      info.append(element('h3', '', t('场景特性', 'Features')), items);
    }
    track.replaceChildren(
      ...Object.entries(role.actions).map(([key, action]) => {
        const label = actionLabel(key);
        const item = button(label, action.loop ? PlayCycle : null, () => host.gesture(key), label);
        if (action.loop) {
          item.dataset.loop = key;
          item.title = t('循环播放，再点一次停止', 'Loop motion, click again to stop');
        }
        return item;
      }),
    );
    if (track.children.length) info.append(element('h3', '', t('动作预览', 'Preview gestures')), track);
    const tools = Object.keys(role.tools);
    if (tools.length)
      info.append(
        element('h3', '', t('场景工具', 'Scene tools')),
        element('p', '', tools.map((key) => toolNames[key]?.[locale] || key).join(' · ')),
      );
    if (summary !== role.persona)
      info.append(element('h3', '', t('角色设定', 'Persona')), element('p', '', role.persona));
    info.append(modelField);
    info.scrollTop = 0;
  }
  function show({ paused, connection, camera, busy, looping = [] }) {
    const connected = connection === 'connected',
      connecting = connection === 'connecting';
    status.textContent = connecting
      ? t('连接中…', 'Connecting…')
      : busy
        ? t('处理中…', 'Working…')
        : connected
          ? t('麦克风已开', 'Mic on')
          : paused
            ? t('已暂停', 'Paused')
            : t('未开始', 'Ready');
    status.dataset.active = String(connected);
    setPressed(cam, camera);
    cam.title = cam.ariaLabel = camera
      ? t('关闭摄像头', 'Turn camera off')
      : t('开启摄像头', 'Turn camera on');
    cam.disabled = !connected;
    const label = connected
      ? t('暂停', 'Pause')
      : connecting
        ? t('取消', 'Cancel')
        : paused
          ? t('继续', 'Resume')
          : t('开始会话', 'Start session');
    if (start.textContent !== label) {
      start.title = start.ariaLabel = label;
      start.innerHTML = glyph(connection ? Pause : paused ? Play : Microphone, 18);
      start.append(label);
    }
    start.classList.toggle('primary', !connection);
    form.hidden = !connected;
    model.disabled = !!busy;
    for (const item of track.children) {
      item.disabled = !!busy;
      if (item.dataset.loop) setPressed(item, looping.includes(item.dataset.loop));
    }
  }
  return {
    project,
    show,
    trace,
    line,
    video,
    audio,
    kiosk,
    model() {
      const id = model.value.trim() || loadAPI().model;
      return { id, metadata: available?.get(id) };
    },
    list(entries, id, dirty) {
      catalog.update(entries, id);
      start.disabled = reset.disabled = edit.disabled = !id;
      if (!id) {
        heading.textContent = t('选择角色', 'Choose a character');
        buttons[1].hidden = true;
        messages.replaceChildren();
        info.replaceChildren();
        switchTab(0);
        form.hidden = true;
      }
      apply.hidden = !dirty;
    },
    dispose() {
      request?.abort();
      unwatch();
      unscroll();
      catalog.dispose();
      uninfo();
      root.remove();
    },
  };
}
