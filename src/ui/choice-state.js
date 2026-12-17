export function setPressed(button, pressed) {
  const value = String(Boolean(pressed));
  if (button.getAttribute('aria-pressed') !== value) button.setAttribute('aria-pressed', value);
}

export function setCurrent(element, current) {
  if (current && !element.hasAttribute('aria-current')) element.setAttribute('aria-current', 'true');
  else if (!current && element.hasAttribute('aria-current')) element.removeAttribute('aria-current');
}
