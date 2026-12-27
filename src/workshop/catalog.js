import { zipImport } from '../ui/zip-import.js';
import { msg } from '../locales/index.js';
import Plus from '@icon-park/svg/es/icons/Plus';
import Upload from '@icon-park/svg/es/icons/Upload';
import Delete from '@icon-park/svg/es/icons/Delete';
import Shop from '@icon-park/svg/es/icons/Shop';
import { glyph, icon } from '../ui/lite-icons.js';
import { firstScene, workshop } from '../scenes/index.js';
import { button, element } from '../ui/controls.js';
import { t } from './common.js';

export function attachProjects(panel, list, select, toast) {
  const link = element('a', 'catalog-item catalog-explore');
  link.href = '?workshop';
  link.dataset.workshopLink = '';
  const group = element('details', 'catalog-group');
  const summary = element('summary', '');
  group.open = true;
  summary.setAttribute('aria-expanded', 'true');
  const rows = element('div', 'catalog-items');
  group.append(summary, rows);
  list.prepend(link);
  list.append(group);
  const footer = element('div', 'ws-footer');
  panel.append(footer);
  const pick = zipImport(panel, add, toast, () => footer.inert);
  async function add(file) {
    footer.inert = true;
    try {
      if (file?.size > 130 * 1024 * 1024)
        throw Error(t('请选择不超过 130 MiB 的 ZIP 文件。', 'Choose a ZIP file up to 130 MiB.'));
      const api = await import('./projects.js');
      const id = file
        ? await api.importExample(async () => new Uint8Array(await file.arrayBuffer()))
        : await api.blankProject();
      if (id) {
        group.open = true;
        summary.setAttribute('aria-expanded', 'true');
        await select(id);
      }
    } catch (error) {
      toast(file ? msg.common.badProject + ' · ' + error.message : error.message);
    } finally {
      footer.inert = false;
    }
  }
  function refresh() {
    const active = rows.querySelector('.active')?.dataset.scene;
    link.innerHTML = glyph(Shop, 20) + workshop.title;
    summary.innerHTML = workshop.title + icon('up', 16);
    const create = t('新例程', 'New project'),
      load = t('导入', 'Import');
    footer.replaceChildren(
      button(create, Plus, () => add(), create),
      button(load, Upload, pick, load),
    );
    group.hidden = !workshop.items.length;
    rows.replaceChildren();
    for (const item of workshop.items) {
      const row = element('div', 'ws-local');
      const open = element('button', 'catalog-item');
      open.dataset.scene = item.id;
      open.title = item.title;
      if (item.id === active) {
        open.classList.add('active');
        open.setAttribute('aria-current', 'true');
      }
      open.append(
        element('span', 'catalog-number', item.number),
        element('span', 'catalog-label', item.title),
      );
      const remove = button(t('删除本地例程', 'Delete local project'), Delete, async () => {
        const { deleteExample } = await import('./projects.js');
        const selected = open.classList.contains('active');
        if ((await deleteExample(item.id)) && selected) await select(firstScene);
      });
      row.append(open, remove);
      rows.append(row);
    }
  }
  window.addEventListener('workshopchange', refresh);
  window.addEventListener('languagechange', refresh);
  refresh();
}
