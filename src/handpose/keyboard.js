export function listenWhileHeld(code, enabled, setHeld) {
  window.addEventListener('keydown', (event) => {
    if (event.code !== code || event.repeat || event.ctrlKey || event.altKey || event.metaKey || !enabled()) return;
    if (event.target instanceof HTMLElement && (
      event.target.isContentEditable || event.target.matches('textarea, input:not([type="checkbox"])')
    )) return;
    event.preventDefault();
    setHeld(true);
  });
  window.addEventListener('keyup', (event) => {
    if (event.code === code) setHeld(false);
  });
  window.addEventListener('blur', () => setHeld(false));
}
