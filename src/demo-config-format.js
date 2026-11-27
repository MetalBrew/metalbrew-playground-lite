export const isDemoPIN = (value) => typeof value === 'string' && value.length === 5 && !/[^\x00-\x7f]/.test(value);

const credentials = (value) => {
  const apiKey = value?.apiKey, model = value?.model;
  if (typeof apiKey !== 'string' || !apiKey || apiKey.length > 512 || /[^!-~]/.test(apiKey) || typeof model !== 'string' || !model.trim() || model.length > 256) {
    throw new Error('无效的演示 API 配置');
  }
  return { apiKey, model: model.trim() };
};

export function normalizeDemoAPIConfig(value) {
  let base;
  try { base = new URL(value?.llm?.baseUrl); }
  catch { throw new Error('无效的演示 API 配置'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('无效的演示 API 配置');
  }
  return { robo: credentials(value.robo), llm: { baseUrl: base.href.replace(/\/+$/, ''), ...credentials(value.llm) } };
}
