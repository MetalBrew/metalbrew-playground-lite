import Lightning from '@icon-park/svg/es/icons/Lightning';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Undo from '@icon-park/svg/es/icons/Undo';
import Right from '@icon-park/svg/es/icons/Right';
import { glyph } from '../ui/lite-icons.js';
import { contextBudget, tokenCount, protocol, reasoningProfile } from './reasoning.js';
import { switchInput } from '../ui/toggle-field.js';
import { transportStatus, observeTransport } from './model-transport.js';
import { msg } from '../locales/index.js';
import { listModels, selectModel, loadAPI, saveAPI, testModel } from './api.js';
import { apiIndicator, bindApiIndicator, button } from './panels.js';
import { apiKeyField, setModelOptions } from './model-fields.js';

function describeValue(value) {
  if (Array.isArray(value)) return value.map(describeValue).join(', ');
  if (value && typeof value === 'object')
    return Object.entries(value)
      .map(([key, v]) => key + ' · ' + describeValue(v))
      .join('\n');
  return String(value);
}

function showDetails(list, entries) {
  list.replaceChildren();
  for (const [key, value] of entries) {
    if (value == null) continue;
    const label = document.createElement('dt'),
      content = document.createElement('dd');
    label.textContent = key;
    content.textContent = describeValue(value);
    if (value === msg.api.passed || value === msg.api.failedCheck)
      content.dataset.check = value === msg.api.passed ? 'pass' : 'fail';
    list.append(label, content);
  }
}

function tokenField(name, title) {
  const reset = msg.api.resetLimit + ' · ' + title;
  return `<div class="model-limit">
    <label for="model-${name}">${title}</label>
    <input id="model-${name}" name="${name}" inputmode="numeric" autocomplete="off">
    <button type="button" title="${reset}" aria-label="${reset}" hidden>${glyph(Undo, 16)}</button>
  </div>`;
}

