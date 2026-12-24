import { msg, switchLanguage } from '../locales/index.js';
import Translate from '@icon-park/svg/es/icons/Translate';
import Sun from '@icon-park/svg/es/icons/Sun';
import Moon from '@icon-park/svg/es/icons/Moon';
import Computer from '@icon-park/svg/es/icons/Computer';

const holidayKey = 'metalbrew.holidayDecorations';
const holidayListeners = new Set();
export let holidayDecorations = true;
try {
  holidayDecorations = localStorage.getItem(holidayKey) !== 'false';
} catch {}

export function setHolidayDecorations(enabled) {
  if (holidayDecorations === enabled) return;
  holidayDecorations = enabled;
  try {
    localStorage.setItem(holidayKey, String(enabled));
  } catch {}
  for (const listener of holidayListeners) listener(enabled);
}

export function observeHolidayDecorations(listener) {
  holidayListeners.add(listener);
  listener(holidayDecorations);
  return () => holidayListeners.delete(listener);
}

const modes = ['auto', 'dark', 'light'];
const icons = { auto: Computer, dark: Moon, light: Sun };
const system = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set();
let mode = document.documentElement.dataset.themeMode || 'auto';
if (!document.documentElement.dataset.themeMode) {
  try {
    const saved = localStorage.getItem('metalbrew-theme');
    if (modes.includes(saved)) mode = saved;
  } catch {}
}

export const currentTheme = () =>
  document.documentElement.dataset.theme || (system.matches ? 'dark' : 'light');

function apply() {
  const theme = mode === 'auto' ? (system.matches ? 'dark' : 'light') : mode;
  const root = document.documentElement;
  root.dataset.themeMode = mode;
  root.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'light' ? '#ced7d8' : '#141414');
  for (const listener of listeners) listener(theme);
}

export function observeTheme(listener) {
  listeners.add(listener);
  listener(currentTheme());
  return () => listeners.delete(listener);
}

export function setThemeMode(value) {
  mode = value;
  try {
    localStorage.setItem('metalbrew-theme', mode);
  } catch {}
  apply();
}

export function createDisplayControls(container) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'display-toggle theme-toggle';
  container.append(button);
  function updateThemeButton() {
    const next = modes[(modes.indexOf(mode) + 1) % modes.length];
    const label = msg.theme.switch(msg.theme[mode], msg.theme[next]);
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = `<span class="icon" aria-hidden="true">${icons[mode]({ theme: 'outline', size: 19, fill: 'currentColor', strokeWidth: 3 })}</span>`;
  }
  observeTheme(updateThemeButton);
  window.addEventListener('languagechange', updateThemeButton);
  button.addEventListener('click', () => {
    setThemeMode(modes[(modes.indexOf(mode) + 1) % modes.length]);
  });
  const language = document.createElement('button');
  language.type = 'button';
  language.className = 'display-toggle language-toggle';
  language.title = msg.language.switch;
  language.setAttribute('aria-label', language.title);
  language.innerHTML = `<span class="icon" aria-hidden="true">${Translate({ theme: 'outline', size: 19, fill: 'currentColor', strokeWidth: 3 })}</span>`;
  language.addEventListener('click', switchLanguage);
  container.append(language);
}

system.addEventListener('change', () => {
  if (mode === 'auto') apply();
});
window.addEventListener('storage', (event) => {
  if (event.key !== 'metalbrew-theme' && event.key !== null) return;
  mode = modes.includes(event.newValue) ? event.newValue : 'auto';
  apply();
});
apply();
