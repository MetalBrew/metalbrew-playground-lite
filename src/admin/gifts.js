import Copy from '@icon-park/svg/es/icons/Copy';
import PreviewOpen from '@icon-park/svg/es/icons/PreviewOpen';
import PreviewClose from '@icon-park/svg/es/icons/PreviewClose';
import Edit from '@icon-park/svg/es/icons/Edit';
import Plus from '@icon-park/svg/es/icons/Plus';
import Gift from '@icon-park/svg/es/icons/Gift';
import Check from '@icon-park/svg/es/icons/Check';
import { createUIOverlays } from '../ui/overlays.js';
import { ask } from '../ui/prompt.js';
import { button, element as el } from '../ui/controls.js';
import { glyph } from '../ui/lite-icons.js';
import { switchInput } from '../ui/toggle-field.js';
import { field, popup, t } from '../workshop/common.js';
import { giftNoteLimit, isGiftCode, displayCode, decodeCode } from '../authoring/gift-format.js';

const unlimited = () => t('不限量', 'Unlimited');

function copyButton(title, value, fallback) {
  const copy = button(title, Copy, async () => {
    try {
      await navigator.clipboard.writeText(value());
      copy.innerHTML = glyph(Check, 18);
      setTimeout(() => {
        copy.innerHTML = glyph(Copy, 18);
      }, 1500);
    } catch {
      fallback();
    }
  });
  return copy;
}

