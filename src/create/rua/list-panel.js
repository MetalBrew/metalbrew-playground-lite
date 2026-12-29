import Close from '@icon-park/svg/es/icons/Close';
import { msg } from '../../locales/index.js';
import { attachPopover, button, element } from '../../ui/controls.js';
import { createPanelFocus } from '../../ui/focus-backdrop.js';
import { edgeViewport, horizontalList, observeScrollEdges } from '../../ui/list.js';
import './team-panel.css';

export function listPanel(header, trigger, className, prepare, channels = false) {
  trigger.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  const panel = element('section', 'cr-popover ' + className);
  panel.setAttribute('role', 'dialog');
  const title = element('strong', '');
  const bar = element('div', 'rua-team-bar');
  bar.append(
    title,
    button(msg.createMode.close, Close, () => panel.hidePopover()),
  );
  panel.append(bar);
  const track = channels && horizontalList(panel, 'rua-channels', { fade: 14 }).track;
  panel.insertAdjacentHTML('beforeend', edgeViewport('rua-team-list', '<div></div>', { blur: false }));
  const list = panel.lastChild.firstChild;
  observeScrollEdges(list);
  header.append(trigger, panel);
  attachPopover(trigger, panel, prepare);
  const focus = createPanelFocus(document.body);
  const slot = element('span', 'rua-trigger-slot');
  panel.addEventListener('toggle', () => {
    const open = panel.matches(':popover-open');
    focus.toggle(trigger, panel, open);
    if (open) {
      slot.style.width = trigger.offsetWidth + 'px';
      slot.style.height = trigger.offsetHeight + 'px';
      trigger.before(slot);
      trigger.popover = 'manual';
      trigger.showPopover();
    } else {
      trigger.popover = null;
      slot.remove();
    }
  });
  return { panel, list, title, track, bar };
}
