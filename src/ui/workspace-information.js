import { projectEnvironment } from '../workspace/config.js';
import Box from '@icon-park/svg/es/icons/Box';
import Caution from '@icon-park/svg/es/icons/Caution';
import Close from '@icon-park/svg/es/icons/Close';
import Experiment from '@icon-park/svg/es/icons/Experiment';
import Magic from '@icon-park/svg/es/icons/Magic';
import More from '@icon-park/svg/es/icons/More';
import Setting from '@icon-park/svg/es/icons/Setting';
import project from '../../package.json';
import { msg } from '../locales/index.js';
import { environmentVersions, notebookRuntimeEnvironment } from '../notebook/environment.js';
import { featureIcon } from '../scenes/features.js';
import { glyph } from './lite-icons.js';
import { createFocusBackdrop, renderFocusBackdrop } from './focus-backdrop.js';
import { createFocusMotion, focusGeometry, focusPose } from './focus-motion.js';
import { edgeViewport, observeScrollEdges, updateKeyedList } from './list.js';
import { mobileWorkspace } from './mobile-layout.js';

const build = __PLAYGROUND_BUILD__;
const sectionMarkup = (kind, symbol, title, extra = '') =>
  `<section class="workspace-info-section" data-info-section="${kind}" aria-labelledby="info-${kind}"><h3 id="info-${kind}"><span class="info-section-icon">${symbol}</span><span>${title}</span>${extra}</h3><div class="configuration-items"></div></section>`;
const metricsMarkup = () =>
  `<div class="simulation-metrics"><span><span>${msg.ui.duration}</span><strong data-config-time>—</strong></span><span class="simulation-rate">${glyph(Caution, 22)}<span class="simulation-rate-value"><span>${msg.ui.speed}</span><strong data-config-rate>—</strong></span></span></div>`;
const anchoredBounds = ({ offsetWidth: width, offsetHeight: height }) => ({
  left: 0,
  top: -height,
  width,
  height,
});

function runtimeEnvironment(entry) {
  if (entry.lab === 'video') return { label: msg.features.playback, physics: false };
  return { label: entry.workspace ? msg.engine.torque : msg.features.position, physics: true };
}

function simulationRows(entry, configuration) {
  const environment = runtimeEnvironment(entry);
  const rows = [
    [msg.ui.runMode, environment.label],
    ...(environment.physics
      ? [['MuJoCo', project.dependencies['@mujoco/mujoco'], 'https://mujoco.org/']]
      : []),
    ...(entry.engines?.includes('Jolt')
      ? [['Jolt', project.dependencies['jolt-physics'], 'https://jrouwe.github.io/JoltPhysics/']]
      : []),
  ];
  if (configuration)
    rows.push(
      [msg.ui.timestep, `${Number((configuration.timestep * 1000).toFixed(3))} ms`],
      [msg.ui.solver, configuration.solver],
      [msg.ui.integrator, configuration.integrator],
      [msg.ui.drive, configuration.drive],
    );
  return rows;
}

function simulationDuration(time) {
  if (!Number.isFinite(time)) return '—';
  if (time < 60) return `${time.toFixed(1)}s`;
  if (time < 3600) return `${Math.floor(time / 60)}m${String(Math.floor(time % 60)).padStart(2, '0')}s`;
  return `${Math.floor(time / 3600)}h${String(Math.floor((time % 3600) / 60)).padStart(2, '0')}m`;
}

function renderRows(section, items) {
  updateKeyedList(
    section.list,
    section.rows,
    items,
    ([name]) => name,
    ([name, value, url], previous) => {
      const tag = url ? 'a' : 'div';
      const row = previous?.localName === tag ? previous : document.createElement(tag);
      if (!row.children.length) {
        row.innerHTML = '<span></span><strong></strong>';
        if (url) {
          row.target = '_blank';
          row.rel = 'noreferrer';
        }
      }
      if (url && row.getAttribute('href') !== url) row.href = url;
      if (row.firstElementChild.textContent !== name) row.firstElementChild.textContent = name;
      if (row.lastElementChild.textContent !== value) row.lastElementChild.textContent = value;
      return row;
    },
  );
}

