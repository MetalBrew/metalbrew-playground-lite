// Prefer the actual deployment's model descriptor over upstream defaults.
export function nativeProvider(baseUrl) {
  let url;
  try { url = new URL(baseUrl); } catch { return; }
  if (url.hostname === 'api.anthropic.com') return 'anthropic';
  if (url.hostname === 'generativelanguage.googleapis.com' && !url.pathname.includes('/openai')) return 'google';
}

function advertised(item) {
  const caps = item.capabilities;
  const values = item.supported_reasoning_efforts ?? item.reasoning_efforts ?? item.reasoning_levels ??
    item.supported_reasoning_levels ?? item.thinking_levels ?? item.reasoning_effort ?? item.reasoning?.efforts ??
    caps?.reasoning?.efforts ?? caps?.reasoning_efforts ?? caps?.reasoning_effort ?? item.parameters?.reasoning_effort ??
    item.supported_parameters?.reasoning_effort ?? item.supportedThinkingLevels ?? caps?.effort;
  if (values === false || values?.supported === false || caps?.reasoning?.supported === false || caps?.reasoning === false || item.reasoning === false) return [];
  const list = Array.isArray(values) ? values : values?.enum ?? values?.levels ?? values?.values ?? values;
  if (Array.isArray(list)) return [...new Set(list.map(v => v?.effort ?? v?.value ?? v?.id ?? v)
    .filter(v => typeof v === 'string' && v !== 'auto' && v.length && v.length < 40))];
  if (list && typeof list === 'object') {
    const enabled = ['none','minimal','low','medium','high','xhigh','max'].filter(k => list[k] === true || list[k]?.supported);
    if (enabled.length || list.supported === false) return enabled;
  }
}

// Load the relevant SDK's model table lazily, only for the selected model.
export async function reasoningProfile(config, item = {}) {
  const id = config.model.toLowerCase().split('/').at(-1).split(':')[0];
  const native = nativeProvider(config.baseUrl);
  const router = /\/\/openrouter\.ai\//.test(config.baseUrl);
  let levels = advertised(item), mode = native || 'compatible';
  if (/^deepseek-v4/.test(id)) mode = 'deepseek';
  if (levels == null) {
    if (/^(gpt-|o[134]\b)/.test(id)) {
      const { openaiModelCapabilities } = await import('@ai-sdk/openai');
      levels = openaiModelCapabilities(id)?.endpoints.chat?.capabilities.reasoning?.efforts;
      if (!levels && /^(?:o[13](?:-mini)?|o4-mini)(?:-20[0-9-]+)?$/.test(id)) levels = ['low','medium','high'];
    } else if (id.startsWith('claude-')) {
      const { anthropicModelCapabilities } = await import('@ai-sdk/anthropic');
      levels = anthropicModelCapabilities(id.replace(/(\d)\.(\d)/g, '$1-$2'))?.endpoints.messages?.capabilities.reasoning?.efforts;
    } else if (id.startsWith('gemini-')) {
      const { googleModelCapabilities } = await import('@ai-sdk/google');
      const caps = googleModelCapabilities(id)?.endpoints.generateContent?.capabilities.reasoning;
      if (caps?.support === true) levels = caps.efforts;
    } else if (/^deepseek-v4/.test(id)) {
      levels = ['none','high','max'];
    } else if (/^qwen3(?:\.\d+)?(?:-|$)/.test(id) && !/thinking|instruct|coder/.test(id)) {
      levels = ['none','enabled'];
      mode = 'qwen';
    } else if (/^glm-(4\.[567]|5)/.test(id)) {
      levels = ['none','enabled'];
      mode = 'thinking';
    } else if (item.supported_parameters?.includes?.('reasoning_effort')) levels = ['low','medium','high'];
  }
  if (router) {
    mode = 'router';
    levels = levels?.filter(v => ['none','minimal','low','medium','high','xhigh'].includes(v));
  }
  return { levels: levels || [], mode };
}

export function reasoningParams(mode, effort) {
  if (!effort) return {};
  if (mode === 'router') return { reasoning: { effort } };
  if (mode === 'qwen') return { enable_thinking: effort !== 'none' };
  if (mode === 'thinking' || mode === 'deepseek') return {
    thinking: { type: effort === 'none' ? 'disabled' : 'enabled' },
    ...(mode === 'deepseek' && effort !== 'none' && { reasoning_effort: effort }),
  };
  return { reasoning_effort: effort };
}
