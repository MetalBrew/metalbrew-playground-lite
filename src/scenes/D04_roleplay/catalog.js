import Edit from '@icon-park/svg/es/icons/FileEditing';
import Add from '@icon-park/svg/es/icons/Add';
import More from '@icon-park/svg/es/icons/More';
import Rename from '@icon-park/svg/es/icons/EditName';
import Copy from '@icon-park/svg/es/icons/Copy';
import Delete from '@icon-park/svg/es/icons/Delete';
import { button, menuButton, element } from '../../ui/controls.js';
import { button as studioButton, studioGroup } from '../../authoring/panels.js';
import { setPressed } from '../../ui/choice-state.js';
import { edgeViewport, observeScrollEdges, updateKeyedList } from '../../ui/list.js';
import { t } from '../../workshop/common.js';

export function roleCatalog(list, host) {
  list.classList.add('studio-library', 'role-projects');
  list.innerHTML = `<header><div class="studio-library-heading"><h2>${t('角色项目', 'Characters')}</h2></div></header>
    ${edgeViewport('library-viewport', '<div class="catalog-items studio-actions"></div>')}
    <div class="studio-library-buttons">
      ${studioButton('blank', t('空白项目', 'Blank project'), Add, 'studio-import-button')}
      ${studioButton('new', t('新角色', 'New character'), Edit, 'primary')}
    </div>`;
  list.querySelector('[data-studio=blank]').onclick = host.create;
  list.querySelector('[data-studio=new]').onclick = host.agent;
  const catalog = list.querySelector('.studio-actions');
  const unwatch = observeScrollEdges(catalog, list.querySelector('header'));
  const groups = new Map();
  const hints = {
    atelier: t('街角花店', 'Flower shop'),
    lobby: t('博物馆入口', 'Museum gate'),
    orbit: t('轨道展厅', 'Space gallery'),
  };
  function update(entries, selected) {
    const builtins = [],
      own = [];
    for (const entry of entries) (Object.hasOwn(hints, entry[0]) ? builtins : own).push(entry);
    const sections = [
      [t('我的角色', 'My characters'), own],
      [t('推荐角色', 'Featured characters'), builtins],
    ];
    updateKeyedList(
      catalog,
      groups,
      sections.filter(([, rows]) => rows.length),
      ([title]) => title,
      ([title, rows], group) => {
        group ??= studioGroup(true);
        const [summary, items] = group.children;
        summary.firstChild.textContent = title;
        updateKeyedList(
          items,
          group.rows,
          rows,
          ([key]) => key,
          ([key, name], row) => {
            if (!row) {
              row = element('div', 'role-row');
              const item = button(name, null, () => host.open(key));
              item.className = 'catalog-item';
              item.dataset.project = key;
              item.replaceChildren(element('span', 'catalog-label'));
              if (Object.hasOwn(hints, key)) item.append(element('small', '', hints[key]));
              const menu = menuButton(t('角色选项', 'Character options'), More, () => {
                const action = (label, icon, run) => button(label, icon, () => run(key), label);
                return [
                  action(t('编辑人设', 'Edit persona'), Edit, host.edit),
                  action(t('创建副本', 'Duplicate'), Copy, host.duplicate),
                  ...(rows === own
                    ? [
                        action(t('重命名', 'Rename'), Rename, host.rename),
                        action(t('删除', 'Delete'), Delete, host.remove),
                      ]
                    : []),
                ];
              });
              row.append(item, menu);
            }
            const item = row.firstChild;
            item.title = item.ariaLabel = name;
            item.firstChild.textContent = name;
            item.classList.toggle('active', key === selected);
            setPressed(item, key === selected);
            return row;
          },
        );
        return group;
      },
    );
  }
  return {
    update,
    dispose() {
      unwatch();
      list.replaceChildren();
      list.classList.remove('role-projects', 'studio-library');
    },
  };
}
