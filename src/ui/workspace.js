import { button, copyText, resetSceneButton, sceneBreadcrumb, sceneIntroduction } from './scene-controls.js';
import { switchInput } from './toggle-field.js';
import { createKeyboardMotion, handKeys, tap, hold } from '../teleop/keyboard.js';
import { setCurrent } from './choice-state.js';
import { msg } from '../locales/index.js';
import { catalog, scenarios, sceneEntry } from '../scenes/index.js';
import { demoFor } from '../demos/index.js';
import { scaleText, handSidePicker, updateHandSidePicker, teleopGripControls, updateTeleopGrips, sessionEndButton, key } from '../teleop/controls.js';
import { anchorSidebarBottom, createSidebarResize } from './sidebar.js';
import { featureTags } from '../scenes/features.js';
import { createUIOverlays } from './overlays.js';
import { loadingStepRows, updateLoadingSteps } from './loading-step.js';
import { createLoadingScreen, finishLoadingScreen, setLoadingScreenVisible, setLoadingSteps, showLoadingPhase } from './loading-screen.js';
import { loadingProgress, loadingProgressMarkup } from './loading-progress.js';
import Compass from '@icon-park/svg/es/icons/CompassOne';
import { createBrand } from './brand.js';
import { createWristCameraPanels } from '../teleop/wrist-camera-panels.js';
import { gestureIcon } from '../gesture/graphics.js';
import { createMobileSheet, isTeleopScene, mobileDevice, mobileWorkspace } from './mobile-layout.js';
import { edgeViewport, observeScrollEdges } from './list.js';
import { createWorkspaceInformation } from './workspace-information.js';
import { motion } from './lite-motion.js';

import { icon, statusDot } from './lite-icons.js';
import { manifest } from '../scenes/resources.js';

const scaleSlider = (id, value) => `<label class="teleop-scale" for="${id}"><span>${msg.ui.scale} <output id="${id}-value" for="${id}">${scaleText(value)}</output></span><input id="${id}" class="range-detents" type="range" min="0.5" max="1.5" step="0.01" value="${value}" aria-label="${msg.ui.scale}" aria-valuetext="${scaleText(value)}" title="${msg.ui.scaleHint}"></label>`;
const thumbGrid = Array.from({ length: 81 }, (_, index) => {
  const x = index % 9 - 4, y = Math.floor(index / 9) - 4;
  return `<span class="thumb-mark${x === 0 || y === 0 ? ' axis' : ''}${x === 0 && y === 0 ? ' center' : ''}" data-x="${x / 4}" data-y="${y / 4}" style="left:${(x + 4) * 12.5}%;top:${(4 - y) * 12.5}%"></span>`;
}).join('');
const solverDescriptions = { Locus: msg.ui.neural, SuperSonicLite: msg.ui.policy, DAQP: msg.ui.constrained };
const installerUrl = 'https://raw.githubusercontent.com/MetalBrew/metalbrew_os_beta/master/install.sh';
const installation = `installer=$(curl -fsSL ${installerUrl}) && bash -c "$installer" --`;
const agentPrompt = msg.ui.installPrompt(installerUrl);

function keyboardGuide() {
  const labels = msg.ui;
  const rows = [labels.move, labels.rotate].flatMap(action => ['X', 'Y', 'Z'].map(axis => `${action} ${axis}`));
  const axes = rows.map((label, i) => `<tr><th scope="row">${label}</th>${handKeys.map(keys => `<td>${key(keys[2 * i])}</td><td>${key(keys[2 * i + 1])}</td>`).join('')}</tr>`).join('');
  const sides = [msg.common.left, msg.common.right].map((side, i) => `<th colspan="2" scope="colgroup"><b>${i ? 'R' : 'L'}</b> ${side}</th>`).join('');
  const grip = handKeys.map((keys, side) => `<td colspan="2">${key(keys.at(-1))}<span data-grip-state="${side}"></span></td>`).join('');
  return `<section class="keyboard-guide" aria-label="${labels.fullKeyboard}">
    <table><thead><tr><th rowspan="2" scope="col">${labels.worldAxes}</th>${sides}</tr>
      <tr><th>−</th><th>+</th><th>−</th><th>+</th></tr></thead>
      <tbody>${axes}<tr><th scope="row">${labels.toggleGrip}</th>${grip}</tr></tbody></table>
    <div>${labels.axisDirections}</div>
    <div>${labels.tapStep} · ${tap.mm} mm / ${tap.degrees}°</div>
    <div>${labels.holdSpeed(hold.delay)} · ${hold.mm} mm/s / ${hold.degrees}°/s</div>
  </section>`;
}

