import { locale } from '../locales/index.js';
import { element as el, button } from '../ui/controls.js';
import { archiveWorkspace, documentSource, parseDocument } from '../workspace/store.js';
import { readArchive } from '../workspace/archive.js';
import { agreement, unpack, checkPackage, coverPath, maxPackage } from '../../resources/workshop/archive.mjs';
import { randomUUID } from '../authoring/uuid.js';
import { api, popup, t, field, terms, showFiles, handleSubmit } from './common.js';
import Camera from '@icon-park/svg/es/icons/Camera';
import Upload from '@icon-park/svg/es/icons/Upload';
import Refresh from '@icon-park/svg/es/icons/Refresh';
import { geometryReview, publishFiles } from './optimize.js';
import { captureCover } from './cover.js';

async function snapshot(ctx) {
  const state = ctx.status();
  if (state.busy || !state.ready || state.backend !== 'sim')
    throw Error(t('请在空闲的仿真中检查例程。', 'Check projects in idle SIM.'));
  const files = publishFiles(ctx.project.files);
  const bytes = await archiveWorkspace({ files }, (name) => documentSource(parseDocument(files.get(name))));
  return { files, bytes };
}

async function prepare({ bytes }) {
  const { config, paths } = checkPackage(bytes);
  await readArchive(bytes);
  return { bytes, config, paths };
}

export async function check(ctx) {
  const snapshotData = await snapshot(ctx);
  const { bytes, files } = snapshotData;
  const encode = new TextEncoder();
  const sizes = [...files].map(([path, value]) => ({
    path,
    bytes: typeof value === 'string' ? encode.encode(value).length : (value?.length ?? 0),
  }));
  sizes.sort((a, b) => b.bytes - a.bytes);
  const summary = {
    size: bytes.length,
    maxPackage,
    largest: sizes.slice(0, 15),
    geometry: geometryReview(sizes),
  };
  if (bytes.length > maxPackage) return { ...summary, passed: false, error: 'ZIP exceeds 4 MiB' };
  const { paths } = await prepare(snapshotData);
  return { ...summary, passed: true, paths };
}