export function giftManager(root, request) {
  const bar = el('div', 'ws-row gift-toolbar');
  const title = el('h1', '');
  const label = t('添加礼物码', 'Add code');
  const add = button(label, Plus, () => edit(), label);
  add.classList.add('primary');
  bar.append(title, add);
  const list = el('div', 'gift-list');
  const intro = el(
    'p',
    'gift-intro',
    t(
      '用户在任意 Agent 聊天框中单独发送五位礼物码，即可兑换对应的试用 API Key。',
      'Send a five-character code on its own in any Agent chat to redeem a trial API key.',
    ),
  );
  root.append(bar, intro, list);
  let rows = [];
  async function load(data) {
    const { gifts } = data ?? (await request('list'));
    if (!gifts)
      throw Error(
        t(
          '请在服务器配置 GIFT_STORAGE_KEY 后启用礼物码。',
          'Set GIFT_STORAGE_KEY on the server to enable gift codes.',
        ),
      );
    rows = gifts;
    render();
  }
  function render() {
    title.textContent = t('礼物码', 'Gift codes') + ' · ' + rows.length;
    list.replaceChildren();
    if (!rows.length) {
      const empty = el('div', 'admin-empty');
      empty.innerHTML = glyph(Gift, 40);
      empty.append(el('strong', '', t('还没有礼物码', 'No gift codes yet')));
      list.append(empty);
    }
    for (const row of rows) {
      const { code, count, limit, baseUrl, model, speech, overwrite } = row;
      const item = el('article', 'gift-row');
      const id = el('div', 'gift-id');
      const copy = copyButton(
        t('复制礼物码', 'Copy code'),
        () => displayCode(code, true),
        () => window.getSelection().selectAllChildren(id.firstChild),
      );
      id.append(el('code', '', displayCode(code)), copy);
      const details = el('div', 'gift-detail');
      details.append(
        el(
          'strong',
          '',
          [baseUrl && (model || t('语言模型', 'LLM')), speech && t('语音', 'Speech')]
            .filter(Boolean)
            .join(' + '),
        ),
        el('small', '', baseUrl || 'MiniMax'),
      );
      const mode = el(
        'span',
        'gift-mode',
        overwrite ? t('覆盖配置', 'Save to browser') : t('本次访问', 'This visit'),
      );
      const quota = el('div', 'gift-quota');
      const exhausted = limit !== null && count >= limit;
      quota.append(
        el('small', '', exhausted ? t('已领完', 'Exhausted') : t('已兑换 / 分发量', 'Redeemed / limit')),
        el('strong', '', count + ' / ' + (limit ?? unlimited())),
      );
      if (exhausted) quota.classList.add('spent');
      const action = button(t('编辑', 'Edit') + ' ' + displayCode(code), Edit, () => edit(row));
      const identity = el('div', 'gift-identity');
      identity.append(id);
      if (row.note) identity.append(el('small', 'gift-note', row.note));
      item.append(identity, details, mode, quota, action);
      list.append(item);
    }
  }
  function edit(row) {
    const modal = popup(row ? t('编辑礼物码', 'Edit code') : label);
    modal.dialog.classList.add('gift-editor');
    const form = el('form', 'ws-stack');
    form.autocomplete = 'off';
    const pair = el('div', 'gift-pair');
    form.append(pair);
    const code = field(pair, 'code', t('礼物码', 'Code'), 20, displayCode(row?.code ?? ''));
    code.readOnly = !!row;
    code.placeholder = t('5 位 ASCII 字符', '5 ASCII characters');
    code.spellcheck = false;
    code.autocapitalize = 'off';
    const limit = field(pair, 'limit', t('分发量', 'Distribution limit'), 16, row?.limit ?? '');
    limit.required = false;
    limit.inputMode = 'numeric';
    limit.pattern = '[0-9]+';
    limit.placeholder = unlimited();
    const note = field(form, 'note', t('备注', 'Note'), giftNoteLimit, row?.note);
    note.required = false;
    note.placeholder = t('可选，仅管理员可见', 'Optional · visible only to admins');
    const group = el('div', 'ws-stack gift-profile');
    group.append(el('strong', '', t('至少配置一种密钥', 'Configure at least one key')));
    form.append(group);
    const urlLabel = t('语言模型 Base URL', 'LLM Base URL');
    const url = field(group, 'baseUrl', urlLabel, 1024, row?.baseUrl);
    url.type = 'url';
    url.placeholder = 'https://api.openai.com/v1';
    const urls = [...new Set(rows.map((item) => item.baseUrl).filter(Boolean))].sort();
    if (urls.length) {
      url.setAttribute('aria-label', urlLabel);
      createUIOverlays(modal.dialog).suggest(url, urls);
    }
    const model = field(group, 'model', t('模型名称', 'Model'), 256, row?.model);
    model.placeholder = t('留空自动选择', 'Auto-select');
    url.required = model.required = false;
    function keyField(name, title) {
      const box = el('div', 'ws-field gift-key');
      const label = el('label', '', title);
      const input = Object.assign(el('input', ''), {
        name,
        maxLength: 512,
        autocomplete: 'new-password',
        spellcheck: false,
        autocapitalize: 'off',
      });
      label.htmlFor = input.id = 'gift-' + name;
      group.append(box);
      function mask(hidden) {
        input.type = hidden ? 'password' : 'text';
        eye.title = (hidden ? t('查看', 'Show') : t('隐藏', 'Hide')) + ' ' + title;
        eye.setAttribute('aria-label', eye.title);
        eye.innerHTML = glyph(hidden ? PreviewOpen : PreviewClose, 18);
      }
      const eye = button('', null, () => mask(input.type !== 'password'));
      const copy = copyButton(
        t('复制', 'Copy') + ' ' + title,
        () => input.value,
        () => {
          mask(false);
          input.select();
          modal.error.textContent = t('已选中密钥，请手动复制。', 'Key selected. Copy it manually.');
        },
      );
      box.append(label, input, eye, copy);
      function sync() {
        eye.disabled = copy.disabled = !input.value;
        if (!input.value) mask(true);
      }
      let edited = !row;
      input.oninput = () => {
        edited = true;
        sync();
      };
      function set(value) {
        input.value = value || '';
        input.placeholder = value ? t('保存后移除', 'Removed on save') : t('未配置', 'Not configured');
        input.disabled = false;
        mask(true);
        sync();
      }
      if (row) {
        input.disabled = true;
        input.placeholder = t('正在读取…', 'Loading…');
        sync();
      } else set('');
      return { set, read: () => (input.value && !edited ? undefined : input.value.trim()) };
    }
    const llm = keyField('apiKey', 'LLM API Key');
    const speech = keyField('speechKey', t('语音 API Key', 'Speech API key'));
    const toggle = el('label', 'gift-toggle ws-row');
    toggle.innerHTML = switchInput('overwrite', row?.overwrite ?? false);
    const mode = toggle.querySelector('input');
    toggle.prepend(el('span', '', t('覆盖配置', 'Overwrite settings')));
    const hint = el('div', 'gift-hint');
    hint.append(
      el(
        'p',
        '',
        t(
          '开启后，兑换会直接覆盖用户在此浏览器中保存的对应配置。关闭时，密钥仅临时生效，刷新页面后不保留。',
          'When enabled, redemption replaces the corresponding settings saved in this browser. Otherwise, the key is temporary and is cleared on refresh.',
        ),
      ),
      el('strong', '', t('注意，兑换者始终可以查看密钥。', 'Recipients can always see the redeemed keys.')),
    );
    form.append(toggle, hint);
    const actions = el('div', 'ws-row gift-actions');
    if (row) {
      const remove = button(t('删除', 'Delete'), null, async () => {
        if (
          !(await ask(
            t('删除礼物码？', 'Delete code?'),
            t('兑换记录也将删除，已发出的密钥仍然有效。', 'Removes the count too. Issued keys remain valid.'),
            t('删除', 'Delete'),
          ))
        )
          return;
        await save('delete', { code: row.code, revision: row.revision });
      });
      remove.classList.add('ws-danger');
      actions.append(remove);
    }
    const submit = button(t('保存', 'Save'));
    submit.classList.add('ws-primary');
    submit.type = 'submit';
    actions.append(submit);
    form.append(actions);
    modal.body.append(form);
    if (row) {
      submit.disabled = true;
      request('keys', { code: row.code, revision: row.revision })
        .then((keys) => {
          if (!modal.dialog.open) return;
          llm.set(keys.apiKey);
          speech.set(keys.speechKey);
          submit.disabled = false;
        })
        .catch((error) => {
          modal.error.textContent = error.message;
        });
    }
    async function save(action, values) {
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const updated = await request(action, values);
        if (action === 'delete') rows = rows.filter((item) => item !== row);
        else if (row) rows[rows.indexOf(row)] = updated;
        else rows.unshift(updated);
        render();
        modal.close();
      } catch (error) {
        modal.error.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    }
    form.onsubmit = (event) => {
      event.preventDefault();
      const value = decodeCode(code.value),
        apiKey = llm.read(),
        speechKey = speech.read();
      const fail = (message) => {
        modal.error.textContent = message;
      };
      if (!isGiftCode(value))
        return fail(t('请输入恰好 5 位 ASCII 字符。', 'Enter exactly 5 ASCII characters.'));
      if (apiKey === '' && speechKey === '')
        return fail(t('请填写至少一个 API Key。', 'Enter at least one API key.'));
      if (apiKey !== '' && !url.value.startsWith('https://'))
        return fail(t('请填写 HTTPS Base URL。', 'Enter an HTTPS Base URL.'));
      if (apiKey === undefined && url.value !== row.baseUrl)
        return fail(t('修改地址时请重新填写密钥。', 'Re-enter the key when changing the URL.'));
      if (limit.value && !Number.isSafeInteger(Number(limit.value)))
        return fail(t('请输入有效的分发量。', 'Enter a valid limit.'));
      void save(row ? 'update' : 'create', {
        code: value,
        revision: row?.revision,
        limit: limit.value ? Number(limit.value) : null,
        note: note.value.trim(),
        apiKey,
        speechKey,
        baseUrl: url.value,
        model: model.value.trim(),
        overwrite: mode.checked,
      });
    };
    (row ? limit : code).focus();
  }
  return load;
}
