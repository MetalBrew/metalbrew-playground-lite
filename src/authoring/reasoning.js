export function nativeProvider(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return;
  }
  if (url.hostname === 'api.anthropic.com') return 'anthropic';
  if (url.hostname === 'generativelanguage.googleapis.com' && !url.pathname.includes('/openai'))
    return 'google';
}

export function protocol(config) {
  if (config.protocol) return config.protocol;
  const native = nativeProvider(config.baseUrl);
  const endpoints = Array.isArray(config.endpoints)
    ? config.endpoints.map((value) =>
        String(value)
          .toLowerCase()
          .replace(/[ _/:.-]/g, ''),
      )
    : [];
  const offers = (pattern) => endpoints.some((value) => pattern.test(value));
  const gpt = /^(gpt-|o[134]\b)/i.test(config.model?.split('/').at(-1));

  if (offers(/^(openai)?responses?$/) || (gpt && offers(/^openai$/))) return 'responses';
  const interactions = offers(/^(google|gemini)?interactions$/);
  if (interactions && config.storeResponses) return 'interactions';
  if (native === 'anthropic' || offers(/^(anthropic|claude)(messages)?$|^messages$/)) return 'anthropic';
  if (native === 'google' || offers(/^(google|gemini)(generatecontent)?$|^generatecontent$/))
    return config.storeResponses ? 'interactions' : 'google';
  if (offers(/^openai$|^(openai)?chat(completions)?$|^completions$/)) return 'chat';
  if (interactions) return 'interactions';
  return gpt ? 'responses' : 'chat';
}

export function tokenCount(value) {
  const n = typeof value === 'string' ? Number(value.replaceAll(',', '')) : value;
  return Number.isSafeInteger(n) && n > 1 ? n : undefined;
}

export function contextBudget(config, meta = {}, rua = false) {
  const first = (...values) => values.map(tokenCount).find(Boolean);
  const window = first(
    meta.context_length,
    meta.context_window,
    meta.max_context_length,
    meta.max_context_window,
    meta.top_provider?.context_length,
    meta.inputTokenLimit,
    meta.max_input_tokens,
  );
  const model = config.model?.split('/').at(-1);
  const fallback = ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.1-terra'].includes(model) ? 500000 : 272000;
  const custom = tokenCount(config.context);
  const context = Math.min(custom ?? window ?? fallback, window ?? Infinity);
  const headroom = first(meta.output_reserve, meta.reserved_output_tokens);
  const suggested = first(meta.auto_compact_token_limit, headroom && context - headroom);
  const requested = tokenCount(config.threshold);
  const inputLimit = Math.min(
    first(meta.max_input_tokens, meta.inputTokenLimit) ?? Infinity,
    headroom < context ? context - headroom : context,
  );
  const threshold = Math.min(
    [requested, suggested].find((value) => value < context) ?? Math.floor(context * 0.9),
    inputLimit,
  );
  const limits = {
    context,
    threshold,
    contextSource: custom === context ? 'manual' : window ? 'provider' : 'fallback',
    thresholdSource:
      requested === threshold
        ? 'manual'
        : suggested === threshold || threshold !== Math.floor(context * 0.9)
          ? 'provider'
          : 'automaticThreshold',
  };
  if (rua) {
    // Leave room to defer automatic compaction even when the configured threshold is very high.
    limits.hard = Math.min(Math.floor(context * 0.97), inputLimit);
    limits.passive = Math.min(threshold, Math.floor(limits.hard * 0.95));
    limits.soft = Math.min(Math.floor(context * 0.7), Math.floor(limits.passive * 0.85));
  }
  return limits;
}

function advertised(item) {
  const caps = item.capabilities;
  const values =
    item.supported_reasoning_efforts ??
    item.reasoning_efforts ??
    item.reasoning_levels ??
    item.supported_reasoning_levels ??
    item.thinking_levels ??
    item.reasoning_effort ??
    item.reasoning?.efforts ??
    caps?.reasoning?.efforts ??
    caps?.reasoning_efforts ??
    caps?.reasoning_effort ??
    item.parameters?.reasoning_effort ??
    item.supported_parameters?.reasoning_effort ??
    item.supportedThinkingLevels ??
    caps?.effort;
  if (
    values === false ||
    values?.supported === false ||
    caps?.reasoning?.supported === false ||
    caps?.reasoning === false ||
    item.reasoning === false
  )
    return [];
  const list = Array.isArray(values) ? values : (values?.enum ?? values?.levels ?? values?.values ?? values);
  if (Array.isArray(list))
    return [
      ...new Set(
        list
          .map((v) => v?.effort ?? v?.value ?? v?.id ?? v)
          .filter((v) => typeof v === 'string' && v !== 'auto' && v.length && v.length < 40),
      ),
    ];
  if (list && typeof list === 'object') {
    const enabled = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].filter(
      (k) => list[k] === true || list[k]?.supported,
    );
    if (enabled.length || list.supported === false) return enabled;
  }
}

export async function reasoningProfile(config, item = {}) {
  const id = config.model.toLowerCase().split('/').at(-1).split(':')[0];
  const native = protocol(config);
  const router = /\/\/openrouter\.ai\//.test(config.baseUrl);
  let levels = advertised(item),
    mode =
      native === 'anthropic' ? native : ['google', 'interactions'].includes(native) ? 'google' : 'compatible';
  if (/^deepseek-v4/.test(id)) mode = 'deepseek';
  if (levels == null) {
    if (/^(gpt-|o[134]\b)/.test(id)) {
      const { openaiModelCapabilities } = await import('@ai-sdk/openai');
      levels = openaiModelCapabilities(id)?.endpoints.chat?.capabilities.reasoning?.efforts;
      if (!levels && /^(?:o[13](?:-mini)?|o4-mini)(?:-20[0-9-]+)?$/.test(id))
        levels = ['low', 'medium', 'high'];
    } else if (id.startsWith('claude-')) {
      const { anthropicModelCapabilities } = await import('@ai-sdk/anthropic');
      levels = anthropicModelCapabilities(id.replace(/(\d)\.(\d)/g, '$1-$2'))?.endpoints.messages
        ?.capabilities.reasoning?.efforts;
    } else if (id.startsWith('gemini-')) {
      const { googleModelCapabilities } = await import('@ai-sdk/google');
      const caps = googleModelCapabilities(id)?.endpoints.generateContent?.capabilities.reasoning;
      if (caps?.support === true) levels = caps.efforts;
    } else if (/^deepseek-v4/.test(id)) {
      levels = ['none', 'high', 'max'];
    } else if (/^qwen3(?:\.\d+)?(?:-|$)/.test(id) && !/thinking|instruct|coder/.test(id)) {
      levels = ['none', 'enabled'];
      mode = 'qwen';
    } else if (/^glm-(4\.[567]|5)/.test(id)) {
      levels = ['none', 'enabled'];
      mode = 'thinking';
    } else if (item.supported_parameters?.includes?.('reasoning_effort')) levels = ['low', 'medium', 'high'];
  }
  if (router) {
    mode = 'router';
    levels = levels?.filter((v) => ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(v));
  }
  return { levels: levels || [], mode };
}

export function reasoningParams(mode, effort) {
  if (!effort) return {};
  if (mode === 'router') return { reasoning: { effort } };
  if (mode === 'qwen') return { enable_thinking: effort !== 'none' };
  if (mode === 'thinking' || mode === 'deepseek')
    return {
      thinking: { type: effort === 'none' ? 'disabled' : 'enabled' },
      ...(mode === 'deepseek' && effort !== 'none' && { reasoning_effort: effort }),
    };
  return { reasoning_effort: effort };
}
