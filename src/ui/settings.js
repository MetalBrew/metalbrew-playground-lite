import Terminal from '@icon-park/svg/es/icons/Terminal';
import Copy from '@icon-park/svg/es/icons/Copy';
import Right from '@icon-park/svg/es/icons/Right';
import LinkBreak from '@icon-park/svg/es/icons/LinkBreak';
import { agentIcons } from './agent-icons.js';
import {
  bridgeAvailable,
  bridge,
  bridgePrompt,
  bridgeTitle,
  disconnectBridge,
  enableBridge,
  observeBridge,
  copyBridgePrompt,
} from '../create/local-bridge.js';
import Shield from '@icon-park/svg/es/icons/Shield';
import Gift from '@icon-park/svg/es/icons/Gift';
import SettingConfig from '@icon-park/svg/es/icons/SettingConfig';
import Brain from '@icon-park/svg/es/icons/Brain';
import Close from '@icon-park/svg/es/icons/Close';
import Check from '@icon-park/svg/es/icons/Check';
import Translate from '@icon-park/svg/es/icons/Translate';
import Snowflake from '@icon-park/svg/es/icons/Snowflake';
import Speed from '@icon-park/svg/es/icons/Speed';
import Github from '@icon-park/svg/es/icons/Github';
import ArrowRightUp from '@icon-park/svg/es/icons/ArrowRightUp';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import { locale, msg, switchLanguage } from '../locales/index.js';
import { resetAPI, temporaryAPI, revokeGift } from '../authoring/api-config.js';
import { glyph, statusDot } from './lite-icons.js';
import { motion } from './lite-motion.js';
import { setPressed } from './choice-state.js';
import { createUIOverlays } from './overlays.js';
import { bindDialog } from './dialog.js';
import { edgeViewport, observeScrollEdges } from './list.js';
import { holidayDecorations, resetHolidayDecorations, setHolidayDecorations, setThemeMode } from './theme.js';
import { performanceMode, defaultPerformanceMode, setPerformanceMode } from './performance-mode.js';
import { switchInput } from './toggle-field.js';
import './settings.css';

async function modelFactory(provider) {
  if (provider === 'live') return (await import('../authoring/live-settings.js')).createLiveSettings;
  if (provider === 'speech')
    return (await import('../scenes/D01_motion_generation/studio/speech-settings.js')).createSpeechSettings;
  const { createModelSettings } = await import('../authoring/api-settings.js');
  return () =>
    createModelSettings({
      capability: {
        label: msg.studio.nativeInput,
        labels: msg.studio.videoSupport,
        async check(config, signal) {
          const { checkNativeVideo } = await import('../scenes/D01_motion_generation/studio/references.js');
          return checkNativeVideo(config, signal);
        },
      },
    });
}

function bridgeSettings(t) {
  return `<div class="settings-bridge">
      <label class="settings-row">${glyph(Terminal)}<span>${t.bridgeEnable}<small>${t.bridgeHint}</small></span>
        ${switchInput('local-bridge', bridge.enabled)}
      </label>
      <div class="gift-banner bridge-status" role="status" hidden>
        ${statusDot('green')}<span class="gift-message"></span>
        <button data-disconnect>${glyph(LinkBreak, 16)}${t.bridgeDisconnect}</button>
      </div>
      <div class="bridge-prompt">
        <div role="textbox" aria-readonly="true" aria-multiline="true" aria-label="${t.bridgeCopy}" tabindex="0"></div>
        <div class="bridge-feedback" role="status"></div>
        <button data-bridge-copy aria-label="${t.bridgeCopy}" title="${t.bridgeCopy}">${glyph(Copy, 17)}</button>
      </div>
    </div>`;
}

function bridgeBanner(t) {
  return `<button data-bridge-jump>
    <span>${t.bridgeJump}</span>${agentIcons(t.bridgeOthers)}
    <b>${t.bridgeSetup}${glyph(Right, 15)}</b>
  </button>`;
}

