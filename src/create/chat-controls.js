import { bridge, bridgeId } from './local-bridge.js';
import { cameraAccessPanel } from './rua/camera-panel.js';
import Shield from '@icon-park/svg/es/icons/Shield';
import { teamPanel } from './rua/team-panel.js';
import { chatNavigation } from './chat-navigation.js';
import { locale, msg } from '../locales/index.js';
import { randomUUID } from '../authoring/uuid.js';
import { element, button, attachPopover } from '../ui/controls.js';
import { ask } from '../ui/prompt.js';
import { toggleField } from '../ui/toggle-field.js';
import { runtime } from './host.js';
import { conversations, activeId, chooseChat, resetChat, ruaId, syncRua, turns } from './storage.js';

export function chatControls(header, actions, change, notice) {
  const t = () => msg.createMode;
  function activate(id) {
    const live = runtime(),
      binding = conversations.get(id)?.binding;
    if (binding) {
      const state = live.status();
      if (state.switching) return;
      if (state.backend !== binding.backend || state.selected !== binding.id) {
        const conversation = conversations.get(id);
        live.selectRobot(binding.backend, binding.id).catch((error) => notice(error.message, conversation));
      }
    }
    const previous = activeId;
    chooseChat(id, live.project.id);
    change(previous);
  }
  function newChat() {
    activate(bridge.connected ? bridgeId : randomUUID());
  }
  function openRua() {
    const { selected, robots, backend } = runtime().status();
    const id = ruaId(selected ?? robots?.[0]?.id, backend);
    if (!conversations.has(id)) {
      notice(t().ruaUnavailable);
      return false;
    }
    if (activeId !== id) activate(id);
    return true;
  }
  function robots() {
    const live = runtime();
    const previous = turns();
    const { switching, backend } = live.status();
    if (switching) return;
    syncRua(live.project.id, live.roster?.() ?? {});
    if (turns()?.binding && turns().binding.backend !== backend) {
      if (!openRua()) newChat();
      return;
    }
    if (!turns()) newChat();
    else if (previous !== turns()) change();
  }
  async function removeChat(id = activeId) {
    if (id === bridgeId) return;
    const chat = conversations.get(id);
    const robot = chat.binding;
    const title = chat[0]?.subject || chat[0]?.prompt || t().newChat;
    if (robot) {
      if (!(await ask(t().resetRua, t().resetRuaConfirm(robot.id), t().resetRua))) return;
    } else if (chat.length && !(await ask(t().deleteChat, title.slice(0, 120), t().delete))) return;
    if (conversations.get(id) !== chat) return;
    resetChat(id);
    if (id === activeId) {
      const next = robot ? id : [...conversations.keys()].findLast((key) => !conversations.get(key).binding);
      activate(bridge.connected && !robot ? bridgeId : next ?? randomUUID());
    } else navigation.update();
  }
  const refreshCameras = cameraAccessPanel(header);
  const refreshTeam = teamPanel(header);
  const navigation = chatNavigation(header, activate, newChat, removeChat);
  const modes = { read: 'accessRead', ask: 'accessAsk', full: 'accessFull' };
  const access = button(t().access, Shield);
  const panel = element('div', 'cr-popover agent-menu agent-permissions');
  panel.setAttribute('role', 'dialog');
  actions.insertAdjacentHTML('beforeend', toggleField('keyik', t().useKeyIK));
  const keyik = actions.lastElementChild;
  keyik.classList.add('rua-keyik');
  keyik.title = t().keyIKHint;
  const toggle = keyik.querySelector('input');
  toggle.onchange = () => {
    turns().keyik = toggle.checked;
  };
  actions.append(access, panel);
  attachPopover(access, panel, () => {
    const ctx = runtime();
    const permit = ctx.permission;
    panel.replaceChildren(element('strong', '', t().access));
    for (const [mode, key] of Object.entries(modes)) {
      const row = button(t()[key], null, () => {
        if (ctx !== runtime() || turns().binding || ctx.permission !== permit) return;
        permit.set(mode);
        refresh();
        panel.hidePopover();
      });
      row.append(element('small', '', t()[key + 'Hint']));
      row.setAttribute('aria-pressed', String((permit?.mode ?? 'read') === mode));
      panel.append(row);
    }
  });
  access.classList.add('agent-access');
  const label = element('span', '');
  access.append(label);
  function refresh() {
    refreshCameras();
    refreshTeam();
    const { binding, keyik: enabled } = turns();
    const localReal = activeId === bridgeId && runtime()?.status().backend === 'real';
    if (localReal && access.parentElement === actions) actions.closest('form').before(access, panel);
    if (!localReal && access.parentElement !== actions) keyik.after(access, panel);
    keyik.hidden = !binding;
    toggle.checked = !!enabled;
    access.disabled = !!binding;
    access.hidden = access.disabled && binding.backend !== 'real';
    if ((access.disabled || access.hidden) && panel.matches(':popover-open')) panel.hidePopover();
    const mode = access.disabled ? 'full' : (runtime()?.permission?.mode ?? 'read');
    label.textContent = (binding ? '' : t().access + (locale === 'zh' ? '：' : ': ')) + t()[modes[mode]];
    access.dataset.mode = mode;
    access.title = label.textContent;
    access.setAttribute('aria-label', access.title);
  }
  return {
    refresh,
    activate,
    newChat,
    openRua,
    robots,
    removeChat,
    shortcuts: navigation.shortcuts,
    updateHistory: navigation.update,
  };
}