export async function publish(ctx, signal, agent = false) {
  const { files } = ctx.project;
  const config = JSON.parse(files.get('playground.json'));
  let url,
    result = { cancelled: true };
  const original = ctx.project.files.get(coverPath);
  const auto =
    agent ||
    !original ||
    ((!ctx.project.state.imported || ctx.project.state.template) &&
      !ctx.project.state.changes.has(coverPath));
  const initial = auto
    ? await captureCover(ctx, { signal, current: agent, origin: agent ? 'agent' : 'user' })
    : original;
  let reviewed = await snapshot(ctx);
  if (agent) await prepare(reviewed);
  signal?.throwIfAborted();
  return new Promise((resolve) => {
    const open = agent ? ctx.requestPanel : popup;
    const modal = open(t('发布到创意工坊', 'Publish to WorkShop'), () => {
      signal?.removeEventListener('abort', cancel);
      URL.revokeObjectURL(url);
      resolve(result);
    });
    const cancel = () => modal.close();
    signal?.addEventListener('abort', cancel, { once: true });
    const { body, dialog, error } = modal;
    dialog.classList.add(agent ? 'ws-approval' : 'ws-publishing');
    const form = el('form', agent ? 'ws-stack' : 'ws-columns');
    const left = el('section', 'ws-stack');
    const right = el('section', 'ws-stack');
    const img = el('img', 'ws-cover');
    img.alt = t('例程封面', 'Project cover');
    function show(bytes) {
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
      img.src = url;
    }
    show(initial);
    const picker = el('input', '');
    picker.type = 'file';
    picker.accept = 'image/jpeg,image/png,image/webp';
    const controls = el('div', 'ws-row ws-capture');
    async function change(options) {
      error.textContent = '';
      controls.inert = send.disabled = true;
      try {
        show(await captureCover(ctx, { ...options, signal }));
        const next = await snapshot(ctx);
        if (agent) await prepare(next);
        reviewed = next;
        measure();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        controls.inert = false;
        update();
      }
    }
    picker.onchange = () => {
      if (picker.files.length) void change({ file: picker.files[0] });
      picker.value = '';
    };
    const current = t('当前视角', 'Current view'),
      upload = t('上传图片', 'Upload image');
    controls.append(
      button(current, Camera, () => change({ current: true }), current),
      button(upload, Upload, () => picker.click(), upload),
      button(t('恢复默认视角', 'Default view'), Refresh, () => change({})),
    );
    left.append(
      el('strong', '', t('例程封面', 'Project cover')),
      img,
      controls,
      el('small', '', t('封面会保存到工作区', 'Saved in your workspace') + ' · ' + coverPath),
    );
    const list = el('details', 'ws-terms');
    const size = el('small', '');
    let agreed = false;
    function measure() {
      const { bytes, files } = reviewed;
      size.textContent = (bytes.length / 1048576).toFixed(2) + ' / 4 MiB';
      size.classList.toggle('ws-error', bytes.length > maxPackage);
      list.open = agreed = consent.checked = false;
      list.replaceChildren(el('summary', '', t('将公开的文件', 'Files to publish') + ' · ' + files.size));
      update();
    }
    list.ontoggle = () => {
      if (!list.open || list.childElementCount > 1) return;
      const entries = el('div', 'ws-file-list');
      showFiles(entries, unpack(reviewed.bytes));
      list.append(entries);
    };
    left.append(
      size,
      list,
      el(
        'small',
        '',
        t(
          '请移除密钥和私人文件。聊天、runs/ 和 Notebook 输出不会上传。',
          'Remove private files and secrets. Chats, runs/ and notebook outputs are excluded.',
        ),
      ),
    );
    field(right, 'title', t('例程名称', 'Project name'), 80, config.title[locale]);
    field(right, 'summary', t('简介', 'Description'), 600, config.summary[locale], true);
    field(right, 'author', t('用户名', 'Username'), 40);
    const email = field(right, 'email', t('公开邮箱（选填）', 'Public email (optional)'), 256);
    email.autocomplete = 'off';
    email.parentElement.append(
      el(
        'small',
        '',
        t(
          '仅在希望其他人看到邮箱并联系你时填写。',
          'Only fill this in if you want others to see your email and contact you.',
        ),
      ),
    );
    const { check: consent } = terms(right, true);
    consent.onclick = (event) => {
      agreed = event.isTrusted && consent.checked;
      update();
    };
    function update() {
      send.disabled = controls.inert || !agreed || reviewed.bytes.length > maxPackage;
    }
    form.oninput = (event) => {
      if (event.target === consent) return;
      agreed = consent.checked = false;
      update();
    };
    const send = button(t('提交审核', 'Submit for review'));
    send.classList.add('ws-primary');
    send.type = 'submit';
    const footer = el('footer', 'ws-row');
    footer.append(el('small', '', t('通过审核后公开', 'Public after approval')), send);
    right.append(footer);
    form.append(left, right);
    body.append(form);
    measure();
    handleSubmit(form, modal, async (data, event) => {
      if (!event.isTrusted || event.submitter !== send || !agreed || !consent.checked || controls.inert) {
        throw Error(t('请核对公开文件并同意社区约定。', 'Review the files and accept the community terms.'));
      }
      const { bytes } = agent ? reviewed : await prepare(reviewed);
      signal?.throwIfAborted();
      const current = [...publishFiles(ctx.project.files)];
      if (
        current.length !== reviewed.files.size ||
        current.some(([key, value]) => reviewed.files.get(key) !== value)
      ) {
        throw Error(
          t(
            '工作区已更改，请关闭面板后重新发起发布。',
            'Workspace changed. Close and request publication again.',
          ),
        );
      }
      const token = randomUUID();
      const item = await api(
        'publish',
        { ...data, consent: agreement, archive: new Blob([bytes], { type: 'application/zip' }) },
        token,
      );
      result = { id: item.id, status: item.status };
      const code = el('textarea', 'ws-code');
      code.readOnly = true;
      code.value = item.id + '.' + token;
      code.onclick = () => code.select();
      dialog.classList.remove('ws-publishing');
      body.replaceChildren(
        el('strong', '', t('已提交，等待审核', 'Submitted for review')),
        el(
          'p',
          '',
          t(
            '请私下保存管理码。可在创意工坊「管理我的投稿」查看审核结果或撤回投稿，刷新后此码不再显示。',
            'Save this private code before refreshing. Use Manage submissions in WorkShop to see the decision or withdraw.',
          ),
        ),
        code,
        button(t('完成', 'Done'), null, cancel),
      );
      body.scrollTop = 0;
    });
  });
}
