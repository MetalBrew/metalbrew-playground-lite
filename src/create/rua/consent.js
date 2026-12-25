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
    zh ? '首次使用 REAL RUA' : 'First use of REAL RUA',
    zh
      ? 'RUA 将自主控制真机，可能连续移动腰部、双臂和末端。定位误差或抓持失效可能导致碰撞、掉落或人身伤害。请确认工作区已清空，现场人员全程监督并手握急停。继续即表示你负责现场安全。本浏览器后续任务将直接执行。'
      : 'RUA can move the physical waist, arms and tools in sequence. Position errors or lost grips can cause collisions, drops or injuries. Clear the workspace and supervise in person with the emergency stop in hand. By continuing you accept responsibility for site safety. Future tasks in this browser will start directly.',
    zh ? '我已阅读，下次不再提醒' : 'I understand. Don’t show again',
    { warning: true, readSeconds: 3, signal },
  ).finally(() => {
    pending = undefined;
  });
  const agreed = await pending;
  signal.throwIfAborted();
  if (!agreed) throw Error(zh ? '已取消真机任务' : 'REAL task cancelled');
  accepted = true;
  try {
    localStorage.setItem(key, 'yes');
  } catch {
    // Private browsing can restrict persistence. Keep this page's acknowledgement.
  }
}
