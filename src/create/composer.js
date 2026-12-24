import Setting from '@icon-park/svg/es/icons/SettingTwo';
import { modelLabel, modelMenu } from './model-menu.js';
import { contextBudget, reasoningProfile } from '../authoring/reasoning.js';
import { msg } from '../locales/index.js';
import { listModels } from '../authoring/api.js';
import { loadAPI, saveAPI, observeAPI } from '../authoring/api-config.js';
import { attachPopover, button, element } from '../ui/controls.js';
import { turns } from './storage.js';

export function createComposerControls({ actions, configure }) {
  let catalog, request, provider;
  const meter = button(msg.createMode.context);
  meter.classList.add('cr-context');
  meter.replaceChildren(element('span', ''));
  const select = button(msg.createMode.modelSettings);
  select.classList.add('cr-model');
  const name = element('span', ''),
    strength = element('small', '');
  name.translate = false;
  select.replaceChildren(name, strength);
  const context = element('div', 'cr-popover');
  const options = element('div', 'cr-popover');
  for (const panel of [context, options]) panel.setAttribute('role', 'dialog');
  context.setAttribute('aria-label', msg.createMode.context);
  options.setAttribute('aria-label', msg.createMode.modelSettings);
  actions.append(meter, select, context, options);

  const models = modelMenu(options, (model) =>
    saveAPI({ ...loadAPI(), model, context: undefined, threshold: undefined, protocol: '' }),
  );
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
    effortMode,
    revision = 0;
  const preferences = new Map();
  const label = (level) =>
    !level
      ? msg.createMode.auto
      : ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'enabled'].includes(level)
        ? msg.createMode[level]
        : level;
  slider.oninput = () => {
    effort = levels[slider.valueAsNumber];
    preferences.set(loadAPI().model, effort);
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
    if (!config.apiKey || !config.baseUrl || !config.model || catalog || request) return;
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
  function refresh(updatedModels) {
    const config = loadAPI();
    if (updatedModels || provider?.apiKey !== config.apiKey || provider?.baseUrl !== config.baseUrl) {
      request?.abort();
      request = null;
      catalog = updatedModels;
      provider = config;
    }
    const ids = catalog ? [...catalog.keys()].sort() : [];
    if (config.model && !ids.includes(config.model)) ids.unshift(config.model);
    models.update(ids, config.model);
    name.textContent = modelLabel(config.model) || msg.common.model;
    const version = ++revision;
    select.title = msg.createMode.modelSettings;
    levels = [''];
    effort = '';
    effortMode = undefined;
    reasoningProfile(config, catalog?.get(config.model)).then((profile) => {
      if (version !== revision) return;
      levels = ['', ...profile.levels];
      effortMode = profile.mode;
      const previous = preferences.get(config.model);
      effort = levels.includes(previous) ? previous : '';
      refreshEffort();
    });
    refreshEffort();
    refreshUsage();
  }
  function usage() {
    const config = loadAPI();
    const { baseUrl, model: id } = config;
    const last = turns().at(-1)?.usage;
    const used = last && last.model === id && last.baseUrl === baseUrl ? last.totalTokens : undefined;
    const meta = catalog?.get(id);
    const { context: capacity } = contextBudget(config, meta);
    const fraction = capacity > 0 && Number.isFinite(used) ? used / capacity : null;
    return { used, capacity, fraction };
  }
  function renderContext() {
    const { used, capacity, fraction } = usage();
    const rows = element('dl', '');
    const row = (label, value) => rows.append(element('dt', '', label), element('dd', '', value));
    const tokens = (count) =>
      Number.isFinite(count) ? count.toLocaleString() + ' tokens' : msg.createMode.notReported;
    row(msg.createMode.capacity, tokens(capacity));
    row(
      msg.createMode.tokensUsed,
      tokens(used) + (fraction == null ? '' : ' · ' + Math.round(fraction * 100) + '%'),
    );
    const last = turns().at(-1)?.usage;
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
    config(rua = false) {
      const config = loadAPI(),
        meta = catalog?.get(config.model);
      const automatic = rua && ['minimal', 'low'].find((level) => levels.includes(level));
      return {
        ...config,
        effort: effort || automatic || '',
        effortMode,
        endpoints: meta?.supported_endpoint_types,
        metadata: meta,
      };
    },
  };
}
