import { msg } from './language.js';
import { catalog, scenarios, loadScene, sceneEntry, sceneNumber } from './scenes/index.js';
import { demoFor } from './demos.js';
import { scaleText } from './runtime.js';
import { environmentVersions, notebookRuntimeEnvironment } from './notebook/environment.js';
import { anchorSidebarBottom, createSidebarResize } from './sidebar.js';
import { featureTags, featureIcon } from './scene-features.js';
import { createUIOverlays } from './ui-overlays.js';
import { stepIndicator, updateLoadingStep } from './loading-step.js';
import { createLoadingScreen, setLoadingScreenVisible, setLoadingSteps, showLoadingPhase } from './loading-screen.js';
import { loadingProgress, loadingProgressMarkup } from './loading-progress.js';
import Compass from '@icon-park/svg/es/icons/CompassOne';
import { createBrand } from './brand.js';
import { createWristCameraPanels } from './wrist-camera-panels.js';
import { gestureIcon } from './gesture/graphics.js';
import { handSidePicker, updateHandSidePicker, teleopGripControls, updateTeleopGrips, sessionEndButton, key } from './teleop-controls.js';
import { createMobileSheet, isTeleopScene, mobileDevice, mobileWorkspace } from './mobile-layout.js';
import project from '../package.json';
import { motion } from './lite-motion.js';
export { catalog, scenarios };

import { icon, statusDot, manifest, loadingMinimum } from './runtime.js';

const button = (action, text, cls = '', extra = '') => `<button type="button" data-action="${action}" class="${cls}" ${extra}>${text}</button>`;
const scaleSlider = (id, value) => `<label class="teleop-scale" for="${id}"><span>${msg.ui.scale} <output id="${id}-value" for="${id}">${scaleText(value)}</output></span><input id="${id}" class="range-detents" type="range" min="0.5" max="1.5" step="0.01" value="${value}" aria-label="${msg.ui.scale}" aria-valuetext="${scaleText(value)}" title="${msg.ui.scaleHint}"></label>`;
export const resetSceneButton = () => button('reset', msg.ui.reset(icon('refresh', 23)), 'primary reset-scene');
export const sceneIntroduction = (content, id = 'scene-introduction') => `<div class="description"><article id="${id}" class="description-text">${content}</article>${button('expand-intro', msg.ui.expandNamed(icon('down', 14)), 'expand-intro', `hidden aria-expanded="false" aria-controls="${id}"`)}</div>`;
export function updateScrollEdges(list) {
  const { clientHeight, scrollHeight, scrollTop } = list;
  list.classList.toggle('is-clipped-top', scrollTop > 1);
  list.classList.toggle('is-clipped-bottom', scrollHeight - clientHeight - scrollTop > 1);
}
const simulationMetrics = (compact = false) => `<span class="simulation-metrics${compact ? ' is-compact' : ''}"><span class="simulation-elapsed"><span class="metric-caption">${msg.ui.duration}</span><strong data-config-time>—</strong></span><span class="simulation-rate" data-config-rate-box>${featureIcon('caution', 22)}<span class="simulation-rate-value"><span class="metric-caption">${msg.ui.speed}</span><strong data-config-rate>—</strong></span></span></span>`;
function simulationDuration(time) {
  if (!Number.isFinite(time)) return '—';
  if (time < 60) return `${time.toFixed(1)}s`;
  if (time < 3600) return `${Math.floor(time / 60)}m${String(Math.floor(time % 60)).padStart(2, '0')}s`;
  return `${Math.floor(time / 3600)}h${String(Math.floor(time % 3600 / 60)).padStart(2, '0')}m`;
}
const configurationPanel = (kind, title, expanded) => `<section class="environment-panel glass panel${expanded ? '' : ' is-collapsed'}" data-configuration="${kind}" aria-labelledby="${kind}-heading"><h2 id="${kind}-heading"><button type="button" class="configuration-toggle" data-action="toggle-configuration" aria-expanded="${expanded}" aria-controls="${kind}-configuration"><span class="configuration-title">${featureIcon(kind === 'runtime' ? 'position' : kind)}<span>${title}</span></span>${kind === 'runtime' ? '<span class="configuration-summary" hidden></span>' : `<span class="configuration-packages" title="${msg.ui.libraryCount}"><b data-package-count>0</b><span>${msg.ui.packages}</span></span>`}${icon('up', 16)}</button></h2><div class="configuration-body" id="${kind}-configuration"${expanded ? '' : ' inert'}><div class="configuration-items"></div></div></section>`;
function sceneRuntime(entry) {
  if (entry.runtime) return entry.runtime;
  const mode = (entry.notebook || entry.studio)?.mode;
  if (mode === 'python') return null;
  if (entry.videoImitation) return { label: msg.features.playback };
  return { label: mode === 'dynamics' ? msg.engine.torque : msg.features.position, physics: true };
}
const thumbGrid = Array.from({ length: 81 }, (_, index) => {
  const x = index % 9 - 4, y = Math.floor(index / 9) - 4;
  return `<span class="thumb-mark${x === 0 || y === 0 ? ' axis' : ''}${x === 0 && y === 0 ? ' center' : ''}" data-x="${x / 4}" data-y="${y / 4}" style="left:${(x + 4) * 12.5}%;top:${(4 - y) * 12.5}%"></span>`;
}).join('');
const solverDescriptions = { Locus: msg.ui.neural, SuperSonicLite: msg.ui.policy, DAQP: msg.ui.constrained };
const installerUrl = 'https://raw.githubusercontent.com/MetalBrew/metalbrew_os_beta/master/install.sh';
const installation = `installer=$(curl -fsSL ${installerUrl}) && bash -c "$installer" --`;
const agentPrompt = msg.ui.installPrompt(installerUrl);

export async function copyText(value) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
  const input = document.createElement('textarea');
  input.value = value;
  input.readOnly = true;
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.append(input);
  const previous = document.activeElement;
  try {
    input.select();
    if (!document.execCommand('copy')) throw new Error(msg.ui.copyFailed);
  } finally {
    input.remove();
    previous?.focus({ preventScroll: true });
  }
}

