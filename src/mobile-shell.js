import './mobile.css';
import { icon } from './runtime.js';
import { createThemeToggle } from './theme.js';

export const mobileEnded = `<section id="session-ended" class="mobile-ended" hidden><h1>${icon('notice', 40)}<span>连接已断开</span></h1><p>如需再次使用，请重新扫描二维码。</p></section>`;
export const mobileConnection = '<div class="mobile-connection" role="status"><span id="connection-dot"></span><strong id="connection-label">正在连接</strong><span id="computer-name"></span><button type="button" id="disconnect">断开</button></div>';

export function createMobileShell(root, content) {
  root.innerHTML = `<header class="mobile-brand"><strong>MetalBrew</strong><span>Playground</span><b>Lite</b></header>${content}`;
  createThemeToggle(root.querySelector('.mobile-brand'));
}
