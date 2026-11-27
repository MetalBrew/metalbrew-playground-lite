import Compass from '@icon-park/svg/es/icons/CompassOne';
import Cube from '@icon-park/svg/es/icons/Cube';
import Left from '@icon-park/svg/es/icons/Left';
import Right from '@icon-park/svg/es/icons/Right';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Pause from '@icon-park/svg/es/icons/Pause';
import manifest from 'virtual:scene-resources';
import { catalog, galleryModel, highlightedScenes } from './scenes/index.js';
import { featureTags } from './scene-features.js';
import { observeTheme } from './theme.js';
import { canOpenOnMobile } from './mobile-layout.js';

export const exploreIcon = (symbol = Compass, size = 22) => `<span class="icon" aria-hidden="true">${symbol({ size, theme: 'outline', strokeWidth: 3, fill: 'currentColor' })}</span>`;
const sceneAsset = (scene, file) => manifest[`scenes/${scene}/${file}`];
const placeholderURL = (asset) => asset?.placeholder ? `url(${asset.placeholder})` : 'none';
const playIcon = Play({ size: 30, theme: 'filled', fill: 'currentColor' });
const pauseIcon = Pause({ size: 30, strokeWidth: 7, strokeLinecap: 'butt', fill: 'currentColor' });

function featuredCard(entry, index, sceneURL) {
  const { id, title, summary } = entry;
  const poster = sceneAsset(id, 'highlight.webp') || sceneAsset(galleryModel(entry), 'gallery.webp');
  return `<article class="highlight-slide" aria-roledescription="幻灯片" aria-label="${index + 1} / ${highlightedScenes.length} · ${title}">
    <a class="highlight-link" href="${sceneURL(id)}" data-open-scene="${id}">
      <span class="highlight-media preview-placeholder" aria-hidden="true" style="--preview-placeholder:${placeholderURL(poster)}">${poster ? `<img src="${poster.url}" alt="" loading="${index < 2 ? 'eager' : 'lazy'}" decoding="async"${index === 0 ? ' fetchpriority="high"' : ''}>` : ''}</span>
      <span class="highlight-copy"><strong>${title}</strong><span>${summary}</span></span>
    </a>
    <button class="highlight-play" type="button" data-play aria-label="播放短片" inert${sceneAsset(id, 'highlight.webm') ? '' : ' hidden'}><span class="highlight-play-icon" aria-hidden="true">${playIcon}</span><span class="highlight-pause-icon" aria-hidden="true">${pauseIcon}</span></button>
  </article>`;
}

function galleryCard(entry, group, index, sceneURL) {
  return `<div class="explore-card-slot"><a class="explore-card" href="${sceneURL(entry.id)}" data-open-scene="${entry.id}">
    <span class="explore-card-visual"><span class="explore-card-image preview-placeholder"><img class="explore-thumbnail" data-model="${galleryModel(entry)}" alt="" width="720" height="480" loading="lazy" decoding="async"></span></span>
    <div class="explore-card-copy"><span class="explore-card-category">${group.title} ${String(index + 1).padStart(2, '0')}</span><h3>${entry.title}</h3><p>${entry.summary}</p>${featureTags(entry, true)}</div>
  </a></div>`;
}

