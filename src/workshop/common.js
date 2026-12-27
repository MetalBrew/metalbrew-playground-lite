import { ask } from '../ui/prompt.js';
import Close from '@icon-park/svg/es/icons/Close';
import { locale } from '../locales/index.js';
import { bindDialog } from '../ui/dialog.js';
import { button, element } from '../ui/controls.js';
import { randomUUID } from '../authoring/uuid.js';

export const t = (zh, en) => (locale === 'zh' ? zh : en);
const visitor = randomUUID();
let commentVisitor;
export function commentSession() {
  if (commentVisitor) return commentVisitor;
  const key = 'metalbrew-workshop-comment-session';
  commentVisitor = randomUUID();
  try {
    const saved = sessionStorage.getItem(key);
    if (/^[a-f0-9-]{36}$/.test(saved ?? '')) commentVisitor = saved;
    else sessionStorage.setItem(key, commentVisitor);
  } catch {}
  return commentVisitor;
}
export const liked = new Set();
export const endpoint = (path) => '/api/workshop/' + path;

export async function api(path, data, token = visitor) {
  let body;
  if (data) {
    body = new FormData();
    for (const [key, value] of Object.entries(data)) if (value != null) body.set(key, value);
    body.set('visitor', token);
    body.set('session', visitor);
  }
  const result = await fetch(endpoint(path), { method: data ? 'POST' : 'GET', body, cache: 'no-store' });
  if (result.ok && result.headers.get('content-type') === 'application/zip')
    return new Uint8Array(await result.arrayBuffer());
  const json = await result.json();
  if (!result.ok || !json)
    throw Error(json?.error || t('工坊服务暂不可用，请稍后重试。', 'WorkShop unavailable. Try again later.'));
  return json;
}

export function confirmThirdParty(download = false) {
  return ask(
    download
      ? t('下载第三方作品？', 'Download a third-party submission?')
      : t('导入第三方作品？', 'Import a third-party submission?'),
    t(
      '作品中的脚本运行时可以访问页面数据和网络。请只运行来源可信的作品。',
      'Scripts in this submission can access page data and the network when run. Only run work from sources you trust.',
    ),
    download ? t('继续下载', 'Continue download') : t('继续导入', 'Continue import'),
    { warning: true },
  );
}

export function popup(name, done) {
  const dialog = element('dialog', 'ws-modal');
  dialog.setAttribute('aria-label', name);
  const modal = bindDialog(dialog, () => close());
  function close(result) {
    if (
      dialog.inert ||
      !dialog.open ||
      (dialog.querySelector('form[aria-busy=true]') && dialog.classList.contains('ws-publishing'))
    )
      return;
    modal.close({ remove: true });
    done?.(result);
  }
  const header = element('header', 'ws-row');
  header.append(
    element('h2', '', name),
    button(t('关闭', 'Close'), Close, () => close()),
  );
  const error = element('div', 'ws-error');
  error.role = 'alert';
  const body = element('div', 'ws-body');
  dialog.append(header, body, error);
  modal.open();
  return { dialog, body, close, error };
}

export function field(form, key, name, length, value = '', multiline = false) {
  const label = element('label', 'ws-field', name);
  const input = element(multiline ? 'textarea' : 'input', '');
  input.name = key;
  input.required = key !== 'email';
  input.maxLength = length;
  input.value = value;
  label.append(input);
  form.append(label);
  return input;
}

