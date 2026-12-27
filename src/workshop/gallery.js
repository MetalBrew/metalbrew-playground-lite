import All from '@icon-park/svg/es/icons/AllApplication';
import Cube from '@icon-park/svg/es/icons/Cube';
import Motion from '@icon-park/svg/es/icons/PlayCycle';
import { setPressed } from '../ui/choice-state.js';
import Comment from '@icon-park/svg/es/icons/Comment';
import Send from '@icon-park/svg/es/icons/Send';
import { ask } from '../ui/prompt.js';
import Plus from '@icon-park/svg/es/icons/Plus';
import Download from '@icon-park/svg/es/icons/Download';
import Like from '@icon-park/svg/es/icons/Like';
import Flag from '@icon-park/svg/es/icons/Flag';
import Search from '@icon-park/svg/es/icons/Search';
import Sailboat from '@icon-park/svg/es/icons/Sailboat';
import { button, element as el } from '../ui/controls.js';
import { glyph } from '../ui/lite-icons.js';
import { mobileDevice } from '../ui/mobile-layout.js';
import { agreement } from '../../resources/workshop/archive.mjs';
import {
  api,
  commentSession,
  confirmThirdParty,
  endpoint,
  liked,
  t,
  field,
  handleSubmit,
  popup,
  terms,
} from './common.js';
import boat from './benchy.webp';

export const statusText = (status) =>
  ({
    pending: t('待审核', 'Pending'),
    approved: t('已发布', 'Published'),
    rejected: t('已驳回', 'Rejected'),
  })[status];