export function createUI(actions, { standalone = true } = {}) {
  const root = document.createElement('div');
  root.id = 'playground';
  root.innerHTML = `<aside class="left-panels" aria-label="${msg.ui.environment}"><nav class="catalog glass panel" aria-label="${msg.ui.catalog}"><h2>${msg.ui.examples}</h2><div class="catalog-scroll">${catalog.map((group) => `<details class="catalog-group" open><summary>${group.title}${icon('up', 16)}</summary><div class="catalog-items">${group.items.map((item) => `<button class="catalog-item" data-scene="${item.id}" type="button"><span class="catalog-number">${sceneNumber(item)}</span><span class="catalog-label">${item.title}</span>${featureTags(item, true)}</button>`).join('')}</div></details>`).join('')}</div></nav><div class="environment-configurations">${configurationPanel('runtime', msg.ui.configuration, false)}${configurationPanel('notebook', 'Notebook', false)}</div></aside>
    <aside id="workspace-panels" class="right-panels mobile-sheet-panels" aria-label="${msg.ui.details}"><section id="interaction" class="glass panel"></section><section id="detail" class="glass panel"></section></aside>
    <div id="scene-state" class="scene-state" role="status" aria-live="polite"></div><div id="toast" role="status" aria-live="polite"></div>`;
  const loadingScreen = document.getElementById('loading-screen') || createLoadingScreen();
  root.insertBefore(loadingScreen, root.querySelector('#scene-state'));
  document.body.append(root);
  if (standalone) root.prepend(createBrand());
  createUIOverlays(root);
  let definition, selection = 0;
  const sceneCleanups = [];
  let current = scenarios[0], method = null, grippers = true, ready = false, activeSide = 0;
  let xrSession = {};
  const interaction = root.querySelector('#interaction'), detail = root.querySelector('#detail'), sceneState = root.querySelector('#scene-state');
  const rightPanels = root.querySelector('.right-panels');
  const sheet = standalone ? null : createMobileSheet(root, rightPanels);
  const narrow = () => !standalone && mobileWorkspace.matches;
  const readOnly = !standalone && mobileDevice;
  const releaseSidebarBottom = anchorSidebarBottom(rightPanels);
  const environmentPanels = root.querySelector('.environment-configurations');
  const leftPanels = root.querySelector('.left-panels');
  const wristCameras = createWristCameraPanels(root, interaction, leftPanels, rightPanels, actions.redrawWristCameras);
  const catalogueList = leftPanels.querySelector('.catalog-scroll');
  const configurationLists = [...environmentPanels.querySelectorAll('.configuration-items')];
  const scrollObserver = new ResizeObserver(() => [catalogueList, ...configurationLists].forEach(updateScrollEdges));
  for (const list of [catalogueList, ...configurationLists]) {
    list.addEventListener('scroll', () => updateScrollEdges(list), { passive: true });
    scrollObserver.observe(list);
  }
  for (const group of catalogueList.children) scrollObserver.observe(group);
  const runtimePanel = environmentPanels.querySelector('[data-configuration="runtime"]');
  const notebookPanel = environmentPanels.querySelector('[data-configuration="notebook"]');
  const configurationRows = new Map();
  let configurationManual = false, configurationCount, configurationFrame, configurationInitialized = false;
  const configurationObserver = new ResizeObserver(scheduleConfigurationLayout);
  configurationObserver.observe(leftPanels);
  let environmentEntry, runtimeEnvironment, simulationSample, simulationRate;
  let simulationWarningTarget = false, simulationWarningTimer;
  const sidebar = createSidebarResize(root, rightPanels, sheet?.track);
  let sidebarLayout = 'default';
  const introductionObserver = new ResizeObserver((entries) => {
    for (const description of new Set(entries.map(({ target }) => target.closest('.description')))) {
      if (description?.isConnected) measureIntroduction(description);
    }
  });
  function measureIntroduction(description) {
    const article = description.querySelector('.description-text');
    const toggle = description.querySelector('.expand-intro');
    const limit = parseFloat(getComputedStyle(description).getPropertyValue('--intro-collapsed-height'));
    const contents = document.createRange();
    contents.selectNodeContents(article);
    const collapsible = contents.getBoundingClientRect().bottom - article.getBoundingClientRect().top > limit + 1;
    description.classList.toggle('is-collapsible', collapsible);
    toggle.hidden = !collapsible;
    if (!collapsible && description.classList.contains('expanded')) {
      description.classList.remove('expanded');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.innerHTML = msg.ui.expandNamed(icon('down', 14));
    }
  }
  function observeIntroductions() {
    introductionObserver.disconnect();
    rightPanels.querySelectorAll('.description').forEach((description) => {
      measureIntroduction(description);
      const article = description.querySelector('.description-text');
      introductionObserver.observe(article);
      for (const child of article.children) introductionObserver.observe(child);
    });
  }
  new MutationObserver((records) => {
    if (records.some(({ target, addedNodes, removedNodes }) => target.closest('.description') || [...addedNodes, ...removedNodes].some((node) => node.nodeType === 1 && (node.matches('.description') || node.querySelector('.description'))))) observeIntroductions();
  }).observe(rightPanels, { childList: true, subtree: true });
  const progressBar = loadingScreen.querySelector('.loading-progress');
  const progressRoll = loadingProgress(progressBar);
  let loadingSteps = [], loadingShown = 0, scenePrepared = false;
  let loadingResources = new Map(), progressFrame = 0;
  let displayedStep = 0, stepShown = null;
  const loadingStepMinimum = 160;
  function orderLoadingSteps(compare) {
    loadingSteps.sort(compare);
    const numpy = loadingSteps.findIndex((step) => step.id === 'numpy');
    if (numpy >= 0) {
      const [step] = loadingSteps.splice(numpy, 1);
      loadingSteps.splice(loadingSteps.findIndex((step) => step.id === 'python') + 1, 0, step);
    }
  }
  root.querySelectorAll('.catalog-group summary').forEach((summary) => summary.setAttribute('aria-expanded', String(summary.parentElement.open)));
  const state = { grips: [false, false], pinch: [false, false], wrap: [false, false], thumbs: [[0, 0], [0, 0]], belt: true, beltSpeed: 0.06, backend: 'Locus', handle: 'mixed' };
  const pressed = new Set();
  const directions = { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0] };
  let thumbFrame = 0, thumbTime = 0;
  let toastTimer;
  let demoScroll = 0, demoSource, demoAnimation;
  const layoutAnimations = new WeakMap();
  const measuringLayout = new Set();
  function loadingPhase(steps) {
    loadingShown = 0;
    cancelAnimationFrame(progressFrame);
    progressFrame = 0;
    document.body.classList.add('is-loading');
    showLoadingPhase(loadingScreen, steps);
  }
  function loading(steps, immediate = false) {
    setReady(false);
    loadingSteps = steps.map((step) => ({ value: 0, ...step }));
    const size = (step) => step.resources.reduce((sum, key) => sum + manifest[key].size, 0);
    orderLoadingSteps((a, b) => {
      if (a.id === 'ready' || b.id === 'ready') return Number(a.id === 'ready') - Number(b.id === 'ready');
      return size(a) - size(b);
    });
    loadingResources = new Map(steps.flatMap((step) => step.resources).map((key) => [key, { size: manifest[key].size, loaded: 0, cached: null }]));
    displayedStep = 0;
    stepShown = null;
    sceneState.innerHTML = '';
    setLoadingSteps(loadingScreen, loadingSteps);
    if (!immediate) {
      document.body.classList.remove('is-loading');
      setLoadingScreenVisible(loadingScreen, false);
    }
    rightPanels.inert = true;
    loadingShown = 0;
    progressRoll.reset();
    scenePrepared = false;
    actions.loading(true);
    cancelAnimationFrame(progressFrame);
    if (immediate) showLoading(); else renderProgress();
  }
  function showLoading() {
    cancelAnimationFrame(progressFrame);
    const cached = (step) => step.resources.length > 0 && step.resources.every((key) => loadingResources.get(key).cached === true);
    const rows = new Map([...loadingScreen.querySelector('ol').children].map((row) => [row.dataset.step, row]));
    orderLoadingSteps((a, b) => Number(cached(b)) - Number(cached(a)));
    loadingScreen.querySelector('ol').append(...loadingSteps.map(({ id }) => rows.get(id)));
    loadingShown = performance.now();
    document.body.classList.add('is-loading');
    setLoadingScreenVisible(loadingScreen, true);
    renderProgress();
  }
  async function finishLoading() {
    if (!loadingShown) return;
    const generation = selection;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, loadingMinimum - (performance.now() - loadingShown))));
    if (generation !== selection || !loadingShown) return;
    scenePrepared = true;
    progress('ready', 'done');
    cancelAnimationFrame(progressFrame);
    renderProgress();
  }
  function progress(id, status) {
    const step = loadingSteps.find((entry) => entry.id === id);
    if (!step) return;
    if (id === 'ready' && !scenePrepared && status === 'done') return;
    step.value = typeof status === 'number' ? Math.min(1, Math.max(0, status)) : status === 'done' && (id !== 'ready' || scenePrepared) ? 1 : step.value;
    scheduleProgress();
  }
  function resource(file) {
    if (!loadingResources.has(file.key)) return;
    const previous = loadingResources.get(file.key);
    loadingResources.set(file.key, { ...file, cached: previous.cached === true || file.cached });
    scheduleProgress();
  }
  function scheduleProgress() {
    if (loadingShown && !progressFrame) progressFrame = requestAnimationFrame(renderProgress);
  }
  function renderProgress() {
    progressFrame = 0;
    if (!loadingSteps.length) return;
    const files = [...loadingResources.values()].filter((file) => file.cached !== true);
    const total = files.reduce((sum, file) => sum + file.size, 0);
    const received = files.reduce((sum, file) => sum + file.loaded, 0);
    const initialized = loadingSteps.reduce((sum, step) => sum + step.value, 0) / loadingSteps.length;
    const downloadBudget = total ? 0.7 : 0;
    const prepared = scenePrepared && initialized === 1;
    const actual = prepared ? 100 : Math.min(99, (downloadBudget * (total ? received / total : 0) + (1 - downloadBudget) * initialized) * 100);
    const now = performance.now();
    if (loadingShown) progressRoll.set(actual);
    progressBar.setAttribute('aria-valuetext', msg.ui.progress(received, total, loadingSteps.filter((step) => step.value === 1).length, loadingSteps.length));
    progressBar.dataset.loaded = received;
    progressBar.dataset.total = total;
    const list = loadingScreen.querySelector('ol');
    const rows = new Map([...list.children].map((row) => [row.dataset.step, row]));
    if (prepared) displayedStep = loadingSteps.length;
    else if (loadingShown && displayedStep < loadingSteps.length) {
      stepShown ??= now;
      if (loadingSteps[displayedStep].value === 1 && now - stepShown >= loadingStepMinimum) {
        displayedStep++;
        stepShown = now;
      }
      if (displayedStep < loadingSteps.length) scheduleProgress();
    }
    const current = displayedStep < loadingSteps.length ? displayedStep : -1;
    loadingSteps.forEach((step, i) => {
      const row = rows.get(step.id), complete = step.value === 1;
      if (!row) return;
      updateLoadingStep(row, { done: complete, current: i === current, active: !complete });
    });
    list.style.transform = `translateY(-${Math.max(0, (current < 0 ? loadingSteps.length - 1 : current) - 2) * 28}px)`;
    const status = loadingScreen.querySelector('.loading-status');
    const pending = loadingSteps.filter((step) => step.value < 1);
    const message = pending.length ? msg.ui.preparing(pending.map((step) => step.label).join(msg.common.separator)) : msg.ui.ready;
    if (status.textContent !== message) status.textContent = message;
  }
  function loaded(interactive = true) {
    loadingShown = 0;
    cancelAnimationFrame(progressFrame);
    renderProgress();
    document.body.classList.remove('is-loading', 'workspace-entry');
    rightPanels.inert = false;
    setLoadingScreenVisible(loadingScreen, false);
    sceneState.innerHTML = '';
    actions.loading(false);
    if (interactive) setReady(true);
  }
  function leave() {
    selection++;
    sceneCleanups.splice(0).forEach((release) => release());
    setReady(false);
    loaded(false);
    document.body.classList.remove('is-switching');
    void endDemo();
    demoPending(false);
    if (method === 'vr') method = 'vr-setup';
    if (method === 'phone' || method === 'gesture') method = null;
    root.querySelectorAll('[aria-current="true"][data-scene]').forEach((item) => { item.classList.remove('active'); item.removeAttribute('aria-current'); });
  }
  function setExploreURL(url) {
    const link = document.createElement('a');
    link.className = 'catalog-item catalog-explore';
    link.href = url;
    link.dataset.exploreLink = '';
    link.innerHTML = `<span class="icon" aria-hidden="true">${Compass({ size: 20, theme: 'outline', strokeWidth: 3, fill: 'currentColor' })}</span>${msg.ui.explore}`;
    catalogueList.prepend(link);
    scrollObserver.observe(link);
  }
  function error(text) {
    rightPanels.inert = false;
    loadingShown = 0;
    cancelAnimationFrame(progressFrame);
    document.body.classList.remove('is-loading', 'is-switching', 'workspace-entry');
    actions.loading(false);
    setReady(false);
    setLoadingScreenVisible(loadingScreen, false);
    sceneState.innerHTML = `<div class="loading-card glass error-card">${icon('caution', 30)}<strong>${msg.ui.error}</strong><span></span>${button('retry', msg.ui.retry, 'primary')}</div>`;
    sceneState.querySelector('span:not(.icon)')?.append(document.createTextNode(text));
  }
  function toast(message) {
    root.querySelector('#toast').textContent = message;
    root.querySelector('#toast').classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => root.querySelector('#toast').classList.remove('visible'), 4000);
  }
  function animateHeight(element, before, after) {
    if (!before || Math.abs(before - after) < 0.5 || motion.reduced()) return;
    const animation = element.animate([{ height: `${before}px` }, { height: `${after}px` }], motion.resize);
    layoutAnimations.set(element, animation);
    animation.onfinish = () => {
      if (layoutAnimations.get(element) === animation) layoutAnimations.delete(element);
    };
  }
  function animateLayout(elements, update) {
    const changing = elements.filter((element) => !measuringLayout.has(element));
    if (!changing.length) { update(); return; }
    const scroll = changing.some((element) => rightPanels.contains(element)) ? rightPanels.scrollTop : undefined;
    const before = changing.map((element) => element.getBoundingClientRect().height);
    changing.forEach((element) => {
      measuringLayout.add(element);
      layoutAnimations.get(element)?.cancel();
      layoutAnimations.delete(element);
    });
    try {
      update();
      observeIntroductions();
      const after = changing.map((element) => element.getBoundingClientRect().height);
      changing.forEach((element, i) => animateHeight(element, before[i], after[i]));
      if (scroll !== undefined && scroll !== rightPanels.scrollTop) rightPanels.scrollTop = scroll;
    } finally {
      changing.forEach((element) => measuringLayout.delete(element));
    }
  }
  function changeScenePanel(update, mount) {
    const panels = [...rightPanels.children];
    const before = panels.map((panel) => panel.getBoundingClientRect());
    panels.forEach((panel) => panel.getAnimations().filter((animation) => animation.effect.getKeyframes().some((frame) => frame.translate)).forEach((animation) => animation.cancel()));
    update();
    mount?.();
    observeIntroductions();
    sheet?.measure();
    if (narrow() || motion.reduced()) return;
    panels.forEach((panel, i) => {
      const after = panel.getBoundingClientRect();
      if (!after.height) return;
      if (!layoutAnimations.has(panel)) animateHeight(panel, before[i].height, after.height);
      const options = motion.panel;
      if (!before[i].height) panel.animate([{ opacity: 0 }, { opacity: 1 }], options);
      else if (Math.abs(before[i].top - after.top) > 0.5) panel.animate([{ translate: `0 ${before[i].top - after.top}px` }, { translate: '0 0' }], options);
    });
  }
  function animatePanel(element, content, update = () => {}) {
    animateLayout([element], () => { element.innerHTML = content; update(); });
  }
  function configurationItems(panel, items) {
    const list = panel.querySelector('.configuration-items');
    const previous = configurationRows.get(panel) || new Map();
    const offsets = new Map([...previous.values()].map((row) => [row, row.offsetTop]));
    const next = new Map(items.map(([name, value, url]) => {
      const row = previous.get(name) || document.createElement(url ? 'a' : 'div');
      if (url) { row.href = url; row.target = '_blank'; row.rel = 'noreferrer'; }
      if (!row.children.length) row.innerHTML = '<span></span><strong></strong>';
      row.firstElementChild.textContent = name; row.lastElementChild.textContent = value;
      return [name, row];
    }));
    list.replaceChildren(...next.values());
    updateScrollEdges(list);
    configurationRows.set(panel, next);
    if (motion.reduced()) return;
    for (const row of next.values()) {
      row.getAnimations().forEach((animation) => animation.cancel());
      const top = offsets.get(row);
      row.animate([{ opacity: top === undefined ? 0 : 1, translate: `0 ${top === undefined ? 6 : top - row.offsetTop}px` }, { opacity: 1, translate: '0 0' }], motion.panel);
    }
  }
  function setConfigurationExpanded(panel, expanded) {
    panel.classList.toggle('is-collapsed', !expanded);
    panel.querySelector('.configuration-toggle').setAttribute('aria-expanded', String(expanded));
    panel.querySelector('.configuration-body').inert = !expanded;
  }
  function scheduleConfigurationLayout() {
    const panels = [runtimePanel, notebookPanel].filter((panel) => !panel.hidden);
    if (configurationCount !== panels.length) {
      configurationCount = panels.length;
      configurationManual = false;
    }
    if (configurationManual || configurationFrame) return;
    configurationFrame = requestAnimationFrame(() => {
      configurationFrame = 0;
      if (configurationManual || !environmentEntry) return;
      const panels = [runtimePanel, notebookPanel].filter((panel) => !panel.hidden);
      const gap = parseFloat(getComputedStyle(environmentPanels).rowGap) || 0;
      const catalogGap = parseFloat(getComputedStyle(leftPanels).rowGap) || 0;
      const expandedHeight = panels.reduce((height, panel) => {
        const style = getComputedStyle(panel);
        const body = panel.querySelector('.configuration-body');
        const contents = [...body.children].reduce((sum, child) => {
          const childStyle = getComputedStyle(child);
          return sum + Math.min(child.scrollHeight, parseFloat(childStyle.maxHeight) || Infinity) + (parseFloat(childStyle.marginTop) || 0) + (parseFloat(childStyle.marginBottom) || 0);
        }, 0);
        return height + panel.querySelector('h2').getBoundingClientRect().height + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(getComputedStyle(body).getPropertyValue('--configuration-body-padding')) + contents;
      }, Math.max(0, panels.length - 1) * gap + catalogGap);
      const expanded = expandedHeight <= leftPanels.clientHeight / 3;
      const changed = panels.filter((panel) => panel.classList.contains('is-collapsed') === expanded);
      if (changed.length) {
        const update = () => changed.forEach((panel) => setConfigurationExpanded(panel, expanded));
        if (configurationInitialized) animateLayout([environmentPanels, ...changed.flatMap((panel) => [panel, panel.querySelector('.configuration-body')])], update);
        else update();
      }
      configurationInitialized = true;
    });
  }
  function renderRuntimeConfiguration(configuration) {
    configurationItems(runtimePanel, [
      [msg.ui.runMode, runtimeEnvironment.label],
      ['MuJoCo', project.dependencies['@mujoco/mujoco'], 'https://mujoco.org/'],
      ...(environmentEntry.engines?.includes('Jolt') ? [['Jolt', project.dependencies['jolt-physics'], 'https://jrouwe.github.io/JoltPhysics/']] : []),
      ...(configuration ? [
        [msg.ui.timestep, `${Number((configuration.timestep * 1000).toFixed(3))} ms`],
        [msg.ui.solver, configuration.solver],
        [msg.ui.integrator, configuration.integrator],
        [msg.ui.drive, configuration.drive],
      ] : []),
    ]);
  }
  function renderEnvironment(entry) {
    if (entry === environmentEntry) return;
    environmentEntry = entry;
    runtimeEnvironment = sceneRuntime(entry);
    const physics = runtimeEnvironment?.physics;
    const versions = entry.poseModels || environmentVersions(entry.notebook ? notebookRuntimeEnvironment(entry.notebook) : entry.studio);
    simulationSample = null; simulationRate = null;
    animateLayout([environmentPanels], () => {
      runtimePanel.hidden = !runtimeEnvironment;
      runtimePanel.querySelector('.configuration-title').innerHTML = physics ? `${featureIcon('simulation')}<span>${msg.ui.simulation}</span>` : `${featureIcon('position')}<span>${msg.ui.configuration}</span>`;
      const summary = runtimePanel.querySelector('.configuration-summary');
      summary.hidden = !physics;
      summary.innerHTML = physics ? simulationMetrics(true) : '';
      runtimePanel.querySelector('.configuration-body > .simulation-metrics')?.remove();
      if (physics) runtimePanel.querySelector('.configuration-body').insertAdjacentHTML('afterbegin', simulationMetrics());
      if (runtimeEnvironment) renderRuntimeConfiguration();
      notebookPanel.hidden = !(entry.notebook || entry.studio || entry.poseModels);
      notebookPanel.querySelector('.configuration-title>span:last-child').textContent = entry.studio || entry.poseModels ? 'Studio' : 'Notebook';
      const count = notebookPanel.querySelector('.configuration-packages');
      count.title = entry.poseModels ? msg.ui.models : msg.ui.libraryCount;
      count.querySelector('span').textContent = entry.poseModels ? msg.common.model : msg.ui.packages;
      count.querySelector('[data-package-count]').textContent = entry.poseModels ? versions.length : Math.max(0, versions.length - 2);
      configurationItems(notebookPanel, versions);
    });
    scheduleConfigurationLayout();
    observeSimulation({});
  }
  function configureSimulation(configuration) {
    if (!configuration || !runtimeEnvironment?.physics) return;
    simulationSample = null; simulationRate = null;
    animateLayout([environmentPanels, runtimePanel], () => renderRuntimeConfiguration(configuration));
    scheduleConfigurationLayout();
  }
  function observeSimulation(status) {
    if (!runtimeEnvironment?.physics) return;
    const now = performance.now(), time = status.time;
    if (Number.isFinite(time)) {
      if (!simulationSample || time < simulationSample.time || status.paused) simulationSample = { time, now };
      else if (now - simulationSample.now >= 400) {
        simulationRate = (time - simulationSample.time) * 1000 / (now - simulationSample.now);
        simulationSample = { time, now };
      }
    }
    const rate = status.paused ? null : Number.isFinite(status.rate) ? status.rate : simulationRate;
    const duration = simulationDuration(time), speed = Number.isFinite(rate) ? `${rate.toFixed(1)}x` : '—';
    runtimePanel.querySelectorAll('[data-config-time]').forEach((element) => { if (element.textContent !== duration) element.textContent = duration; });
    runtimePanel.querySelectorAll('[data-config-rate]').forEach((element) => { if (element.textContent !== speed) element.textContent = speed; });
    const warning = Number.isFinite(rate) && Number(rate.toFixed(1)) < 1;
    if (warning !== simulationWarningTarget) {
      simulationWarningTarget = warning;
      clearTimeout(simulationWarningTimer);
      simulationWarningTimer = setTimeout(() => {
        runtimePanel.querySelectorAll('[data-config-rate-box]').forEach((element) => element.classList.toggle('is-slow', warning));
      }, 500);
    }
  }
  function animateInteraction(element, content, update = () => {}) {
    const focused = element.contains(document.activeElement);
    animatePanel(element, content, () => {
      element.classList.toggle('xr-session', method === 'vr');
      if (method !== 'phone') element.classList.remove('phone-session', 'phone-pairing');
      update();
      wristCameras.sync();
    });
    if (focused && !measuringLayout.has(element) && !element.contains(document.activeElement)) focusMethod();
  }
  function focusMethod(previous) {
    const target = (previous && !method && interaction.querySelector(`.method-card[data-action="${previous}"]`))
      || interaction.querySelector('h1, h2') || interaction.querySelector('button');
    if (!target) return;
    if (target.matches('h1, h2')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    const reveal = () => {
      if (document.activeElement === target) target.scrollIntoView({ block: 'nearest', behavior: motion.reduced() ? 'instant' : 'smooth' });
    };
    const animation = layoutAnimations.get(interaction);
    if (animation) void animation.finished.then(reveal, () => {});
    else reveal();
  }
  function chooseMethod(value) {
    const previous = method;
    animateLayout([interaction], () => {
      if (!value || value === 'phone' || value === 'gesture') {
        clearPressed();
        actions.stopXR();
      }
      if (!value) {
        actions.stopPhone();
        actions.stopGesture();
      }
      method = value;
      actions.method(value);
      renderInteraction();
    });
    focusMethod(previous);
  }
  const back = () => button('choose', msg.ui.otherControls(icon('back', 22)), 'back-button');
  function renderXRStatus() {
    const status = root.querySelector('#xr-status');
    if (!status) return;
    const trackingStates = {
      enabled: [msg.ui.enabled, 'green'], disabled: [msg.ui.disabled, 'blue'],
      waiting: [msg.ui.waiting, 'blue'], paused: [msg.ui.paused, 'yellow'],
      stale: [msg.ui.noData, 'yellow'], disconnected: [msg.ui.disabled, 'red'],
    };
    const [tracking, color] = trackingStates[xrSession.tracking] || trackingStates.waiting;
    root.querySelector('#xr-session-name').textContent = xrSession.name || msg.ui.headset;
    root.querySelector('#xr-session-serial').textContent = xrSession.serial || '';
    status.innerHTML = `<span>${xrSession.connected ? msg.ui.usbConnected : msg.ui.usbDisconnected}${statusDot(xrSession.connected ? 'green' : 'red')}</span><span>${tracking}${statusDot(color)}</span>`;
    const reference = interaction.querySelector('[data-action=xr-reference]');
    if (reference) reference.disabled = !xrSession.connected;
    interaction.querySelectorAll('#xr-scale,[data-action^="xr-mapping-"],.eef-switch button').forEach((element) => { element.disabled = !xrSession.connected; });
    status.title = xrSession.detail || '';
    status.setAttribute('aria-label', `${xrSession.connected ? msg.ui.usbConnected : msg.ui.usbDisconnected} · ${tracking} · ${xrSession.detail || ''}`);
  }
  function demoEntry() {
    return demoFor(current.id) ? `<div class="demo-entry">${icon('ppt', 36)}<strong>${msg.ui.noHeadset}</strong><span>${msg.ui.demoHint}</span>${button('demo', msg.ui.watchDemo(icon('play', 20)))}</div>` : '';
  }
  function demoRect() {
    const bounds = interaction.getBoundingClientRect(), panel = rightPanels.getBoundingClientRect();
    return { left: bounds.left, top: Math.max(bounds.top, panel.top), width: bounds.width, height: Math.min(bounds.height, panel.height) };
  }
  function morphDemo(panel, before) {
    demoAnimation?.cancel();
    const after = panel.getBoundingClientRect();
    if (!before || narrow() || motion.reduced()) return Promise.resolve();
    const shape = (rect) => ({ left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    const animation = panel.animate([shape(before), shape(after)], motion.layout);
    demoAnimation = animation;
    return animation.finished.catch(() => {});
  }
  function demoPanel(loading = false) {
    let panel = root.querySelector('#demo-panel');
    if (panel) return panel;
    clearPressed(); demoScroll = rightPanels.scrollTop; demoSource = demoRect();
    panel = document.createElement('aside');
    panel.id = 'demo-panel'; panel.className = `glass panel demo-panel${loading ? ' demo-loading' : ''}`; panel.setAttribute('aria-label', loading ? msg.ui.prepareDemo : msg.demo.xrTitle);
    panel.style.setProperty('--demo-compact-width', `${rightPanels.clientWidth}px`);
    const demoPanels = document.createElement('div');
    demoPanels.id = 'demo-panels';
    demoPanels.className = 'demo-panels mobile-sheet-panels';
    demoPanels.append(panel);
    document.body.classList.add('is-demo'); rightPanels.inert = true;
    root.append(demoPanels);
    sheet?.setPanel(demoPanels);
    sidebar.setPanel(panel);
    return panel;
  }
  function prepareDemo() {
    const panel = demoPanel(true);
    panel.innerHTML = `${loadingProgressMarkup(msg.ui.progressDemo)}<h1>${msg.ui.preparingDemo}</h1><ol>${[msg.ui.recording, msg.ui.model, msg.loading.ready].map((label, i) => `<li data-demo-step="${i}">${stepIndicator()}${label}</li>`).join('')}</ol>`;
    void morphDemo(panel, demoSource);
  }
  function demoProgress(percent, steps) {
    const panel = root.querySelector('.demo-loading');
    if (!panel) return;
    loadingProgress(panel.querySelector('.loading-progress')).set(percent);
    const current = steps.findIndex((done) => !done);
    panel.querySelectorAll('li').forEach((row, i) => updateLoadingStep(row, { done: !!steps[i], current: i === current }));
  }
  function beginDemo() {
    const panel = demoPanel();
    demoSource = panel.classList.contains('demo-loading') ? panel.getBoundingClientRect() : demoSource;
    panel.classList.remove('demo-loading'); panel.setAttribute('aria-label', msg.demo.xrTitle);
    sidebar.refresh();
    return panel;
  }
  async function expandDemo() {
    const panel = root.querySelector('#demo-panel');
    if (!panel) return;
    if (!motion.reduced()) [...panel.children].forEach((child) => child.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, delay: 90, fill: 'backwards' }));
    await morphDemo(panel, demoSource);
  }
  async function endDemo(smooth = false) {
    const panel = root.querySelector('#demo-panel');
    if (!panel && !document.body.classList.contains('is-demo')) return;
    wristCameras.setDemoPanel(null);
    if (smooth && panel && !narrow() && !motion.reduced()) {
      demoAnimation?.cancel();
      const before = panel.getBoundingClientRect(), after = demoRect();
      panel.style.cssText = `left:${after.left}px;top:${after.top}px;right:auto;bottom:auto;width:${after.width}px;height:${after.height}px`;
      [...panel.children].forEach((child) => child.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' }));
      await morphDemo(panel, before);
    } else demoAnimation?.cancel();
    if (panel !== root.querySelector('#demo-panel')) return;
    document.body.classList.remove('is-demo');
    sheet?.setPanel(rightPanels);
    root.querySelector('#demo-panels')?.remove();
    sidebar.setPanel(rightPanels);
    rightPanels.inert = document.body.matches('.is-loading, .is-switching'); rightPanels.scrollTop = demoScroll;
    wristCameras.sync();
  }
  function demoPending(value) {
    rightPanels.inert = value || document.body.matches('.is-demo, .is-loading, .is-switching');
    root.querySelectorAll('[data-action="demo"]').forEach((button) => { button.disabled = value; button.setAttribute('aria-busy', String(value)); });
  }
  function endEffectorSwitch() {
    return current.endEffectors ? `<div class="segmented choice-group eef-switch" role="group" aria-label="${msg.ui.endEffector}">${button('hand-variant', `${icon('palm', 28)}<span>${msg.ui.hand}</span>`, !grippers ? 'selected' : '', `aria-pressed="${!grippers}"`)}${button('gripper-variant', `${icon('robot', 28)}<span>${msg.ui.gripper}</span>`, grippers ? 'selected' : '', `aria-pressed="${grippers}"`)}</div>` : '';
  }
  function renderInteraction() {
    interaction.hidden = current.teleop === false || readOnly;
    if (interaction.hidden) { interaction.replaceChildren(); wristCameras.sync(); return; }
    if (method === 'gesture') {
      actions.renderGesture(interaction, { back, animatePanel: animateInteraction, keys: gestureKeys, scaleSlider: () => scaleSlider('gesture-scale', actions.gestureScale()), updateKeys: updateGestureKeys, wristCameras: wristCameras.controls });
      wristCameras.sync();
      return;
    }
    if (method === 'phone') { actions.renderPhone(interaction, { back, animatePanel: animateInteraction, toast, wristCameras: wristCameras.controls }); wristCameras.sync(); return; }
    if (method === 'vr-setup') { actions.renderXR(interaction, { back, animatePanel: animateInteraction, toast, demoEntry }); return; }
    if (method === 'vr') {
      const mapping = actions.xrMapping(), relative = mapping === 'relative';
      const modes = `<h3 class="xr-mapping-title">${msg.ui.mapping}</h3><div class="segmented xr-mapping" role="group" aria-label="${msg.ui.mappingMode}">${[['relative', 'cones', msg.ui.relative], ['absolute', 'coordinate-system', msg.ui.absolute]].map(([value, symbol, label]) => button(`xr-mapping-${value}`, `${icon(symbol, 30)}<span>${label}</span>`, mapping === value ? 'selected' : '', `aria-pressed="${mapping === value}"`)).join('')}</div>`;
      const previews = grippers ? `<div class="xr-pose-previews" id="xr-pose-previews">${['L', 'R'].map((label, side) => `<div class="xr-pose-preview" data-xr-side="${side}" data-tracked="false" data-enabled="false"><strong>${label}</strong><span class="xr-pose-state" data-waiting="${msg.xr.awaitController}" data-holding="${msg.xr.holding}" data-active="${msg.xr.controlling}"><span class="xr-pose-position" title="${msg.ui.coordinates}"></span></span></div>`).join('')}</div>` : '';
      const controls = relative ? `${previews}<div class="hint xr-relative-hint">${icon('command', 25)}<span>${grippers ? `${msg.ui.gripHint}<br>${msg.ui.disableHint}` : `${msg.ui.controllerHint}<br>${msg.ui.gestureHint}`}</span></div>` : scaleSlider('xr-scale', actions.xrScale());
      animateInteraction(interaction, `<div class="xr-session-icon">${icon('headset', 64)}</div><h1>${msg.ui.headsetTitle}</h1><p>${msg.ui.headsetHint}</p>${endEffectorSwitch()}<div class="xr-session-device"><div class="xr-session-name"><strong id="xr-session-name"></strong><small id="xr-session-serial"></small></div><div id="xr-status" role="status" aria-live="polite"></div></div>${wristCameras.controls}${modes}${controls}<div class="xr-session-actions">${relative ? '' : button('xr-reference', msg.ui.recenter(icon('refresh', 19)), 'xr-reference', `title="${msg.ui.realign}"`)}${sessionEndButton(msg.phone.end, 'data-action="xr-stop"')}</div>`, () => {
        renderXRStatus();
        actions.renderXRPreview(interaction.querySelector('#xr-pose-previews'));
      });
      return;
    }
    if (method !== 'mouse') {
      animateInteraction(interaction, `<div class="greeting" role="img" aria-label="${msg.ui.wave}">👋</div><h1 class="choose-heading">${msg.ui.choose}<br>${msg.ui.invite}</h1><div class="input-methods">${[['mouse', 'mouse', msg.ui.mouse, msg.ui.mouseHint], ['vr-setup', 'vr', msg.ui.useHeadset, msg.ui.setupHint], ['phone', 'phone', msg.ui.phone, msg.ui.phoneHint], ['gesture', 'gesture', msg.camera.gestures, msg.ui.camera]].map(([action, symbol, title, subtitle]) => {
        const card = button(action, `${symbol === 'gesture' ? gestureIcon(Math.round(38 * .9), 2.5) : icon(symbol, 38)}<span><strong>${title}</strong><small>${subtitle}</small></span>${icon('arrow', 24)}`, 'method-card');
        return action === 'vr-setup' && demoFor(current.id) ? `<div class="xr-method-demo">${card}${button('demo', `<span class="demo-emoji" aria-hidden="true">📢</span><span>${msg.ui.watchHint}</span>${icon('arrow', 18)}`, 'demo-shortcut')}</div>` : card;
      }).join('')}</div>`);
      return;
    }
    const variant = endEffectorSwitch();
    const handles = `<div class="hint">${icon('mouse', 25)}<span id="handle-hint"></span></div><div class="segmented choice-group handle-mode" aria-label="${msg.ui.gizmo}">${[['mixed', msg.ui.mixed, 'R + T'], ['translate', msg.ui.move, 'T'], ['rotate', msg.ui.rotate, 'R']].map(([mode, label, shortcut]) => button(mode, `<strong>${label}</strong><small>${shortcut}</small>`, state.handle === mode ? 'selected' : '', `aria-pressed="${state.handle === mode}"`)).join('')}</div><div class="hint">${icon('command', 25)}<span>${msg.ui.shortcutsPrefix}<br>${msg.ui.shortcutsSuffix}</span></div>`;
    const grips = teleopGripControls('grip');
    const fingers = `<div class="segmented choice-group side-switch">${[0, 1].map((side) => button(`side-${side}`, `${key(side ? 'E' : 'Q')}<span class="side-label">${icon('palm', 24)}<strong>${side ? msg.common.rightHand : msg.common.leftHand}</strong></span>`, activeSide === side ? 'selected' : '')).join('')}</div><div class="grip-controls finger-controls">${button('pinch', `${key('␣')}<strong>${msg.ui.pinch}</strong>`, state.pinch[activeSide] ? 'selected' : '')}${button('wrap', `${key('F')}<strong>${msg.ui.grip}</strong>`, state.wrap[activeSide] ? 'selected' : '')}</div><div class="thumb-control"><div><div class="wasd">${key('W')}<div>${key('A')}${key('S')}${key('D')}</div></div><strong>${msg.ui.thumb}</strong></div><div class="joystick" role="slider" tabindex="0" aria-label="${msg.ui.thumbHint}" aria-valuemin="-1" aria-valuemax="1" aria-valuenow="0"><div class="thumb-field" aria-hidden="true">${thumbGrid}</div><span class="thumb-dot" aria-hidden="true"></span></div></div>`;
    animateInteraction(interaction, `${back()}<h1>${msg.ui.keyboard}</h1>${variant}${handles}${grippers ? grips : fingers}${wristCameras.controls}`, updateMouse);
    const joystick = interaction.querySelector('.joystick');
    if (joystick) {
      const move = (event) => { const box = joystick.getBoundingClientRect(); const xy = [Math.max(-1, Math.min(1, ((event.clientX - box.x) / box.width - 0.5) / 0.38)), Math.max(-1, Math.min(1, (0.5 - (event.clientY - box.y) / box.height) / 0.38))]; state.thumbs[activeSide] = xy; updateThumb(); actions.hand(activeSide, state); };
      joystick.onpointerdown = (event) => { if (event.button !== 0) return; clearPressed(); joystick.focus({ preventScroll: true }); joystick.setPointerCapture(event.pointerId); move(event); };
      joystick.onpointermove = (event) => { if (joystick.hasPointerCapture(event.pointerId)) move(event); };
      joystick.onpointerup = (event) => { if (joystick.hasPointerCapture(event.pointerId)) joystick.releasePointerCapture(event.pointerId); };
      updateThumb();
    }
    updatePressed();
  }
  function gestureKeys() {
    return `${teleopGripControls('gesture-grip')}${handSidePicker({ action: 'gesture-side', compact: true, shortcut: key('W') })}`;
  }
  function updateGestureKeys(side) {
    const keys = interaction.querySelector('.gesture-keys');
    if (!keys) return;
    updateHandSidePicker(keys.querySelector('[data-hand-side-picker]'), side);
    updateTeleopGrips(keys, grippers ? state.grips : state.wrap, grippers, ready);
    updatePressed();
  }
  function gestureAction(action) {
    if (method !== 'gesture' || !ready) return;
    const side = Number(action.at(-1));
    if (action.startsWith('gesture-side-')) actions.setGestureSide(side);
    else {
      const grip = grippers ? state.grips : state.wrap;
      grip[side] = !grip[side];
      actions.hand(side, state);
    }
    updateGestureKeys(actions.gestureSide());
  }
  function updateMouse() {
    updateTeleopGrips(interaction, state.grips, true, ready);
    const selected = { mixed: state.handle === 'mixed', translate: state.handle === 'translate', rotate: state.handle === 'rotate', 'side-0': activeSide === 0, 'side-1': activeSide === 1, pinch: state.pinch[activeSide], wrap: state.wrap[activeSide] };
    interaction.querySelectorAll('[data-action]').forEach((element) => {
      if (!(element.dataset.action in selected)) return;
      element.classList.toggle('selected', selected[element.dataset.action]);
      element.setAttribute('aria-pressed', String(selected[element.dataset.action]));
    });
    const hint = interaction.querySelector('#handle-hint');
    if (hint) hint.textContent = state.handle === 'mixed' ? msg.ui.dragHint : msg.ui.drag((state.handle === 'rotate' ? msg.ui.rotate : msg.ui.move).toLowerCase());
    updateThumb();
    updatePressed();
  }
  function updateThumb() {
    const [x, y] = state.thumbs[activeSide];
    const dot = interaction.querySelector('.thumb-dot');
    if (dot) { dot.style.left = `${50 + x * 38}%`; dot.style.top = `${50 - y * 38}%`; }
    interaction.querySelectorAll('.thumb-mark').forEach((mark) => {
      const distance = (Number(mark.dataset.x) - x) ** 2 + (Number(mark.dataset.y) - y) ** 2;
      const proximity = Math.exp(-distance / 0.3);
      mark.style.setProperty('--dot-size', `${1.5 + proximity * 3.2}px`);
      mark.style.opacity = (mark.classList.contains('axis') ? 0.54 : 0.16) + proximity * 0.22;
    });
    interaction.querySelector('.joystick')?.setAttribute('aria-valuenow', String(x));
    interaction.querySelector('.joystick')?.setAttribute('aria-valuetext', msg.ui.thumbPosition(Math.round(x * 100), Math.round(y * 100)));
  }
  function updatePressed() {
    interaction.querySelectorAll('[data-key]').forEach((el) => el.classList.toggle('is-pressed', pressed.has(el.dataset.key)));
  }
  function clearPressed() {
    pressed.clear();
    cancelAnimationFrame(thumbFrame);
    thumbFrame = 0;
    updatePressed();
  }
  function moveThumb(dx, dy) {
    const previous = state.thumbs[activeSide];
    const next = [dx, dy].map((v, i) => Math.max(-1, Math.min(1, previous[i] + v)));
    if (next.every((v, i) => v === previous[i])) return;
    state.thumbs[activeSide] = next;
    updateThumb();
    actions.hand(activeSide, state);
  }
  function continueThumb(now) {
    thumbFrame = 0;
    if (method !== 'mouse' || !ready || grippers) return;
    const delta = [0, 0];
    pressed.forEach((code) => directions[code]?.forEach((v, i) => { delta[i] += v; }));
    if (![...pressed].some((code) => directions[code])) return;
    const dt = Math.min((now - thumbTime) / 1000, 0.05);
    thumbTime = now;
    const scale = dt / Math.max(1, Math.hypot(...delta));
    moveThumb(delta[0] * scale, delta[1] * scale);
    thumbFrame = requestAnimationFrame(continueThumb);
  }
  function renderDetail() {
    const intro = `<div class="breadcrumb">${msg.ui.application(icon('right', 14), sceneNumber(current), current.title)}</div>${sceneIntroduction(definition.intro)}`;
    if (readOnly && isTeleopScene(current)) {
      animatePanel(detail, intro + button('demo', `${icon('ppt', 34)}<span><strong>${msg.ui.watch}</strong><small>${msg.ui.desktopOnly}</small></span>${icon('arrow', 21)}`, 'mobile-demo-entry'));
      return;
    }
    const extras = definition.panel({ button, icon });
    animatePanel(detail, `${intro}${featureTags(current)}<label class="solver field"><span>${msg.ui.namedSolver(icon('sum', 20))}</span><div class="solver-choice"><span class="solver-copy"><strong id="solver-name">${state.backend}</strong><small id="solver-description">${solverDescriptions[state.backend]}</small></span>${icon('down', 18)}<select id="solver" aria-label="${msg.ui.ik}" aria-describedby="solver-description"><option value="Locus">Locus</option><option value="SuperSonicLite">SuperSonicLite</option><option value="DAQP">DAQP</option></select></div></label>${resetSceneButton()}${extras}`);
    detail.querySelector('#solver').value = state.backend;
    setReady(ready);
  }
  function setReady(value) {
    ready = value;
    wristCameras.setReady(value);
    if (!value) clearPressed();
    detail.querySelectorAll('button,select,input').forEach((el) => { if (el.dataset.action !== 'expand-intro') el.disabled = !value; });
    interaction.classList.toggle('preparing', !value);
    if (method === 'gesture') updateGestureKeys(actions.gestureSide());
    if (method === 'mouse') updateTeleopGrips(interaction, state.grips, true, ready);
  }
  function prepareSceneLayout(id) {
    const entry = sceneEntry(id), studio = !!(entry?.studio || entry?.automation);
    const notebook = !!(entry?.notebook || studio), video = !!entry?.videoImitation;
    document.body.classList.toggle('is-notebook', !!entry?.notebook);
    document.body.classList.toggle('is-studio', studio);
    document.body.classList.toggle('is-authoring', notebook || video);
    document.body.classList.toggle('is-video-imitation', video);
    document.body.classList.toggle('is-computation', entry?.notebook?.mode === 'python');
    const layout = notebook ? 'authoring' : video ? 'video' : 'default';
    if (layout !== sidebarLayout) sidebar.reset();
    sidebarLayout = layout;
    renderEnvironment(entry);
  }
  async function select(id, cleanup) {
    if (cleanup) sceneCleanups.push(cleanup);
    const generation = ++selection;
    root.querySelectorAll('[data-scene]').forEach((el) => { const selected = el.dataset.scene === id; el.classList.toggle('active', selected); if (selected) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current'); });
    const scene = scenarios.find((s) => s.id === id);
    const entry = sceneEntry(id);
    if (entry?.videoImitation || entry?.simulationDemo) catalogueList.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    const authoring = entry?.notebook || entry?.studio || entry?.automation || entry?.videoImitation;
    const page = scene || authoring ? await loadScene(id) : null;
    return (mount) => {
      if (generation !== selection) return;
      changeScenePanel(() => {
        sceneCleanups.splice(0).forEach((release) => release());
        prepareSceneLayout(id);
        interaction.classList.remove('notebook-intro', 'studio-intro');
        detail.classList.remove('notebook-window', 'is-running', 'studio-window', 'is-agent', 'is-empty-chat', 'is-history');
        definition = page;
        sceneState.innerHTML = '';
        releaseSidebarBottom();
        rightPanels.scrollTop = 0;
        sheet?.reset();
        ready = false;
        if (authoring) { interaction.hidden = false; interaction.replaceChildren(); detail.replaceChildren(); return; }
        if (entry.simulationDemo) {
          current = entry;
          interaction.hidden = true;
          const group = catalog.find(({ items }) => items.includes(entry));
          const intro = sceneIntroduction(`<h1>${entry.title}</h1><p>${entry.summary}</p>`);
          animatePanel(detail, `<div class="breadcrumb">${group.title} ${icon('right', 14)} ${sceneNumber(entry)}</div>${intro}`);
          return;
        }
        if (!scene) {
          interaction.hidden = true;
          animatePanel(detail, `<div class="full-version"><div class="full-version-icon" role="img" aria-label="${msg.ui.alien}">👾</div><h1 class="full-version-heading">${msg.ui.fullPrefix} <span class="full-version-brand"><strong>MetalBrew</strong> <span>Playground</span></span> ${msg.ui.fullVersion}</h1><p class="full-version-summary">${msg.ui.assets}</p><div class="install-section"><p>${msg.ui.install}</p><div class="code-block"><code>${installation}</code>${button('copy-install', icon('copy', 18), 'icon-button', `aria-label="${msg.ui.copyInstall}"`)}</div></div><div class="install-section"><p>${msg.ui.agent}</p><div class="code-block agent-code"><code>${agentPrompt}</code>${button('copy-agent', icon('copy', 18), 'icon-button', `aria-label="${msg.ui.copyPrompt}"`)}</div></div></div>`);
          return;
        }
        current = scene;
        interaction.hidden = false;
        state.grips = [false, false]; state.pinch = [false, false]; state.wrap = [false, false]; state.thumbs = [[0, 0], [0, 0]];
        renderInteraction(); renderDetail();
      }, mount);
    };
  }
  root.addEventListener('click', (event) => {
    const summary = event.target.closest('.catalog-group summary');
    if (summary) {
      event.preventDefault();
      const group = summary.parentElement, before = group.getBoundingClientRect().height;
      const expanded = summary.getAttribute('aria-expanded') !== 'true';
      layoutAnimations.get(group)?.cancel();
      layoutAnimations.delete(group);
      summary.setAttribute('aria-expanded', String(expanded));
      group.open = expanded;
      const after = group.getBoundingClientRect().height;
      group.open = true;
      animateHeight(group, before, after, () => { group.open = expanded; });
      return;
    }
    const configuration = event.target.closest('[data-action="toggle-configuration"]');
    if (configuration) {
      const panel = configuration.closest('.environment-panel'), body = panel.querySelector('.configuration-body');
      const expanded = configuration.getAttribute('aria-expanded') !== 'true';
      configurationManual = true;
      animateLayout([environmentPanels, panel, body], () => {
        setConfigurationExpanded(panel, expanded);
      });
      return;
    }
    const item = event.target.closest('[data-scene]');
    if (item) { if (!narrow()) actions.select(item.dataset.scene); return; }
    const el = event.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const action = el.dataset.action;
    if (el.hasAttribute('data-wrist-camera-side')) { wristCameras.toggle(Number(el.dataset.wristCameraSide)); return; }
    if (['choose', 'mouse', 'vr-setup', 'phone', 'gesture'].includes(action)) {
      chooseMethod(action === 'choose' ? null : action);
      return;
    }
    if (action === 'demo') { actions.startDemo(current.id).catch((error) => toast(error.message)); return; }
    if (action === 'xr-stop') { actions.stopXR(); method = 'vr-setup'; actions.method(method); renderInteraction(); return; }
    if (action === 'xr-reference') { actions.reference(); toast(msg.ui.requested); return; }
    if (action.startsWith('xr-mapping-')) {
      const value = action.slice('xr-mapping-'.length);
      if (actions.xrMapping() !== value) { actions.xrMapping(value); renderInteraction(); }
      return;
    }
    if (action === 'expand-intro') {
      const description = el.closest('.description');
      if (!description.classList.contains('is-collapsible')) return;
      animateLayout([description.closest('.panel'), description.querySelector('.description-text')], () => {
        const expanded = description.classList.toggle('expanded');
        el.innerHTML = `${expanded ? msg.ui.collapse : msg.ui.expand} ${icon(expanded ? 'up' : 'down', 14)}`;
        el.setAttribute('aria-expanded', String(expanded));
      });
      return;
    }
    if (action === 'copy-install' || action === 'copy-agent') { copyText(action === 'copy-install' ? installation : agentPrompt).then(() => toast(msg.ui.copied)).catch(() => toast(msg.ui.manualCopy)); return; }
    if (action === 'hand-variant' || action === 'gripper-variant') { actions.variant(action === 'gripper-variant'); return; }
    if (action.startsWith('gesture-grip-') || action.startsWith('gesture-side-')) { gestureAction(action); return; }
    if (['mixed', 'translate', 'rotate'].includes(action)) { if (state.handle === action) return; state.handle = action; actions.handleMode(action); animateLayout([interaction], updateMouse); return; }
    if (action.startsWith('grip-')) { const side = Number(action.at(-1)); state.grips[side] = !state.grips[side]; actions.hand(side, state); updateMouse(); return; }
    if (action.startsWith('side-')) { clearPressed(); activeSide = Number(action.at(-1)); updateMouse(); return; }
    if (action === 'pinch' || action === 'wrap') { state[action][activeSide] = !state[action][activeSide]; actions.hand(activeSide, state); updateMouse(); return; }
    if (action === 'open-hands') { state.grips.fill(false); state.pinch.fill(false); state.wrap.fill(false); state.thumbs = [[0, 0], [0, 0]]; [0, 1].forEach((side) => actions.hand(side, state)); updateMouse(); return; }
    if (definition?.action?.(action, el, { state, command: actions.command })) return;
    if (action === 'reset-motion') { actions.command('reset-motion'); return; }
    if (action === 'objects') { actions.command('reset', { objectsOnly: true }); return; }
    actions.command(action);
  });
  root.addEventListener('change', ({ target }) => {
    if (target.name === 'wrist-camera-level') { wristCameras.setLevel(target.checked); return; }
    definition?.change?.(target, { state, root, command: actions.command });
    if (target.id === 'solver') { state.backend = target.value; detail.querySelector('#solver-name').textContent = target.value; detail.querySelector('#solver-description').textContent = solverDescriptions[target.value]; actions.command('backend', { value: target.value }); }
  });
  root.addEventListener('input', ({ target }) => {
    if (target.id === 'xr-scale' || target.id === 'gesture-scale') {
      const setScale = target.id === 'xr-scale' ? actions.xrScale : actions.gestureScale;
      const value = setScale(Number(target.value));
      const text = scaleText(value);
      target.value = value;
      target.setAttribute('aria-valuetext', text);
      root.querySelector(`#${target.id}-value`).textContent = text;
      return;
    }
    definition?.input?.(target, { state, root, command: actions.command });
  });
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || readOnly || current.teleop === false || !['mouse', 'gesture'].includes(method) || !ready || rightPanels.inert || document.activeElement.closest('input,select,textarea,[role="combobox"],[contenteditable="true"]') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (method === 'gesture') {
      const action = { KeyQ: 'gesture-grip-0', KeyE: 'gesture-grip-1', KeyW: `gesture-side-${1 - actions.gestureSide()}` }[event.code];
      if (!action) return;
      event.preventDefault();
      if (event.repeat || pressed.has(event.code)) return;
      pressed.add(event.code);
      gestureAction(action);
      return;
    }
    if (event.code === 'Space' && document.activeElement.closest('button,a,summary,dialog')) return;
    const delta = !grippers && directions[event.code];
    let action = (grippers ? { KeyQ: 'grip-0', KeyE: 'grip-1' } : { KeyQ: 'side-0', KeyE: 'side-1', Space: 'pinch', KeyF: 'wrap' })[event.code];
    if (!delta && !action && !['KeyR', 'KeyT'].includes(event.code)) return;
    event.preventDefault();
    if (event.repeat || pressed.has(event.code)) return;
    pressed.add(event.code);
    if (event.code === 'KeyR' || event.code === 'KeyT') action = pressed.has('KeyR') && pressed.has('KeyT') ? 'mixed' : event.code === 'KeyR' ? 'rotate' : 'translate';
    if (action) { event.preventDefault(); interaction.querySelector(`[data-action="${action}"]`)?.click(); }
    if (delta) {
      moveThumb(delta[0] * 0.06, delta[1] * 0.06);
      if (!thumbFrame) { thumbTime = performance.now(); thumbFrame = requestAnimationFrame(continueThumb); }
    }
    updatePressed();
  });
  window.addEventListener('keyup', (event) => { pressed.delete(event.code); updatePressed(); });
  window.addEventListener('blur', clearPressed);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearPressed(); });
  root.addEventListener('focusin', ({ target }) => { if (target.matches('input,select,textarea,[role="combobox"],[contenteditable="true"]')) clearPressed(); });
  function observe(status) {
    definition?.observe?.(status, { root, detail, state });
    observeSimulation(status);
  }
  return { wristCameras, authoringPanels() { return { interaction, detail, rightPanels, ui: { toast, progress, configureSimulation, observeSimulation, animateLayout } }; }, select, leave, setExploreURL, prepareSceneLayout, configureSimulation, observeSimulation, observe, setReady, toast, state, loadingPhase, loading, progress, resource, showLoading, finishLoading, loaded, error, beginDemo, prepareDemo, demoProgress, expandDemo, endDemo, demoPending, get demoContent() {
    return {
      intro: definition.demoIntro,
      statusPanel: definition.demoPanel?.({ id: 'demo' }),
      observe: definition.demoPanel ? (status, detail) => definition.observe?.(status, { detail }) : null,
    };
  }, get method() { return readOnly || current.teleop === false ? null : method; }, setMethod(value) {
    const previous = method;
    const focused = interaction.contains(document.activeElement);
    method = value;
    renderInteraction();
    if (focused && !value && previous) focusMethod(previous);
  }, setGrippers(value) { grippers = value; }, focusInteraction() { rightPanels.scrollTo({ top: 0, behavior: motion.reduced() ? 'instant' : 'smooth' }); }, enterXR(device) { xrSession = device; method = 'vr'; renderInteraction(); rightPanels.scrollTo({ top: 0, behavior: motion.reduced() ? 'instant' : 'smooth' }); }, xrStatus(update) { if (Object.entries(update).every(([key, value]) => xrSession[key] === value)) return; Object.assign(xrSession, update); renderXRStatus(); } };
}
