import { msg } from './locales/index.js';
import './ui/workspace.css';
import './explore/style.css';
import './ui/mobile-workspace.css';
import { performanceMode, observePerformanceMode } from './ui/performance-mode.js';
import { createBrand } from './ui/brand.js';
import { createExplore, enterIcon } from './explore/index.js';
import { createLoadingScreen, showLoadingPhase, setLoadingScreenVisible, workspaceStep } from './ui/loading-screen.js';
import { sceneEntry, scenarios } from './scenes/index.js';
import { demoFor } from './demos/index.js';
import { canOpenOnDevice, mobileDevice, mobileHome, mobileWorkspace, setMobileWorkspaceScene, touchInput } from './ui/mobile-layout.js';

const sceneView = document.querySelector('#scene-view');
const sceneCanvas = sceneView.querySelector('#scene');
const desktopSceneLabel = sceneCanvas.getAttribute('aria-label');
const loadingScreen = createLoadingScreen();
const sceneURL = (name) => `${location.pathname}?scene=${encodeURIComponent(name)}`;
const homeURL = location.pathname;
const firstScene = scenarios[0].id;
const brand = createBrand(homeURL);
brand.classList.add('site-brand');
const brandLink = brand.querySelector('a');
const back = document.createElement('a');
back.className = 'mobile-explore-back';
back.href = homeURL;
back.dataset.exploreLink = '';
back.setAttribute('aria-label', msg.site.back);
back.innerHTML = `<span class="icon" aria-hidden="true">
  <svg width="28" height="28" viewBox="0 0 48 48" fill="currentColor" stroke="currentColor" stroke-width="4" stroke-linejoin="round">
    <path d="M44 44V20L24 4L4 20L4 44H16V26H32V44H44Z" />
  </svg>
</span>`;
const enter = document.createElement('a');
enter.className = 'explore-enter';
enter.dataset.enterWorkspace = '';
enter.innerHTML = `${enterIcon()}<span>${msg.site.enter}</span>`;
const pending = document.createElement('p');
pending.className = 'workspace-pending';
pending.setAttribute('role', 'status');
pending.hidden = true;
document.body.append(brand, back, enter, pending, loadingScreen);
document.body.classList.toggle('mobile-device', mobileDevice);
const syncPerformanceMode = (enabled) => document.body.classList.toggle('performance-mode', enabled);
syncPerformanceMode(performanceMode);
observePerformanceMode(syncPerformanceMode);

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let gallery, workspace, opening, view, origin, lastScene = firstScene, revision = 0;
let renderedURL, finishNarrowExit;
enter.href = sceneURL(lastScene);

function syncHomeLayout() {
  document.body.classList.toggle('mobile-home', mobileHome.matches);
}

function syncMobileLayout() {
  const mobile = Boolean(finishNarrowExit) || mobileWorkspace.matches;
  const touch = mobile && touchInput.matches;
  document.body.classList.toggle('mobile-workspace', mobile);
  document.body.classList.toggle('touch-workspace', touch);
  sceneCanvas.setAttribute('aria-label', touchInput.matches ? msg.site.touchCanvas : desktopSceneLabel);
  brandLink.inert = mobile && view === 'workspace';
  back.inert = !mobile || view !== 'workspace';
}

function setURL(scene, demo, push = false) {
  const url = new URL(location.href);
  if (scene) url.searchParams.set('scene', scene); else url.searchParams.delete('scene');
  if (demo) url.searchParams.set('demo', '1'); else url.searchParams.delete('demo');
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
  opening ??= import('./main.js').then(({ app }) => {
    app.navigation({ exploreURL: homeURL, update(scene, demo) {
      if (view !== 'workspace') return;
      setURL(scene, demo);
      setMobileWorkspaceScene(scene, demo);
    } });
    document.body.classList.add('workspace-ready');
    workspace = app;
    return app;
  }).catch((error) => { opening = null; throw error; });
  return opening;
}

function switchView(next, animate) {
  const exploring = next === 'explore';
  const body = document.body;
  if (animate && !reduceMotion.matches) body.classList.add('view-transition');
  const previous = view;
  view = next;
  if (previous && previous !== next) body.classList.add('has-view-navigation');
  if (exploring) gallery ??= createExplore(sceneURL);
  if (previous !== next && !reduceMotion.matches) gallery?.prepareReveal();
  body.classList.toggle('is-exploring', exploring);
  sceneView.inert = exploring;
  const controls = document.querySelector('#playground');
  if (controls) controls.inert = exploring;
  enter.inert = !exploring;
  gallery?.setVisible(exploring);
  syncMobileLayout();
}