export function createModelSettings({ capability } = {}) {
  const fields = document.createElement('div');
  fields.className = 'model-settings';
  fields.innerHTML = `<label>Base URL<input type="url" name="baseUrl" placeholder="https://api.openai.com/v1" required></label>
    ${apiKeyField('apiKey', msg.api.key)}
    <div class="model-picker">
      <label>${msg.api.primary}<select name="model" translate="no" aria-label="${msg.api.primary}"></select></label>
      <button type="button" hidden title="${msg.api.refreshModels}" aria-label="${msg.api.refreshModels}">${glyph(Refresh, 16)}</button>
    </div>
    <label hidden>${msg.api.modelId}<input name="modelId" autocomplete="off" spellcheck="false"></label>
    <details class="model-advanced disclosure">
      <summary>${glyph(Right, 15)}${msg.api.advanced}<output></output></summary>
      <div class="model-options">
        <label>${msg.api.protocol}<select name="protocol"><option value="">${msg.createMode.auto}</option>
          <option value="responses">OpenAI Responses</option><option value="chat">Chat Completions</option>
          <option value="anthropic">Anthropic Messages</option><option value="google">Gemini GenerateContent</option>
          <option value="interactions">Gemini Interactions</option></select></label>
        <label>${msg.api.secondary}<select name="secondary" translate="no"></select></label>
        ${tokenField('context', msg.api.contextLabel)}
        ${tokenField('threshold', msg.api.threshold)}
      </div>
      <div class="model-capabilities">
        <div class="studio-capability">${msg.api.transport}<output class="model-transport" aria-live="polite"></output></div>
        <small class="model-fallback" hidden></small>
        <label class="model-store"><span></span>${switchInput('storeResponses', false)}</label>
        <div class="studio-capability model-levels" hidden>${msg.createMode.effort}<output></output></div>
        <details class="model-metadata disclosure"><summary>${glyph(Right, 15)}${msg.api.declared}</summary><dl translate="no"></dl></details>
      </div>
    </details>
    <div class="model-test">
      <div class="studio-settings-actions">
        <div>${apiIndicator(msg.api.untested)}<small>${msg.api.testHint}</small></div>
        ${button('test-api', msg.api.test, Lightning)}
      </div>
      <div class="studio-api-status" role="status"></div>
    </div>`;
  const extra = fields.querySelector('.model-advanced');
  const {
    secondary,
    protocol: mode,
    storeResponses,
    context,
    threshold,
  } = Object.fromEntries([...extra.querySelectorAll('[name]')].map((el) => [el.name, el]));
  const info = extra.querySelector('output');
  const metadata = extra.querySelector('.model-metadata');
  const baseUrl = fields.querySelector('[name="baseUrl"]'),
    apiKey = fields.querySelector('[name="apiKey"]'),
    retry = fields.querySelector('.model-picker button'),
    manual = fields.querySelector('[name="modelId"]'),
    model = fields.querySelector('[name="model"]');
  const custom = new Option(msg.api.manual + '…', '');
  const status = fields.querySelector('.studio-api-status'),
    test = fields.querySelector('[data-studio="test-api"]');
  const indicator = bindApiIndicator(fields);
  const protocolName = (id) => [...mode.options].find((option) => option.value === id)?.label || id;
  let probe, result;
  function showCapability(state) {
    if (!result) return;
    result.dataset.state = state;
    result.textContent = capability.labels[state];
  }
  if (capability) {
    const row = document.createElement('div');
    row.className = 'studio-capability';
    row.textContent = capability.label;
    result = document.createElement('output');
    row.append(result);
    metadata.before(row);
    showCapability('idle');
  }
  function resetCapability() {
    probe?.abort();
    probe = undefined;
    showCapability('idle');
  }
  async function checkCapability(config) {
    resetCapability();
    const current = (probe = new AbortController());
    showCapability('checking');
    try {
      const state = await capability.check(
        config,
        AbortSignal.any([current.signal, AbortSignal.timeout(25_000)]),
      );
      if (current === probe) showCapability(state);
    } catch {
      if (current === probe) showCapability('unknown');
    }
  }
  let models,
    timer,
    request,
    loading,
    verified,
    failed = false;
  const read = () => ({
    baseUrl: baseUrl.value.trim(),
    apiKey: apiKey.value.trim(),
    model: manual.parentElement.hidden ? model.value : manual.value.trim(),
    secondary: secondary.value,
    protocol: mode.value,
    storeResponses: storeResponses.checked,
    context: tokenCount(context.value),
    threshold: tokenCount(threshold.value),
  });
  for (const field of [context, threshold]) {
    const reset = field.nextElementSibling;
    reset.onclick = () => {
      field.value = '';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.focus();
    };
    field.onchange = () => {
      const budget = contextBudget(read(), models?.get(model.value));
      field.value = budget[field.name + 'Source'] === 'manual' ? budget[field.name] : '';
      if (field === context && tokenCount(threshold.value) >= budget.context) threshold.value = '';
      persist();
    };
  }
  let revision = 0,
    unwatch;
  const channel = (state) => (state.mode === 'responses-ws' ? 'WebSocket' : 'HTTP + SSE');
  function compactionResult(result) {
    const route = (mode) => (mode === 'compact' ? 'HTTP /compact' : 'Trigger (' + channel({ mode }) + ')');
    if (result.compaction)
      return result.protocol === 'responses'
        ? msg.api.passed + '  ' + route(result.triggerMode ?? 'compact')
        : msg.api.passed;
    const failures = (result.compactionFailures ?? []).map(
      ({ mode, status }) => route(mode) + ' ' + (status ?? msg.api.failedCheck),
    );
    if (result.compactionStatus) failures.push('HTTP ' + result.compactionStatus);
    if (result.compaction === false && !failures.length) failures.push(msg.api.failedCheck);
    return [...failures, msg.api.summaryFallback].join('  ');
  }
  const transportName = (state) =>
    channel(state) +
    ' / ' +
    (state.incremental && state.continuation !== false ? msg.api.incremental : msg.api.fullContext);
  const fallback = (state) => state?.reasons.map((key) => msg.api.transportReasons[key]).join('\n');
  function showTransport() {
    const config = read();
    config.endpoints = models?.get(config.model)?.supported_endpoint_types;
    const kind = protocol(config);
    const state = transportStatus(config);
    const budget = contextBudget(config, models?.get(config.model));
    info.textContent = config.model
      ? protocolName(state?.protocol ?? kind) + ' / ' + budget.context.toLocaleString() + ' tokens'
      : '';
    extra.querySelector('.model-transport').textContent = state ? transportName(state) : msg.api.untested;
    const hint = extra.querySelector('.model-fallback');
    hint.textContent = fallback(state) || '';
    hint.hidden = !hint.textContent;
    const store = storeResponses.closest('label');
    store.hidden =
      state?.protocol === 'chat' ||
      (kind !== 'responses' && kind !== 'interactions' && !(kind === 'google' && !config.protocol));
    store.querySelector('span').textContent =
      kind === 'responses' ? msg.api.storeResponses : msg.api.storeInteractions;
  }
  async function describe() {
    showTransport();
    const id = ++revision,
      config = read(),
      meta = models?.get(config.model) ?? {};
    config.endpoints = meta.supported_endpoint_types;
    const budget = contextBudget(config, meta);
    for (const field of [context, threshold]) {
      const value = budget[field.name].toLocaleString();
      const source = msg.api[budget[field.name + 'Source']];
      field.placeholder = value + ' · ' + source;
      field.nextElementSibling.hidden = !field.value;
      field.title = field.value && tokenCount(field.value) !== budget[field.name] ? field.placeholder : '';
    }
    const profile = await reasoningProfile(config, meta).catch(() => ({}));
    if (id !== revision) return;
    const details = Object.entries(meta).filter(([key]) =>
      /^(capabilities|modalities|input_modalities|output_modalities|architecture|supported_endpoint_types|supported_parameters|context_length|context_window|max_context_window|auto_compact_token_limit|output_reserve|reserved_output_tokens|max_.*tokens|max_images|max_request_bytes|inputTokenLimit|outputTokenLimit|reasoning_efforts|cache)$/i.test(
        key,
      ),
    );
    const levels = profile.levels?.join(' / ');
    const effort = extra.querySelector('.model-levels');
    effort.hidden = !levels;
    effort.querySelector('output').textContent = levels || '';
    metadata.hidden = !details.length;
    showDetails(metadata.querySelector('dl'), details);
  }
  const persist = () => {
    saveAPI(read(), models);
    void describe();
  };
  function resetOverrides() {
    mode.value = context.value = threshold.value = '';
    mode.dispatchEvent(new Event('change'));
  }
  function showModels(ids, selected, other = secondary.value) {
    manual.value = '';
    manual.parentElement.hidden = true;
    retry.hidden = true;
    setModelOptions(model, ids, selected, apiKey.value ? msg.api.fetching : msg.api.automatic);
    secondary.replaceChildren(
      new Option(msg.api.sameModel, ''),
      ...ids.map((id) => new Option(id, id, false, id === other)),
    );
  }
  function update() {
    const partial =
      verified && (!verified.tools || !verified.image || !verified.stream || verified.continuation === false);
    const state = loading
      ? 'loading'
      : failed
        ? 'error'
        : partial
          ? 'partial'
          : verified
            ? 'success'
            : 'idle';
    const label =
      loading === 'list'
        ? msg.api.fetching
        : loading === 'test'
          ? msg.api.testing
          : failed
            ? msg.api.failed
            : verified
              ? (partial ? msg.api.partial : msg.api.available) + '  ' + verified.ms + ' ms'
              : msg.api.untested;
    indicator(state, label);
    retry.disabled = !!loading;
    test.setAttribute('aria-disabled', String(loading === 'test'));
  }
  function cancel() {
    clearTimeout(timer);
    request?.abort();
    request = null;
    loading = null;
  }
  function run(kind, config, action) {
    cancel();
    const current = (request = new AbortController());
    loading = kind;
    failed = false;
    status.textContent = '';
    update();
    return action(
      config,
      AbortSignal.any([current.signal, AbortSignal.timeout(kind === 'test' ? 120000 : 20000)]),
    )
      .then((result) => {
        if (current !== request) return;
        if (kind === 'test') {
          verified = result;
          if (capability && result.protocol === 'responses') void checkCapability(config);
          const report = document.createElement('dl');
          const checked = (value) => (value ? msg.api.passed : msg.api.failedCheck);
          const continuation = result.incremental
            ? checked(result.continuation)
            : result.reasons.includes('continuation')
              ? msg.api.failedCheck
              : ['interactions', 'responses'].includes(result.protocol) && !config.storeResponses && result.mode !== 'responses-ws'
                ? msg.api.storageOff
                : ['interactions', 'responses'].includes(result.protocol)
                  ? msg.api.noId
                  : msg.api.fullContext;
          showDetails(report, [
            [msg.common.model, result.model],
            [msg.api.protocol, protocolName(result.protocol)],
            [msg.api.transport, channel(result)],
            [msg.api.incremental, continuation],
            [msg.api.fallbackReason, fallback(result) || undefined],
            [msg.api.stream, checked(result.stream)],
            [msg.api.tools, checked(result.tools)],
            [msg.api.image, checked(result.image)],
            [msg.api.compaction, compactionResult(result)],
            [msg.api.cached, result.cached == null ? msg.createMode.notReported : result.cached + ' tokens'],
            [msg.api.requestId, result.request],
          ]);
          status.replaceChildren(report);
          return;
        }
        if (!result.size) throw Error(msg.api.invalidList);
        const selected = read().model;
        models = result;
        const ids = [...models.keys()].sort();

        if (selected && !models.has(selected)) ids.unshift(selected);
        if (!selected) {
          verified = false;
          resetCapability();
        }
        showModels(ids, selected || selectModel(ids));
        persist();
      })
      .catch((error) => {
        if (current === request) {
          if (kind === 'list') {
            retry.hidden = false;
            if (model.options[0]?.disabled) model.options[0].text = msg.api.selectRequired;
            if (!custom.parentElement) model.append(custom);
            if (/^API (404|405|501)\b/.test(error.message) || error.message === msg.api.invalidList) {
              status.textContent = msg.api.manualHint;
              return;
            }
          }
          failed = true;
          status.textContent = String(error.message).replaceAll(config.apiKey, '[key]').slice(0, 240);
        }
      })
      .finally(() => {
        if (current === request) {
          request = null;
          loading = null;
          update();
          if (kind === 'test' && document.activeElement === test)
            test.closest('.model-test').scrollIntoView({ block: 'nearest' });
        }
      });
  }
  function refreshModels() {
    const config = read();
    if (config.baseUrl && config.apiKey) void run('list', config, listModels);
  }
  retry.onclick = refreshModels;
  fields.addEventListener('input', ({ target }) => {
    if (
      ![baseUrl, apiKey, model, manual, mode, context, threshold, secondary, storeResponses].includes(target)
    )
      return;
    resetCapability();
    verified = failed = false;
    status.textContent = '';
    if (target === model) {
      manual.parentElement.hidden = model.selectedOptions[0] !== custom;
      if (!manual.parentElement.hidden) manual.focus();
    }
    if ([model, baseUrl].includes(target)) resetOverrides();
    if (target === mode && !models && manual.parentElement.hidden) refreshModels();
    if (target !== baseUrl && target !== apiKey) {
      if (loading === 'test' || (loading === 'list' && [manual, model].includes(target))) cancel();
    } else {
      if (target === baseUrl) {
        apiKey.value = '';
        storeResponses.checked = false;
      }
      showModels([], '');
      models = null;
      cancel();
      timer = setTimeout(refreshModels, 650);
    }
    persist();
    update();
  });
  test.addEventListener('click', () => {
    if (loading === 'test') return;
    if (!baseUrl.reportValidity() || !apiKey.reportValidity()) return;
    const config = read();
    config.endpoints = models?.get(config.model)?.supported_endpoint_types;
    if (!config.model) {
      status.textContent = msg.api.selectRequired;
      (manual.parentElement.hidden ? model : manual).focus();
      return;
    }
    verified = false;
    void run('test', config, testModel);
  });
  return {
    fields,
    open() {
      const config = loadAPI();
      baseUrl.value = config.baseUrl;
      apiKey.value = config.apiKey;
      unwatch ??= observeTransport(showTransport);
      storeResponses.checked = !!config.storeResponses;
      mode.value = config.protocol || '';
      context.value = tokenCount(config.context) ?? '';
      threshold.value = tokenCount(config.threshold) ?? '';
      showModels(
        [...new Set([config.model, config.secondary].filter(Boolean))],
        config.model,
        config.secondary,
      );
      void describe();
      refreshModels();
    },
    dispose() {
      unwatch?.();
      unwatch = undefined;
      cancel();
      resetCapability();
      apiKey.value = '';
    },
  };
}
