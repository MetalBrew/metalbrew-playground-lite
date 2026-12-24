import './dialog.css';

export function bindDialog(dialog, dismiss) {
  const animate = !dialog.classList.contains('notebook-image-preview');
  if (animate) dialog.classList.add('lite-dialog');
  let opener;
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dismiss();
  });
  return {
    open(source = document.activeElement) {
      opener = source;
      if (!dialog.isConnected) document.body.append(dialog);
      dialog.showModal();
    },
    async close({ restoreFocus = opener, remove = false } = {}) {
      if (dialog.classList.contains('is-closing')) return;
      if (!animate) dialog.close();
      else if (dialog.open) {
        dialog.classList.add('is-closing');
        dialog.inert = true;
        await Promise.allSettled(dialog.getAnimations().map((a) => a.finished));
        dialog.close();
        dialog.classList.remove('is-closing');
        dialog.inert = false;
      }
      if (remove) dialog.remove();
      if (restoreFocus?.isConnected && document.activeElement !== restoreFocus)
        restoreFocus.focus({ preventScroll: true });
      opener = null;
    },
  };
}
