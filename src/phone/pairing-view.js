import { msg } from '../locales/index.js';
import { icon } from '../ui/lite-icons.js';

export const pairingView = (label) => `<div class="phone-pairing-view">
  <div class="phone-qr"><span aria-hidden="true"></span><img alt="${label}" aria-hidden="true"></div>
  <p class="phone-pairing-detail" role="status"></p>
  <button type="button" class="pill-button" data-phone-refresh>${msg.phone.refreshCode(icon('refresh', 22))}</button>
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
  const message = detail || (ready ? msg.phone.pairHint : msg.phone.generating);
  if (status.textContent !== message) status.textContent = message;
}