function showWorkspaceLoading() {
  document.querySelector('#scene-fade').style.opacity = '';
  document.body.classList.add('is-loading', 'workspace-entry');
  showLoadingPhase(loadingScreen, [workspaceStep]);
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
  if (scene) {
    finishNarrowExit?.();
    setMobileWorkspaceScene(scene, demo);
  }
  if (scene && !canOpenOnDevice(scene)) {
    setURL(null, false);
    scene = null;
  }
  const request = ++revision;
  const initial = !view;
  if (!scene) {
    const wasInWorkspace = view === 'workspace';
    const controls = wasInWorkspace && document.querySelector('#playground');
    const animateExit = controls && workspace && document.body.classList.contains('mobile-workspace') && !reduceMotion.matches;
    if (animateExit) {
      workspace.pauseRendering();
      const finish = () => {
        if (finishNarrowExit !== finish) return;
        finishNarrowExit = null;
        leaveWorkspace();
        setMobileWorkspaceScene(null, false);
        syncMobileLayout();
      };
      finishNarrowExit = finish;
    } else if (wasInWorkspace) {
      leaveWorkspace();
    }
    pending.hidden = true;
    switchView('explore', true);
    if (animateExit) {
      const finish = finishNarrowExit;
      const visibility = controls.getAnimations().find((animation) => animation.transitionProperty === 'visibility');
      if (visibility) void visibility.finished.then(finish, finish);
      else finish();
    } else if (!finishNarrowExit) {
      setMobileWorkspaceScene(null, false);
    }
    if (!initial) {
      if (origin === enter) enter.focus({ preventScroll: true });
      else gallery.focus(origin);
    }
    return;
  }
  lastScene = scene;
  enter.href = sceneURL(scene);
  const demoEntry = demo && demoFor(scene);
  const fromExplore = view === 'explore';
  const loadWorkspace = !workspace;
  const immediateLoading = !demoEntry && (loadWorkspace || fromExplore || document.body.classList.contains('workspace-entry'));
  if (fromExplore) {
    const focused = document.activeElement;
    origin = trigger || (focused === enter || gallery.root.contains(focused) ? focused : null);
  }
  if (immediateLoading) {
    if (loadWorkspace) showWorkspaceLoading();
    else document.body.classList.add('is-loading', 'workspace-entry');
  } else if (loadWorkspace) resetWorkspaceLoading();
  switchView('workspace', !initial);
  if (!initial) (mobileWorkspace.matches ? back : brandLink).focus({ preventScroll: true });
  try {
    const app = await workspaceModule();
    const controls = document.querySelector('#playground');
    controls.inert = view === 'explore';
    if (request !== revision) return;
    pending.hidden = true;
    void app.open(scene, demo, { immediateLoading, startup: loadWorkspace ? [{ ...workspaceStep, value: 1 }] : [] });
  } catch (error) {
    if (request !== revision) return;
    console.error(error);
    resetWorkspaceLoading();
    pending.hidden = false;
    pending.textContent = msg.site.loadFailed;
  }
}

function readRoute() {
  renderedURL = location.href;
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo');
  const scene = params.has('scene') ? sceneEntry(params.get('scene'))?.id : demo ? firstScene : null;
  void render(scene, demo);
}

document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const link = event.target.closest('a[data-explore-link], a[data-open-scene], a[data-enter-workspace]');
  if (!link) return;
  event.preventDefault();
  if (link.hasAttribute('data-explore-link')) {
    if (view === 'explore') return;
    setURL(null, false, true);
    void render(null);
  } else {
    const scene = link.dataset.openScene || lastScene;
    if (!canOpenOnDevice(scene)) return;
    setURL(scene, false, true);
    void render(scene, false, link);
  }
});
window.addEventListener('popstate', () => { if (location.href !== renderedURL) readRoute(); });
mobileWorkspace.addEventListener('change', syncMobileLayout);
touchInput.addEventListener('change', syncMobileLayout);
mobileHome.addEventListener('change', syncHomeLayout);
syncHomeLayout();
readRoute();
