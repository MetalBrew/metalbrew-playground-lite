import Gift from '@icon-park/svg/es/icons/Gift';
import Audit from '@icon-park/svg/es/icons/Audit';
import Logout from '@icon-park/svg/es/icons/Logout';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import Shield from '@icon-park/svg/es/icons/Shield';
import { msg } from '../locales/index.js';
import { createWordmark } from '../ui/wordmark.js';
import { glyph } from '../ui/lite-icons.js';
import { button, element as el } from '../ui/controls.js';
import { field, t } from '../workshop/common.js';
import { moderation } from '../workshop/moderation.js';
import { giftRequest } from '../authoring/gifts.js';
import { giftManager } from './gifts.js';
import '../ui/workspace.css';
import '../ui/theme.js';
import '../workshop/style.css';
import './style.css';

document.title = msg.gift.admin + ' · ' + document.title;
document.body.classList.add('admin-page');
const main = el('main', 'admin');
const header = el('header', 'ws-row');
header.append(createWordmark('./'));
const login = el('form', 'admin-login ws-stack');
const emblem = el('div', 'admin-symbol');
emblem.innerHTML = glyph(Shield, 28);
login.append(emblem, el('h1', '', msg.gift.admin));
const password = field(login, 'password', t('管理员密码', 'Admin password'), 512);
password.type = 'password';
password.autocomplete = 'current-password';
const enter = button(t('登录', 'Sign in'));
enter.type = 'submit';
enter.classList.add('primary');
const error = el('div', 'ws-error');
error.role = 'alert';
login.append(enter, error);
main.append(header, login);
document.body.append(main);
password.focus();
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});

login.onsubmit = async (event) => {
  event.preventDefault();
  const secret = password.value;
  password.value = '';
  enter.disabled = true;
  error.textContent = '';
  const request = (action, values) => giftRequest({ ...values, action, password: secret });
  try {
    const initial = await request('list');
    const tabs = el('nav', 'admin-tabs');
    const content = el('div', 'admin-content');
    const gifts = el('section', ''),
      reviews = el('section', '');
    const loadGifts = giftManager(gifts, request);
    const loadReviews = moderation(reviews, secret);
    const refresh = button(t('刷新', 'Refresh'), Refresh, () => show(current));
    const exit = button(
      t('退出', 'Sign out'),
      Logout,
      () => location.replace(location.href),
      t('退出', 'Sign out'),
    );
    const actions = el('div', 'ws-row');
    actions.append(refresh, exit);
    header.append(actions);
    content.append(gifts, reviews);
    login.replaceWith(tabs, error, content);
    let current,
      version = 0;
    async function show(panel, data) {
      const id = ++version;
      current = panel;
      error.textContent = '';
      for (const [index, node] of [gifts, reviews].entries()) {
        node.hidden = node !== panel;
        tabs.children[index].setAttribute('aria-pressed', String(node === panel));
      }
      refresh.disabled = true;
      content.setAttribute('aria-busy', 'true');
      try {
        await (panel === gifts ? loadGifts(data) : loadReviews());
      } catch (err) {
        if (id === version) error.textContent = err.message;
      } finally {
        if (id === version) {
          refresh.disabled = false;
          content.removeAttribute('aria-busy');
        }
      }
    }
    for (const [node, label, icon] of [
      [gifts, t('礼物码', 'Gift codes'), Gift],
      [reviews, t('社区审核', 'Moderation'), Audit],
    ]) {
      tabs.append(
        button(
          label,
          icon,
          () => {
            if (node !== current) void show(node);
          },
          label,
        ),
      );
    }
    await show(gifts, initial);
  } catch (err) {
    error.textContent = err.message;
    password.focus();
  } finally {
    enter.disabled = false;
  }
};
