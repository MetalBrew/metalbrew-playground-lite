import { icon } from './runtime.js';

export const pairingView = (label) => `<div class="phone-pairing-view">
  <div class="phone-qr"><span aria-hidden="true"></span><img alt="${label}" aria-hidden="true"></div>
  <p class="phone-pairing-detail" role="status"></p>
  <button type="button" class="pill-button" data-phone-refresh>${icon('refresh', 22)}刷新二维码</button>
</div>`;

export function updatePairingView(view, { phase, detail, qr }) {
  const place = view.querySelector('.phone-qr');
  const image = place.querySelector('img');
  const marker = phase === 'error' ? 'caution' : 'loading';
  const ready = Boolean(qr && phase !== 'error');
  if (ready && image.getAttribute('src') !== qr) image.src = qr;
  if (place.dataset.icon !== marker) {
    place.dataset.icon = marker;
    place.querySelector(':scope > span').innerHTML = icon(marker, 34);
  }
  place.dataset.ready = String(ready);
  image.setAttribute('aria-hidden', String(!ready));
  const status = view.querySelector('.phone-pairing-detail');
  const message = detail || (ready ? '手机与电脑接入同一局域网后，扫码配对。' : '正在生成二维码…');
  if (status.textContent !== message) status.textContent = message;
}
