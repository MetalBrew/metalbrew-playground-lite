import './style.css';
import './explore.css';
import './mobile-workspace.css';
import Left from '@icon-park/svg/es/icons/Left';
import { createBrand } from './brand.js';
import { createExplore, enterIcon, exploreIcon } from './explore.js';
import { createLoadingScreen, showLoadingPhase, setLoadingScreenVisible, workspaceStep } from './loading-screen.js';
import { sceneEntry, scenarios } from './scenes/index.js';
import { demoFor } from './demos.js';
import { canOpenOnMobile, isTeleopScene, mobileWorkspace } from './mobile-layout.js';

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
back.innerHTML = `${exploreIcon(Left, 19)}<span>例程列表</span>`;
const enter = document.createElement('a');
enter.className = 'explore-enter';
enter.dataset.enterWorkspace = '';
enter.innerHTML = `${enterIcon()}<span>进入 Playground</span>`;
const pending = document.createElement('p');
pending.className = 'workspace-pending';
pending.setAttribute('role', 'status');
pending.hidden = true;
document.body.append(brand, back, enter, pending, loadingScreen);

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let gallery, workspace, opening, view, origin, lastScene = firstScene, revision = 0;
let renderedURL;
enter.href = sceneURL(lastScene);

function syncMobileLayout() {
  const mobile = mobileWorkspace.matches;
  document.body.classList.toggle('mobile-workspace', mobile);
  sceneCanvas.setAttribute('aria-label', mobile ? 'MetalBrew 三维场景，单指旋转，双指平移或捏合缩放' : desktopSceneLabel);
  brandLink.inert = mobile && view === 'workspace';
  back.inert = !mobile || view !== 'workspace';
  gallery?.setMobile(mobile);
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
    app.navigation({ exploreURL: homeURL, update: setURL });
    document.querySelector('#playground').getBoundingClientRect();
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

async function render(scene, demo = false, trigger) {
  if (scene && mobileWorkspace.matches && !canOpenOnMobile(scene)) {
    setURL(null, false);
    scene = null;
  }
  const request = ++revision;
  const initial = !view;
  if (!scene) {
    if (view === 'workspace') {
      workspace?.leave();
      resetWorkspaceLoading();
    }
    pending.hidden = true;
    switchView('explore', true);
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
  const immediateLoading = !demoEntry && (fromExplore || document.body.classList.contains('workspace-entry'));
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
    pending.textContent = 'Playground 暂时无法加载，请刷新页面重试。';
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
    if (mobileWorkspace.matches && !canOpenOnMobile(scene)) return;
    setURL(scene, false, true);
    void render(scene, false, link);
  }
});
window.addEventListener('popstate', () => { if (location.href !== renderedURL) readRoute(); });
mobileWorkspace.addEventListener('change', () => {
  syncMobileLayout();
  const params = new URLSearchParams(location.search);
  if (view === 'workspace' && !params.has('demo') && isTeleopScene(sceneEntry(params.get('scene')))) readRoute();
});
readRoute();
