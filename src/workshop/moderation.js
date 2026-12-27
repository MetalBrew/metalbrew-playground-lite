import CheckOne from '@icon-park/svg/es/icons/CheckOne';
import { glyph } from '../ui/lite-icons.js';
import { ask } from '../ui/prompt.js';
import { unpack, coverPath, motionCover } from '../../resources/workshop/archive.mjs';
import { button, element as el } from '../ui/controls.js';
import { t, api, field, popup, showFiles } from './common.js';
import { downloadPackage, info, statusText } from './gallery.js';

export function moderation(root, password) {
  const request = (path, data) => api(path, { ...data, password });
  let selected = 'pending';
  async function reload() {
    const { posts, comments } = await request('admin');
    const filters = el('nav', 'admin-filters ws-row');
    const list = el('section', 'ws-stack');
    root.replaceChildren(filters, list);
    const tabs = ['pending', 'approved', 'rejected', 'reports'];
    const items = [...posts, ...comments].sort(
      (a, b) => (b.submitted ?? b.published) - (a.submitted ?? a.published),
    );
    for (const status of tabs) {
      const rows = items.filter((item) => (status === 'reports' ? item.reports : item.status === status));
      const label = status === 'reports' ? t('举报', 'Reports') : statusText(status);
      const filter = button(label + ' · ' + rows.length, null, () => {
        selected = status;
        for (const child of filters.children) child.setAttribute('aria-pressed', String(child === filter));
        list.replaceChildren();
        for (const item of rows) {
          const row = el('button', 'ws-row ws-review');
          const type = item.project
            ? t('评论', 'Comment')
            : item.kind === 'motion'
              ? t('动作', 'Motion')
              : t('例程', 'Project');
          const main = el('div', 'ws-review-content');
          main.append(el('strong', '', item.title));
          if (item.project) main.append(el('p', '', item.text));
          main.append(el('small', '', info(item)));
          row.append(el('span', 'ws-status', type), main, el('span', 'ws-status', statusText(item.status)));
          row.onclick = () => inspect(item);
          list.append(row);
        }
        if (!rows.length) {
          const empty = el('div', 'admin-empty');
          empty.innerHTML = glyph(CheckOne, 36);
          empty.append(
            el(
              'strong',
              '',
              status === 'pending' ? t('暂无待审核内容', 'All caught up') : t('暂无记录', 'No records'),
            ),
          );
          list.append(empty);
        }
      });
      filters.append(filter);
    }
    filters.children[tabs.indexOf(selected)].click();
  }
  async function inspect(item) {
    const comment = item.project ? item.id : undefined;
    const id = item.project ?? item.id;
    let url;
    const modal = popup(
      comment ? t('审核评论', 'Review comment') : t('审核投稿', 'Review submission'),
      () => {
        if (url) URL.revokeObjectURL(url);
      },
    );
    const { body } = modal;
    modal.dialog.classList.add('ws-inspect');
    function action(label, run, refresh = true) {
      const control = button(label, null, async () => {
        control.disabled = true;
        try {
          if ((await run()) === false || !refresh) return;
          await reload();
          modal.close();
        } catch (err) {
          modal.error.textContent = err.message;
        } finally {
          control.disabled = false;
        }
      });
      return control;
    }
    function removeComment(row) {
      return action(
        t('移除评论', 'Remove comment'),
        async () =>
          (await ask(t('移除此评论？', 'Remove comment?'), row.text, t('移除', 'Remove'))) &&
          request('remove/' + id, { comment: row.id }),
      );
    }
    function decisions(controls) {
      const review = (status, reason) => request('review/' + id, { comment, status, reason });
      const approve = action(t('通过', 'Approve'), () => review('approved'));
      approve.classList.add('ws-primary');
      const label = comment ? t('驳回评论', 'Reject comment') : t('驳回 / 下架', 'Reject / unlist');
      controls.append(
        approve,
        action(label, async () => {
          const prompt = comment
            ? t('填写驳回原因', 'Reason for rejection')
            : t('填写原因，作者可见', 'Reason shown to author');
          const reason = await ask(label, prompt, t('确认', 'Confirm'), { initial: '' });
          return reason?.trim() ? review('rejected', reason) : false;
        }),
      );
    }
    try {
      const post = await request('inspect/' + id);
      if (!modal.dialog.open || modal.dialog.inert) return;
      const controls = el('div', 'ws-row ws-decisions');
      const content = comment ? post.comments.find((row) => row.id === comment) : post;
      if (!content) throw Error(t('评论已移除', 'Comment removed'));
      body.append(
        el('strong', '', post.title),
        el('small', '', info(content) + ' · ' + statusText(content.status)),
        el('p', 'ws-comment', comment ? content.text : post.summary),
      );
      if (comment) {
        if (content.status === 'pending') decisions(controls);
        else controls.append(removeComment(content));
        if (content.reason) body.append(el('small', '', content.reason));
        modal.dialog.append(controls);
        return;
      }
      if (post.email) body.append(el('small', '', post.email));
      if (post.reason) body.append(el('p', '', post.reason));
      for (const report of post.reports)
        body.append(el('p', 'ws-comment', t('举报 · ', 'Report · ') + report.reason));
      const files = el('div', 'ws-stack');
      const viewFiles = action(
        t('查看文件与代码', 'Inspect files and code'),
        async () => {
          const archive = unpack(await request('inspect/' + id, { archive: true }));
          if (!modal.dialog.open || modal.dialog.inert) return;
          const preview = archive[item.kind === 'motion' ? motionCover : coverPath];
          if (preview) {
            const img = el('img', 'ws-cover');
            img.src = url = URL.createObjectURL(new Blob([preview], { type: 'image/webp' }));
            body.prepend(img);
          }
          showFiles(files, archive, true);
          viewFiles.remove();
        },
        false,
      );
      body.append(viewFiles, files);
      controls.append(
        action(
          t('下载审查', 'Download for review'),
          () => downloadPackage('inspect/' + id, { archive: true, password }),
          false,
        ),
      );
      decisions(controls);
      controls.append(
        action(
          t('删除', 'Delete'),
          async () =>
            (await ask(
              t('删除投稿', 'Delete submission'),
              t('永久删除投稿及评论？', 'Permanently delete this submission and comments?'),
              t('删除', 'Delete'),
            )) && request('remove/' + id),
        ),
      );
      controls.lastChild.classList.add('ws-danger');
      modal.dialog.append(controls);
      for (const row of post.comments) {
        const card = el('article', 'ws-comment');
        card.append(
          el('small', '', info(row) + ' · ' + statusText(row.status)),
          el('p', '', row.text),
          removeComment(row),
        );
        if (row.status === 'pending' && post.status === 'approved') {
          card.append(
            button(t('审核评论', 'Review comment'), null, () => {
              modal.close();
              inspect({ ...row, project: id });
            }),
          );
        }
        if (row.reason) card.append(el('small', '', row.reason));
        body.append(card);
      }
    } catch (err) {
      modal.error.textContent = err.message;
    }
  }
  return reload;
}
