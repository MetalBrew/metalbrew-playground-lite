import { motion } from './ui/lite-motion.js';
import { locale, msg } from './locales/index.js';
import { canTeleop } from './ui/device.js';
import './ui/workspace.css';
import './explore/style.css';
import './workshop/style.css';
import './ui/mobile-workspace.css';
import Shop from '@icon-park/svg/es/icons/Shop';
import Compass from '@icon-park/svg/es/icons/CompassOne';
import { glyph } from './ui/lite-icons.js';
import { performanceMode, observePerformanceMode } from './ui/performance-mode.js';
import { createBrand, createHeaderBackdrop } from './ui/brand.js';
import { createExplore, enterIcon } from './explore/index.js';
import {
  createLoadingScreen,
  loadingPlan,
  setLoadingPlan,
  setLoadingScreenVisible,
} from './ui/loading-screen.js';
import { sceneEntry, firstScene, routeScene, setSceneRoute } from './scenes/index.js';
import { demoFor } from './demos/index.js';
import {
  canOpenOnDevice,
  mobileDevice,
  mobileWorkspace,
  mobileHome,
  sideBySide,
  touchInput,
} from './ui/mobile-layout.js';

const sceneView = document.querySelector('#scene-view');
const sceneCanvas = sceneView.querySelector('#scene');
const desktopSceneLabel = sceneCanvas.getAttribute('aria-label');
const loadingScreen = createLoadingScreen();
function sceneURL(name) {
  const params = new URLSearchParams();
  setSceneRoute(params, name);
  return location.pathname + '?' + params;
}
const homeURL = location.pathname;
const brand = createBrand(homeURL);
brand.classList.add('site-brand');
const brandLink = brand.querySelector('a');
const back = document.createElement('a');
back.className = 'mobile-explore-back';
back.href = homeURL;
back.dataset.exploreLink = '';
back.setAttribute('aria-label', msg.site.back);
back.innerHTML = glyph(Compass, 23);
const enter = document.createElement('a');
enter.className = 'explore-enter';
enter.dataset.enterWorkspace = '';
enter.innerHTML = `${enterIcon()}<span>${msg.site.enter}</span>`;
const pending = document.createElement('p');
pending.className = 'workspace-pending';
pending.setAttribute('role', 'status');
pending.hidden = true;
const tabs = document.createElement('nav');
tabs.className = 'site-tabs';
const shop = document.createElement('main');
shop.id = 'workshop-page';
shop.inert = true;
function labelTabs() {
  tabs.innerHTML = `<a data-explore-link href="./">${glyph(Compass, 18)}${msg.ui.explore}</a><a data-workshop-link href="?workshop">${glyph(Shop, 18)}${locale === 'zh' ? '创意工坊' : 'WorkShop'}</a>`;
}
labelTabs();
window.addEventListener('languagechange', () => {
  labelTabs();
  if (!shop.inert) switchView('workshop', false);
});
document.body.append(
  brand,
  back,
  enter,
  tabs,
  shop,
  createHeaderBackdrop('explore-header-backdrop'),
  pending,
  loadingScreen,
);
document.body.classList.toggle('mobile-device', mobileDevice);
const syncPerformanceMode = (enabled) => document.body.classList.toggle('performance-mode', enabled);
syncPerformanceMode(performanceMode);
observePerformanceMode(syncPerformanceMode);

let gallery,
  workspace,
  opening,
  view,
  origin,
  lastScene = firstScene,
  revision = 0;
let renderedURL, finishExit;
enter.href = sceneURL(lastScene);

function syncMobileLayout() {
  const mobile = finishExit ? document.body.classList.contains('mobile-workspace') : mobileWorkspace.matches;
  document.body.classList.toggle('mobile-workspace', mobile);
  document.body.classList.toggle('split-workspace', mobile && sideBySide.matches);
  sceneCanvas.setAttribute('aria-label', touchInput.matches ? msg.site.touchCanvas : desktopSceneLabel);
  brandLink.inert = mobile && view === 'workspace';
  back.inert = !mobileDevice || !mobile || view !== 'workspace';
}

