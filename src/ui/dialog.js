export function bindDialog(dialog, dismiss) {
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
    close({ restoreFocus = opener, remove = false } = {}) {
      if (dialog.open) dialog.close();
      if (remove) dialog.remove();
      if (restoreFocus?.isConnected && document.activeElement !== restoreFocus) restoreFocus.focus({ preventScroll: true });
      opener = null;
    },
  };
}
