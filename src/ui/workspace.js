import { attachProjects } from '../workshop/catalog.js';
import { mountIcons } from './icon-park.js';
import './home.css';
import { button, sceneIntroduction, updateIntroduction } from './scene-controls.js';
import { switchInput } from './toggle-field.js';
import { createKeyboardMotion, handKeys, tap, hold } from '../teleop/keyboard.js';
import { setCurrent } from './choice-state.js';
import { msg } from '../locales/index.js';
import { catalog, entries, sceneEntry } from '../scenes/index.js';
import { demoFor } from '../demos/index.js';
import {
  scaleText,
  handSidePicker,
  updateHandSidePicker,
  teleopGripControls,
  updateTeleopGrips,
  sessionEndButton,
  key,
} from '../teleop/controls.js';
import { mountCatalogFold } from './catalog-motion.js';
import { anchorSidebarBottom, createSidebarResize, mountExampleSidebar } from './sidebar.js';
import { featureTags } from '../scenes/features.js';
import { createUIOverlays } from './overlays.js';
import { loadingStepRows, updateLoadingSteps } from './loading-step.js';
import {
  createLoadingScreen,
  finishLoadingScreen,
  setLoadingScreenVisible,
  setLoadingSteps,
  showLoadingPhase,
} from './loading-screen.js';
import { loadingProgress, loadingProgressMarkup } from './loading-progress.js';
import AllApplication from '@icon-park/svg/es/icons/AllApplication';
import Close from '@icon-park/svg/es/icons/Close';
import { bindDialog } from './dialog.js';
import Pin from '@icon-park/svg/es/icons/Pin';
import LeftBar from '@icon-park/svg/es/icons/LeftBar';
import Compass from '@icon-park/svg/es/icons/CompassOne';
import { createBrand } from './brand.js';
import { createWristCameraPanels } from '../teleop/wrist-camera-panels.js';
import { targetBadge } from './teleop-menu.js';
import { createMobileSheet, mobileDevice, mobileWorkspace } from './mobile-layout.js';
import { edgeViewport, observeScrollEdges } from './list.js';
import { createWorkspaceInformation } from './workspace-information.js';
import { motion } from './lite-motion.js';

import { glyph, icon, statusDot } from './lite-icons.js';
import { manifest } from '../scenes/downloads.js';

const scaleSlider = (id, value) =>
  `<label class="teleop-scale" for="${id}"><span>${msg.ui.scale} <output id="${id}-value" for="${id}">${scaleText(value)}</output></span><input id="${id}" class="range-detents" type="range" min="0.5" max="1.5" step="0.01" value="${value}" aria-label="${msg.ui.scale}" aria-valuetext="${scaleText(value)}" title="${msg.ui.scaleHint}"></label>`;
const thumbGrid = Array.from({ length: 81 }, (_, index) => {
  const x = (index % 9) - 4,
    y = Math.floor(index / 9) - 4;
  return `<span class="thumb-mark${x === 0 || y === 0 ? ' axis' : ''}${x === 0 && y === 0 ? ' center' : ''}" data-x="${x / 4}" data-y="${y / 4}" style="left:${(x + 4) * 12.5}%;top:${(4 - y) * 12.5}%"></span>`;
}).join('');
function keyboardGuide() {
  const labels = msg.ui;
  const rows = [labels.move, labels.rotate].flatMap((action) =>
    ['X', 'Y', 'Z'].map((axis) => `${action} ${axis}`),
  );
  const axes = rows
    .map(
      (label, i) =>
        `<tr><th scope="row">${label}</th>${handKeys.map((keys) => `<td>${key(keys[2 * i])}</td><td>${key(keys[2 * i + 1])}</td>`).join('')}</tr>`,
    )
    .join('');
  const sides = [msg.common.left, msg.common.right]
    .map((side, i) => `<th colspan="2" scope="colgroup"><b>${i ? 'R' : 'L'}</b> ${side}</th>`)
    .join('');
  const grip = handKeys
    .map((keys, side) => `<td colspan="2">${key(keys.at(-1))}<span data-grip-state="${side}"></span></td>`)
    .join('');
  return `<section class="keyboard-guide" aria-label="${labels.fullKeyboard}">
    <table><thead><tr><th rowspan="2" scope="col">${labels.worldAxes}</th>${sides}</tr>
      <tr><th>−</th><th>+</th><th>−</th><th>+</th></tr></thead>
      <tbody>${axes}<tr><th scope="row">${labels.toggleGrip}</th>${grip}</tr></tbody></table>
    <div>${labels.axisDirections}</div>
    <div>${labels.tapStep} · ${tap.mm} mm / ${tap.degrees}°</div>
    <div>${labels.holdSpeed(hold.delay)} · ${hold.mm} mm/s / ${hold.degrees}°/s</div>
  </section>`;
}

function mountCatalogDialog(root, catalogPanel, dock) {
  const catalogDialog = document.createElement('dialog');
  catalogDialog.className = 'mobile-catalog';
  catalogDialog.setAttribute('aria-labelledby', 'catalog-heading');
  catalogPanel.querySelector('h2').id = 'catalog-heading';
  const opener = document.createElement('button');
  opener.className = 'mobile-catalog-open';
  opener.innerHTML = glyph(AllApplication, 22);
  opener.setAttribute('aria-label', msg.ui.catalog);
  opener.setAttribute('aria-haspopup', 'dialog');
  const close = document.createElement('button');
  close.innerHTML = glyph(Close, 20);
  close.setAttribute('aria-label', msg.ui.collapseCatalog);
  catalogDialog.append(close);
  root.append(opener, catalogDialog);
  const modal = bindDialog(catalogDialog, dismiss);
  async function dismiss() {
    if (!catalogDialog.open || catalogDialog.inert) return;
    await modal.close();
    dock.before(catalogPanel);
    catalogPanel.inert = false;
  }
  opener.onclick = () => {
    catalogDialog.append(catalogPanel);
    catalogPanel.inert = false;
    modal.open(opener);
  };
  close.onclick = dismiss;
  catalogDialog.addEventListener('click', (event) => {
    if (event.target.closest('a')) dismiss();
  });
  mobileWorkspace.addEventListener('change', dismiss);
  return dismiss;
}

