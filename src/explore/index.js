import { glyph, renderGlyph } from '../ui/lite-icons.js';
import { motionPreference } from '../ui/lite-motion.js';
import { msg } from '../locales/index.js';
import Compass from '@icon-park/svg/es/icons/CompassOne';
import Cube from '@icon-park/svg/es/icons/Cube';
import Left from '@icon-park/svg/es/icons/Left';
import Right from '@icon-park/svg/es/icons/Right';
import Play from '@icon-park/svg/es/icons/PlayOne';
import Pause from '@icon-park/svg/es/icons/Pause';
import manifest from 'virtual:scene-resources';
import { catalog, creativeStudios, highlightedScenes, sceneEntry } from '../scenes/index.js';
import { featureTags, studioIcons } from '../scenes/features.js';
import { observeTheme } from '../ui/theme.js';
import { canOpenOnDevice } from '../ui/mobile-layout.js';

export const exploreIcon = (symbol = Compass, size = 22) => glyph(symbol, size, { strokeWidth: 3 });
const sceneAsset = (scene, file) => manifest[`scenes/${scene}/${file}`];
const placeholderURL = (asset) => (asset?.placeholder ? `url(${asset.placeholder})` : 'none');
const playIcon = renderGlyph(Play, 30, { theme: 'filled' });
const pauseIcon = renderGlyph(Pause, 30, { strokeWidth: 7, strokeLinecap: 'butt' });

function featuredCard(entry, index, sceneURL) {
  const { id, title, summary } = entry;
  const poster = sceneAsset(id, 'highlight.webp') || sceneAsset(entry.preview, 'gallery.webp');
  return `<article class="highlight-slide" aria-roledescription="${msg.explore.slide}" aria-label="${index + 1} / ${highlightedScenes.length} · ${title}">
    <a class="highlight-link" href="${sceneURL(id)}" data-open-scene="${id}">
      <span class="highlight-media preview-placeholder" aria-hidden="true" style="--preview-placeholder:${placeholderURL(poster)}">${poster ? `<img src="${poster.url}" alt="" loading="${index < 2 ? 'eager' : 'lazy'}" decoding="async"${index === 0 ? ' fetchpriority="high"' : ''}>` : ''}</span>
      <span class="highlight-copy"><strong>${title}</strong><span>${summary}</span></span>
    </a>
    <button class="highlight-play" type="button" data-play aria-label="${msg.explore.playClip}" inert${sceneAsset(id, 'highlight.webm') ? '' : ' hidden'}><span class="highlight-play-icon" aria-hidden="true">${playIcon}</span><span class="highlight-pause-icon" aria-hidden="true">${pauseIcon}</span></button>
  </article>`;
}

function studioLink(entry, sceneURL) {
  return `<a class="explore-studio" href="${sceneURL(entry.id)}" data-open-scene="${entry.id}">
    ${exploreIcon(studioIcons[entry.lab], 26)}
    <div><h3>${entry.title}</h3><p>${entry.summary}</p></div>
    ${exploreIcon(Right, 19)}
  </a>`;
}

function galleryCard(entry, group, sceneURL) {
  return `<div class="explore-card-slot"><a class="explore-card" href="${sceneURL(entry.id)}" data-open-scene="${entry.id}">
    <span class="explore-card-visual"><span class="explore-card-image preview-placeholder"><img class="explore-thumbnail" data-model="${sceneAsset(entry.id, 'gallery.webp') ? entry.id : entry.preview}" alt="" width="720" height="480" loading="lazy" decoding="async"></span></span>
    <div class="explore-card-copy"><span class="explore-card-category">${group.title} ${entry.number}</span><h3>${entry.title}</h3><p>${entry.summary}</p>${featureTags(entry)}</div>
  </a></div>`;
}

