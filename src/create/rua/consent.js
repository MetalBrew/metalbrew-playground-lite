import { ask } from '../../ui/prompt.js';
import { locale } from '../../locales/index.js';

const key = 'metalbrew.playground.real-rua-supervision';
let pending, accepted;

export async function confirmRealRua(signal) {
  signal.throwIfAborted();
  if (accepted) return;
  try {
    if (localStorage.getItem(key) === 'yes') return;
  } catch {}
  const zh = locale === 'zh';
  pending ??= ask(
    zh ? '允许 RUA 操控真机？' : 'Allow RUA to control the robot?',
    zh
      ? 'RUA 会直接操作真机，机器人可能连续移动，其中非预期的运动可能伤人。请亲自确保活动范围内环境安全。确认后，后续将不再提醒。'
      : 'RUA controls the real robot directly. It may move continuously, and unexpected movements can cause injury. Make sure the work area is safe. Once confirmed, you won’t be asked again.',
    zh ? '允许并记住选择' : 'Allow and remember',
    { warning: true, readSeconds: 3, signal },
  ).finally(() => {
    pending = undefined;
  });
  const agreed = await pending;
  signal.throwIfAborted();
  if (!agreed) throw Error(zh ? '已取消真机任务' : 'REAL task cancelled');
  try {
    localStorage.setItem(key, 'yes');
  } catch {
    accepted = true;
  }
}