export function createUI(actions, { standalone = true } = {}) {
  const root = document.createElement('div');
  root.id = 'playground';
  const catalogContent = `<div class="catalog-scroll">${catalog.map((group) => `<details class="catalog-group" open><summary>${group.title}${icon('up', 16)}</summary><div class="catalog-items">${group.items.map((item) => `<button class="catalog-item" data-scene="${item.id}" title="${item.title}" type="button"><span class="catalog-number">${item.number}</span><span class="catalog-label">${item.title}</span>${featureTags(item)}</button>`).join('')}</div></details>`).join('')}</div>`;
  root.innerHTML = `<aside class="left-panels" aria-label="${msg.ui.environment}">
    <button type="button" class="catalog-summary glass" aria-expanded="false" aria-controls="example-browser" title="${msg.ui.expandCatalog}" inert>
      <strong></strong>${glyph(LeftBar, 22)}<span class="catalog-abstract"></span>
    </button>
    <div class="example-browser panel" id="example-browser">
      <button type="button" class="catalog-toggle" aria-expanded="true" aria-label="${msg.ui.collapseCatalog}" title="${msg.ui.collapseCatalog}" aria-controls="example-browser">${glyph(LeftBar, 22)}</button>
    <nav id="example-catalog" class="catalog glass panel" aria-label="${msg.ui.catalog}"><h2>${msg.ui.examples}</h2>
    <div class="catalog-tools">
      <button type="button" class="catalog-pin" aria-label="${msg.sidebar.dockCatalog}" title="${msg.sidebar.dockCatalog}">${glyph(Pin, 20)}</button>
      <button type="button" class="catalog-close" aria-label="${msg.createMode.close}">${glyph(Close, 19)}</button>
    </div>
    ${edgeViewport('catalog-viewport', catalogContent)}</nav>${edgeViewport('example-viewport', '<section class="example-dock"></section>')}<button type="button" class="catalog-picker" aria-controls="example-catalog" aria-label="${msg.ui.catalog}">${glyph(AllApplication, 19)}${msg.ui.examples}${icon('down', 15)}</button></div></aside>
    <aside id="workspace-panels" class="right-panels mobile-sheet-panels" aria-label="${msg.ui.details}"><section id="interaction" class="glass panel"></section><section id="detail" class="glass panel"></section></aside>
    <div id="scene-state" class="scene-state" role="status" aria-live="polite"></div><div id="toast" role="status" aria-live="polite"></div>`;
  const loadingScreen = document.getElementById('loading-screen') || createLoadingScreen();
  root.insertBefore(loadingScreen, root.querySelector('#scene-state'));
  document.body.append(root);
  if (standalone) root.prepend(createBrand());
  const overlays = createUIOverlays(root);
  let definition,
    selection = 0;
  const sceneCleanups = [];
  let current = entries[0],
    method = null,
    grippers = true,
    ready = false,
    activeSide = 0;
  let xrSession = {},
    teleopRobot,
    finishTeleop;
  const interaction = root.querySelector('#interaction'),
    detail = root.querySelector('#detail'),
    sceneState = root.querySelector('#scene-state');
  const rightPanels = root.querySelector('.right-panels');
  const sheet = standalone ? null : createMobileSheet(root, rightPanels);
  const narrow = () => !standalone && mobileWorkspace.matches;
  const readOnly = !standalone && mobileDevice;
  const releaseSidebarBottom = anchorSidebarBottom(rightPanels);
  const leftPanels = root.querySelector('.left-panels');
  const wristCameras = createWristCameraPanels(root, leftPanels, rightPanels, actions.redrawWristCameras);
  const summary = leftPanels.querySelector('.catalog-summary');
  const catalogPanel = leftPanels.querySelector('.catalog');
  const dock = leftPanels.querySelector('.example-dock');
  observeScrollEdges(dock);
  mountCatalogFold(root, leftPanels, summary);
  function renderSummary(entry) {
    summary.querySelector('strong').textContent = entry.title;
    summary.querySelector('.catalog-abstract').textContent = entry.summary || '';
    summary.querySelector('.feature-support')?.remove();
    summary
      .querySelector('.catalog-abstract')
      .insertAdjacentHTML('beforebegin', featureTags(entry, { labels: true }));
    for (const tag of summary.querySelectorAll('.feature-tag')) tag.removeAttribute('tabindex');
    summary.title = msg.ui.expandCatalog;
    const toggle = leftPanels.querySelector('.catalog-toggle');
    toggle.setAttribute('aria-label', (toggle.title = msg.ui.collapseCatalog));
  }
  const dismissCatalog =
    !standalone && !readOnly ? mountCatalogDialog(root, catalogPanel, dock.parentElement) : null;
  const catalogueList = leftPanels.querySelector('.catalog-scroll');
  observeScrollEdges(catalogueList);
  const information = createWorkspaceInformation(leftPanels);
  const sidebar = createSidebarResize(root, rightPanels);
  const closeList = standalone
    ? null
    : mountExampleSidebar(root, leftPanels, rightPanels, catalogPanel, mobileWorkspace);
  let sidebarLayout = 'default';
  const progressBar = loadingScreen.querySelector('.loading-progress');
  const progressNumber = loadingProgress(progressBar);
  let loadingSteps = [],
    loadingShown = false;
  let loadingResources = new Map(),
    progressFrame = 0;
  root
    .querySelectorAll('.catalog-group summary')
    .forEach((summary) => summary.setAttribute('aria-expanded', String(summary.parentElement.open)));
  const state = {
    grips: [false, false],
    pinch: [false, false],
    wrap: [false, false],
    thumbs: [
      [0, 0],
      [0, 0],
    ],
    backend: 'KeyIK',
    handle: 'mixed',
    fullKeyboard: false,
  };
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
  let thumbFrame = 0,
    thumbTime = 0;
  let toastTimer;
  const layoutAnimations = new WeakMap();
  const measuringLayout = new Set();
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
    loadingShown = false;
    cancelAnimationFrame(progressFrame);
    progressFrame = 0;
    document.body.classList.add('is-loading');
    showLoadingPhase(loadingScreen, steps);
  }
  function loading(steps, immediate = false) {
    setReady(false);
    loadingSteps = steps.map((step) => ({ value: 0, ...step }));
    const size = (step) => step.resources.reduce((sum, key) => sum + manifest[key].size, 0);
    loadingSteps.sort((a, b) => {
      if (a.id === 'ready' || b.id === 'ready') return Number(a.id === 'ready') - Number(b.id === 'ready');
      return size(a) - size(b);
    });
    loadingResources = new Map(
      steps
        .flatMap((step) => step.resources)
        .map((key) => [key, { size: manifest[key].size, loaded: 0, cached: null }]),
    );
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
    if (immediate) showLoading();
    else renderProgress();
  }
  function showLoading() {
    cancelAnimationFrame(progressFrame);
    const cached = (step) =>
      step.resources.length > 0 && step.resources.every((key) => loadingResources.get(key).cached === true);
    const rows = new Map(
      [...loadingScreen.querySelector('ol').children].map((row) => [row.dataset.step, row]),
    );
    loadingSteps.sort((a, b) => Number(cached(b)) - Number(cached(a)));
    loadingScreen.querySelector('ol').append(...loadingSteps.map(({ id }) => rows.get(id)));
    loadingShown = true;
    document.body.classList.add('is-loading');
    setLoadingScreenVisible(loadingScreen, true);
    renderProgress();
  }
  function progress(id, status) {
    const step = loadingSteps.find((entry) => entry.id === id);
    if (!step) return;
    step.value =
      typeof status === 'number' ? Math.min(1, Math.max(0, status)) : status === 'done' ? 1 : step.value;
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
    let total = 0,
      received = 0;
    for (const file of loadingResources.values()) {
      if (file.cached) continue;
      total += file.size;
      received += file.loaded;
    }
    const initialized = loadingSteps.reduce((sum, step) => sum + step.value, 0) / loadingSteps.length;
    const downloadBudget = total ? 0.7 : 0;
    const actual = Math.min(
      99,
      (downloadBudget * (total ? received / total : 0) + (1 - downloadBudget) * initialized) * 100,
    );
    if (loadingShown && !complete) progressNumber.set(actual);
    progressBar.setAttribute(
      'aria-valuetext',
      msg.ui.progress(
        received,
        total,
        loadingSteps.filter((step) => step.value === 1).length,
        loadingSteps.length,
      ),
    );
    progressBar.dataset.loaded = received;
    progressBar.dataset.total = total;
    const list = loadingScreen.querySelector('ol');
    const current = updateLoadingSteps(
      list.children,
      loadingSteps.map(({ value }) => value === 1),
      { allPending: true },
    );
    list.style.transform = `translateY(-${Math.max(0, (current < 0 ? loadingSteps.length - 1 : current) - 2) * 28}px)`;
    const status = loadingScreen.querySelector('.loading-status');
    const pending = loadingSteps.filter((step) => step.value < 1);
    const message = pending.length
      ? msg.ui.preparing(pending.map((step) => step.label).join(msg.common.separator))
      : msg.ui.ready;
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
    pendingHome?.node.remove();
    pendingHome = null;
    dismissCatalog?.();
    selection++;
    information.close();
    sceneCleanups.splice(0).forEach((release) => release());
    setReady(false);
    loaded(false, { reveal: false });
    void endDemo();
    demoPending(false);
    method = null;
    root.querySelectorAll('[aria-current="true"][data-scene]').forEach((item) => {
      item.classList.remove('active');
      item.removeAttribute('aria-current');
    });
  }
  function setExploreURL(url) {
    const link = document.createElement('a');
    link.className = 'catalog-item catalog-explore';
    link.href = url;
    link.dataset.exploreLink = '';
    link.innerHTML = `<span class="icon" aria-hidden="true">${Compass({ size: 20, theme: 'outline', strokeWidth: 3, fill: 'currentColor' })}</span>${msg.ui.explore}`;
    if (!readOnly) attachProjects(catalogPanel, catalogueList, actions.select, toast);
    const links = document.createElement('div');
    links.className = 'catalog-destinations';
    links.append(link);
    if (!readOnly) links.append(catalogueList.querySelector('[data-workshop-link]'));
    catalogueList.prepend(links);
  }
  function error(text) {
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
    if (!before || Math.abs(before - after) < 0.5 || motion.reduced()) {
      onFinish?.();
      return;
    }
    const animation = element.animate([{ height: `${before}px` }, { height: `${after}px` }], motion.resize);
    layoutAnimations.set(element, animation);
    const clear = () => {
      if (layoutAnimations.get(element) !== animation) return false;
      layoutAnimations.delete(element);
      return true;
    };
    void animation.finished.then(() => {
      if (clear()) onFinish?.();
    }, clear);
  }
  function animateLayout(elements, update) {
    if (motion.reduced()) {
      for (const element of elements) {
        layoutAnimations.get(element)?.cancel();
        layoutAnimations.delete(element);
      }
      update();
      return;
    }
    const changing = elements.filter((element) => !measuringLayout.has(element));
    if (!changing.length) {
      update();
      return;
    }
    const scroll = changing.some((element) => rightPanels.contains(element))
      ? rightPanels.scrollTop
      : undefined;
    const before = changing.map((element) => element.getBoundingClientRect().height);
    changing.forEach((element) => {
      measuringLayout.add(element);
      layoutAnimations.get(element)?.cancel();
      layoutAnimations.delete(element);
    });
    try {
      update();
      const after = changing.map((element) => element.getBoundingClientRect().height);
      changing.forEach((element, i) => animateHeight(element, before[i], after[i]));
      if (scroll !== undefined && scroll !== rightPanels.scrollTop) rightPanels.scrollTop = scroll;
    } finally {
      changing.forEach((element) => measuringLayout.delete(element));
    }
  }
  function animatePanel(element, content, update = () => {}) {
    const panel = element === interaction && teleopRobot && !narrow() ? rightPanels : element;
    animateLayout([panel], () => {
      element.innerHTML = content;
      update();
    });
  }
  function animateInteraction(element, content, update = () => {}) {
    const focused = element.contains(document.activeElement);
    const copy = msg.createMode;
    const name = copy.methods[method === 'vr' ? 'vr-setup' : method];
    const header = '<header class="teleop-heading"><h1></h1></header>';
    const footer = sessionEndButton(copy.endTeleop, 'data-action="end-teleop"');
    const body = teleopRobot ? header + '<div class="teleop-body">' + content + '</div>' + footer : content;
    animatePanel(element, body, () => {
      if (teleopRobot)
        element.querySelector('h1').append(copy.controlling(name), ' ', targetBadge(teleopRobot));
      element.classList.toggle('xr-session', method === 'vr');
      if (method !== 'phone') element.classList.remove('phone-session', 'phone-pairing');
      update();
    });
    if (!motion.reduced() && element.clientHeight) {
      element.scrollTop = 0;
      for (const child of element.children) {
        child.animate(
          [
            { opacity: 0, translate: method ? '10px 0' : '-10px 0' },
            { opacity: 1, translate: '0 0' },
          ],
          motion.panel,
        );
      }
    }
    if (focused && !measuringLayout.has(element) && !element.contains(document.activeElement)) focusMethod();
  }
  function focusMethod() {
    const target = interaction.querySelector('h1, h2') || interaction.querySelector('button');
    if (!target) return;
    if (target.matches('h1, h2')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    const reveal = () => {
      if (document.activeElement === target)
        target.scrollIntoView({ block: 'nearest', behavior: motion.reduced() ? 'instant' : 'smooth' });
    };
    const animation = layoutAnimations.get(interaction);
    if (animation) void animation.finished.then(reveal, () => {});
    else reveal();
  }
  function configureTeleop(value, host, connected) {
    function populate(element, content, update) {
      element.innerHTML = content;
      update?.();
    }
    if (value === 'phone') {
      actions.renderPhone(host, { animatePanel: populate, connected });
      return actions.stopPhone;
    }
    actions.renderXR(host, {
      animatePanel: populate,
      toast,
      connected(device) {
        xrSession = device;
        connected();
      },
    });
    return actions.stopXR;
  }
  function endTeleop() {
    clearPressed();
    actions.stopXR();
    actions.stopPhone();
    actions.stopGesture();
    teleopRobot = finishTeleop = method = null;
    actions.method(null);
    interaction.classList.remove('phone-session', 'phone-pairing', 'xr-session');
    interaction.replaceChildren();
  }
  function startTeleop(value, robot, finish) {
    teleopRobot = robot;
    finishTeleop = finish;
    method = value;
    actions.method(method);
    renderInteraction();
  }
  function renderXRStatus() {
    const status = root.querySelector('#xr-status');
    if (!status) return;
    const trackingStates = {
      enabled: [msg.ui.enabled, 'green'],
      disabled: [msg.ui.disabled, 'blue'],
      waiting: [msg.ui.waiting, 'blue'],
      paused: [msg.ui.paused, 'yellow'],
      stale: [msg.ui.noData, 'yellow'],
      disconnected: [msg.ui.disabled, 'red'],
    };
    const [tracking, color] = trackingStates[xrSession.tracking] || trackingStates.waiting;
    root.querySelector('#xr-session-name').textContent = xrSession.name || msg.ui.headset;
    root.querySelector('#xr-session-serial').textContent = xrSession.serial || '';
    status.innerHTML = `<span>${xrSession.connected ? msg.ui.usbConnected : msg.ui.usbDisconnected}${statusDot(xrSession.connected ? 'green' : 'red')}</span><span>${tracking}${statusDot(color)}</span>`;
    interaction.querySelectorAll('#xr-scale,[data-action^="xr-mapping-"]').forEach((element) => {
      element.disabled = !xrSession.connected;
    });
    status.title = xrSession.detail || '';
    status.setAttribute(
      'aria-label',
      `${xrSession.connected ? msg.ui.usbConnected : msg.ui.usbDisconnected} · ${tracking} · ${xrSession.detail || ''}`,
    );
  }
  function demoPanel(loading = false) {
    let panel = root.querySelector('#demo-panel');
    if (panel) return panel;
    clearPressed();
    closeList?.();
    information.close();
    panel = document.createElement('aside');
    panel.id = 'demo-panel';
    panel.className = `glass panel demo-panel${loading ? ' demo-loading' : ''}`;
    panel.setAttribute('aria-label', loading ? msg.ui.prepareDemo : msg.demo.xrTitle);
    const demoPanels = document.createElement('div');
    demoPanels.id = 'demo-panels';
    demoPanels.className = 'demo-panels mobile-sheet-panels';
    demoPanels.append(panel);
    document.body.classList.add('is-demo');
    rightPanels.inert = true;
    root.append(demoPanels);
    sheet?.setPanel(demoPanels);
    sidebar.setPanel(panel);
    return panel;
  }
  function prepareDemo() {
    const panel = demoPanel(true);
    panel.innerHTML = `${loadingProgressMarkup(msg.ui.progressDemo)}<h1>${msg.ui.preparingDemo}</h1><ol>${loadingStepRows([msg.ui.recording, msg.ui.model, msg.loading.ready].map((label) => ({ label })))}</ol>`;
  }
  function demoProgress(percent, steps) {
    const panel = root.querySelector('.demo-loading');
    if (!panel) return;
    loadingProgress(panel.querySelector('.loading-progress')).set(percent);
    updateLoadingSteps(
      panel.querySelector('ol').children,
      [0, 1, 2].map((i) => Boolean(steps[i])),
      { allPending: true },
    );
  }
  function beginDemo() {
    const panel = demoPanel();
    panel.classList.remove('demo-loading');
    panel.setAttribute('aria-label', msg.demo.xrTitle);
    sidebar.refresh();
    return panel;
  }
  async function endDemo(animate = false) {
    const drawer = root.querySelector('#demo-panels');
    if (!drawer) {
      leftPanels.inert = false;
      return;
    }
    const playback = root.querySelector('.demo-playback');
    if (animate && !motion.reduced()) {
      drawer.inert = true;
      if (playback) playback.inert = true;
      const panel = narrow() ? drawer : drawer.querySelector('#demo-panel');
      const slide = panel.getAnimations().find((a) => a.transitionProperty === 'translate');
      if (slide) await slide.finished.catch(() => {});
      if (!drawer.isConnected) return;
    }
    wristCameras.setDemoPanel(null);
    document.body.classList.remove('is-demo');
    leftPanels.inert = false;
    sheet?.setPanel(rightPanels);
    drawer.remove();
    playback?.remove();
    sidebar.setPanel(rightPanels);
  }
  function demoPending(value) {
    if (value) clearPressed();
    leftPanels.inert = value || document.body.classList.contains('is-demo');
    rightPanels.inert = value || document.body.matches('.is-demo, .is-loading, .is-switching');
    root.querySelectorAll('[data-action="demo"]').forEach((button) => {
      button.disabled = value;
      button.setAttribute('aria-busy', String(value));
    });
  }
  function renderInteraction() {
    const disabled = !method || current.teleop === false || readOnly;
    if (!interaction.hasAttribute('role')) interaction.hidden = disabled;
    if (disabled) {
      interaction.replaceChildren();
      return;
    }
    if (method === 'gesture') {
      actions.renderGesture(interaction, {
        animatePanel: animateInteraction,
        keys: gestureKeys,
        scaleSlider: () => scaleSlider('gesture-scale', actions.gestureScale()),
        updateKeys: updateGestureKeys,
      });
      return;
    }
    if (method === 'phone') {
      actions.renderPhone(interaction, {
        animatePanel: animateInteraction,
        disconnected(reason) {
          finishTeleop();
          if (reason) toast(reason);
        },
      });
      return;
    }
    if (standalone && method === 'vr-setup') {
      actions.renderXR(interaction, { animatePanel: animateInteraction, toast });
      return;
    }
    if (method === 'vr') {
      const mapping = actions.xrMapping(),
        relative = mapping === 'relative';
      const modes = `<h3 class="xr-mapping-title">${msg.ui.mapping}</h3><div class="segmented xr-mapping" role="group" aria-label="${msg.ui.mappingMode}">${[
        ['relative', 'cones', msg.ui.relative],
        ['absolute', 'coordinate-system', msg.ui.absolute],
      ]
        .map(([value, symbol, label]) =>
          button(
            `xr-mapping-${value}`,
            `${icon(symbol, 30)}<span>${label}</span>`,
            mapping === value ? 'selected' : '',
            `aria-pressed="${mapping === value}"`,
          ),
        )
        .join('')}</div>`;
      const previews = grippers
        ? `<div class="xr-pose-previews" id="xr-pose-previews">${['L', 'R'].map((label, side) => `<div class="xr-pose-preview" data-xr-side="${side}" data-tracked="false" data-enabled="false"><strong>${label}</strong><span class="xr-pose-state" data-waiting="${msg.xr.awaitController}" data-holding="${msg.xr.holding}" data-active="${msg.xr.controlling}"><span class="xr-pose-position" title="${msg.ui.coordinates}"></span></span></div>`).join('')}</div>`
        : '';
      const controls = relative
        ? `${previews}<div class="hint xr-relative-hint">${icon('command', 25)}<span>${grippers ? `${msg.ui.gripHint}<br>${msg.ui.disableHint}` : `${msg.ui.controllerHint}<br>${msg.ui.gestureHint}`}</span></div>`
        : scaleSlider('xr-scale', actions.xrScale());
      animateInteraction(
        interaction,
        `<p>${msg.ui.headsetHint}</p><div class="xr-session-device"><div class="xr-session-name"><strong id="xr-session-name"></strong><small id="xr-session-serial"></small></div><div id="xr-status" role="status" aria-live="polite"></div></div>${modes}${controls}`,
        () => {
          renderXRStatus();
          actions.renderXRPreview(interaction.querySelector('#xr-pose-previews'));
        },
      );
      return;
    }
    const header = `<label class="keyboard-switch"><span>${msg.ui.fullKeyboard}</span>${switchInput('full-keyboard', state.fullKeyboard)}</label>`;
    if (state.fullKeyboard) {
      animateInteraction(interaction, header + keyboardGuide(), updateMouse);
      return;
    }
    const handles = `<div class="hint">${icon('mouse', 25)}<span id="handle-hint"></span></div><div class="segmented choice-group handle-mode" aria-label="${msg.ui.gizmo}">${[
      ['mixed', msg.ui.mixed, 'R + T'],
      ['translate', msg.ui.move, 'T'],
      ['rotate', msg.ui.rotate, 'R'],
    ]
      .map(([mode, label, shortcut]) =>
        button(
          mode,
          `<strong>${label}</strong><small>${shortcut}</small>`,
          state.handle === mode ? 'selected' : '',
          `aria-pressed="${state.handle === mode}"`,
        ),
      )
      .join(
        '',
      )}</div><div class="hint">${icon('command', 25)}<span>${msg.ui.shortcutsPrefix}<br>${msg.ui.shortcutsSuffix}</span></div>`;
    const grips = teleopGripControls('grip');
    const fingers = `<div class="segmented choice-group side-switch">${[0, 1].map((side) => button(`side-${side}`, `${key(side ? 'E' : 'Q')}<span class="side-label">${icon('palm', 24)}<strong>${side ? msg.common.rightHand : msg.common.leftHand}</strong></span>`, activeSide === side ? 'selected' : '')).join('')}</div><div class="grip-controls finger-controls">${button('pinch', `${key('␣')}<strong>${msg.ui.pinch}</strong>`, state.pinch[activeSide] ? 'selected' : '')}${button('wrap', `${key('F')}<strong>${msg.ui.grip}</strong>`, state.wrap[activeSide] ? 'selected' : '')}</div><div class="thumb-control"><div><div class="wasd">${key('W')}<div>${key('A')}${key('S')}${key('D')}</div></div><strong>${msg.ui.thumb}</strong></div><div class="joystick" role="slider" tabindex="0" aria-label="${msg.ui.thumbHint}" aria-valuemin="-1" aria-valuemax="1" aria-valuenow="0"><div class="thumb-field" aria-hidden="true">${thumbGrid}</div><span class="thumb-dot" aria-hidden="true"></span></div></div>`;
    animateInteraction(interaction, `${header}${handles}${grippers ? grips : fingers}`, updateMouse);
    const joystick = interaction.querySelector('.joystick');
    if (joystick) {
      const move = (event) => {
        const box = joystick.getBoundingClientRect();
        const xy = [
          Math.max(-1, Math.min(1, ((event.clientX - box.x) / box.width - 0.5) / 0.38)),
          Math.max(-1, Math.min(1, (0.5 - (event.clientY - box.y) / box.height) / 0.38)),
        ];
        state.thumbs[activeSide] = xy;
        updateThumb();
        actions.hand(activeSide, state);
      };
      joystick.onpointerdown = (event) => {
        if (event.button !== 0) return;
        clearPressed();
        joystick.focus({ preventScroll: true });
        joystick.setPointerCapture(event.pointerId);
        move(event);
      };
      joystick.onpointermove = (event) => {
        if (joystick.hasPointerCapture(event.pointerId)) move(event);
      };
      joystick.onpointerup = (event) => {
        if (joystick.hasPointerCapture(event.pointerId)) joystick.releasePointerCapture(event.pointerId);
      };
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
    interaction.querySelectorAll('[data-grip-state]').forEach((el) => {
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
    const selected = {
      mixed: state.handle === 'mixed',
      translate: state.handle === 'translate',
      rotate: state.handle === 'rotate',
      'side-0': activeSide === 0,
      'side-1': activeSide === 1,
      pinch: state.pinch[activeSide],
      wrap: state.wrap[activeSide],
    };
    interaction.querySelectorAll('[data-action]').forEach((element) => {
      if (!(element.dataset.action in selected)) return;
      element.classList.toggle('selected', selected[element.dataset.action]);
      element.setAttribute('aria-pressed', String(selected[element.dataset.action]));
    });
    const hint = interaction.querySelector('#handle-hint');
    if (hint)
      hint.textContent =
        state.handle === 'mixed'
          ? msg.ui.dragHint
          : msg.ui.drag((state.handle === 'rotate' ? msg.ui.rotate : msg.ui.move).toLowerCase());
    updateThumb();
    updatePressed();
  }
  function updateThumb() {
    const [x, y] = state.thumbs[activeSide];
    const dot = interaction.querySelector('.thumb-dot');
    if (dot) {
      dot.style.left = `${50 + x * 38}%`;
      dot.style.top = `${50 - y * 38}%`;
    }
    interaction.querySelectorAll('.thumb-mark').forEach((mark) => {
      const distance = (Number(mark.dataset.x) - x) ** 2 + (Number(mark.dataset.y) - y) ** 2;
      const proximity = Math.exp(-distance / 0.3);
      mark.style.setProperty('--dot-size', `${1.5 + proximity * 3.2}px`);
      mark.style.opacity = (mark.classList.contains('axis') ? 0.54 : 0.16) + proximity * 0.22;
    });
    interaction.querySelector('.joystick')?.setAttribute('aria-valuenow', String(x));
    interaction
      .querySelector('.joystick')
      ?.setAttribute('aria-valuetext', msg.ui.thumbPosition(Math.round(x * 100), Math.round(y * 100)));
  }
  function updatePressed() {
    interaction
      .querySelectorAll('[data-key]')
      .forEach((el) => el.classList.toggle('is-pressed', pressed.has(el.dataset.key)));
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
    state.thumbs = [
      [0, 0],
      [0, 0],
    ];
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
    pressed.forEach((code) =>
      directions[code]?.forEach((v, i) => {
        delta[i] += v;
      }),
    );
    if (![...pressed].some((code) => directions[code])) return;
    const dt = Math.min((now - thumbTime) / 1000, 0.05);
    thumbTime = now;
    const scale = dt / Math.max(1, Math.hypot(...delta));
    moveThumb(delta[0] * scale, delta[1] * scale);
    thumbFrame = requestAnimationFrame(continueThumb);
  }
  function renderDetail() {
    const intro = sceneIntroduction(current, definition.intro, 'example-page');
    const staticPage = document.createElement('template');
    staticPage.innerHTML = intro;
    staticPage.content
      .querySelectorAll('[data-panel],[data-interactive],a[href^="#"]:not([href="#demo"]),button[data-run]')
      .forEach((node) => node.remove());
    const article = staticPage.content.querySelector('article');
    for (const title of article.querySelectorAll('h2,h3')) {
      if (!title.nextElementSibling || title.nextElementSibling.matches('h2,h3')) title.remove();
    }
    updateIntroduction(article);
    mountIcons(article);
    detail.replaceChildren(staticPage.content);
  }
  function setupTeleop(config) {
    state.backend = config.solver || 'KeyIK';
  }
  function setReady(value) {
    ready = value;
    wristCameras.setReady(value);
    if (!value) clearPressed();
    if (!detail.classList.contains('notebook-window'))
      detail.querySelectorAll('button,select,input').forEach((el) => {
        el.disabled = !value;
      });
    interaction.classList.toggle('preparing', !value);
    if (method === 'gesture') updateGestureKeys(actions.gestureSide());
    if (method === 'mouse') updateTeleopGrips(interaction, state.grips, true, ready);
  }
  function prepareSceneLayout(
    id,
    workspace = sceneEntry(id)?.workspace && !readOnly,
    entry = sceneEntry(id),
  ) {
    const studio = !!entry?.studio;
    const notebook = !!(workspace || studio);
    document.body.classList.toggle('is-notebook', notebook);
    document.body.classList.toggle('is-studio', studio);
    document.body.classList.toggle('is-authoring', notebook);
    const layout = notebook ? 'authoring' : 'default';
    if (layout !== sidebarLayout) sidebar.reset();
    sidebarLayout = layout;
    if (entry) information.render(entry);
  }
  let pendingHome;
  function previewHome(entry) {
    const node = document.createElement('section');
    node.className = 'glass panel';
    node.id = 'example-page';
    node.inert = true;
    node.innerHTML = sceneIntroduction(entry, '');
    const pending = { node };
    pendingHome = pending;
    dock.replaceChildren(node);
    dock.scrollTop = 0;
    void Promise.all([
      import('../workspace/project.js').then((module) => module.readIntroduction(entry, { workspace: true })),
      import('./home.js'),
    ])
      .then(([{ intro, css }, { renderHome }]) => {
        if (pendingHome !== pending || !node.isConnected || !intro) return;
        pending.guide = renderHome(node, entry, intro, null, css);
        pending.css = css;
        if (!node.querySelector('img,video,source,audio')) pending.source = intro;
        if (!motion.reduced())
          node.querySelector('article').animate(
            [
              { opacity: 0, translate: '0 5px' },
              { opacity: 1, translate: '0 0' },
            ],
            motion.panel,
          );
      })
      .catch(() => {});
  }
  function select(entry, cleanup, preload) {
    const id = entry.id;
    renderSummary(entry);
    pendingHome?.node.remove();
    pendingHome = null;
    if (preload && !narrow()) previewHome(entry);
    dismissCatalog?.();
    closeList?.();
    if (cleanup) sceneCleanups.push(cleanup);
    if (id.startsWith('W_'))
      catalogueList.querySelector('[data-scene="' + id + '"]')?.scrollIntoView({ block: 'nearest' });
    selection++;
    root.querySelectorAll('[data-scene]').forEach((el) => {
      const selected = el.dataset.scene === id;
      el.classList.toggle('active', selected);
      setCurrent(el, selected);
    });
  }
  async function scenePanel(sceneModule, workspace, entry) {
    const generation = selection;
    const authoring = workspace || entry.lab;
    const page = await sceneModule;
    return (mount) => {
      if (generation !== selection) return;
      overlays.close();
      sceneCleanups.splice(0).forEach((release) => release());
      prepareSceneLayout(entry.id, workspace, entry);
      detail.hidden = false;
      interaction.classList.remove('studio-intro');
      detail.classList.remove('notebook-window', 'is-running');
      definition = page;
      sceneState.innerHTML = '';
      releaseSidebarBottom();
      rightPanels.scrollTop = 0;
      sheet?.reset();
      ready = false;
      current = entry;
      resetHands();
      interaction.hidden = false;
      if (authoring) {
        interaction.replaceChildren();
        detail.replaceChildren();
      } else {
        renderInteraction();
        renderDetail();
      }
      mount?.(detail);
      sheet?.measure();
    };
  }
  root.addEventListener('click', (event) => {
    const summary = event.target.closest('.catalog-group summary');
    if (summary) {
      event.preventDefault();
      const group = summary.parentElement,
        expanded = !group.open || summary.getAttribute('aria-expanded') !== 'true';
      summary.setAttribute('aria-expanded', String(expanded));
      if (motion.reduced()) {
        group.open = expanded;
        return;
      }
      const before = group.getBoundingClientRect().height;
      layoutAnimations.get(group)?.cancel();
      layoutAnimations.delete(group);
      group.open = expanded;
      const after = group.getBoundingClientRect().height;
      group.open = true;
      animateHeight(group, before, after, () => {
        group.open = expanded;
      });
      return;
    }
    const item = event.target.closest('[data-scene]');
    if (item) {
      dismissCatalog?.();
      closeList?.();
      actions.select(item.dataset.scene);
      return;
    }
    const el = event.target.closest(
      '[data-action], #example-page button[data-command], #example-page a[href="#demo"]',
    );
    if (!el || el.disabled) return;
    if (el.dataset.command) {
      const command = el.dataset.command;
      if (definition?.action?.(command, el, { state, command: actions.command })) return;
      if (command === 'objects') actions.command('reset', { objectsOnly: true });
      else if (command === 'open-hands') {
        resetHands();
        [0, 1].forEach((side) => actions.hand(side, state));
        updateMouse();
      } else actions.command(command);
      return;
    }
    if (el.matches('a[href="#demo"]') || el.dataset.action === 'demo') {
      event.preventDefault();
      actions.startDemo(current.id).catch((error) => toast(error.message));
      return;
    }
    const action = el.dataset.action;
    if (!action) return;
    if (el.hasAttribute('data-wrist-camera-side')) {
      wristCameras.toggle(Number(el.dataset.wristCameraSide));
      return;
    }
    if (action === 'end-teleop') return finishTeleop?.();
    if (action.startsWith('xr-mapping-')) {
      const value = action.slice('xr-mapping-'.length);
      if (actions.xrMapping() !== value) {
        actions.xrMapping(value);
        renderInteraction();
      }
      return;
    }
    if (action.startsWith('gesture-grip-') || action.startsWith('gesture-side-')) {
      gestureAction(action);
      return;
    }
    if (['mixed', 'translate', 'rotate'].includes(action)) {
      if (state.handle === action) return;
      state.handle = action;
      actions.handleMode(action);
      animateLayout([interaction], updateMouse);
      return;
    }
    if (action.startsWith('grip-')) {
      toggleGrip(Number(action.at(-1)));
      updateMouse();
      return;
    }
    if (action.startsWith('side-')) {
      clearPressed();
      activeSide = Number(action.at(-1));
      updateMouse();
      return;
    }
    if (action === 'pinch' || action === 'wrap') {
      state[action][activeSide] = !state[action][activeSide];
      actions.hand(activeSide, state);
      updateMouse();
      return;
    }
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
    if (target.name === 'wrist-camera-level') {
      wristCameras.setLevel(target.checked);
      return;
    }
    definition?.change?.(target, { state, root, command: actions.command });
    if (target.id === 'solver') {
      state.backend = target.value;
      actions.command('backend', { value: target.value });
    }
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
    if (
      event.defaultPrevented ||
      interaction.hidden ||
      readOnly ||
      current.teleop === false ||
      !['mouse', 'gesture'].includes(method) ||
      !ready ||
      rightPanels.inert ||
      document.activeElement.closest('input,select,textarea,[role="combobox"],[contenteditable="true"]') ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return;
    if (method === 'gesture') {
      const action = {
        KeyQ: 'gesture-grip-0',
        KeyE: 'gesture-grip-1',
        KeyW: `gesture-side-${1 - actions.gestureSide()}`,
      }[event.code];
      if (action && pressOnce(event)) gestureAction(action);
      return;
    }
    if (state.fullKeyboard) {
      if (paused || document.hidden || event.isComposing || !keyboard.has(event.code) || !pressOnce(event))
        return;
      keyboard.press(event.code);
      updatePressed();
      return;
    }
    if (event.code === 'Space' && document.activeElement.closest('button,a,summary,dialog')) return;
    const delta = !grippers && directions[event.code];
    let action = (
      grippers
        ? { KeyQ: 'grip-0', KeyE: 'grip-1' }
        : { KeyQ: 'side-0', KeyE: 'side-1', Space: 'pinch', KeyF: 'wrap' }
    )[event.code];
    if (!delta && !action && !['KeyR', 'KeyT'].includes(event.code)) return;
    if (!pressOnce(event)) return;
    if (event.code === 'KeyR' || event.code === 'KeyT')
      action =
        pressed.has('KeyR') && pressed.has('KeyT') ? 'mixed' : event.code === 'KeyR' ? 'rotate' : 'translate';
    if (action) interaction.querySelector(`[data-action="${action}"]`)?.click();
    if (delta) {
      moveThumb(delta[0] * 0.06, delta[1] * 0.06);
      if (!thumbFrame) {
        thumbTime = performance.now();
        thumbFrame = requestAnimationFrame(continueThumb);
      }
    }
    updatePressed();
  });
  window.addEventListener('keyup', (event) => {
    if (!pressed.delete(event.code)) return;
    keyboard.release(event.code);
    updatePressed();
  });
  window.addEventListener('blur', clearPressed);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearPressed();
  });
  root.addEventListener('focusin', ({ target }) => {
    if (target.matches('input,select,textarea,[role="combobox"],[contenteditable="true"]')) clearPressed();
  });
  window.addEventListener('languagechange', () => {
    renderSummary(current);
    for (const row of catalogueList.querySelectorAll('[data-scene]')) {
      row.querySelector('.catalog-label').textContent = sceneEntry(row.dataset.scene).title;
    }
    if (interaction.querySelector('.keyboard-guide')) renderInteraction();
  });
  function observe(status) {
    if (status.paused && !paused) clearPressed();
    paused = status.paused;
    const panel = root.querySelector('[data-example-panel]');
    if (panel) definition?.observe?.(status, { root, detail: panel, state });
    if (!current.workspace) information.observe(status);
  }
  const { configure: configureSimulation, observe: observeSimulation } = information;
  function authoringPanels() {
    const preview = pendingHome;
    pendingHome = null;
    return {
      interaction,
      detail,
      rightPanels,
      preview,
      ui: {
        toast,
        clearPressed,
        startTeleop,
        endTeleop,
        configureTeleop,
        setupTeleop,
        hasDemo: () => !!demoFor(current.id),
        solver: () => state.backend,
        progress,
        configureSimulation,
        observeSimulation,
        animateLayout,
        enhanceSelect: overlays.enhanceSelect,
      },
    };
  }
  return {
    wristCameras,
    holdInputs,
    authoringPanels,
    select,
    scenePanel,
    leave,
    setExploreURL,
    prepareSceneLayout,
    configureSimulation,
    observeSimulation,
    observe,
    setReady,
    toast,
    state,
    loadingPhase,
    loading,
    progress,
    resource,
    showLoading,
    loaded,
    cancelLoadingExit,
    error,
    beginDemo,
    prepareDemo,
    demoProgress,
    endDemo,
    demoPending,
    get teleopEnabled() {
      return current.teleop;
    },
    get method() {
      return readOnly || current.teleop === false ? null : method;
    },
    setMethod(value) {
      const focused = interaction.contains(document.activeElement);
      method = value;
      renderInteraction();
      if (focused && value) focusMethod();
    },
    setGrippers(value) {
      grippers = value;
      resetHands();
      if (ready && current.teleop) renderInteraction();
    },
    enterXR(device) {
      xrSession = device;
      method = 'vr';
      renderInteraction();
      rightPanels.scrollTo({ top: 0, behavior: motion.reduced() ? 'instant' : 'smooth' });
    },
    xrStatus(update) {
      if (method === 'vr' && update.connected === false && finishTeleop) return finishTeleop();
      if (Object.entries(update).every(([key, value]) => xrSession[key] === value)) return;
      Object.assign(xrSession, update);
      renderXRStatus();
    },
  };
}
