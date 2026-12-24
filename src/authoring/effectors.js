import Check from '@icon-park/svg/es/icons/Check';
import Robot from '@icon-park/svg/es/icons/Robot';
import { msg } from '../locales/index.js';
import { button, menuButton } from '../ui/controls.js';

export function mountEffectors(topbar, { variant }, change, locked) {
  const variants = ['', 'gripper', 'left-gripper', 'right-gripper'];
  const label = (key) => ['left', 'right'].map((side) => {
    const jaw = key === 'gripper' || key === side + '-gripper';
    return msg.common[side] + ' ' + (jaw ? msg.ui.gripper : msg.ui.hand);
  }).join(' · ');
  const picker = menuButton(msg.ui.endEffector + ' · ' + label(variant), Robot, () =>
    variants.map((key) => {
      const item = button(label(key), key === variant ? Check : null, () => change(key));
      item.disabled = key === variant || !!locked();
      return item;
    }),
  );
  topbar.reset.after(...picker.children);
}