export function createExplore(sceneURL) {
  const root = document.createElement('main');
  root.id = 'explore-page';
  root.innerHTML = `<section class="explore-intro explore-content" aria-labelledby="explore-title">
    <p class="explore-label">${exploreIcon()}探索</p>
    <h1 id="explore-title" tabindex="-1">仿真造梦场。</h1>
    <p>MetalBrew Playground Lite 包含一系列我们精心准备的例程。从 SDK 编程到具体的应用场景，全部在浏览器中运行，即刻开玩，无需真机。部分场景由 MuJoCo WASM 仿真和真实的机器人 URDF 驱动。</p>
  </section>
  <section class="explore-highlights" aria-label="招牌例程" aria-roledescription="轮播">
    <div class="highlight-track" id="highlight-track">${highlightedScenes.map((item, i) => featuredCard(item, i, sceneURL)).join('')}</div>
    <div class="highlight-nav explore-content">
      <div class="highlight-dots" aria-label="选择招牌例程">${highlightedScenes.map(({ title }, i) => `<button type="button" data-highlight-to="${i}" aria-controls="highlight-track" aria-label="${title}"></button>`).join('')}</div>
      <div class="highlight-arrows"><button type="button" data-highlight-step="-1" aria-label="上一个招牌例程">${exploreIcon(Left, 19)}</button><button type="button" data-highlight-step="1" aria-label="下一个招牌例程">${exploreIcon(Right, 19)}</button></div>
    </div>
  </section>
  <div class="explore-collection explore-content">${catalog.map((group) => `<section class="explore-group" aria-labelledby="explore-group-${group.letter}">
    <h2 id="explore-group-${group.letter}">${group.title} <span class="explore-count">${group.items.length}</span></h2>
    <p>${group.summary}</p>
    <div class="explore-grid">${group.items.map((item, i) => galleryCard(item, group, i, sceneURL)).join('')}</div>
  </section>`).join('')}</div>`;
  const desktopOnly = [...root.querySelectorAll('[data-open-scene]')]
    .filter((link) => !canOpenOnMobile(link.dataset.openScene));
  let mobile;
  const headerBackdrop = document.createElement('div');
  headerBackdrop.className = 'explore-header-backdrop';
  headerBackdrop.setAttribute('aria-hidden', 'true');
  headerBackdrop.innerHTML = '<span></span><span></span><span></span>';
  document.body.append(root, headerBackdrop);
  root.addEventListener('scroll', () => {
    document.body.classList.toggle('explore-scrolled', root.scrollTop > 0);
  }, { passive: true });
  const revealItems = [...root.querySelectorAll('.explore-intro > *, .highlight-track, .highlight-nav, .explore-group > :is(h2, p), .explore-card-slot')];

  function prepareReveal() {
    const top = root.scrollTop;
    const bottom = top + root.clientHeight;
    const positions = new Map(revealItems.flatMap((item) => {
      const y = item.offsetTop;
      return y < bottom && y + item.offsetHeight > top ? [[item, y]] : [];
    }));
    const layers = [...new Set(positions.values())].sort((a, b) => a - b);
    const step = Math.min(52, 240 / Math.max(1, layers.length - 1));
    for (const item of revealItems) {
      item.toggleAttribute('data-explore-reveal', positions.has(item));
      if (positions.has(item)) item.style.setProperty('--explore-delay', `${Math.round(layers.indexOf(positions.get(item)) * step)}ms`);
    }
    root.getBoundingClientRect();
  }

  for (const image of root.querySelectorAll('.preview-placeholder > img')) {
    const reveal = () => { if (image.currentSrc === image.src && image.naturalWidth) image.classList.add('is-loaded'); };
    image.addEventListener('load', reveal);
    reveal();
  }
  const thumbnails = [...root.querySelectorAll('.explore-thumbnail')];
  observeTheme((theme) => {
    for (const image of thumbnails) {
      const model = image.dataset.model;
      const asset = sceneAsset(model, theme === 'light' ? 'gallery-light.webp' : 'gallery.webp') || sceneAsset(model, 'gallery.webp');
      if (!asset || image.src === asset.url) continue;
      image.classList.remove('is-loaded');
      image.parentElement.style.setProperty('--preview-placeholder', placeholderURL(asset));
      image.src = asset.url;
    }
  });

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const track = root.querySelector('.highlight-track');
  const slides = [...track.children];
  const dots = [...root.querySelectorAll('[data-highlight-to]')];
  const playButtons = [...root.querySelectorAll('[data-play]')];
  const [previous, next] = root.querySelectorAll('[data-highlight-step]');
  const videos = [];
  let visible = false, inViewport = false, stopping = false, index = 0, scrollTarget = null, scrollTimer;
  let shouldPlay = !reduceMotion.matches;

  function updateControls() {
    playButtons.forEach((button, i) => {
      const active = visible && !stopping && index === i;
      button.inert = !active;
      button.toggleAttribute('data-visible', active);
    });
  }

  function loadVideo(i) {
    const button = playButtons[i];
    const video = document.createElement('video');
    video.muted = video.defaultMuted = true;
    video.playsInline = true;
    video.preload = 'none';
    video.src = sceneAsset(highlightedScenes[i].id, 'highlight.webm').url;
    let frame;
    function setPlaying(playing) {
      button.toggleAttribute('data-playing', playing);
      button.setAttribute('aria-label', playing ? '暂停短片' : '播放短片');
    }
    function progress() {
      if (video.duration > 0) button.style.setProperty('--video-progress', `${video.currentTime / video.duration}turn`);
      if (!video.paused && !video.ended) frame = requestAnimationFrame(progress);
    }
    function showFrame() {
      cancelAnimationFrame(frame);
      progress();
    }
    function pause() {
      setPlaying(false);
      showFrame();
    }
    video.addEventListener('play', () => setPlaying(!video.paused));
    video.addEventListener('playing', () => { video.classList.add('has-frame'); showFrame(); });
    video.addEventListener('pause', pause);
    video.addEventListener('ended', () => {
      pause();
      if (index !== i) return;
      shouldPlay = false;
      if (!reduceMotion.matches && visible && inViewport && !stopping && !document.hidden && !slides[i].contains(document.activeElement)) go((i + 1) % slides.length);
    });
    video.addEventListener('error', () => { pause(); video.remove(); button.hidden = true; });
    slides[i].querySelector('.highlight-media').append(video);
    return video;
  }

  function playCurrent() {
    if (playButtons[index].hidden) return;
    const video = videos[index] ??= loadVideo(index);
    if (!video.paused && !video.ended) return;
    void video.play().catch((error) => { if (error.name !== 'AbortError' && !video.error) console.error(error); });
  }

  function syncPlayback() {
    if (visible && inViewport && !document.hidden && !stopping && shouldPlay) playCurrent();
    else videos[index]?.pause();
  }

  function setActive(nextIndex) {
    if (nextIndex !== index) {
      videos[index]?.pause();
      index = nextIndex;
      shouldPlay = !reduceMotion.matches;
    }
    dots.forEach((dot, i) => {
      if (i === index) dot.setAttribute('aria-current', 'true');
      else dot.removeAttribute('aria-current');
    });
    previous.disabled = index === 0;
    next.disabled = index === slides.length - 1;
    updateControls();
    syncPlayback();
  }

  function position(i) { return slides[i].offsetLeft - slides[0].offsetLeft; }
  function settle() {
    clearTimeout(scrollTimer);
    stopping = false;
    scrollTarget = null;
    const nearest = slides.reduce((best, _, i) => Math.abs(position(i) - track.scrollLeft) < Math.abs(position(best) - track.scrollLeft) ? i : best, 0);
    setActive(nearest);
  }
  function onScroll() {
    if (!stopping) {
      stopping = true;
      updateControls();
      syncPlayback();
    }
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(settle, 130);
  }
  function go(value) {
    const target = Math.max(0, Math.min(slides.length - 1, value));
    if (Math.abs(position(target) - track.scrollLeft) < 1) return;
    scrollTarget = target;
    onScroll();
    track.scrollTo({ left: position(target), behavior: reduceMotion.matches ? 'instant' : 'smooth' });
  }

  root.addEventListener('click', (event) => {
    const dot = event.target.closest('[data-highlight-to]');
    const direction = event.target.closest('[data-highlight-step]');
    if (dot) go(Number(dot.dataset.highlightTo));
    if (direction) go((scrollTarget ?? index) + Number(direction.dataset.highlightStep));
    if (event.target.closest('[data-play]') === playButtons[index] && visible && !stopping) {
      const video = videos[index];
      shouldPlay = !video || video.paused || video.ended;
      if (shouldPlay) playCurrent(); else video.pause();
    }
  });
  root.querySelector('.explore-highlights').addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    go((scrollTarget ?? index) + (event.key === 'ArrowRight' ? 1 : -1));
  });
  track.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('visibilitychange', syncPlayback);
  reduceMotion.addEventListener('change', () => { shouldPlay = !reduceMotion.matches; syncPlayback(); });
  new IntersectionObserver(([entry]) => {
    inViewport = entry.intersectionRatio >= .35;
    syncPlayback();
  }, { root, threshold: .35 }).observe(track);
  setActive(0);

  return {
    root,
    prepareReveal,
    setMobile(value) {
      if (value === mobile) return;
      mobile = value;
      for (const link of desktopOnly) {
        link.toggleAttribute('aria-disabled', mobile);
        if (mobile) {
          link.setAttribute('aria-disabled', 'true');
          link.setAttribute('role', 'link');
          link.removeAttribute('href');
        } else {
          link.removeAttribute('role');
          link.href = sceneURL(link.dataset.openScene);
        }
      }
    },
    setVisible(value) {
      visible = value;
      root.inert = !value;
      if (!value) {
        videos[index]?.pause();
        track.scrollTo({ left: position(index), behavior: 'instant' });
        settle();
      } else {
        updateControls();
        syncPlayback();
      }
    },
    focus(origin) { (root.contains(origin) && origin.hasAttribute('href') ? origin : root.querySelector('h1')).focus({ preventScroll: true }); },
  };
}

export const enterIcon = () => exploreIcon(Cube, 22);
