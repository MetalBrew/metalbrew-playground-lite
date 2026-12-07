export const intro = `<h1>制作快递标签</h1>
<p>把一张快递面单变成包裹上可扫描的标签，要先剪下留档联，再揭掉背纸、贴到纸箱上，最后核对运单号。机器人要在剪刀、柔软的纸张和扫码枪之间切换，同一双夹爪既要握稳工具，也要拿捏薄纸的边缘。</p>
<p>这个场景展示了双臂怎样配合处理容易弯折的物品。一只手稳住面单，另一只手剪纸或揭背纸。贴标时，夹爪还要把纸面压服帖，让扫码枪能一次读到完整的条码。</p>
<h2>可以试试</h2>
<ul><li>一手夹住条码侧，让纸边落在两片刀刃之间，再沿虚线剪下留档联。</li><li>轻弯外露的背纸，等贴纸边缘翘起，再用双手分别夹住两层并拉开。</li><li>从一边开始把标签贴平，让扫码枪的红线横穿整枚条码，在场景面板核对运单号。</li></ul>`;

export const demoIntro = '一只夹爪稳住面单，另一只拿剪刀剪下留档联。留意操作者怎样分开薄薄的贴纸和背纸，再把标签压在箱面上，拿起扫码枪核对运单号。';

export const panel = () => `<div class="observation"><span>条码扫描枪</span><strong data-scanner-state>待拿起</strong></div><div class="observation"><span>最近一次读码</span><strong data-scanner-value aria-live="polite">—</strong></div>`;
export const demoPanel = panel;

export function observe(status, { detail }) {
  if (!status.shipping) return;
  const { active, code } = status.shipping;
  const state = detail.querySelector('[data-scanner-state]');
  const value = detail.querySelector('[data-scanner-value]');
  const next = active ? '扫描中' : '待拿起';
  if (state && state.textContent !== next) state.textContent = next;
  if (value && value.textContent !== (code || '—')) value.textContent = code || '—';
}