export function createWorkspaceInformation(leftPanels) {
  const element = document.createElement('div');
  element.className = 'workspace-information';
  element.dataset.languageGroup = 'ui';
  element.innerHTML = `<button type="button" class="workspace-info-trigger glass" aria-label="${msg.ui.runtimeDetails}" title="${msg.ui.runtimeDetails}" aria-expanded="false" aria-controls="workspace-info"></button>
    <section id="workspace-info" class="workspace-info" aria-labelledby="workspace-info-heading" hidden inert>
      <div class="workspace-info-surface glass" aria-hidden="true"></div>
      <div class="workspace-info-body">
        <header><h2 id="workspace-info-heading">${msg.ui.runtimeDetails}</h2><button type="button" class="workspace-info-close panel-close" aria-label="${msg.ui.closeRuntimeDetails}" title="${msg.ui.closeRuntimeDetails}">${glyph(Close)}</button></header>
        ${edgeViewport(
          'info-viewport',
          `<div class="workspace-info-content" tabindex="0">
          ${sectionMarkup('runtime', featureIcon('simulation'), msg.ui.simulation)}
          ${sectionMarkup('notebook', glyph(Experiment), msg.createMode.workspace, '<span class="configuration-packages"></span>')}
          ${sectionMarkup('build', glyph(Box), msg.ui.buildDetails)}
        </div>`,
        )}
      </div>
    </section>
    <div class="workspace-info-source" aria-hidden="true" hidden></div>`;
  leftPanels.after(element);
  const trigger = element.querySelector('button'),
    panel = element.querySelector('#workspace-info');
  const source = element.querySelector('.workspace-info-source');
  const close = panel.querySelector('.workspace-info-close');
  const backdrop = createFocusBackdrop();
  backdrop.hidden = true;
  element.prepend(backdrop);
  const scroll = panel.querySelector('.workspace-info-content');
  observeScrollEdges(scroll, panel.querySelector('header'));
  const sections = [...scroll.children].map((node) => ({
    node,
    symbol: node.querySelector('.info-section-icon'),
    list: node.querySelector('.configuration-items'),
    rows: new Map(),
  }));
  const [runtime, notebook, buildSection] = sections;
  runtime.list.insertAdjacentHTML('beforebegin', metricsMarkup());
  const metrics = runtime.list.previousElementSibling;
  const durationValue = metrics.querySelector('[data-config-time]');
  const rateValue = metrics.querySelector('[data-config-rate]');
  const rateBox = rateValue.closest('.simulation-rate');
  const notebookCount = notebook.node.querySelector('.configuration-packages');
  let entry,
    environment,
    open = false,
    restoreTriggerFocus = false;
  let panelBounds, viewportWidth, viewportHeight, targetPose;
  let sample,
    rate,
    status,
    warning = false,
    warningTimer;
  const transition = createFocusMotion(renderTransition, settleTransition);

  function renderTransition(position) {
    const geometry = focusGeometry(position);
    const { width, height, appearance } = geometry;
    panel.style.setProperty('--info-width', `${width}px`);
    panel.style.setProperty('--info-height', `${height}px`);
    panel.style.setProperty('--info-scale-x', width / panelBounds.width);
    panel.style.setProperty('--info-scale-y', height / panelBounds.height);
    panel.style.setProperty('--info-progress', appearance);
    panel.style.setProperty('--info-capsule-radius', `${height / 2}px`);
    source.style.translate = `calc(${width / 2}px - 50%) calc(50% - ${height / 2}px)`;
    source.style.setProperty('--info-icon-opacity', Math.max(0, 1 - appearance * 3));
    geometry.centerX = width / 2;
    geometry.centerY = -height / 2;
    renderFocusBackdrop(backdrop, geometry, viewportWidth, viewportHeight);
  }

  function settleTransition() {
    panel.hidden = backdrop.hidden = !open;
    source.hidden = true;
    for (const property of [
      '--info-width',
      '--info-height',
      '--info-scale-x',
      '--info-scale-y',
      '--info-progress',
      '--info-capsule-radius',
    ]) {
      panel.style.removeProperty(property);
    }
    if (!open) {
      if (restoreTriggerFocus && !element.hidden && !element.closest('[inert]'))
        trigger.focus({ preventScroll: true });
      restoreTriggerFocus = false;
    }
  }

  function measureTransition() {
    panelBounds = anchoredBounds(panel);
    viewportWidth = backdrop.clientWidth;
    viewportHeight = backdrop.clientHeight;
    return open ? focusPose(panelBounds, 1) : focusPose(anchoredBounds(trigger), 0);
  }

  const transitionObserver = new ResizeObserver(() => {
    if (panel.hidden || element.hidden) return;
    const previousWidth = viewportWidth,
      previousHeight = viewportHeight;
    const next = measureTransition();
    if (
      viewportWidth === previousWidth &&
      viewportHeight === previousHeight &&
      next.x === targetPose.x &&
      next.y === targetPose.y &&
      next.logWidth === targetPose.logWidth &&
      next.logHeight === targetPose.logHeight
    )
      return;
    targetPose = next;
    transition.retarget(next);
  });
  transitionObserver.observe(panel);
  transitionObserver.observe(backdrop);
  transitionObserver.observe(trigger);

  function renderBuild() {
    const time = new Intl.DateTimeFormat(document.documentElement.lang, {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(Date.parse(build.time));
    renderRows(buildSection, [
      [msg.ui.buildVersion, project.version],
      [msg.ui.buildMode, import.meta.env.MODE],
      [msg.ui.buildBase, import.meta.env.BASE_URL],
      [import.meta.env.DEV ? msg.ui.buildStarted : msg.ui.buildTime, time],
      [msg.ui.buildCommit, build.commit ?? msg.ui.buildUnavailable],
    ]);
  }

  function renderMetrics() {
    if (!open || !environment?.physics) return;
    const speed = status?.paused ? undefined : Number.isFinite(status?.rate) ? status.rate : rate;
    const duration = simulationDuration(status?.time),
      displayed = Number.isFinite(speed) ? speed.toFixed(1) : null;
    const speedText = displayed === null ? '—' : `${displayed}x`;
    if (durationValue.textContent !== duration) durationValue.textContent = duration;
    if (rateValue.textContent !== speedText) rateValue.textContent = speedText;
    const slow = displayed !== null && Number(displayed) < 1;
    if (slow === warning) return;
    warning = slow;
    clearTimeout(warningTimer);
    warningTimer = setTimeout(() => rateBox.classList.toggle('is-slow', slow), 500);
  }

  function resetMetrics() {
    sample = rate = status = undefined;
    clearTimeout(warningTimer);
    warning = false;
    rateBox.classList.remove('is-slow');
    renderMetrics();
  }

  function setOpen(value, restoreFocus = false) {
    if (open === value) return;
    const wasHidden = panel.hidden;
    const from = wasHidden && value ? focusPose(anchoredBounds(trigger), 0) : null;
    const focusPanel = value && document.activeElement === trigger;
    open = value;
    restoreTriggerFocus = !open && restoreFocus;
    panel.inert = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (element.hidden) return;
    panel.hidden = backdrop.hidden = source.hidden = false;
    if (focusPanel) close.focus({ preventScroll: true });
    if (open) renderMetrics();
    targetPose = measureTransition();
    if (from) transition.start(from, targetPose);
    else transition.retarget(targetPose, { push: true });
  }

  function renderRuntime(configuration) {
    renderRows(runtime, simulationRows(entry, configuration));
  }

  trigger.addEventListener('click', () => setOpen(!open));
  close.addEventListener('click', () => setOpen(false, true));
  document.addEventListener('pointerdown', ({ target }) => {
    if (open && !element.contains(target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    setOpen(false, element.contains(document.activeElement));
  });
  window.addEventListener('languagechange', renderBuild);
  function syncAvailability() {
    element.hidden = mobileWorkspace.matches;
    if (element.hidden) {
      setOpen(false);
      transition.stop();
      settleTransition();
    }
  }
  mobileWorkspace.addEventListener('change', syncAvailability);
  syncAvailability();
  renderBuild();

  return {
    render(next) {
      if (next === entry) return;
      entry = next;
      environment = runtimeEnvironment(entry);
      const physics = environment.physics;
      runtime.symbol.innerHTML = physics ? featureIcon('simulation') : glyph(Setting);
      runtime.symbol.nextElementSibling.textContent = physics ? msg.ui.simulation : msg.ui.configuration;
      metrics.hidden = !physics;
      renderRuntime();
      const poseModels =
        entry.lab === 'video' && entry.config.poseModels.map(([name, key]) => [name, msg.catalog[key]]);
      notebook.node.hidden = !(entry.workspace || entry.studio || poseModels);
      if (!notebook.node.hidden) {
        const studio = entry.studio || poseModels;
        const versions =
          poseModels ||
          environmentVersions(
            entry.workspace ? notebookRuntimeEnvironment(projectEnvironment(entry.config)) : entry.studio,
          );
        notebook.symbol.innerHTML = glyph(studio ? Magic : Experiment);
        notebook.symbol.nextElementSibling.textContent = studio
          ? msg.catalog.creative
          : msg.createMode.workspace;
        notebookCount.title = poseModels ? msg.ui.models : msg.ui.libraryCount;
        const count = poseModels ? versions.length : Math.max(0, versions.length - 2);
        notebookCount.innerHTML = `<b>${count}</b><span>${poseModels ? msg.common.model : msg.ui.packages}</span>`;
        renderRows(notebook, versions);
      }
      const symbols = sections.filter(({ node }) => !node.hidden).map(({ symbol }) => symbol.innerHTML);
      const displayed = symbols.length > 2 ? [symbols[0], glyph(More)] : symbols;
      const icons = displayed.length
        ? `<span class="workspace-info-icons" aria-hidden="true">${displayed.join('')}</span>`
        : '';
      trigger.innerHTML = icons;
      source.innerHTML = icons;
      resetMetrics();
    },
    configure(configuration) {
      if (!configuration || !environment?.physics) return;
      resetMetrics();
      renderRuntime(configuration);
    },
    observe(next) {
      if (!environment?.physics) return;
      status = next;
      if (Number.isFinite(status.time)) {
        const now = performance.now(),
          time = status.time;
        if (status.paused) sample = rate = undefined;
        else if (!sample || time < sample.time) sample = { time, now };
        else if (now - sample.now >= 400) {
          rate = ((time - sample.time) * 1000) / (now - sample.now);
          sample = { time, now };
        }
      }
      renderMetrics();
      return status.paused ? undefined : (status.rate ?? rate);
    },
    close() {
      setOpen(false);
    },
  };
}