function setURL(scene, demo, push = false, workshop = false) {
  const url = new URL(location.href);
  if (workshop) url.searchParams.set('workshop', workshop === true ? '' : workshop);
  else url.searchParams.delete('workshop');
  url.hash = '';
  setSceneRoute(url.searchParams, scene);
  if (demo) url.searchParams.set('demo', '1');
  else url.searchParams.delete('demo');
  if (scene) {
    lastScene = scene;
    enter.href = sceneURL(scene);
  }
  if (url.href !== location.href) {
    if (push) history.pushState(null, '', url);
    else history.replaceState(history.state, '', url);
  }
  renderedURL = url.href;
}

function workspaceModule() {
  opening ??= import('./main.js')
    .then(({ app }) => {
      app.navigation({
        exploreURL: homeURL,
        update(scene, demo) {
          if (view !== 'workspace') return;
          setURL(scene, demo);
        },
      });
      document.body.classList.add('workspace-ready');
      workspace = app;
      return app;
    })
    .catch((error) => {
      opening = null;
      throw error;
    });
  return opening;
}

function switchView(next, animate) {
  const exploring = next !== 'workspace';
  const showShop = next === 'workshop';
  shop.inert = !showShop;
  if (!showShop && view === 'workshop') {
    const remove = () => {
      if (shop.inert) shop.replaceChildren();
    };
    requestAnimationFrame(() => Promise.allSettled(shop.getAnimations().map((a) => a.finished)).then(remove));
  }
  for (const tab of tabs.children) {
    if (showShop === tab.hasAttribute('data-workshop-link')) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  document.body.classList.toggle('is-workshop', showShop);
  if (showShop)
    void import('./workshop/gallery.js').then(({ browse }) => {
      if (shop.inert) return;
      browse(
        shop,
        (id) => {
          setURL(id, false, true);
          return render(id);
        },
        (kind) => setURL(null, false, false, kind || true),
      );
    });
  const body = document.body;
  if (animate && !motion.reduced()) body.classList.add('view-transition');
  const previous = view;
  view = next;
  if (previous && previous !== next) body.classList.add('has-view-navigation');
  if (exploring && !showShop) gallery ??= createExplore(sceneURL);
  if (previous !== next && !motion.reduced()) gallery?.prepareReveal();
  body.classList.toggle('is-exploring', exploring);
  sceneView.inert = exploring;
  const controls = document.querySelector('#playground');
  if (controls) controls.inert = exploring;
  enter.inert = !exploring;
  gallery?.setVisible(exploring && !showShop);
  body.classList.toggle('explore-scrolled', exploring && (showShop ? shop : gallery.root).scrollTop > 0);
  syncMobileLayout();
}

function showWorkspaceLoading(entry) {
  document.querySelector('#scene-fade').style.opacity = '';
  document.body.classList.add('is-loading', 'workspace-entry');
  setLoadingPlan(
    loadingScreen,
    loadingPlan(entry, { workspace: true, stage: true, teleop: canTeleop(entry) }),
  );
  setLoadingScreenVisible(loadingScreen, true);
}

function resetWorkspaceLoading() {
  document.body.classList.remove('is-loading', 'workspace-entry');
  setLoadingScreenVisible(loadingScreen, false);
}

function leaveWorkspace() {
  workspace?.leave();
  resetWorkspaceLoading();
}

async function render(scene, demo = false, trigger) {
  if (scene) finishExit?.();
  if (scene && !canOpenOnDevice(scene)) {
    setURL(null, false);
    scene = null;
  }
  const request = ++revision;
  const initial = !view;
  const moveFocus = !initial && (!touchInput.matches || document.activeElement?.matches(':focus-visible'));
  if (!scene) {
    const wasInWorkspace = view === 'workspace';
    const controls = wasInWorkspace && document.querySelector('#playground');
    const animateExit = controls && workspace && !motion.reduced();
    if (animateExit) {
      const narrow = document.body.classList.contains('mobile-workspace');
      if (narrow) workspace.pauseRendering();
      const releaseUI = narrow ? null : workspace.leave({ preserveUI: true });
      const finish = () => {
        if (finishExit !== finish) return;
        finishExit = null;
        if (narrow) leaveWorkspace();
        else {
          releaseUI?.();
          resetWorkspaceLoading();
        }
        syncMobileLayout();
      };
      finishExit = finish;
    } else if (wasInWorkspace) {
      leaveWorkspace();
    }
    pending.hidden = true;
    switchView(new URLSearchParams(location.search).has('workshop') ? 'workshop' : 'explore', true);
    if (animateExit) {
      const finish = finishExit;
      const visibility = controls
        .getAnimations()
        .find((animation) => animation.transitionProperty === 'visibility');
      if (visibility) void visibility.finished.then(finish, finish);
      else finish();
    }
    if (moveFocus) {
      if (origin === enter) enter.focus({ preventScroll: true });
      else if (view === 'explore') gallery.focus(origin);
    }
    return;
  }
  lastScene = scene;
  enter.href = sceneURL(scene);
  const demoEntry = demo && demoFor(scene);
  const fromExplore = view && view !== 'workspace';
  const loadWorkspace = !workspace;
  const immediateLoading =
    !demoEntry && (loadWorkspace || fromExplore || document.body.classList.contains('workspace-entry'));
  if (fromExplore) {
    const focused = document.activeElement;
    origin = trigger || (focused === enter || gallery?.root.contains(focused) ? focused : null);
  }
  if (immediateLoading) {
    if (loadWorkspace) showWorkspaceLoading(sceneEntry(scene));
    else document.body.classList.add('is-loading', 'workspace-entry');
  } else if (loadWorkspace) resetWorkspaceLoading();
  switchView('workspace', !initial);
  if (moveFocus) (mobileWorkspace.matches ? mobileHome() : brandLink)?.focus({ preventScroll: true });
  try {
    const app = await workspaceModule();
    const controls = document.querySelector('#playground');
    controls.inert = view !== 'workspace';
    if (request !== revision) return;
    pending.hidden = true;
    await app.open(scene, demo, {
      immediateLoading,
      startup: loadWorkspace,
    });
  } catch (error) {
    if (request !== revision) return;
    console.error(error);
    resetWorkspaceLoading();
    pending.hidden = false;
    pending.textContent = msg.site.loadFailed;
  }
}

export function enterScene(id, trigger) {
  if (!canOpenOnDevice(id)) return;
  setURL(id, false, true);
  return render(id, false, trigger);
}

function readRoute() {
  document
    .querySelectorAll('dialog.ws-modal[open]')
    .forEach((dialog) => dialog.dispatchEvent(new Event('cancel')));
  renderedURL = location.href;
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo');
  const scene = routeScene(params) ?? (demo ? firstScene : null);
  void render(scene, demo);
}

document.addEventListener('click', (event) => {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const link = event.target.closest(
    'a[data-workshop-link], a[data-explore-link], a[data-open-scene], a[data-enter-workspace]',
  );
  if (!link) return;
  event.preventDefault();
  if (link.hasAttribute('data-workshop-link')) {
    if (view === 'workshop') return;
    setURL(null, false, true, link.dataset.workshopLink || true);
    void render(null);
  } else if (link.hasAttribute('data-explore-link')) {
    if (view === 'explore') return;
    setURL(null, false, true);
    void render(null);
  } else {
    const scene = link.dataset.openScene || lastScene;
    void enterScene(scene, link);
  }
});
window.addEventListener('popstate', () => {
  if (location.href !== renderedURL) readRoute();
});
const viewport = window.visualViewport;
function syncKeyboard() {
  const editing =
    mobileWorkspace.matches &&
    viewport.scale === 1 &&
    !document.activeElement?.closest('dialog') &&
    document.activeElement?.matches(
      'input:not([type=range],[type=checkbox],[type=radio]),textarea,[contenteditable=true]',
    );
  const visible = editing && document.documentElement.clientHeight - viewport.height > 80;
  const root = document.documentElement;
  root.classList.toggle('has-keyboard', !!visible);
  if (visible) {
    root.style.setProperty('--keyboard-top', viewport.offsetTop + 'px');
    root.style.setProperty('--keyboard-height', viewport.height + 'px');
  } else {
    root.style.removeProperty('--keyboard-top');
    root.style.removeProperty('--keyboard-height');
  }
}
if (viewport && (mobileDevice || touchInput.matches)) {
  viewport.addEventListener('resize', syncKeyboard);
  viewport.addEventListener('scroll', syncKeyboard);
  document.addEventListener('focusin', syncKeyboard);
  document.addEventListener('focusout', () => requestAnimationFrame(syncKeyboard));
}
mobileWorkspace.addEventListener('change', syncMobileLayout);
sideBySide.addEventListener('change', syncMobileLayout);
touchInput.addEventListener('change', syncMobileLayout);
readRoute();