export const info = (post) =>
  post.author +
  ' · ' +
  new Date(post.published ?? post.submitted).toLocaleString(t('zh-CN', 'en'), {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const primary = (label, icon, fn) => {
  const node = button(label, icon, fn, label);
  node.classList.add('ws-primary');
  return node;
};
export async function downloadPackage(path, data) {
  if (!(await confirmThirdParty(true))) return;
  const { download } = await import('../workspace/store.js');
  download('workshop.zip', await api(path, data));
}
const studio = 'D01_motion_generation';
const kindOf = (post) => (post.kind === 'motion' ? 'motion' : 'project');
const kinds = {
  '': [All, t('全部', 'All')],
  project: [Cube, t('例程', 'Projects')],
  motion: [Motion, t('动作', 'Motions')],
};

function preview(post) {
  const node = el('div', 'ws-preview');
  if (post.cover) {
    const img = el('img', '');
    img.src = endpoint('cover/' + post.id);
    img.alt = '';
    img.loading = 'lazy';
    node.append(img);
  } else node.innerHTML = glyph(kindOf(post) === 'motion' ? Motion : Sailboat, 48);
  const [icon, title] = kinds[kindOf(post)];
  const badge = el('span', 'ws-kind');
  badge.innerHTML = glyph(icon, 15);
  badge.append(title);
  node.append(badge);
  return node;
}

function authorTools(reload) {
  const modal = popup(t('管理我的投稿', 'Manage submissions'));
  const form = el('form', 'ws-stack');
  const token = field(form, 'token', t('管理码', 'Management code'), 74);
  token.autocomplete = 'off';
  token.placeholder = t('提交时保存的管理码', 'Code saved at submission');
  const check = primary(t('查看状态', 'Check status'));
  check.type = 'submit';
  form.append(check);
  const result = el('div', 'ws-stack');
  modal.body.append(form, result);
  handleSubmit(form, modal, async ({ token }) => {
    result.replaceChildren();
    const [id, code] = token.trim().split('.');
    if (!/^[0-9a-f-]{36}$/.test(id) || !code)
      throw Error(t('请粘贴提交时保存的完整管理码。', 'Paste the full code you saved when you submitted.'));
    const post = await api('status/' + id, {}, code);
    result.append(el('strong', '', post.title + ' · ' + statusText(post.status)));
    if (post.reason) result.append(el('p', '', post.reason));
    result.append(
      button(t('撤回投稿', 'Withdraw'), null, async () => {
        if (
          !(await ask(
            t('撤回投稿', 'Withdraw'),
            t(
              '撤回会永久删除投稿和评论，无法收回他人已下载的副本。',
              'This permanently deletes the submission and comments. Others will keep any copies they downloaded.',
            ),
            t('撤回', 'Withdraw'),
          ))
        )
          return;
        try {
          await api('remove/' + id, {}, code);
          modal.close();
          reload();
        } catch (error) {
          modal.error.textContent = error.message;
        }
      }),
    );
  });
}

let cache,
  pending,
  expires = 0;
function projects(force) {
  if (pending) return pending;
  if (!force && cache && Date.now() < expires) return Promise.resolve(cache);
  pending = api('list')
    .then((rows) => {
      expires = Date.now() + 60000;
      return (cache = rows);
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

async function detail(post, open, stats) {
  const { id } = post;
  const modal = popup('MetalBrew WorkShop');
  const { body, error } = modal;
  const attempt = (fn) => async (event) => {
    const target = event.currentTarget;
    target.inert = true;
    error.textContent = '';
    try {
      await fn();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      target.inert = false;
    }
  };
  try {
    modal.dialog.classList.add('ws-detail');
    modal.dialog.setAttribute('aria-label', post.title);
    const columns = el('div', 'ws-project');
    const work = el('section', 'ws-work'),
      feedback = el('section', 'ws-feedback');
    columns.append(work, feedback);
    body.append(columns);
    work.append(preview(post), el('h2', '', post.title), el('small', '', info(post)));
    if (post.email) work.append(el('small', '', t('公开邮箱 · ', 'Public email · ') + post.email));
    work.append(el('p', '', post.summary));
    const actions = el('div', 'ws-actions');
    const like = button(
      t('点赞', 'Like'),
      Like,
      attempt(async () => {
        const vote = !liked.has(id);
        const result = await api('like/' + id, { liked: vote }, commentSession());
        if (vote) liked.add(id);
        else liked.delete(id);
        update(result.likes);
        if (vote && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          like.firstElementChild?.animate(
            { transform: ['scale(1)', 'scale(1.45) rotate(-12deg)', 'scale(1)'] },
            320,
          );
        }
      }),
    );
    function update(count) {
      post.likes = count;
      stats();
      like.innerHTML = glyph(Like, 18) + count;
      like.setAttribute('aria-pressed', String(liked.has(id)));
    }
    like.disabled = true;
    const report = button(
      t('举报或申请移除', 'Report or request removal'),
      Flag,
      attempt(async () => {
        const reason = await ask(
          t('举报或申请移除', 'Report or request removal'),
          t('请说明原因，涉及评论时请注明原文。', 'Describe the issue. Quote the comment if applicable.'),
          t('提交', 'Send'),
          { initial: '' },
        );
        if (!reason?.trim()) return;
        await api('report/' + id, { reason });
        report.replaceChildren(t('已举报', 'Reported'));
      }),
    );
    actions.append(
      like,
      report,
      button(
        t('下载 ZIP', 'Download ZIP'),
        Download,
        attempt(() => downloadPackage('download/' + id)),
      ),
    );
    if (!mobileDevice)
      actions.append(
        primary(
          kindOf(post) === 'motion' ? t('导入动作', 'Import motion') : t('导入例程', 'Import project'),
          Plus,
          attempt(async () => {
            if (kindOf(post) === 'motion') {
              if (!(await confirmThirdParty())) return;
              const bytes = await api('download/' + id);
              if (!modal.dialog.open) return;
              modal.close();
              await open(studio);
              const { runtime } = await import('../create/host.js');
              const ctx = runtime();
              if (ctx?.project.id !== studio || !ctx.motion?.importMotion) return;
              try {
                await ctx.motion.importMotion(new File([bytes], post.title + '.zip'));
              } catch (error) {
                if (ctx === runtime())
                  popup(t('导入失败', 'Import failed')).error.textContent = error.message;
                return;
              }
            } else {
              const { importExample } = await import('./projects.js');
              const project = await importExample(() => api('download/' + id));
              if (!project) return;
              modal.close();
              open(project);
            }
            void api('import/' + id, {}, commentSession())
              .then(({ imports }) => {
                post.imports = imports;
                stats();
              })
              .catch(() => {
                expires = 0;
              });
          }),
        ),
      );
    work.append(actions);
    const heading = el('h3', '', t('评论', 'Comments'));
    const count = el('span', '');
    heading.append(count);
    feedback.append(heading);
    const session = commentSession();
    const comments = el('div', 'ws-stack ws-comments');
    const empty = el('div', 'ws-no-comments');
    empty.innerHTML = glyph(Comment, 30);
    empty.append(t('还没有评论', 'No comments yet'));
    let page = 1,
      request = 0;
    const pager = el('nav', 'ws-row ws-pager');
    const current = el('small', '');
    const prev = button(
      t('上一页', 'Previous'),
      null,
      attempt(() => loadPage(page - 1)),
    );
    const next = button(
      t('下一页', 'Next'),
      null,
      attempt(() => loadPage(page + 1)),
    );
    pager.append(prev, current, next);
    async function loadPage(number) {
      const currentRequest = ++request;
      comments.setAttribute('aria-busy', 'true');
      pager.inert = true;
      try {
        const details = await api('detail/' + id, { page: number }, session);
        if (!modal.dialog.open || request !== currentRequest) return;
        page = details.page;
        if (like.disabled && !like.hasAttribute('aria-pressed')) {
          if (details.liked) liked.add(id);
          else liked.delete(id);
          update(details.likes);
          like.disabled = false;
        }
        count.textContent = details.total;
        empty.hidden = !!details.total;
        comments.replaceChildren();
        details.comments.forEach(add);
        comments.scrollTop = 0;
        current.textContent = page + ' / ' + details.pages;
        pager.hidden = details.pages <= 1;
        prev.disabled = page <= 1;
        next.disabled = page >= details.pages;
      } finally {
        if (currentRequest === request) {
          comments.removeAttribute('aria-busy');
          pager.inert = false;
        }
      }
    }
    function add(comment) {
      const row = el('article', 'ws-comment');
      const meta = el('header', 'ws-row');
      meta.append(el('small', '', info(comment)));
      if (comment.status === 'pending' || comment.status === 'rejected') {
        const badge = el('span', 'ws-status', statusText(comment.status));
        badge.setAttribute('role', 'status');
        meta.append(badge);
      }
      comments.append(row);
      row.append(meta, el('p', '', comment.text));
      return row;
    }

    const form = el('form', 'ws-stack ws-reply');
    field(form, 'author', t('用户名', 'Username'), 40);
    field(form, 'text', t('分享你的体验', 'Share your experience'), 1000, '', true);
    form.append(el('small', '', t('评论审核通过后才会公开。', 'Comments are public only after approval.')));
    terms(form);
    const sendLabel = t('提交评论', 'Submit comment');
    const send = button(sendLabel, Send, null, sendLabel);
    send.type = 'submit';
    form.append(send);
    handleSubmit(form, modal, async (data) => {
      await api('comment/' + id, { ...data, consent: agreement }, session);
      form.reset();
      await loadPage(1);
    });
    empty.hidden = pager.hidden = true;
    for (const input of form.querySelectorAll('.ws-field > *')) {
      input.placeholder = input.parentElement.firstChild.textContent;
      input.setAttribute('aria-label', input.placeholder);
      input.parentElement.firstChild.remove();
    }
    feedback.append(comments, empty, pager, form);
    await loadPage(1);
  } catch (err) {
    error.textContent = err.message;
  }
}

export function browse(root, open, setKind) {
  const query = new URLSearchParams(location.search).get('workshop');
  let kind = Object.hasOwn(kinds, query) ? query : '';
  root.onscroll = () => !root.inert && document.body.classList.toggle('explore-scrolled', root.scrollTop > 0);
  const hero = el('section', 'ws-hero');
  const copy = el('div', 'ws-copy');
  const art = el('img', '');
  art.src = boat;
  art.alt = '';
  copy.append(
    el('small', '', t('欢迎来到', 'Welcome to')),
    el('h1', '', 'MetalBrew WorkShop'),
    el(
      'p',
      '',
      t(
        '探索社区分享的例程与动作，导入到 Playground，和 Agent 一起创作。',
        'Explore community projects and motions. Import one into Playground and make it your own with the Agent.',
      ),
    ),
  );
  const publish = primary(t('发布我的例程', 'Publish my project'), Plus, async () => {
    publish.disabled = true;
    try {
      const { blankProject } = await import('./projects.js');
      open(await blankProject());
    } catch (err) {
      error.textContent = err.message;
    } finally {
      publish.disabled = false;
    }
  });
  if (!mobileDevice) {
    const actions = el('div', 'ws-row ws-create');
    const label = t('动作工作室', 'Motion Studio');
    actions.append(
      publish,
      button(label, Motion, () => open(studio), label),
    );
    copy.append(actions);
  } else
    copy.append(
      el(
        'small',
        '',
        t('在电脑上打开即可创建、导入和发布作品。', 'Open on desktop to build, import and publish.'),
      ),
    );
  hero.append(copy, art);
  const bar = el('div', 'ws-row ws-bar');
  const search = el('label', 'ws-search');
  search.innerHTML = glyph(Search, 18);
  const input = el('input', '');
  input.type = 'search';
  input.placeholder = t('搜索作品或作者', 'Search works or authors');
  search.append(input);
  const filters = el('div', 'ws-filters');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', t('作品类型', 'Type'));
  for (const [key, [icon, title]] of Object.entries(kinds)) {
    const option = button(
      title,
      icon,
      () => {
        if (kind === key) return;
        kind = key;
        setKind(kind);
        for (const child of filters.children) setPressed(child, child === option);
        input.oninput?.();
      },
      title,
    );
    setPressed(option, kind === key);
    filters.append(option);
  }
  bar.append(filters, search);
  const grid = el('section', 'ws-grid');
  const error = el('div', 'ws-error');
  const footer = el('footer', 'ws-row');
  footer.append(button(t('管理我的投稿', 'Manage submissions'), null, () => authorTools(load)));
  root.replaceChildren(hero, bar, error, grid, footer);
  async function load(force = true) {
    if (!cache || Date.now() >= expires || force) {
      grid.setAttribute('aria-busy', 'true');
      grid.replaceChildren(...Array.from({ length: 4 }, () => el('div', 'ws-skeleton')));
    }
    error.textContent = '';
    try {
      const posts = await projects(force);
      if (!grid.isConnected) return;
      grid.removeAttribute('aria-busy');
      const render = () => {
        grid.replaceChildren();
        for (const post of posts) {
          if (kind && kindOf(post) !== kind) continue;
          if (
            ![post.title, post.summary, post.author]
              .join(' ')
              .toLowerCase()
              .includes(input.value.trim().toLowerCase())
          )
            continue;
          const card = el('button', 'ws-card');
          card.append(
            preview(post),
            el('strong', '', post.title),
            el('p', '', post.summary),
            el('small', '', info(post)),
          );
          const stats = el('span', 'ws-stats');
          function updateStats() {
            stats.replaceChildren();
            for (const [icon, value, label] of [
              [Download, post.imports, t('导入', 'Imports')],
              [Like, post.likes, t('点赞', 'Likes')],
            ]) {
              const metric = el('span', '');
              metric.title = label;
              metric.innerHTML = glyph(icon, 16);
              metric.append(String(value ?? 0));
              stats.append(metric);
            }
          }
          updateStats();
          card.append(stats);
          card.style.setProperty('--delay', Math.min(grid.children.length, 8) * 35 + 'ms');
          card.onclick = () => detail(post, open, updateStats);
          grid.append(card);
        }
        if (!grid.childElementCount) {
          const empty = el('div', 'ws-empty');
          empty.innerHTML = glyph(Sailboat, 34);
          empty.append(
            posts.length
              ? t('没有符合当前条件的作品。', 'No matching works.')
              : t('首件作品通过审核后会出现在这里。', 'The first approved submission will appear here.'),
          );
          grid.append(empty);
        }
      };
      input.oninput = () => {
        if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches)
          return render();
        document.startViewTransition(render);
      };
      render();
    } catch (err) {
      grid.removeAttribute('aria-busy');
      grid.replaceChildren(button(t('重试', 'Retry'), null, load));
      error.textContent = err.message;
    }
  }
  void load(false);
}
