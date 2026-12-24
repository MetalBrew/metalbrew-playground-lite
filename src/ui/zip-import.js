import { msg } from '../locales/index.js';

export function zipImport(panel, receive, toast, disabled = () => false) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.zip,application/zip';
  function submit(files) {
    if (disabled()) return;
    const file = files[0];
    if (files.length !== 1 || !/\.zip$/i.test(file.name) || !file.size) return toast(msg.common.oneZip);
    void receive(file);
  }
  input.onchange = () => {
    if (input.files.length) submit(input.files);
    input.value = '';
  };
  const clear = () => {
    delete panel.dataset.zipDrop;
  };
  panel.ondragover = (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = disabled() ? 'none' : 'copy';
    if (!disabled()) panel.dataset.zipDrop = msg.common.dropZip;
  };
  panel.ondragleave = (event) => {
    if (!panel.contains(event.relatedTarget)) clear();
  };
  panel.ondrop = (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    clear();
    submit(event.dataTransfer.files);
  };
  return () => input.click();
}
