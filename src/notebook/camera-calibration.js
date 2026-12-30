import Close from '@icon-park/svg/es/icons/Close';
import Upload from '@icon-park/svg/es/icons/Upload';
import Download from '@icon-park/svg/es/icons/Download';
import More from '@icon-park/svg/es/icons/More';
import Undo from '@icon-park/svg/es/icons/Undo';
import { button, element, menuButton } from '../ui/controls.js';
import { robotAvatar } from '../ui/robot-avatar.js';
import { lensName } from '../ui/camera-info.js';
import { locale } from '../locales/index.js';
import { download } from '../workspace/store.js';
import { cameraProfile } from '../sim2real/intrinsics.js';

const t = (zh, en) => (locale === 'zh' ? zh : en);

export function cameraCalibration(robot, close) {
  const panel = element('section', 'nb-robot-row camera-calibration');
  panel.dataset.backend = 'real';
  const heading = element('div', 'nb-robot-description');
  const title = element('strong', '');
  title.append(element('bdi', '', robot.id), t('相机内参', 'Camera intrinsics'));
  heading.append(title, element('small', '', t('仅保存在此浏览器', 'Saved in this browser only')));
  const top = element('div', 'camera-calibration-title');
  top.append(robotAvatar(robot.color, true), heading, button(t('关闭编辑', 'Close editor'), Close, close));
  panel.append(top);

  for (const [side, lens] of Object.entries({
    head: 'head_camera',
    left: 'left_wrist_camera',
    right: 'right_wrist_camera',
  })) {
    if (!robot.cameras.includes(lens)) continue;
    const name = lensName(side === 'head' ? side : lens);
    const profile = cameraProfile(robot.deviceId, side);
    const row = element('div', 'camera-lens');
    row.dataset.lens = side;
    const status = element('small', '');
    status.role = 'status';
    const input = element('input', '');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.hidden = true;
    const upload = button(
      t('上传' + name + '内参 JSON', 'Upload ' + name + ' JSON'),
      Upload,
      () => input.click(),
      t('上传', 'Upload'),
    );
    const more = menuButton(t(name + '更多操作', 'More options for ' + name), More, () => {
      const save = t('下载内参 JSON', 'Download JSON');
      const reset = t('恢复默认', 'Restore defaults');
      const restore = button(reset, Undo, () => apply(), reset);
      restore.disabled = !profile.custom;
      return [
        button(
          save,
          Download,
          () => download('real-camera-' + side + '.json', JSON.stringify(profile.current, null, 2) + '\n'),
          save,
        ),
        restore,
      ];
    });
    const error = element('div', '');
    error.role = 'alert';
    function refresh() {
      const p = profile.current;
      status.textContent = profile.custom ? t('自定义', 'Custom') : t('默认', 'Default');
      status.title = p.size.join(' × ') + ' · fx ' + p.K[0][0].toFixed(2) + ' · fy ' + p.K[1][1].toFixed(2);
      error.textContent = '';
    }
    function apply(data) {
      try {
        profile.set(data);
        refresh();
      } catch (e) {
        error.textContent =
          e instanceof DOMException
            ? t('保存失败，请检查浏览器的存储权限。', 'Could not save. Check browser storage permissions.')
            : t(
                '未更改。请上传单个镜头的针孔内参，包含 K、8 项 D、size 和 fisheye: false。',
                'Unchanged. Use one pinhole profile with K, 8 D values, size and fisheye: false.',
              );
      }
    }
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      input.value = '';
      upload.disabled = true;
      more.inert = true;
      try {
        const data = JSON.parse(await file.text());
        if (panel.isConnected) apply(data);
      } catch {
        error.textContent = t('无法读取文件，请上传有效的 JSON。', 'Could not read file. Upload valid JSON.');
      } finally {
        upload.disabled = false;
        more.inert = false;
        if (document.activeElement === document.body) upload.focus({ preventScroll: true });
        if (error.textContent) error.scrollIntoView({ block: 'nearest' });
      }
    };
    refresh();
    row.append(element('span', '', name), status, upload, more, input, error);
    panel.append(row);
  }
  return panel;
}
