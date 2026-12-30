import { glyph } from './lite-icons.js';
import { msg, switchLanguage } from '../locales/index.js';
import Translate from '@icon-park/svg/es/icons/Translate';
import Sun from '@icon-park/svg/es/icons/Sun';
import Moon from '@icon-park/svg/es/icons/Moon';
import Computer from '@icon-park/svg/es/icons/Computer';

const holidayListeners = new Set();
function decorations(key, initial) {
  let enabled = initial;
  try {
    const value = localStorage.getItem(key);
    if (value !== null) enabled = value === 'true';
  } catch {}
  return { key, initial, enabled };
}
const builtin = decorations('metalbrew.holidayDecorations', true);
const workshop = decorations('metalbrew.workshop.holidayDecorations', false);
let preference = builtin;
export let holidayDecorations = builtin.enabled;

export function useWorkshopDecorations(active) {
  preference = active ? workshop : builtin;
  setHolidayDecorations(preference.enabled);
}

export function resetHolidayDecorations() {
  for (const item of [builtin, workshop]) {
    item.enabled = item.initial;
    localStorage.removeItem(item.key);
  }
  setHolidayDecorations(preference.enabled);
}

export function setHolidayDecorations(enabled) {
  if (preference.enabled !== enabled) {
    preference.enabled = enabled;
    try {
      localStorage.setItem(preference.key, String(enabled));
    } catch {}
  }
  if (holidayDecorations === enabled) return;
  holidayDecorations = enabled;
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

export const themeColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function apply() {
  const theme = mode === 'auto' ? (system.matches ? 'dark' : 'light') : mode;
  const root = document.documentElement;
  root.dataset.themeMode = mode;
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor('--page-bg'));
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
    button.innerHTML = glyph(icons[mode], 19, { strokeWidth: 3 });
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
  language.innerHTML = glyph(Translate, 19, { strokeWidth: 3 });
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