function generalSettings(t) {
  const previews = ['auto', 'light', 'dark']
    .map(
      (mode) => `
    <button data-mode="${mode}">
      <span class="settings-preview" aria-hidden="true"><i></i><i></i>${glyph(Check, 13)}</span>
      ${mode === 'auto' ? t.system : msg.theme[mode]}
    </button>`,
    )
    .join('');
  return `<h3>${t.theme}</h3>
    <div class="settings-previews">${previews}</div>
    <div class="settings-row">${glyph(Translate)}<span>${t.language}</span>
      <div class="settings-choices" translate="no"><button data-lang="zh">中文</button><button data-lang="en">English</button></div>
    </div>
    <label class="settings-row">${glyph(Snowflake)}<span>${t.holiday}<small>${t.holidayHint}</small></span>
      ${switchInput('holiday-decorations', holidayDecorations)}
    </label>
    <label class="settings-row">${glyph(Speed)}<span>${msg.ui.performanceMode}<small>${t.performance}</small></span>
      ${switchInput('performance-mode', performanceMode)}
    </label>
    ${bridgeAvailable ? bridgeSettings(t) : ''}
    <a class="settings-row" href="https://github.com/MetalBrew/metalbrew-playground-lite" target="_blank" rel="noopener noreferrer">
      ${glyph(Github)}<span>${t.repository}</span>GitHub ${glyph(ArrowRightUp, 16)}
    </a>
    <div class="settings-row">${glyph(Refresh)}<span>${t.reset}</span>
      <output></output><button data-reset>${t.resetAction}</button>
    </div>
    <div class="settings-confirm" hidden><p role="alert">${t.warning}</p>
      <button data-cancel>${t.cancel}</button><button data-confirm>${t.confirm}</button>
    </div>
    <a class="settings-row" href="?admin" target="_blank" rel="noopener noreferrer">
      ${glyph(Shield)}<span>${msg.gift.admin}</span>${glyph(ArrowRightUp, 16)}
    </a>`;
}