export function createExplore(sceneURL) {
  const root = document.createElement('main');
  root.id = 'explore-page';
  root.innerHTML = `<section class="explore-intro explore-content" aria-labelledby="explore-title">
    <p class="explore-label">${exploreIcon()}${msg.explore.title}</p>
    <h1 id="explore-title" tabindex="-1">${msg.explore.tagline}</h1>
    <p>${msg.explore.description}</p>
  </section>
  <section class="explore-highlights" aria-label="${msg.explore.featured}" aria-roledescription="${msg.explore.carousel}">
    <div class="highlight-track" id="highlight-track">${highlightedScenes.map((item, i) => featuredCard(item, i, sceneURL)).join('')}</div>
    <div class="highlight-nav explore-content">
      <div class="highlight-dots" aria-label="${msg.explore.select}">${highlightedScenes.map(({ title }, i) => `<button type="button" data-highlight-to="${i}" aria-controls="highlight-track" aria-label="${title}"></button>`).join('')}</div>
      <div class="highlight-arrows"><button type="button" data-highlight-step="-1" aria-label="${msg.explore.previous}">${exploreIcon(Left, 19)}</button><button type="button" data-highlight-step="1" aria-label="${msg.explore.next}">${exploreIcon(Right, 19)}</button></div>
    </div>
  </section>
  <div class="explore-collection explore-content">
    <nav class="explore-studios" aria-label="${creativeStudios.title}">${creativeStudios.items.map((item) => studioLink(item, sceneURL)).join('')}</nav>
    ${catalog
      .map(
        (group) => `<section class="explore-group" aria-labelledby="explore-group-${group.letter}">
    <h2 id="explore-group-${group.letter}">${group.title} <span class="explore-count">${group.items.length}</span></h2>
    <p>${group.summary}</p>
    <div class="explore-grid">${group.items.map((item) => galleryCard(item, group, sceneURL)).join('')}</div>
  </section>`,
      )
      .join('')}</div>`;
  window.addEventListener('languagechange', () => {
    for (const label of root.querySelectorAll('.explore-desktop-only'))
      label.textContent = msg.mobile.desktopOnly;
    root.querySelector('.explore-studios').setAttribute('aria-label', creativeStudios.title);
    for (const card of root.querySelectorAll('.explore-card, .explore-studio')) {
      const entry = sceneEntry(card.dataset.openScene);
      card.querySelector('h3').textContent = entry.title;
      card.querySelector('p').textContent = entry.summary;
    }
    root.querySelectorAll('.highlight-slide').forEach((slide, i) => {
      const { title, summary } = highlightedScenes[i];
      slide.setAttribute('aria-label', [i + 1, highlightedScenes.length].join(' / ') + ' · ' + title);
      slide.querySelector('strong').textContent = title;
      slide.querySelector('.highlight-copy span').textContent = summary;
      root.querySelector('[data-highlight-to="' + i + '"]').setAttribute('aria-label', title);
    });
  });
  for (const link of root.querySelectorAll('[data-open-scene]')) {
    if (canOpenOnDevice(link.dataset.openScene)) continue;
    link.setAttribute('aria-disabled', 'true');
    link.setAttribute('role', 'link');
    link.removeAttribute('href');
    const label = document.createElement('span');
    label.className = 'explore-desktop-only';
    label.textContent = msg.mobile.desktopOnly;
    link.querySelector('.explore-card-visual, .highlight-media')?.after(label);
  }
  document.body.append(root);
  root.addEventListener(
    'scroll',
    () => {
      document.body.classList.toggle('explore-scrolled', root.scrollTop > 0);
    },
    { passive: true },
  );
  const revealItems = [
    ...root.querySelectorAll(
      '.explore-intro > *, .highlight-track, .highlight-nav, .explore-studios, .explore-group > :is(h2, p), .explore-card-slot',
    ),
  ];

  function prepareReveal() {
    const top = root.scrollTop;
    const bottom = top + root.clientHeight;
    const positions = new Map(
      revealItems.flatMap((item) => {
        const y = item.offsetTop;
        return y < bottom && y + item.offsetHeight > top ? [[item, y]] : [];
      }),
    );
    const layers = [...new Set(positions.values())].sort((a, b) => a - b);
    const step = Math.min(52, 240 / Math.max(1, layers.length - 1));
    for (const item of revealItems) {
      item.toggleAttribute('data-explore-reveal', positions.has(item));
      if (positions.has(item))
        item.style.setProperty(
          '--explore-delay',
          `${Math.round(layers.indexOf(positions.get(item)) * step)}ms`,
        );
    }
    root.getBoundingClientRect();
  }

  for (const image of root.querySelectorAll('.preview-placeholder > img')) {
    const reveal = () => {
      if (image.currentSrc === image.src && image.naturalWidth) image.classList.add('is-loaded');
    };
    image.addEventListener('load', reveal);
    reveal();
  }
  const thumbnails = [...root.querySelectorAll('.explore-thumbnail')];
  observeTheme((theme) => {
    for (const image of thumbnails) {
      const model = image.dataset.model;
      const asset =
        sceneAsset(model, theme === 'light' ? 'gallery-light.webp' : 'gallery.webp') ||
        sceneAsset(model, 'gallery.webp');
      if (!asset || image.src === asset.url) continue;
      image.classList.remove('is-loaded');
      image.parentElement.style.setProperty('--preview-placeholder', placeholderURL(asset));
      image.src = asset.url;
    }
  });

  const reduceMotion = motionPreference();
  const track = root.querySelector('.highlight-track');
  const slides = [...track.children];
  const dots = [...root.querySelectorAll('[data-highlight-to]')];
  const playButtons = [...root.querySelectorAll('[data-play]')];
  const [previous, next] = root.querySelectorAll('[data-highlight-step]');
  const videos = [];
  let visible = false,
    inViewport = false,
    stopping = false,
    index = 0,
    scrollTarget = null,
    scrollTimer;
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
      button.setAttribute('aria-label', playing ? msg.explore.pauseClip : msg.explore.playClip);
    }
    function progress() {
      if (video.duration > 0)
        button.style.setProperty('--video-progress', `${video.currentTime / video.duration}turn`);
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
    video.addEventListener('playing', () => {
      video.classList.add('has-frame');
      showFrame();
    });
    video.addEventListener('pause', pause);
    video.addEventListener('ended', () => {
      pause();
      if (index !== i) return;
      shouldPlay = false;
      if (
        !reduceMotion.matches &&
        visible &&
        inViewport &&
        !stopping &&
        !document.hidden &&
        !slides[i].contains(document.activeElement)
      )
        go((i + 1) % slides.length);
    });
    video.addEventListener('error', () => {
      pause();
      video.remove();
      button.hidden = true;
    });
    slides[i].querySelector('.highlight-media').append(video);
    return video;
  }

  function playCurrent() {
    if (playButtons[index].hidden) return;
    const video = (videos[index] ??= loadVideo(index));
    if (!video.paused && !video.ended) return;
    void video.play().catch((error) => {
      if (error.name !== 'AbortError' && !video.error) console.error(error);
    });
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

  function position(i) {
    return slides[i].offsetLeft - slides[0].offsetLeft;
  }
  function settle() {
    clearTimeout(scrollTimer);
    stopping = false;
    scrollTarget = null;
    const nearest = slides.reduce(
      (best, _, i) =>
        Math.abs(position(i) - track.scrollLeft) < Math.abs(position(best) - track.scrollLeft) ? i : best,
      0,
    );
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
      if (shouldPlay) playCurrent();
      else video.pause();
    }
  });
  root.querySelector('.explore-highlights').addEventListener('keydown', (event) => {
    if (
      !['ArrowLeft', 'ArrowRight'].includes(event.key) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    go((scrollTarget ?? index) + (event.key === 'ArrowRight' ? 1 : -1));
  });
  track.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('visibilitychange', syncPlayback);
  reduceMotion.addEventListener('change', () => {
    shouldPlay = !reduceMotion.matches;
    syncPlayback();
  });
  new IntersectionObserver(
    ([entry]) => {
      inViewport = entry.intersectionRatio >= 0.35;
      syncPlayback();
    },
    { root, threshold: 0.35 },
  ).observe(track);
  setActive(0);

  return {
    root,
    prepareReveal,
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
    focus(origin) {
      (root.contains(origin) && origin.hasAttribute('href') ? origin : root.querySelector('h1')).focus({
        preventScroll: true,
      });
    },
  };
}

export const enterIcon = () => exploreIcon(Cube, 22);
