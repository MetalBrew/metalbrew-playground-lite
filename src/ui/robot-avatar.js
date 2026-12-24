import { element } from './controls.js';

let serial = 0;
export function robotAvatar(color, real = false) {
  const gradient = real && 'robot-cover-' + ++serial;
  const icon = element('span', 'robot-avatar');
  icon.style.color = color;
  icon.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true">
    <path fill="#47535b" d="M23 42h20v11q-10 7-20 0z"/>
    <path fill="#30383f" d="M23 45h20v6q-10 7-20 0z"/>
    <path fill="#e5e5e2" stroke="#15252f" stroke-opacity=".1" d="M8 17Q8 11 16 9L35 6Q40 5 44 8L54 14Q58 17 58 23V42Q58 49 51 51L32 55Q26 56 22 53L12 47Q8 45 8 39Z"/>
    <path fill="currentColor" d="M8 17Q8 11 16 9L35 6Q40 5 44 8L48 10.5L24 15Q17 16 17 23V42L8 37Z"/>
    <path fill="#182b36" fill-opacity=".12" d="M8 16L22 24V53L12 47Q8 45 8 39Z"/>
    <path fill="#fff" fill-opacity=".32" d="M10 13Q12 10 16 9L35 6Q40 5 44 8L49 11L21 17Z"/>
    <g transform="translate(25 20) skewY(-10)">
      <rect width="33" height="37" rx="9" fill="#f9f8f4"/>
      <rect x="2" y="2" width="30" height="34" rx="8" fill="#edece9"/>
      <g stroke="#22282b" stroke-linecap="round"><path stroke-width="2.8" d="M12 14v6m9-6v6"/><path stroke-width="1.6" d="M10 10h4m5 0h4"/></g>
      <circle cx="29" cy="8" r="1.5" fill="#a2a4a4"/>
    </g></svg>`;
  if (real) {
    icon.firstChild.insertAdjacentHTML(
      'afterbegin',
      '<defs><linearGradient id="' +
        gradient +
        '" x2="90%" y2="80%">' +
        '<stop stop-color="#37e3de"/><stop offset=".38" stop-color="#529aff"/><stop offset=".67" stop-color="#a069ff"/><stop offset="1" stop-color="#ff8498"/></linearGradient></defs>',
    );
    icon.querySelector('[fill="currentColor"]').setAttribute('fill', 'url(#' + gradient + ')');
  }
  return icon;
}
