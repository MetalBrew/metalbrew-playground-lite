export const intro = `<h1>制作快递标签</h1>
<p>用双臂处理由贴纸和较宽离型纸组成的快递面单。先对准悬空边，让两片指垫分处纸的上下两侧，再闭合夹爪。</p>
<h2>操作顺序</h2>
<ol><li>夹住有条码的一侧，沿虚线将剪刀稍微斜着送入纸边，使两片刀刃分处纸的上下。让纸边进入刀口，再一次合拢剪下留档部分。</li><li>一只手夹住面单，另一只手捏住外露的离型纸，向贴纸背面弯折。贴纸翘起后，分别夹住两层，沿不同方向拉开。</li><li>让贴纸的背面贴到快递盒，再沿面单轻压至服帖。</li><li>拿起扫码枪，让红线横穿整枚条码。读到的运单号会显示在场景面板。</li></ol>`;

export const demoIntro = '<p>跟随头显遥操录制，观察双臂如何剪下面单留档、揭开离型纸，再贴标和扫码。</p>';

export const panel = () => `<div class="observation"><span>条码扫描枪</span><strong data-scanner-state>待拿起</strong></div><div class="observation"><span>最近一次读码</span><strong data-scanner-value aria-live="polite">—</strong></div>`;

export function observe(status, { detail }) {
  if (!status.shipping) return;
  const { active, code } = status.shipping;
  const state = detail.querySelector('[data-scanner-state]');
  const value = detail.querySelector('[data-scanner-value]');
  const next = active ? '扫描中' : '待拿起';
  if (state && state.textContent !== next) state.textContent = next;
  if (value && value.textContent !== (code || '—')) value.textContent = code || '—';
}
