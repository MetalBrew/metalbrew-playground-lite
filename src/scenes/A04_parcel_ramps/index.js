export const intro = `<h1>斜坡快递分拣</h1>
<p>左侧木坡每隔 5 秒放下一件纸箱或软包裹。等它落到中央操作台，操纵夹爪把它搬到右侧木坡的上端，再松开夹爪，让包裹顺坡落进购物筐。</p>
<p>纸箱的平面便于两侧夹持。柔性快递袋会随夹爪变形，可以从袋身较厚的部位尝试抓取。</p>`;

export const panel = ({ button }) => `<div class="observation"><span>已投放包裹</span><strong data-parcels-fed>0 件</strong></div><div class="button-row">${button('objects', '重置包裹')}</div>`;

export function observe({ parcelsFed }, { detail }) {
  const count = detail.querySelector('[data-parcels-fed]');
  if (count && parcelsFed !== undefined) {
    const text = `${parcelsFed} 件`;
    if (count.textContent !== text) count.textContent = text;
  }
}