export function openSettings(section = 'general', provider = 'llm') {
  if (document.querySelector('.settings-dialog[open]')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'settings-dialog';
  dialog.dataset.languageGroup = 'settings';
  dialog.setAttribute('aria-labelledby', 'settings-title');
  const t = msg.settings;
  dialog.innerHTML = `<div class="settings-layout">
    <aside><h2 id="settings-title">${t.title}</h2>
      <button data-section="general">${glyph(SettingConfig)}${t.general}</button>
      <button data-section="models">${glyph(Brain)}${t.models}</button>
    </aside>
    <div class="settings-content">
      <header><h2></h2><small>${t.saved}</small><button aria-label="${t.close}">${glyph(Close)}</button></header>
      ${edgeViewport(
        'settings-viewport',
        `<div class="settings-scroll">
        <section data-panel="general">${generalSettings(t)}</section>
        <section data-panel="models">
          <div class="gift-banner" hidden>${glyph(Gift, 18)}<span class="gift-message"></span><button data-revoke>${msg.gift.revoke}</button></div>
          <div class="settings-choices">${['llm', 'live', 'speech'].map((key) => `<button data-provider="${key}">${t[key]}</button>`).join('')}</div>
          ${bridgeAvailable ? bridgeBanner(t) : ''}
          <div class="settings-fields"></div>
        </section>
      </div>`,
      )}
    </div>
  </div>`;
  const find = (selector) => dialog.querySelector(selector);
  const fields = find('.settings-fields'),
    confirmation = find('.settings-confirm');
  const scroll = find('.settings-scroll');
  const disposeEdges = observeScrollEdges(scroll);
  const modal = bindDialog(dialog, close);
  const overlays = createUIOverlays(dialog);
  let form,
    revision = 0;
  function disposeForm() {
    revision++;
    form?.dispose();
    form = null;
    fields.replaceChildren();
    scroll.scrollTop = 0;
  }
  async function close() {
    if (dialog.classList.contains('is-closing')) return;
    window.removeEventListener('playground-gift', refreshGift);
    unwatch?.();
    overlays.close();
    await modal.close({ remove: true });
    disposeForm();
    disposeEdges();
  }
  async function selectProvider(value) {
    provider = value;
    const active = temporaryAPI();
    const names = Object.keys(active)
      .filter((key) => active[key])
      .map((key) => msg.settings[key]);
    find('[data-panel="models"] .gift-banner').hidden = !names.length;
    find('[data-panel="models"] .gift-message').textContent = names.join(' / ') + ' · ' + msg.gift.banner;
    find('header small').hidden = active[value];
    disposeForm();
    const current = revision;
    for (const button of dialog.querySelectorAll('[data-provider]'))
      setPressed(button, button.dataset.provider === value);
    fields.setAttribute('aria-busy', 'true');
    try {
      const create = await modelFactory(value);
      if (current !== revision) return;
      form = create();
      form.fields.classList.add('studio-settings');
      fields.append(form.fields);
      form.open();
      form.fields.querySelectorAll('select').forEach(overlays.enhanceSelect);
    } catch {
      if (current === revision) fields.textContent = msg.settings.failed;
    } finally {
      if (current === revision) fields.removeAttribute('aria-busy');
    }
  }
  function selectSection(value) {
    section = value;
    confirmation.hidden = true;
    find('[data-reset]').hidden = false;
    find('header h2').textContent = msg.settings[value];
    find('header small').hidden = value !== 'models';
    for (const button of dialog.querySelectorAll('[data-section]'))
      setPressed(button, button.dataset.section === value);
    for (const panel of dialog.querySelectorAll('section')) panel.hidden = panel.dataset.panel !== value;
    if (value === 'models') void selectProvider(provider);
    else disposeForm();
  }
  function sync() {
    for (const button of dialog.querySelectorAll('[data-mode]'))
      setPressed(button, button.dataset.mode === document.documentElement.dataset.themeMode);
    for (const button of dialog.querySelectorAll('[data-lang]'))
      setPressed(button, button.dataset.lang === locale);
    find('input[name="holiday-decorations"]').checked = holidayDecorations;
    find('input[name="performance-mode"]').checked = performanceMode;
    find('output').textContent = '';
  }
  function refreshGift() {
    if (section === 'models') void selectProvider(provider);
  }
  const unwatch = bridgeAvailable ? bindBridge(find, scroll, selectSection) : null;
  window.addEventListener('playground-gift', refreshGift);
  find('[data-revoke]').onclick = () => {
    revokeGift();
    void selectProvider(provider);
  };
  find('header button').onclick = close;
  dialog.onkeydown = (event) => event.stopPropagation();
  dialog.onclick = (event) => {
    if (event.target === dialog) close();
  };
  for (const button of dialog.querySelectorAll('[data-section]'))
    button.onclick = () => {
      if (section !== button.dataset.section) selectSection(button.dataset.section);
    };
  for (const button of dialog.querySelectorAll('[data-provider]'))
    button.onclick = () => {
      if (provider !== button.dataset.provider) void selectProvider(button.dataset.provider);
    };
  for (const button of dialog.querySelectorAll('[data-mode]'))
    button.onclick = () => {
      setThemeMode(button.dataset.mode);
      sync();
    };
  for (const button of dialog.querySelectorAll('[data-lang]'))
    button.onclick = () => {
      if (button.dataset.lang !== locale) switchLanguage();
      sync();
    };
  find('input[name="holiday-decorations"]').onchange = (event) => setHolidayDecorations(event.target.checked);
  find('input[name="performance-mode"]').onchange = (event) => {
    setPerformanceMode(event.target.checked);
    sync();
  };
  find('[data-reset]').onclick = () => {
    sync();
    confirmation.hidden = false;
    find('[data-reset]').hidden = true;
    find('[data-cancel]').focus();
    confirmation.scrollIntoView({ block: 'nearest' });
  };
  find('[data-cancel]').onclick = () => {
    confirmation.hidden = true;
    find('[data-reset]').hidden = false;
    find('[data-reset]').focus();
  };
  find('[data-confirm]').onclick = () => {
    resetAPI();
    enableBridge(false);
    setThemeMode('auto');
    resetHolidayDecorations();
    setPerformanceMode(defaultPerformanceMode);
    if (locale !== 'zh') switchLanguage();
    // The setters above also persist defaults. Remove only Lite's own preferences.
    for (const key of Object.keys(localStorage)) {
      if (
        key.startsWith('metalbrew-rua:') ||
        key.startsWith('metalbrew.cameraName.') ||
        [
          'metalbrew-theme',
          'metalbrew-language',
          'metalbrew.performanceMode',
          'metalbrew.local-bridge',
          'metalbrew.playground.real-rua-supervision',
          'metalbrew.xr-mapping',
          'metalbrew.xr.usb-device',
          'metalbrew.xr.usb-devices',
          'playground.explorerWidth',
        ].includes(key)
      ) localStorage.removeItem(key);
    }
    sync();
    find('[data-cancel]').click();
    find('output').textContent = msg.settings.done;
  };
  sync();
  selectSection(section);
  find(`[data-section="${section}"]`).autofocus = true;
  modal.open();
}

function bindBridge(find, scroll, selectSection) {
  const toggle = find('input[name="local-bridge"]');
  find('.bridge-prompt [role="textbox"]').textContent = bridgePrompt();
  function syncBridge() {
    toggle.checked = bridge.enabled;
    const status = find('.bridge-status');
    status.hidden = !bridge.enabled;
    status.querySelector('.gift-message').textContent = bridge.connected
      ? bridgeTitle()
      : msg.settings.bridgeWaiting;
    status.querySelector('.xr-dot').classList.toggle('green', bridge.connected);
    status.querySelector('[data-disconnect]').hidden = !bridge.connected;
  }
  function showBridge() {
    selectSection('general');
    toggle.focus({ preventScroll: true });
    find('.settings-bridge').scrollIntoView({
      block: 'center',
      behavior: motion.reduced() ? 'instant' : 'smooth',
    });
  }
  syncBridge();
  toggle.onchange = () => {
    enableBridge(toggle.checked);
    if (toggle.checked) {
      scroll.scrollTo({
        top:
          scroll.scrollTop +
          toggle.closest('label').getBoundingClientRect().top -
          scroll.getBoundingClientRect().top -
          find('header').offsetHeight,
        behavior: motion.reduced() ? 'instant' : 'smooth',
      });
    }
  };
  find('[data-bridge-jump]').onclick = showBridge;
  find('[data-bridge-copy]').onclick = copyBridgePrompt;
  find('[data-disconnect]').onclick = disconnectBridge;
  return observeBridge(syncBridge);
}