export function createUI(actions, { standalone = true } = {}) {
  const root = document.createElement('div');
  root.id = 'playground';
  const catalogContent = `<div class="catalog-scroll">${catalog.map((group) => `<details class="catalog-group" open><summary>${group.title}${icon('up', 16)}</summary><div class="catalog-items">${group.items.map((item) => `<button class="catalog-item" data-scene="${item.id}" type="button"><span class="catalog-number">${item.number}</span><span class="catalog-label">${item.title}</span>${featureTags(item, true)}</button>`).join('')}</div></details>`).join('')}</div>`;
  root.innerHTML = `<aside class="left-panels" aria-label="${msg.ui.environment}"><nav class="catalog glass panel" aria-label="${msg.ui.catalog}"><h2>${msg.ui.examples}</h2>${edgeViewport('catalog-viewport', catalogContent)}</nav></aside>
    <aside id="workspace-panels" class="right-panels mobile-sheet-panels" aria-label="${msg.ui.details}"><section id="interaction" class="glass panel"></section><section id="detail" class="glass panel"></section></aside>
    <div id="scene-state" class="scene-state" role="status" aria-live="polite"></div><div id="toast" role="status" aria-live="polite"></div>`;
  const loadingScreen = document.getElementById('loading-screen') || createLoadingScreen();
  root.insertBefore(loadingScreen, root.querySelector('#scene-state'));
  document.body.append(root);
  if (standalone) root.prepend(createBrand());
  const overlays = createUIOverlays(root);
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
  const leftPanels = root.querySelector('.left-panels');
  const wristCameras = createWristCameraPanels(root, interaction, leftPanels, rightPanels, actions.redrawWristCameras);
  const catalogueList = leftPanels.querySelector('.catalog-scroll');
  observeScrollEdges(catalogueList);
  const information = createWorkspaceInformation(leftPanels);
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
  const progressNumber = loadingProgress(progressBar);
  let loadingSteps = [], loadingShown = false;
  let loadingResources = new Map(), progressFrame = 0;
  function orderLoadingSteps(compare) {
    loadingSteps.sort(compare);
    const numpy = loadingSteps.findIndex((step) => step.id === 'numpy');
    if (numpy >= 0) {
      const [step] = loadingSteps.splice(numpy, 1);
      loadingSteps.splice(loadingSteps.findIndex((step) => step.id === 'python') + 1, 0, step);
    }
  }
  root.querySelectorAll('.catalog-group summary').forEach((summary) => summary.setAttribute('aria-expanded', String(summary.parentElement.open)));
  const state = { grips: [false, false], pinch: [false, false], wrap: [false, false], thumbs: [[0, 0], [0, 0]], backend: 'Locus', handle: 'mixed', fullKeyboard: false };
  const pressed = new Set();
  let paused = false;
  const keyboard = createKeyboardMotion({
    currentTarget: actions.currentTarget,
    target: actions.target,
    grip(side) {
      if (!grippers) {
        state.pinch[side] = false;
        state.thumbs[side] = [0, 0];
      }
      toggleGrip(side);
      updateGripLabels();
    },
  });
  const directions = { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0] };
  let thumbFrame = 0, thumbTime = 0;
  let toastTimer;
  let demoScroll = 0, demoSource, demoAnimation;
  const layoutAnimations = new WeakMap(), panelTransitions = new WeakMap();
  let sidebarEntries = [];
  const measuringLayout = new Set();
  function cancelEntry() {
    sidebarEntries.forEach((animation) => animation.cancel());
    sidebarEntries = [];
    root.classList.remove('is-revealing-workspace');
  }
  function revealSidebar() {
    if (motion.reduced() || document.body.matches('.is-exploring,.is-demo,.is-create')) return;
    root.classList.add('is-revealing-workspace');
    const translate = narrow() ? '0 36px' : '24px 0';
    const panes = root.querySelectorAll(':scope > :is(.right-panels, .sim2real-panel)');
    sidebarEntries = Array.from(panes, (pane) => pane.animate([
      { opacity: 0, translate }, { opacity: 1, translate: '0 0' },
    ], { ...motion.workspaceSidebar, fill: 'backwards' }));
    sidebarEntries[0].onfinish = ({ target }) => { if (target === sidebarEntries[0]) cancelEntry(); };
  }
  function releaseLoadingBackdrop() {
    document.body.classList.remove('is-finishing-load');
    actions.releasePreview();
  }
  function cancelLoadingExit() {
    if (!document.body.classList.contains('is-finishing-load')) return;
    setLoadingScreenVisible(loadingScreen, false);
    releaseLoadingBackdrop();
  }
  function loadingPhase(steps) {
    cancelEntry();
    loadingShown = false;
    cancelAnimationFrame(progressFrame);
    progressFrame = 0;
    document.body.classList.add('is-loading');
    showLoadingPhase(loadingScreen, steps);
  }
  function loading(steps, immediate = false) {
    cancelEntry();
    setReady(false);
    loadingSteps = steps.map((step) => ({ value: 0, ...step }));
    const size = (step) => step.resources.reduce((sum, key) => sum + manifest[key].size, 0);
    orderLoadingSteps((a, b) => {
      if (a.id === 'ready' || b.id === 'ready') return Number(a.id === 'ready') - Number(b.id === 'ready');
      return size(a) - size(b);
    });
    loadingResources = new Map(steps.flatMap((step) => step.resources).map((key) => [key, { size: manifest[key].size, loaded: 0, cached: null }]));
    sceneState.innerHTML = '';
    setLoadingSteps(loadingScreen, loadingSteps);
    if (!immediate) {
      document.body.classList.remove('is-loading');
      setLoadingScreenVisible(loadingScreen, false);
    }
    rightPanels.inert = true;
    loadingShown = false;
    progressNumber.reset();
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
    loadingShown = true;
    document.body.classList.add('is-loading');
    setLoadingScreenVisible(loadingScreen, true);
    renderProgress();
  }
  function progress(id, status) {
    const step = loadingSteps.find((entry) => entry.id === id);
    if (!step) return;
    step.value = typeof status === 'number' ? Math.min(1, Math.max(0, status)) : status === 'done' ? 1 : step.value;
    scheduleProgress();
  }
  function resource(file) {
    if (!loadingResources.has(file.key)) return;
    const previous = loadingResources.get(file.key);
    loadingResources.set(file.key, { ...file, cached: previous.cached === true || file.cached });
    scheduleProgress();
  }
  function scheduleProgress() {
    if (loadingShown && !progressFrame) progressFrame = requestAnimationFrame(() => renderProgress());
  }
  function renderProgress(complete = false) {
    progressFrame = 0;
    if (!loadingSteps.length) return;
    let total = 0, received = 0;
    for (const file of loadingResources.values()) {
      if (file.cached) continue;
      total += file.size;
      received += file.loaded;
    }
    const initialized = loadingSteps.reduce((sum, step) => sum + step.value, 0) / loadingSteps.length;
    const downloadBudget = total ? 0.7 : 0;
    const actual = Math.min(99, (downloadBudget * (total ? received / total : 0) + (1 - downloadBudget) * initialized) * 100);
    if (loadingShown && !complete) progressNumber.set(actual);
    progressBar.setAttribute('aria-valuetext', msg.ui.progress(received, total, loadingSteps.filter((step) => step.value === 1).length, loadingSteps.length));
    progressBar.dataset.loaded = received;
    progressBar.dataset.total = total;
    const list = loadingScreen.querySelector('ol');
    const current = updateLoadingSteps(list.children, loadingSteps.map(({ value }) => value === 1), { allPending: true });
    list.style.transform = `translateY(-${Math.max(0, (current < 0 ? loadingSteps.length - 1 : current) - 2) * 28}px)`;
    const status = loadingScreen.querySelector('.loading-status');
    const pending = loadingSteps.filter((step) => step.value < 1);
    const message = pending.length ? msg.ui.preparing(pending.map((step) => step.label).join(msg.common.separator)) : msg.ui.ready;
    if (status.textContent !== message) status.textContent = message;
  }
  function loaded(interactive = true, { reveal = true } = {}) {
    cancelAnimationFrame(progressFrame);
    progressFrame = 0;
    const wasLoading = document.body.classList.contains('is-loading');
    const complete = reveal && wasLoading && loadingScreen.classList.contains('visible');
    if (complete) {
      for (const step of loadingSteps) step.value = 1;
      renderProgress(true);
    }
    loadingShown = false;
    if (reveal && wasLoading) revealSidebar();
    document.body.classList.toggle('is-finishing-load', complete);
    document.body.classList.remove('is-loading', 'is-switching', 'workspace-entry');
    rightPanels.inert = false;
    sceneState.innerHTML = '';
    actions.loading(false);
    if (interactive) setReady(true);
    if (complete) finishLoadingScreen(loadingScreen, releaseLoadingBackdrop);
    else {
      setLoadingScreenVisible(loadingScreen, false);
      if (reveal && wasLoading) releaseLoadingBackdrop();
    }
  }
  function leave() {
    selection++;
    information.close();
    sceneCleanups.splice(0).forEach((release) => release());
    setReady(false);
    cancelEntry();
    loaded(false, { reveal: false });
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
  }
  function error(text) {
    cancelEntry();
    rightPanels.inert = false;
    loadingShown = false;
    cancelAnimationFrame(progressFrame);
    document.body.classList.remove('is-loading', 'is-switching', 'is-finishing-load', 'workspace-entry');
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
  function animateHeight(element, before, after, onFinish) {
    if (!before || Math.abs(before - after) < 0.5 || motion.reduced()) { onFinish?.(); return; }
    const animation = element.animate([{ height: `${before}px` }, { height: `${after}px` }], motion.resize);
    layoutAnimations.set(element, animation);
    const clear = () => {
      if (layoutAnimations.get(element) !== animation) return false;
      layoutAnimations.delete(element);
      return true;
    };
    void animation.finished.then(() => { if (clear()) onFinish?.(); }, clear);
  }
  function animateLayout(elements, update) {
    if (motion.reduced()) {
      for (const element of elements) {
        layoutAnimations.get(element)?.cancel();
        layoutAnimations.delete(element);
      }
      update(); observeIntroductions(); return;
    }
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
    overlays.close();
    const panels = [...rightPanels.children];
    const animated = !document.body.classList.contains('is-create') && !narrow() && !motion.reduced() && !document.body.classList.contains('is-loading');
    const before = animated ? panels.map((panel) => panel.getBoundingClientRect()) : null;
    panels.forEach((panel) => panelTransitions.get(panel)?.cancel());
    update();
    mount?.(detail);
    observeIntroductions();
    sheet?.measure();
    if (!animated) return;
    panels.forEach((panel, i) => {
      const after = panel.getBoundingClientRect();
      if (!after.height) return;
      if (!layoutAnimations.has(panel)) animateHeight(panel, before[i].height, after.height);
      const delta = before[i].top - after.top;
      const frames = !before[i].height ? [{ opacity: 0 }, { opacity: 1 }]
        : Math.abs(delta) > .5 ? [{ translate: `0 ${delta}px` }, { translate: '0 0' }] : null;
      if (!frames) return;
      const animation = panel.animate(frames, motion.panel);
      panelTransitions.set(panel, animation);
      const clear = () => { if (panelTransitions.get(panel) === animation) panelTransitions.delete(panel); };
      void animation.finished.then(clear, clear);
    });
  }
  function animatePanel(element, content, update = () => {}) {
    animateLayout([element], () => { element.innerHTML = content; update(); });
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
    panel.innerHTML = `${loadingProgressMarkup(msg.ui.progressDemo)}<h1>${msg.ui.preparingDemo}</h1><ol>${loadingStepRows([msg.ui.recording, msg.ui.model, msg.loading.ready].map((label) => ({ label })))}</ol>`;
    void morphDemo(panel, demoSource);
  }
  function demoProgress(percent, steps) {
    const panel = root.querySelector('.demo-loading');
    if (!panel) return;
    loadingProgress(panel.querySelector('.loading-progress')).set(percent);
    updateLoadingSteps(panel.querySelector('ol').children, [0, 1, 2].map((i) => Boolean(steps[i])), { allPending: true });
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
    if (value) clearPressed();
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
    const header = `${back()}<h1>${msg.ui.keyboard}</h1>${endEffectorSwitch()}<label class="keyboard-switch"><span>${msg.ui.fullKeyboard}</span>${switchInput('full-keyboard', state.fullKeyboard)}</label>`;
    if (state.fullKeyboard) {
      animateInteraction(interaction, header + keyboardGuide() + wristCameras.controls, updateMouse);
      return;
    }
    const handles = `<div class="hint">${icon('mouse', 25)}<span id="handle-hint"></span></div><div class="segmented choice-group handle-mode" aria-label="${msg.ui.gizmo}">${[['mixed', msg.ui.mixed, 'R + T'], ['translate', msg.ui.move, 'T'], ['rotate', msg.ui.rotate, 'R']].map(([mode, label, shortcut]) => button(mode, `<strong>${label}</strong><small>${shortcut}</small>`, state.handle === mode ? 'selected' : '', `aria-pressed="${state.handle === mode}"`)).join('')}</div><div class="hint">${icon('command', 25)}<span>${msg.ui.shortcutsPrefix}<br>${msg.ui.shortcutsSuffix}</span></div>`;
    const grips = teleopGripControls('grip');
    const fingers = `<div class="segmented choice-group side-switch">${[0, 1].map((side) => button(`side-${side}`, `${key(side ? 'E' : 'Q')}<span class="side-label">${icon('palm', 24)}<strong>${side ? msg.common.rightHand : msg.common.leftHand}</strong></span>`, activeSide === side ? 'selected' : '')).join('')}</div><div class="grip-controls finger-controls">${button('pinch', `${key('␣')}<strong>${msg.ui.pinch}</strong>`, state.pinch[activeSide] ? 'selected' : '')}${button('wrap', `${key('F')}<strong>${msg.ui.grip}</strong>`, state.wrap[activeSide] ? 'selected' : '')}</div><div class="thumb-control"><div><div class="wasd">${key('W')}<div>${key('A')}${key('S')}${key('D')}</div></div><strong>${msg.ui.thumb}</strong></div><div class="joystick" role="slider" tabindex="0" aria-label="${msg.ui.thumbHint}" aria-valuemin="-1" aria-valuemax="1" aria-valuenow="0"><div class="thumb-field" aria-hidden="true">${thumbGrid}</div><span class="thumb-dot" aria-hidden="true"></span></div></div>`;
    animateInteraction(interaction, `${header}${handles}${grippers ? grips : fingers}${wristCameras.controls}`, updateMouse);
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
  function toggleGrip(side) {
    const grip = grippers ? state.grips : state.wrap;
    grip[side] = !grip[side];
    actions.hand(side, state);
  }
  function gestureAction(action) {
    if (method !== 'gesture' || !ready) return;
    const side = Number(action.at(-1));
    if (action.startsWith('gesture-side-')) actions.setGestureSide(side);
    else toggleGrip(side);
    updateGestureKeys(actions.gestureSide());
  }
  function updateGripLabels() {
    const grip = grippers ? state.grips : state.wrap;
    interaction.querySelectorAll('[data-grip-state]').forEach(el => {
      el.textContent = grip[el.dataset.gripState] ? msg.ui.gripClosed : msg.ui.gripOpen;
    });
  }
  function updateMouse() {
    if (state.fullKeyboard) {
      updateGripLabels();
      updatePressed();
      return;
    }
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
    keyboard.clear();
    cancelAnimationFrame(thumbFrame);
    thumbFrame = 0;
    updatePressed();
  }
  function resetHands() {
    state.grips.fill(false);
    state.pinch.fill(false);
    state.wrap.fill(false);
    state.thumbs = [[0, 0], [0, 0]];
  }
  function holdInputs(reset = false) {
    clearPressed();
    if (!reset) return;
    resetHands();
    if (method === 'mouse') updateMouse();
    if (method === 'gesture') updateGestureKeys(actions.gestureSide());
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
    const intro = sceneBreadcrumb(current) + sceneIntroduction(definition.intro);
    if (readOnly && isTeleopScene(current)) {
      animatePanel(detail, intro + button('demo', `${icon('ppt', 34)}<span><strong>${msg.ui.watch}</strong><small>${msg.ui.desktopOnly}</small></span>${icon('arrow', 21)}`, 'mobile-demo-entry'));
      return;
    }
    const extras = definition.panel({ button, icon });
    animatePanel(detail, `${intro}${featureTags(current)}<label class="solver field"><span>${msg.ui.namedSolver(icon('sum', 20))}</span><div class="solver-choice"><span class="solver-copy"><strong id="solver-name">${state.backend}</strong><small id="solver-description">${solverDescriptions[state.backend]}</small></span>${icon('down', 18)}<select id="solver" aria-label="${msg.ui.ik}" aria-describedby="solver-description"><option value="Locus">Locus</option><option value="SuperSonicLite">SuperSonicLite</option><option value="DAQP">DAQP</option></select></div></label>${resetSceneButton()}${extras}`);
    const solver = detail.querySelector('#solver');
    solver.value = state.backend;
    setReady(ready);
    overlays.enhanceSelect(solver);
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
    const layout = notebook ? 'authoring' : video ? 'video' : 'default';
    if (layout !== sidebarLayout) sidebar.reset();
    sidebarLayout = layout;
    if (entry) information.render(entry);
  }
  async function select(id, cleanup, scene, sceneModule) {
    if (cleanup) sceneCleanups.push(cleanup);
    const generation = ++selection;
    root.querySelectorAll('[data-scene]').forEach((el) => { const selected = el.dataset.scene === id; el.classList.toggle('active', selected); setCurrent(el, selected); });
    const entry = sceneEntry(id);
    if (entry?.videoImitation || entry?.simulationDemo) catalogueList.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    const authoring = entry?.notebook || entry?.studio || entry?.automation || entry?.videoImitation;
    const page = await sceneModule;
    return (mount) => {
      if (generation !== selection) return;
      changeScenePanel(() => {
        sceneCleanups.splice(0).forEach((release) => release());
        prepareSceneLayout(id);
        detail.hidden = false;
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
          interaction.hidden = false;
          interaction.innerHTML = sceneBreadcrumb(entry) + sceneIntroduction(page.intro()) + featureTags(entry);
          detail.replaceChildren();
          return;
        }
        if (!scene) {
          interaction.hidden = true;
          animatePanel(detail, `<div class="full-version"><div class="full-version-icon" role="img" aria-label="${msg.ui.alien}">👾</div><h1 class="full-version-heading">${msg.ui.fullPrefix} <span class="full-version-brand"><strong>MetalBrew</strong> <span>Playground</span></span> ${msg.ui.fullVersion}</h1><p class="full-version-summary">${msg.ui.assets}</p><div class="install-section"><p>${msg.ui.install}</p><div class="code-block"><code>${installation}</code>${button('copy-install', icon('copy', 18), 'icon-button', `aria-label="${msg.ui.copyInstall}"`)}</div></div><div class="install-section"><p>${msg.ui.agent}</p><div class="code-block agent-code"><code>${agentPrompt}</code>${button('copy-agent', icon('copy', 18), 'icon-button', `aria-label="${msg.ui.copyPrompt}"`)}</div></div></div>`);
          return;
        }
        current = scene;
        interaction.hidden = false;
        resetHands();
        renderInteraction(); renderDetail();
      }, mount);
    };
  }
  root.addEventListener('click', (event) => {
    const summary = event.target.closest('.catalog-group summary');
    if (summary) {
      event.preventDefault();
      const group = summary.parentElement, expanded = !group.open || summary.getAttribute('aria-expanded') !== 'true';
      summary.setAttribute('aria-expanded', String(expanded));
      if (motion.reduced()) { group.open = expanded; return; }
      const before = group.getBoundingClientRect().height;
      layoutAnimations.get(group)?.cancel();
      layoutAnimations.delete(group);
      group.open = expanded;
      const after = group.getBoundingClientRect().height;
      group.open = true;
      animateHeight(group, before, after, () => { group.open = expanded; });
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
    if (action.startsWith('grip-')) { toggleGrip(Number(action.at(-1))); updateMouse(); return; }
    if (action.startsWith('side-')) { clearPressed(); activeSide = Number(action.at(-1)); updateMouse(); return; }
    if (action === 'pinch' || action === 'wrap') { state[action][activeSide] = !state[action][activeSide]; actions.hand(activeSide, state); updateMouse(); return; }
    if (action === 'open-hands') { resetHands(); [0, 1].forEach((side) => actions.hand(side, state)); updateMouse(); return; }
    if (definition?.action?.(action, el, { state, command: actions.command })) return;
    if (action === 'reset-motion') { actions.command('reset-motion'); return; }
    if (action === 'objects') { actions.command('reset', { objectsOnly: true }); return; }
    actions.command(action);
  });
  root.addEventListener('change', ({ target }) => {
    if (target.name === 'full-keyboard') {
      clearPressed();
      state.fullKeyboard = target.checked;
      actions.updateHandles();
      renderInteraction();
      return;
    }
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
  function pressOnce(event) {
    event.preventDefault();
    if (event.repeat || pressed.has(event.code)) return false;
    pressed.add(event.code);
    return true;
  }
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || readOnly || current.teleop === false || !['mouse', 'gesture'].includes(method) || !ready || rightPanels.inert || document.activeElement.closest('input,select,textarea,[role="combobox"],[contenteditable="true"]') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (method === 'gesture') {
      const action = { KeyQ: 'gesture-grip-0', KeyE: 'gesture-grip-1', KeyW: `gesture-side-${1 - actions.gestureSide()}` }[event.code];
      if (action && pressOnce(event)) gestureAction(action);
      return;
    }
    if (state.fullKeyboard) {
      if (paused || document.hidden || event.isComposing || !keyboard.has(event.code) || !pressOnce(event)) return;
      keyboard.press(event.code);
      updatePressed();
      return;
    }
    if (event.code === 'Space' && document.activeElement.closest('button,a,summary,dialog')) return;
    const delta = !grippers && directions[event.code];
    let action = (grippers ? { KeyQ: 'grip-0', KeyE: 'grip-1' } : { KeyQ: 'side-0', KeyE: 'side-1', Space: 'pinch', KeyF: 'wrap' })[event.code];
    if (!delta && !action && !['KeyR', 'KeyT'].includes(event.code)) return;
    if (!pressOnce(event)) return;
    if (event.code === 'KeyR' || event.code === 'KeyT') action = pressed.has('KeyR') && pressed.has('KeyT') ? 'mixed' : event.code === 'KeyR' ? 'rotate' : 'translate';
    if (action) interaction.querySelector(`[data-action="${action}"]`)?.click();
    if (delta) {
      moveThumb(delta[0] * 0.06, delta[1] * 0.06);
      if (!thumbFrame) { thumbTime = performance.now(); thumbFrame = requestAnimationFrame(continueThumb); }
    }
    updatePressed();
  });
  window.addEventListener('keyup', (event) => {
    if (!pressed.delete(event.code)) return;
    keyboard.release(event.code);
    updatePressed();
  });
  window.addEventListener('blur', clearPressed);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearPressed(); });
  root.addEventListener('focusin', ({ target }) => { if (target.matches('input,select,textarea,[role="combobox"],[contenteditable="true"]')) clearPressed(); });
  window.addEventListener('languagechange', () => {
    if (interaction.querySelector('.keyboard-guide')) renderInteraction();
  });
  function observe(status) {
    if (status.paused && !paused) clearPressed();
    paused = status.paused;
    definition?.observe?.(status, { root, detail, state });
    information.observe(status);
  }
  const { configure: configureSimulation, observe: observeSimulation } = information;
  return { wristCameras, holdInputs, authoringPanels() { return { interaction, detail, rightPanels, ui: { toast, progress, configureSimulation, observeSimulation, animateLayout, enhanceSelect: overlays.enhanceSelect } }; }, select, leave, setExploreURL, prepareSceneLayout, configureSimulation, observeSimulation, observe, setReady, toast, state, loadingPhase, loading, progress, resource, showLoading, loaded, cancelLoadingExit, error, beginDemo, prepareDemo, demoProgress, expandDemo, endDemo, demoPending, get demoContent() {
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
