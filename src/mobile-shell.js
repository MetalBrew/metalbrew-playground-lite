import './mobile.css';
import { icon } from './runtime.js';
import { createThemeToggle } from './theme.js';

export const mobileEnded = `<section id="session-ended" class="mobile-ended" hidden><h1>${icon('notice', 40)}<span>连接已断开</span></h1><p>请重新扫码配对。</p></section>`;
export const mobileConnection = '<div class="mobile-connection"><span id="connection-dot" aria-hidden="true"></span><strong id="connection-label" role="status">正在连接</strong><span id="computer-name"></span><button type="button" id="disconnect" class="danger-action">断开</button></div>';

export function createMobileShell(root, content) {
  root.innerHTML = `<header class="mobile-brand"><strong>MetalBrew</strong><span>Playground</span><b>Lite</b></header>${content}`;
  createThemeToggle(root.querySelector('.mobile-brand'));
}
