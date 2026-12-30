import Setting from '@icon-park/svg/es/icons/SettingTwo';
import Brain from '@icon-park/svg/es/icons/Brain';
import { modelLabel, modelMenu } from './model-menu.js';
import { contextBudget, reasoningProfile } from '../authoring/reasoning.js';
import { msg } from '../locales/index.js';
import { listModels } from '../authoring/api.js';
import { loadAPI, modelConfigured, modelEffort, observeAPI } from '../authoring/api-config.js';
import { attachPopover, button, element } from '../ui/controls.js';
import { conversationModel, turns } from './storage.js';

export function createComposerControls({ actions, configure }) {
  let catalog, request, provider;
  const meter = button(msg.createMode.context);
  meter.classList.add('cr-context');
  meter.replaceChildren(element('span', ''));
  const select = button(msg.createMode.modelSettings, Brain);
  select.classList.add('cr-model');
  const name = element('span', ''),
    strength = element('small', '');
  name.translate = false;
  select.append(name, strength);
  const context = element('div', 'cr-popover');
  const options = element('div', 'cr-popover');
  for (const panel of [context, options]) panel.setAttribute('role', 'dialog');
  context.setAttribute('aria-label', msg.createMode.context);
  options.setAttribute('aria-label', msg.createMode.modelSettings);
  actions.append(meter, select, context, options);

  const models = modelMenu(options, (model) => {
    turns().modelChoice = { baseUrl: loadAPI().baseUrl, model };
    refresh();
  });
  const display = element('strong', 'agent-effort');
  const settings = button(msg.createMode.modelSettings, Setting, () => {
    options.hidePopover();
    configure();
  });
  const track = element('div', 'agent-scale');
  const slider = element('input', '');
  slider.type = 'range';
  slider.min = 0;
  slider.step = 1;
  slider.setAttribute('aria-label', msg.createMode.effort);
  const marks = element('div', '');
  track.append(marks, slider);
  models.overview.append(display, models.current, track, settings);
  let levels = [''],
    effort = '',
    revision = 0;
  const label = (level) =>
    !level
      ? msg.api.fallback
      : ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'enabled'].includes(level)
        ? msg.createMode[level]
        : level;
  slider.oninput = () => {
    effort = levels[slider.valueAsNumber];
    modelEffort(config(), effort);
    refreshEffort();
  };
  attachPopover(select, options, fetchModels, { above: true });
  attachPopover(meter, context, renderContext);

  function refreshEffort() {
    strength.textContent = label(effort);
    display.textContent = strength.textContent;
    track.hidden = levels.length < 2;
    slider.max = levels.length - 1;
    slider.value = levels.indexOf(effort);
    slider.setAttribute('aria-valuetext', display.textContent);
    track.style.setProperty('--fraction', slider.value / (levels.length - 1 || 1));
    marks.replaceChildren(
      ...levels.map((level, i) => element('i', i < slider.valueAsNumber ? 'selected' : '')),
    );
    select.setAttribute(
      'aria-label',
      [msg.common.model, name.textContent, msg.createMode.effort, strength.textContent].join(' · '),
    );
  }
  async function fetchModels() {
    const config = loadAPI();
    if (catalog || request || !modelConfigured(config)) return;
    const current = (request = new AbortController());
    try {
      const result = await listModels(config, AbortSignal.any([current.signal, AbortSignal.timeout(20000)]));
      if (request === current) {
        catalog = result;
        refresh();
      }
    } catch (error) {
      if (request === current) select.title = error.message.replaceAll(config.apiKey, '[key]');
    } finally {
      if (request === current) request = null;
    }
  }
  const unobserve = observeAPI((event) => {
    refresh(event?.detail);
    void fetchModels();
  });
  function config(chat = turns()) {
    return conversationModel(chat, loadAPI(), catalog);
  }
  async function reasoning(settings, rua) {
    const preferred = modelEffort(settings);
    const { levels, mode } = await reasoningProfile(settings, settings.metadata);
    const automatic = rua && ['minimal', 'low'].find((level) => levels.includes(level));
    return { levels, effortMode: mode, effort: levels.includes(preferred) ? preferred : automatic || '' };
  }
  function refresh(updatedModels) {
    const defaults = loadAPI();
    const changed = provider?.apiKey !== defaults.apiKey || provider?.baseUrl !== defaults.baseUrl;
    if (changed || updatedModels) {
      request?.abort();
      request = null;
      catalog = updatedModels;
      provider = defaults;
    }
    const settings = conversationModel(turns(), defaults, catalog);
    const ids = new Set(catalog?.keys());
    if (defaults.model) ids.add(defaults.model);
    if (settings.model) ids.add(settings.model);
    models.update([...ids].sort(), settings.model);
    name.textContent = modelLabel(settings.model) || msg.common.model;
    const version = ++revision;
    select.title = settings.model || msg.createMode.modelSettings;
    levels = [''];
    effort = '';
    reasoning(settings, false).then((profile) => {
      if (version !== revision) return;
      levels = ['', ...profile.levels];
      effort = profile.effort;
      refreshEffort();
    });
    refreshEffort();
    refreshUsage();
  }
  function usage() {
    const settings = config();
    const { baseUrl, model: id } = settings;
    const item = turns().at(-1);
    const last = item?.usage;
    const measured = last?.model === id && last.baseUrl === baseUrl ? item.contextUsage : undefined;
    const used = measured?.used;
    const limits = contextBudget(settings, settings.metadata, !!turns().binding);
    const capacity = limits.context;
    const fraction = capacity > 0 && Number.isFinite(used) ? used / capacity : null;
    return { used, capacity, fraction, limits, lastInput: measured?.lastInput };
  }
  function renderContext() {
    const { used, capacity, fraction, limits, lastInput } = usage();
    const rows = element('dl', '');
    const row = (label, value) => rows.append(element('dt', '', label), element('dd', '', value));
    const tokens = (count) =>
      Number.isFinite(count) ? count.toLocaleString() + ' tokens' : msg.createMode.notReported;
    row(msg.createMode.capacity + ' (' + msg.api[limits.contextSource] + ')', tokens(capacity));
    row(
      msg.createMode.estimatedUse,
      tokens(used) + (fraction == null ? '' : ' (' + Math.round(fraction * 100) + '%)'),
    );
    const last = turns().at(-1)?.usage;
    if (limits.hard != null) {
      row(msg.createMode.compactPrompt, tokens(limits.soft));
      row(msg.createMode.compactAuto, tokens(limits.passive));
      row(msg.createMode.compactForced, tokens(limits.hard));
    } else row(msg.createMode.compactAt + ' (' + msg.api[limits.thresholdSource] + ')', tokens(limits.threshold));
    if (lastInput) row(msg.createMode.lastInput, tokens(lastInput));
    if (last) row(msg.createMode.io, tokens(last.input) + ' / ' + tokens(last.output));
    context.replaceChildren(element('strong', '', msg.createMode.context), rows);
  }
  function refreshUsage() {
    const { fraction } = usage();
    meter.style.setProperty('--used', (fraction ?? 0) * 100 + '%');
    if (context.matches(':popover-open')) renderContext();
  }
  refresh();
  return {
    refresh,
    refreshUsage,
    open: fetchModels,
    dispose() {
      unobserve();
      request?.abort();
    },
    config,
    async withReasoning(settings, rua = false) {
      const { effortMode, effort } = await reasoning(settings, rua);
      return { ...settings, effortMode, effort };
    },
  };
}
