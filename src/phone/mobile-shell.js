import { disconnectButton } from '../ui/disconnect.js';
import { createWordmark } from '../ui/wordmark.js';
import { msg } from '../locales/index.js';
import './mobile.css';
import { icon } from '../ui/lite-icons.js';
import { createDisplayControls } from '../ui/theme.js';

export const mobileEnded = `<section id="session-ended" class="mobile-ended" hidden><h1>${icon('notice', 40)}<span>${msg.mobile.ended}</span></h1><p>${msg.mobile.scanAgain}</p></section>`;
export const mobileConnection = `<div class="mobile-connection"><span id="connection-dot" aria-hidden="true"></span><strong id="connection-label" role="status">${msg.common.connecting}</strong><span id="computer-name"></span></div>`;

export function createMobileShell(root, content) {
  root.innerHTML = `<header class="mobile-brand"></header>${content}`;
  const connection = root.querySelector('.mobile-connection');
  if (connection) {
    const control = disconnectButton();
    control.id = 'disconnect';
    connection.append(control);
  }
  const header = root.querySelector('.mobile-brand');
  header.append(createWordmark());
  createDisplayControls(header);
}