export function terms(form, publishing = false) {
  const details = element('details', 'ws-terms');
  details.append(element('summary', '', t('社区约定与隐私说明', 'Community terms and privacy')));
  const sections = [
    [
      t('分享前', 'Before sharing'),
      t(
        '只发布你有权公开的内容。请勿上传隐私、密钥、侵权或违法内容、恶意脚本和危险指令。禁止冒名、骚扰和刷屏。',
        'Share only what you have the right to publish. No private data, secrets, infringing or illegal content, malicious scripts, unsafe commands, impersonation, harassment or spam.',
      ),
    ],
    [
      t('作品授权', 'Your rights'),
      t(
        '你保留作品权利，授权平台托管、展示和分发作品，并允许他人下载、导入和修改作品供个人学习。其他用途遵循作品许可。',
        'You keep your rights and allow us to host, display and distribute your work. Others may download, import and edit it for personal study. Your license governs other uses.',
      ),
    ],
    [
      t('公开信息', 'What becomes public'),
      t(
        '用户名、内容、发布时间和选填的公开邮箱会在腾讯云 EdgeOne 上公开保存，直至撤回或移除。',
        'Your name, content, posting time and optional public email are stored publicly on Tencent Cloud EdgeOne until withdrawal or removal.',
      ),
    ],
    [
      t('撤回与移除', 'Withdrawal and removal'),
      t(
        '凭管理码在「管理我的投稿」撤回作品，已下载的副本无法收回。评论不能自行撤回，可通过举报申请移除。违规内容可能被移除。',
        'Use your private code in Manage submissions to withdraw a submission. Downloaded copies remain. To request removal of a comment, use Report. We may remove violations.',
      ),
    ],
    [
      t('会话与审核', 'Sessions and moderation'),
      t(
        '此标签页在会话期间保留随机标识，让你查看待审评论。点赞和导入按会话去重。平台用会话和网络地址的摘要限制请求频率，保存你同意的条款版本和举报记录以处理违规。',
        'This tab keeps a random ID for the session to show pending comments. Likes and imports count once per session. We use session and network address hashes to limit requests and retain reports and accepted terms versions for moderation.',
      ),
    ],
  ];
  for (const [heading, text] of sections) {
    const paragraph = element('p', '');
    paragraph.append(element('strong', '', heading), ' ', text);
    details.append(paragraph);
  }
  const label = element('label', 'ws-consent');
  const check = element('input', '');
  check.type = 'checkbox';
  check.required = true;
  label.append(
    check,
    publishing
      ? t(
          '我已核对文件，同意社区约定和隐私说明，确认公开以上内容。',
          'I reviewed the files, agree to the terms and privacy notice, and consent to publication.',
        )
      : t(
          '我同意社区约定和隐私说明，确认公开评论。',
          'I agree to the terms and privacy notice and consent to posting this comment publicly.',
        ),
  );
  form.append(details, label);
  return { details, check };
}

export function handleSubmit(form, modal, action) {
  form.onsubmit = async (event) => {
    event.preventDefault();
    modal.error.textContent = '';
    if (form.getAttribute('aria-busy') === 'true') return;
    form.setAttribute('aria-busy', 'true');
    const submit = form.querySelector('[type=submit]');
    submit.disabled = true;
    try {
      await action(Object.fromEntries(new FormData(form)), event);
    } catch (error) {
      modal.error.textContent = error.message;
    } finally {
      form.removeAttribute('aria-busy');
      submit.disabled = false;
    }
  };
}

export function showFiles(files, archive, inspect = false) {
  const source = /\.(js|mjs|py|ipynb|html|css|md|xml|json|gltf|obj|txt)$/i;
  const names = Object.keys(archive).sort(
    (a, b) => Number(source.test(b)) - Number(source.test(a)) || a.localeCompare(b),
  );
  if (inspect) {
    const search = element('input', '');
    search.type = 'search';
    search.placeholder = t('筛选文件', 'Find a file');
    const tree = element('nav', ''),
      preview = element('pre', '');
    files.classList.add('ws-browser');
    files.append(search, tree, preview);
    for (const name of names) {
      const bytes = archive[name];
      const row = button(name, null, () => {
        tree.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
        row.setAttribute('aria-pressed', 'true');
        preview.textContent = source.test(name)
          ? new TextDecoder().decode(bytes)
          : name + ' · ' + bytes.length + ' bytes';
        preview.scrollTo(0, 0);
      });
      tree.append(row);
    }
    search.oninput = () => {
      const filter = search.value.trim().toLowerCase();
      for (const row of tree.children) row.hidden = !row.textContent.toLowerCase().includes(filter);
      if (!tree.querySelector('[aria-pressed=true]:not([hidden])')) {
        preview.textContent = '';
        tree.querySelector('button:not([hidden])')?.click();
      }
    };
    tree.firstChild?.click();
    return;
  }
  for (const name of names) {
    const bytes = archive[name];
    if (!source.test(name)) {
      files.append(element('small', '', name));
      continue;
    }
    const item = element('details', 'ws-terms');
    item.append(element('summary', '', name));
    item.ontoggle = () => {
      if (item.open)
        item.append(
          element(
            'pre',
            '',
            new TextDecoder().decode(bytes.slice(0, 200000)) + (bytes.length > 200000 ? '…' : ''),
          ),
        );
      else item.querySelector('pre')?.remove();
    };
    files.append(item);
  }
}
