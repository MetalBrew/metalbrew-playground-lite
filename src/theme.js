import Sun from '@icon-park/svg/es/icons/Sun';
import Moon from '@icon-park/svg/es/icons/Moon';
import Computer from '@icon-park/svg/es/icons/Computer';

const modes = ['auto', 'dark', 'light'];
const labels = { auto: '自动', dark: '深色', light: '浅色' };
const icons = { auto: Computer, dark: Moon, light: Sun };
const system = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set();
let mode = document.documentElement.dataset.themeMode || 'auto';
if (!document.documentElement.dataset.themeMode) {
  try { const saved = localStorage.getItem('metalbrew-theme'); if (modes.includes(saved)) mode = saved; } catch {}
}

export const currentTheme = () => document.documentElement.dataset.theme || (system.matches ? 'dark' : 'light');

function apply() {
  const theme = mode === 'auto' ? system.matches ? 'dark' : 'light' : mode;
  const root = document.documentElement;
  root.dataset.themeMode = mode;
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#ced7d8' : '#141414');
  for (const listener of listeners) listener(theme);
}

export function observeTheme(listener) {
  listeners.add(listener);
  listener(currentTheme());
  return () => listeners.delete(listener);
}

export function createThemeToggle(container) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'theme-toggle';
  container.append(button);
  observeTheme(() => {
    const next = modes[(modes.indexOf(mode) + 1) % modes.length];
    const label = `颜色模式：${labels[mode]}，点击切换为${labels[next]}`;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = `<span class="icon" aria-hidden="true">${icons[mode]({ theme: 'outline', size: 19, fill: 'currentColor', strokeWidth: 3 })}</span>`;
  });
  button.addEventListener('click', () => {
    mode = modes[(modes.indexOf(mode) + 1) % modes.length];
    try { localStorage.setItem('metalbrew-theme', mode); } catch {}
    apply();
  });
}

system.addEventListener('change', () => { if (mode === 'auto') apply(); });
window.addEventListener('storage', (event) => {
  if (event.key !== 'metalbrew-theme' && event.key !== null) return;
  mode = modes.includes(event.newValue) ? event.newValue : 'auto';
  apply();
});
apply();
