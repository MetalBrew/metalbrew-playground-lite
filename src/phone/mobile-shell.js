import { msg } from '../locales/index.js';
import './mobile.css';
import { icon } from '../ui/lite-icons.js';
import { createDisplayControls } from '../ui/theme.js';

export const mobileEnded = `<section id="session-ended" class="mobile-ended" hidden><h1>${icon('notice', 40)}<span>${msg.mobile.ended}</span></h1><p>${msg.mobile.scanAgain}</p></section>`;
export const mobileConnection = `<div class="mobile-connection"><span id="connection-dot" aria-hidden="true"></span><strong id="connection-label" role="status">${msg.common.connecting}</strong><span id="computer-name"></span><button type="button" id="disconnect" class="danger-action">${msg.mobile.disconnect}</button></div>`;

export function createMobileShell(root, content) {
  root.innerHTML = `<header class="mobile-brand"><strong>MetalBrew</strong><span>Playground</span><b>Lite</b></header>${content}`;
  createDisplayControls(root.querySelector('.mobile-brand'));
}
