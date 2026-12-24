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
      ? t('下载第三方例程？', 'Download a third-party project?')
      : t('导入第三方例程？', 'Import a third-party project?'),
    t(
      '第三方例程可能包含未经审查的恶意代码。脚本运行时可以访问当前页面和网络。即使作品已通过社区审核，也请确认来源可信。',
      'Third-party projects may contain unreviewed malicious code. Scripts can access this page and the network. Only trust known sources, even after community moderation.',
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
  details.append(
    element('summary', '', t('MetalBrew 社区约定与隐私说明', 'MetalBrew community terms & privacy')),
    element(
      'p',
      '',
      t(
        '仅分享有权公开的内容。请勿上传隐私、密钥、侵权或违法内容、恶意脚本及危险的机器人指令。尊重他人，禁止冒名、骚扰和刷屏。',
        'Share only material you may publish. No private data, secrets, infringement, unlawful content, malicious scripts or unsafe robot commands. No impersonation, harassment or spam.',
      ),
    ),
    element(
      'p',
      '',
      t(
        '你保留作品权利，并允许平台托管、展示和分发，允许他人下载、导入和修改供个人学习。其他用途遵循作品许可。用户名、发布内容、填写的公开邮箱和时间将公开存储在腾讯云 EdgeOne，直至撤回或被移除。他人已下载的副本无法收回。',
        'You retain your rights and allow hosting, display and distribution, including downloads and edits for personal study. Other uses follow your license. Your name, content, optional public email and time are public on Tencent Cloud EdgeOne until removal. Downloaded copies cannot be recalled.',
      ),
    ),
    element(
      'p',
      '',
      t(
        '本标签页在会话期间保留随机标识，用来查看自己的待审评论。点赞和导入按会话去重统计。平台使用会话和网络地址摘要限流，保存同意版本及举报以处理违规。请保存投稿管理码，可在「管理我的投稿」撤回例程。评论发布后无法自行撤回，可通过举报申请移除。违规内容可能被移除。',
        'This tab keeps a random session ID to show your pending comments. Likes and imports are counted once per session. Session and network address hashes limit abuse. Agreement versions and reports are stored for moderation. Keep your private project code to withdraw a project in Manage submissions. Comments cannot be withdrawn directly. Use Report to request removal. Violations may be removed.',
      ),
    ),
  );
  const label = element('label', 'ws-consent');
  const check = element('input', '');
  check.type = 'checkbox';
  check.required = true;
  label.append(
    check,
    publishing
      ? t(
          '我已阅读将公开的文件列表，并同意社区约定与隐私说明，确认公开以上内容。',
          'I have reviewed the file list, agree to the community terms and privacy notice, and confirm publication.',
        )
      : t(
          '我已阅读并同意社区约定，确认公开以上内容',
          'I agree to the community terms and public sharing above',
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
