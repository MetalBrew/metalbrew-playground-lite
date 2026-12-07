import './panel.css';

export const intro = `<h1>3D 打印上下料</h1>
<p>夹住竖把手，先朝机器人方向拉开玻璃门，再沿门的弧线向左带。夹住打印板的黑色握边，抬起前缘，连同打印件取出。将桌面立架上的空板后缘贴着热床推到两个挡块，再放平。</p>
<p>提起 AMS 舱盖，从上方夹住空料盘单侧的厚边并取出，用料架上的任一满卷补上原来的槽位。保留半卷，最后合上玻璃门和舱盖。</p>`;

export const panel = () => `<section class="scene-status-card printing-status" aria-label="上下料进度">
  <div class="scene-status-row"><strong>上下料</strong><span data-printing-result role="status">待换料</span></div>
  <ul>
    <li class="scene-status-row" data-printing-plate><span>空打印板就位</span><i class="scene-status-dot" aria-hidden="true"></i></li>
    <li class="scene-status-row" data-printing-spool><span>空卷已替换</span><i class="scene-status-dot" aria-hidden="true"></i></li>
    <li class="scene-status-row" data-printing-door><span>打印机门已关</span><i class="scene-status-dot" aria-hidden="true"></i></li>
    <li class="scene-status-row" data-printing-lid><span>AMS 盖已关</span><i class="scene-status-dot" aria-hidden="true"></i></li>
  </ul>
</section>`;

export const demoPanel = panel;

export function observe({ printing }, { detail }) {
  const card = detail.querySelector('.printing-status');
  if (!card || !printing) return;
  const ready = {
    plate: printing.plate === 'blank',
    spool: printing.spoolReplaced,
    door: !printing.doorOpen,
    lid: !printing.lidOpen,
  };
  for (const [key, active] of Object.entries(ready)) {
    const row = card.querySelector(`[data-printing-${key}]`);
    if (row.dataset.active !== String(active)) row.dataset.active = String(active);
  }
  const result = card.querySelector('[data-printing-result]');
  const label = printing.done ? '换料完成' : '待换料';
  if (result.textContent !== label) result.textContent = label;
}
