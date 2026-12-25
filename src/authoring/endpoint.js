import { nativeProvider } from './reasoning.js';
import { msg } from '../locales/index.js';

export function endpoint(config, path) {
  const url = new URL(config.baseUrl);
  const native = ['google', 'interactions', 'anthropic'].includes(config.protocol)
    ? config.protocol
    : nativeProvider(url);
  if (url.pathname === '/' && native) url.pathname = native === 'anthropic' ? '/v1' : '/v1beta';
  url.pathname = url.pathname.replace(/\/+$/, '') + '/' + path;
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error(msg.api.invalidUrl);
  return url.href;
}
