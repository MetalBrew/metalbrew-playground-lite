import SettingConfig from '@icon-park/svg/es/icons/SettingConfig';
import Brain from '@icon-park/svg/es/icons/Brain';
import Close from '@icon-park/svg/es/icons/Close';
import Check from '@icon-park/svg/es/icons/Check';
import Translate from '@icon-park/svg/es/icons/Translate';
import Speed from '@icon-park/svg/es/icons/Speed';
import Github from '@icon-park/svg/es/icons/Github';
import ArrowRightUp from '@icon-park/svg/es/icons/ArrowRightUp';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import { locale, msg, switchLanguage } from '../locales/index.js';
import { resetAPI } from '../authoring/api-config.js';
import { glyph } from './lite-icons.js';
import { setPressed } from './choice-state.js';
import { bindDialog } from './dialog.js';
import { setThemeMode } from './theme.js';
import { performanceMode, defaultPerformanceMode, setPerformanceMode } from './performance-mode.js';
import { switchInput } from './toggle-field.js';
import './settings.css';

async function modelFactory(provider) {
  if (provider === 'robo') return (await import('../scenes/D02_roboapi/settings.js')).createRoboSettings;
  if (provider === 'speech') return (await import('../scenes/D01_motion_generation/studio/speech-settings.js')).createSpeechSettings;
  const { createModelSettings } = await import('../authoring/api-settings.js');
  return () => createModelSettings({
    capability: {
      label: msg.studio.nativeInput, labels: msg.studio.videoSupport,
      async check(config, signal) {
        const { checkNativeVideo } = await import('../scenes/D01_motion_generation/studio/references.js');
        return checkNativeVideo(config, signal);
      },
    },
  });
}

function generalSettings(t) {
  const previews = ['auto', 'light', 'dark'].map(mode => `
    <button data-mode="${mode}">
      <span class="settings-preview" aria-hidden="true"><i></i><i></i>${glyph(Check, 13)}</span>
      ${mode === 'auto' ? t.system : msg.theme[mode]}
    </button>`).join('');
  return `<h3>${t.theme}</h3>
    <div class="settings-previews">${previews}</div>
    <div class="settings-row">${glyph(Translate)}<span>${t.language}</span>
      <div class="settings-choices" translate="no"><button data-lang="zh">中文</button><button data-lang="en">English</button></div>
    </div>
    <label class="settings-row">${glyph(Speed)}<span>${msg.ui.performanceMode}<small>${t.performance}</small></span>
      ${switchInput('performance-mode', performanceMode)}
    </label>
    <a class="settings-row" href="https://github.com/MetalBrew/metalbrew-playground-lite" target="_blank" rel="noopener noreferrer">
      ${glyph(Github)}<span>${t.repository}</span>GitHub ${glyph(ArrowRightUp, 16)}
    </a>
    <div class="settings-row">${glyph(Refresh)}<span>${t.reset}</span>
      <output></output><button data-reset>${t.resetAction}</button>
    </div>
    <div class="settings-confirm" hidden><p role="alert">${t.warning}</p>
      <button data-cancel>${t.cancel}</button><button data-confirm>${t.confirm}</button>
    </div>`;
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
      <header><h2></h2><button aria-label="${t.close}">${glyph(Close)}</button></header>
      <section data-panel="general">${generalSettings(t)}</section>
      <section data-panel="models">
        <div class="settings-choices">${['llm','robo','speech'].map(key => `<button data-provider="${key}">${t[key]}</button>`).join('')}</div>
        <small>${t.saved}</small><div class="settings-fields"></div>
      </section>
    </div>
  </div>`;
  const find = selector => dialog.querySelector(selector);
  const fields = find('.settings-fields'), confirmation = find('.settings-confirm');
  const modal = bindDialog(dialog, close);
  let form, revision = 0;
  function disposeForm() {
    revision++;
    form?.dispose();
    form = null;
    fields.replaceChildren();
  }
  async function close() {
    if (dialog.classList.contains('is-closing')) return;
    dialog.classList.add('is-closing');
    find('.settings-layout').inert = true;
    const transitions = dialog.getAnimations().map(animation => animation.finished);
    if (transitions.length) await Promise.allSettled(transitions);
    disposeForm();
    modal.close({ remove: true });
  }
  async function selectProvider(value) {
    provider = value;
    disposeForm();
    const current = revision;
    for (const button of dialog.querySelectorAll('[data-provider]')) setPressed(button, button.dataset.provider === value);
    fields.setAttribute('aria-busy', 'true');
    try {
      const create = await modelFactory(value);
      if (current !== revision) return;
      form = create();
      form.fields.classList.add('studio-settings');
      fields.append(form.fields);
      form.open();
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
    for (const button of dialog.querySelectorAll('[data-section]')) setPressed(button, button.dataset.section === value);
    for (const panel of dialog.querySelectorAll('section')) panel.hidden = panel.dataset.panel !== value;
    if (value === 'models') void selectProvider(provider);
    else disposeForm();
  }
  function sync() {
    for (const button of dialog.querySelectorAll('[data-mode]')) setPressed(button, button.dataset.mode === document.documentElement.dataset.themeMode);
    for (const button of dialog.querySelectorAll('[data-lang]')) setPressed(button, button.dataset.lang === locale);
    find('input[name="performance-mode"]').checked = performanceMode;
    find('output').textContent = '';
  }
  find('header button').onclick = close;
  dialog.onkeydown = event => event.stopPropagation();
  dialog.onclick = event => { if (event.target === dialog) close(); };
  for (const button of dialog.querySelectorAll('[data-section]')) button.onclick = () => {
    if (section !== button.dataset.section) selectSection(button.dataset.section);
  };
  for (const button of dialog.querySelectorAll('[data-provider]')) button.onclick = () => {
    if (provider !== button.dataset.provider) void selectProvider(button.dataset.provider);
  };
  for (const button of dialog.querySelectorAll('[data-mode]')) button.onclick = () => { setThemeMode(button.dataset.mode); sync(); };
  for (const button of dialog.querySelectorAll('[data-lang]')) button.onclick = () => {
    if (button.dataset.lang !== locale) switchLanguage();
    sync();
  };
  find('input[name="performance-mode"]').onchange = event => { setPerformanceMode(event.target.checked); sync(); };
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
    setThemeMode('auto');
    setPerformanceMode(defaultPerformanceMode);
    if (locale !== 'zh') switchLanguage();
    sync();
    find('[data-cancel]').click();
    find('output').textContent = msg.settings.done;
  };
  sync();
  selectSection(section);
  find(`[data-section="${section}"]`).autofocus = true;
  modal.open();
}
