import './style.css';
import Arrow from '@icon-park/svg/es/icons/ArrowRight';
import Check from '@icon-park/svg/es/icons/CheckOne';
import Drag from '@icon-park/svg/es/icons/ScreenshotOne';
import Info from '@icon-park/svg/es/icons/Info';
import Key from '@icon-park/svg/es/icons/Key';
import Loading from '@icon-park/svg/es/icons/Loading';
import Robot from '@icon-park/svg/es/icons/RobotOne';
import Square from '@icon-park/svg/es/icons/Square';
import { isDemoPIN, redeemDemoAPI } from '../demo-config.js';
import { createForceInput } from '../force-input.js';
import { resetSceneButton } from '../ui.js';
import { toggleField } from '../toggle-field.js';
import { randomUUID } from '../uuid.js';
import { button, composer, escape, glyph, insertStudioLibrary, mountStudioPanels, pageHeading, sendButton } from '../studio/panels.js';
import { loadAPI } from '../studio/api.js';
import { enterStudioPanel, observeStudioSidebar, revealStudioPanel } from '../studio/sidebar.js';
import { hasEnglishText, instructionLanguageError, maxRoboTurns, roboTaskTimeout, runRoboTask } from './control.js';
import { prepareInstruction } from './language.js';
import recordedDemos from './recordings.json';
import { createRoboRecording, createRoboReplay, loadRoboDemo, roboRunStatus } from './recording.js';
import { createSettings } from './settings.js';
import { createRoboSimulation } from './simulation.js';
import { compileCondition, presets } from './tasks.js';

const runHistory = [], historyLimit = 8;
const draft = { text: '', preset: null };
const guardTime = roboTaskTimeout / 60_000;
const statusBadges = { success: '成功', stopped: '已停止', interrupted: '中断', error: '失败', limit: '达上限' };
const tooltip = {
  translate: 'Robo API仅支持英文输入，启用本功能后将使用你提供的 LLM API 为你翻译提示词。',
  judge: '已配置 LLM 时根据当前场景生成完成判定。未配置时，建议目标使用自带的判定条件。',
};
const toggle = (name, label) => toggleField(name, label, { icon: glyph(Info, 16) });
const page = (name, html) => {
  const node = document.createElement('div'); node.className = `robo-page ${name}`; node.innerHTML = html; return node;
};

export function createRoboPanel({ send, stage, visual, metadata }) {
  const wrist = (metadata.render_bodies?.[metadata.wrists[1]] ?? metadata.wrists[1]) * 7;
  const replayCamera = { position: [0, 0, 0], quaternion: [0, 0, 0, 1] };
  const config = metadata.roboapi, allowed = new Set([...metadata.objects, config.basketBody]);
  const simulation = createRoboSimulation({ send, renderer: stage.renderer, visual, config });
  const forceInput = createForceInput(stage, () => visual, (value) => send('inputs', { inputs: [{ type: 'drag', value }] }), {
    allows: (body) => allowed.has(body.userData.mujoco_body), planar: true,
  });
  let elements, library, list, sidebarLayout, newButton, work, execution, replayPage, player, settings, solver, dragHint, reset;
  let instruction, inputError, apiTab, translate, judge, submit, camera, stop, backToTask, details, progress, elapsed, calls, stopReason, englishText, originalText, conditionBox, notice, warning, runStatus, runIcon;
  let task, shown, replayed, demoLoad, currentPage, clock, flashTimer, captureBegan, viewRevision = 0, lastPreview = -Infinity;
  let ready = false, resetting = false, disposed = false, live = false, hadLLM = false, hadJudge = false;

  function configuredLLM() {
    const llm = loadAPI();
    return llm.baseUrl && llm.apiKey && llm.model ? llm : null;
  }
  function refresh() {
    if (!elements || disposed) return;
    const inSettings = currentPage === settings.page;
    submit.disabled = !ready || resetting || !instruction.value.trim();
    newButton.disabled = !ready || !!task || resetting;
    reset.disabled = newButton.disabled || currentPage === replayPage;
    const composing = currentPage === work || inSettings;
    newButton.classList.toggle('active', composing);
    newButton.setAttribute('aria-pressed', String(composing));
    for (const demo of work.querySelectorAll('[data-demo]')) demo.disabled = !ready || resetting;
    apiTab.disabled = !ready || resetting;
    const hasLLM = !!configuredLLM();
    const canJudge = hasLLM || !!draft.preset;
    translate.disabled = !hasLLM || !!draft.preset;
    translate.closest('label').dataset.featureTooltip = draft.preset ? '建议目标使用预设英文指令。' : tooltip.translate;
    judge.disabled = !canJudge;
    if (!hasLLM || !hadLLM) translate.checked = hasLLM;
    if (!canJudge || !hadJudge) judge.checked = canJudge;
    hadLLM = hasLLM;
    hadJudge = canJudge;
    const dragEnabled = ready && !task && !resetting && currentPage !== replayPage;
    if (forceInput.enabled !== dragEnabled) forceInput.enabled = dragEnabled;
    dragHint.classList.toggle('is-disabled', !dragEnabled);
    const text = instruction.value.trim();
    const nonEnglish = !!text && !isDemoPIN(text) && !translate.checked && !hasEnglishText(text);
    const message = nonEnglish ? instructionLanguageError : '';
    if (inputError.textContent !== message) inputError.textContent = message;
    instruction.setAttribute('aria-invalid', String(nonEnglish));
    instruction.placeholder = translate.checked ? '描述动作…' : '用英文描述动作…';
    stop.disabled = !task || task.signal.aborted;
    for (const item of list.querySelectorAll('button')) {
      item.disabled = !ready || !!task || resetting || inSettings;
      const active = currentPage === replayPage && item.dataset.studio === replayed?.id;
      item.classList.toggle('active', active);
      item.setAttribute('aria-pressed', String(active));
    }
  }
  function show(next, focus) {
    if (next !== replayPage) demoLoad?.abort();
    if (next === settings.page && currentPage !== next) settings.open();
    const revision = ++viewRevision;
    if (currentPage !== next) {
      if (currentPage === replayPage) { player.close(); replayed = null; }
      currentPage = next;
      const { detail, ui } = elements;
      ui.animateLayout([detail], () => {
        const composing = next === work;
        detail.classList.toggle('is-agent', composing);
        detail.classList.toggle('is-empty-chat', composing);
        detail.replaceChildren(next);
        sidebarLayout.resizeComposer();
      });
      enterStudioPanel([next]);
    } else sidebarLayout.resizeComposer();
    refresh();
    focus?.focus({ preventScroll: true });
    void revealStudioPanel(elements.detail, () => !disposed && viewRevision === revision);
  }
  function showNewTask() {
    live = false; shown = null;
    show(work, instruction);
  }
  function choose(preset) {
    draft.preset = preset;
    draft.text = instruction.value = preset.english;
    inputError.textContent = '';
    show(work, instruction);
  }
  function renderLibrary() {
    const demos = recordedDemos.map(({ id, text }) => ({ id, name: text, badge: 'Demo', accent: true }));
    const history = runHistory.map((run) => ({ id: run.id, name: run.text, badge: `${statusBadges[run.result]} · ${run.turn} steps`, accent: run.result === 'success' }));
    list.innerHTML = [...history, ...demos].map(({ id, name, badge, accent }) =>
      `<button type="button" class="catalog-item robo-library-row" data-studio="${id}" title="${escape(name)}"><span>${escape(name)}</span><span class="studio-badge${accent ? ' is-accent' : ''}">${escape(badge)}</span></button>`).join('');
    sidebarLayout.updateLibraryMask(); refresh();
  }
  function updateClock() {
    const time = shown.finished ?? performance.now();
    elapsed.textContent = `${Math.floor((time - shown.started) / 1000)}s`;
  }
  function paintRun(animate = false) {
    details.classList.toggle('is-running', !shown.result);
    details.classList.toggle('is-success', shown.result === 'success');
    if (runStatus.textContent !== shown.status) runStatus.textContent = shown.status;
    const state = shown.result ?? 'running';
    if (runIcon.dataset.state !== state) {
      runIcon.dataset.state = state;
      runIcon.innerHTML = glyph(state === 'running' ? Loading : state === 'success' ? Check : Square, 18);
    }
    englishText.textContent = shown.english || shown.text;
    englishText.lang = shown.english || hasEnglishText(shown.text) ? 'en' : 'zh-CN';
    originalText.textContent = shown.english && shown.original !== shown.english ? shown.original : '';
    calls.textContent = shown.turn;
    progress.setAttribute('aria-valuenow', shown.turn);
    for (const [i, dot] of Array.from(progress.children).entries()) dot.classList.toggle('is-on', i < shown.turn);
    camera.hidden = !live;
    const stopLabel = shown.result ? '已停止' : '停止动作';
    if (stop.title !== stopLabel) {
      stop.title = stopLabel;
      stop.setAttribute('aria-label', stopLabel);
      stop.lastElementChild.textContent = stopLabel;
    }
    backToTask.disabled = !shown.result;
    stopReason.textContent = shown.reason ?? '';
    const hideNotice = !!(shown.code || shown.preparing || shown.result);
    const changeOutcome = () => {
      conditionBox.hidden = !shown.code;
      conditionBox.querySelector('code').textContent = shown.code ?? '';
      conditionBox.querySelector('[data-condition-source]').textContent = shown.conditionSource ?? '';
      conditionBox.querySelector('[data-condition-warning]').textContent = shown.conditionWarning ?? '';
      notice.hidden = hideNotice;
      warning.textContent = shown.warning ?? '';
    };
    if (animate && (conditionBox.hidden === !!shown.code || notice.hidden !== hideNotice)) elements.ui.animateLayout([elements.detail], changeOutcome);
    else changeOutcome();
    updateClock(); refresh();
  }
  function clearFlash() {
    clearTimeout(flashTimer);
    camera?.classList.remove('is-capturing');
  }
  function report(run, event) {
    if (disposed || shown !== run) return;
    if (event.phase === 'request') {
      run.turn++;
      run.calls.push({ at: performance.now() - run.started, end: Infinity });
      run.status = '正在等待模型返回';
      clearTimeout(flashTimer); captureBegan = performance.now();
      camera.classList.add('is-capturing');
    } else if (event.phase === 'response') {
      run.calls.at(-1).end = performance.now() - run.started;
      flashTimer = setTimeout(clearFlash, Math.max(0, 260 - (performance.now() - captureBegan)));
      return;
    } else if (event.phase === 'inference') {
      run.calls.at(-1).actions = event.actions;
      run.status = '正在执行';
    } else if (event.phase === 'execution') {
      run.calls.at(-1).executedSteps = event.executedSteps;
      run.status = '正在读取执行结果';
    } else if (event.phase === 'closing') run.status = '正在关闭会话';
    else if (event.phase === 'stop-error' || event.phase === 'close-error') {
      const label = event.phase === 'stop-error' ? '停止仿真动作失败' : '关闭会话失败';
      run.reason = [run.reason, `${label}：${event.error}`].filter(Boolean).join(' · ');
    }
    else return;
    paintRun();
  }
  function stopTask() {
    if (!task || task.signal.aborted) return;
    shown.status = '正在停止…';
    task.abort(); paintRun();
  }
  async function run() {
    const text = instruction.value.trim();
    if (task || !ready || resetting || !text) return;
    if (isDemoPIN(text)) {
      draft.preset = null;
      draft.text = instruction.value = '';
      refresh();
      sidebarLayout.resizeComposer();
      try { await redeemDemoAPI(text); }
      catch (error) { if (!disposed) elements.ui.toast(error.message); }
      return;
    }
    const modelConfig = settings.config;
    const preset = draft.preset, llm = configuredLLM(), english = hasEnglishText(text);
    const wantsTranslation = !!llm && translate.checked && !preset;
    if (!english && !wantsTranslation) {
      refresh(); instruction.focus(); return;
    }
    if (!modelConfig) { show(settings.page, settings.focus); return; }
    const wantsJudge = judge.checked && (!!llm || !!preset);
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, simulation.signal]);
    const recording = createRoboRecording();
    const record = { recording, frames: recording.frames, calls: recording.calls, id: randomUUID(), text: preset?.text ?? text, original: preset?.text ?? text, english: english ? text : '', turn: 0, started: performance.now(), preparing: wantsJudge, status: wantsTranslation || wantsJudge ? '正在准备任务' : '正在建立模型会话' };
    task = controller; shown = record; live = true; lastPreview = -Infinity;
    camera.prepend(simulation.canvas);
    paintRun(); show(execution, stop); clock = setInterval(updateClock, 250);
    try {
      const initial = await simulation.read();
      let condition;
      if (wantsTranslation || wantsJudge) {
        try {
          signal.throwIfAborted();
          if (preset && !llm) condition = compileCondition(preset.condition, config, initial);
          else {
            const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
            const prepared = await prepareInstruction(llm, { text, translate: wantsTranslation, judge: wantsJudge, scene: config, initial }, requestSignal);
            record.english = prepared.english;
            condition = prepared.condition;
            record.warning = prepared.warning;
          }
          record.code = condition?.code;
          if (condition) {
            record.conditionSource = llm ? 'LLM 生成' : '内置示例';
            if (condition.initiallyMatches) {
              record.conditionWarning = '初始快照已满足判定的即时约束。如果任务要求改变状态，请检查目标范围。';
            }
          }
        } catch (error) {
          if (signal.aborted || !english) throw error;
          record.warning = `未能生成完成判定条件：${error.message}`;
        }
        record.preparing = false;
        record.status = '正在建立模型会话';
        if (!disposed) paintRun(true);
      }
      signal.throwIfAborted();
      if (!modelConfig.model) {
        const [model] = await modelConfig.client.models(signal);
        if (!model) throw new Error('RoboAPI 没有可用模型');
        signal.throwIfAborted();
        modelConfig.model = model;
        settings.rememberModel(modelConfig.apiKey, model);
      }
      const schema = await modelConfig.client.schema(modelConfig.model, signal);
      if (schema.session?.output?.columns !== 8 || !schema.image?.formats?.includes('JPEG')) throw new Error('此模型与当前 RoboAPI 场景协议不匹配');
      const result = await runRoboTask({ api: modelConfig.client, model: modelConfig.model, instruction: record.english, ...simulation,
        signal, armJudge: condition && (() => simulation.armJudge(condition.rule, initial)), onEvent: (event) => report(record, event) });
      record.result = result.status;
      if (result.status === 'limit') record.reason = [result.reason === 'timeout' ? `已达到 ${guardTime} 分钟保护时限。` : `已达到 ${maxRoboTurns} 轮调用上限。`, record.reason].filter(Boolean).join(' ');
      if (result.status === 'interrupted') record.reason = [result.reason, record.reason].filter(Boolean).join(' · ');
    } catch (error) {
      record.result = controller.signal.aborted && !simulation.signal.aborted ? 'stopped' : 'error';
      if (record.result === 'error') record.reason = [simulation.signal.reason?.message ?? error.message, record.reason].filter(Boolean).join(' · ');
    } finally {
      task = null;
      clearInterval(clock); clearFlash();
      record.recording = null;
      record.preparing = false; record.finished = performance.now(); record.duration = record.finished - record.started;
      if (record.calls.at(-1)?.end === Infinity) record.calls.at(-1).end = record.duration;
      record.status = roboRunStatus[record.result];
      runHistory.unshift(record);
      if (runHistory.length > historyLimit) runHistory.pop();
      if (!disposed) { paintRun(true); renderLibrary(); }
    }
  }
  async function resetScene() {
    if (!ready || resetting || task || currentPage === replayPage) return;
    demoLoad?.abort(); resetting = true; refresh();
    try { send('reset'); await simulation.read(); elements.ui.toast('已重置场景'); }
    catch (error) { if (!disposed) elements.ui.toast(error.message); }
    finally { resetting = false; refresh(); }
  }
  function onVisibility() { if (document.hidden) { stopTask(); player?.pause(); } }

  return {
    suspend: stopTask,
    resetScene,
    get replaying() { return !!replayPage && currentPage === replayPage; },
    receive(frame) {
      shown?.recording?.capture(frame, performance.now() - shown.started, frame.type === 'robo-stop');
      simulation.receive(frame);
    },
    reject: simulation.reject,
    preview(frame) {
      simulation.track(frame);
      const sample = frame.status.roboapi;
      shown?.recording?.capture(frame, performance.now() - shown.started);
      forceInput.update();
      if (!sample || !live || currentPage !== execution || document.hidden || disposed || performance.now() - lastPreview < 1000 / 15) return;
      lastPreview = performance.now();
      simulation.preview(sample);
    },
    mount(panels, id, intro) {
      elements = panels;
      const { interaction, detail } = elements;
      mountStudioPanels(elements, id, intro);
      interaction.insertAdjacentHTML('beforeend', `<div class="solver field robo-solver"><span>求解器</span><div class="solver-choice"><span class="solver-copy"><strong>DAQP</strong><small>约束逆运动学</small></span></div></div><aside class="robo-drag-hint">${glyph(Drag, 28)}<div><strong>外力拖拽</strong><small>可用鼠标轻拖桌面上的物体和篮筐，松手即撤去外力。</small></div></aside>${resetSceneButton()}`);
      solver = interaction.querySelector('.robo-solver');
      dragHint = interaction.querySelector('.robo-drag-hint');
      reset = interaction.querySelector('.reset-scene');
      library = insertStudioLibrary(interaction, '示例与执行历史', '<div class="catalog-items studio-actions scroll-edge-fade robo-history"></div>');
      library.classList.add('robo-library');
      library.insertAdjacentHTML('afterbegin', button('new', '执行新任务', Robot, 'catalog-item studio-new'));
      newButton = library.querySelector('[data-studio="new"]');
      list = library.querySelector('.robo-history');
      sidebarLayout = observeStudioSidebar({ detail, interaction, library });
      newButton.addEventListener('click', showNewTask);
      replayPage = page('robo-replay', '');
      player = createRoboReplay(replayPage, { onBack: showNewTask, canvas: simulation.canvas, poseCount: visual.bodies.length * 7, jointCount: metadata.initial.qpos.length,
        render(frame, updateCamera) {
          visual.update(frame);
          if (updateCamera) {
            const { poses } = frame, { position, quaternion } = replayCamera;
            for (let i = 0; i < 3; i++) { position[i] = poses[wrist + i]; quaternion[i] = poses[wrist + 4 + i]; }
            quaternion[3] = poses[wrist + 3];
            simulation.preview(replayCamera);
          }
          stage.invalidate();
        },
      });
      list.addEventListener('click', async (event) => {
        const id = event.target.closest('button')?.dataset.studio;
        const entry = runHistory.find((item) => item.id === id) ?? recordedDemos.find((item) => item.id === id);
        if (!entry || task || resetting) return;
        demoLoad?.abort();
        const request = demoLoad = new AbortController();
        try {
          const record = entry.file ? await loadRoboDemo(entry, request.signal) : entry;
          if (request.signal.aborted) return;
          if (currentPage === replayPage) elements.ui.animateLayout([detail], () => player.open(record));
          else player.open(record);
          live = false; shown = null; replayed = record;
          show(replayPage);
        } catch (error) { if (!request.signal.aborted) elements.ui.toast(error.message); }
        finally { if (demoLoad === request) demoLoad = null; }
      });
      work = page('robo-work', `<header class="studio-heading studio-welcome-heading"><div class="studio-heading-actions">${button('settings', 'API', Key, 'studio-tab')}</div></header><div class="studio-chat is-empty"><div class="studio-messages"><div class="studio-welcome robo-suggestions"><h2>描述任务目标</h2><div class="studio-suggestions">${presets.map(({ id, text }) => `<button type="button" data-demo="${id}"><span>${escape(text)}</span>${glyph(Arrow, 20)}</button>`).join('')}</div></div></div>${composer('<textarea rows="1" aria-label="任务指令" aria-describedby="robo-language-warning" placeholder="描述动作…" maxlength="4096"></textarea>', sendButton(false, '发送任务'), `<p class="robo-language-warning" id="robo-language-warning" role="status"></p><div class="robo-options">${toggle('translate', '启用翻译')}${toggle('judge', '结束判定')}</div>`)}</div>`);
      instruction = work.querySelector('textarea'); instruction.value = draft.text; submit = work.querySelector('[type="submit"]');
      inputError = work.querySelector('.robo-language-warning'); apiTab = work.querySelector('[data-studio="settings"]');
      translate = work.querySelector('[name="translate"]'); judge = work.querySelector('[name="judge"]');
      for (const option of [translate, judge]) option.closest('label').dataset.featureTooltip = tooltip[option.name];
      translate.addEventListener('change', () => { refresh(); sidebarLayout.resizeComposer(); });
      work.querySelector('.studio-suggestions').addEventListener('click', (event) => {
        const preset = presets.find(({ id }) => id === event.target.closest('button')?.dataset.demo);
        if (preset) choose(preset);
      });
      const form = work.querySelector('form');
      form.addEventListener('submit', (event) => { event.preventDefault(); void run(); });
      instruction.addEventListener('click', showNewTask);
      instruction.addEventListener('input', () => { draft.preset = null; draft.text = instruction.value; inputError.textContent = ''; refresh(); sidebarLayout.resizeComposer(); });
      instruction.addEventListener('wheel', (event) => {
        if (event.ctrlKey || !event.cancelable || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || instruction.scrollHeight <= instruction.clientHeight) return;
        const sidebar = detail.parentElement, viewport = sidebar.getBoundingClientRect(), panel = detail.getBoundingClientRect();
        const down = event.deltaY > 0, remaining = down ? sidebar.scrollHeight - sidebar.clientHeight - sidebar.scrollTop : sidebar.scrollTop;
        const clipped = down ? panel.bottom - viewport.bottom : viewport.top - panel.top;
        const amount = Math.min(remaining, clipped, Math.abs(event.deltaY) * (event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? sidebar.clientHeight : 1));
        if (amount < 1) return;
        event.preventDefault();
        sidebar.scrollTop += down ? amount : -amount;
      }, { passive: false });
      instruction.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
      });
      apiTab.addEventListener('click', () => show(settings.page, settings.focus));
      settings = createSettings(() => show(work, instruction), () => show(work, apiTab), refresh);
      execution = page('robo-execution', pageHeading('执行动作', '返回执行新任务') + `<div class="studio-body robo-execution-body"><div class="robo-camera-frame"><span class="robo-camera-indicator" aria-hidden="true">已拍照 · 推理中</span></div>
        <section class="robo-condition" hidden><h3>完成判定条件 <small data-condition-source></small></h3><pre tabindex="0"><code></code></pre><p data-condition-warning></p></section><aside class="robo-notice" hidden><div>${glyph(Info, 36)}<span><small>提示</small><strong>任务不会自动停止。</strong></span></div><p>未生成完成判定条件。任务完成后请手动停止；${maxRoboTurns} 轮或 ${guardTime} 分钟的保护上限仍生效。</p><p data-warning></p></aside>
        <section class="robo-execution-card"><div class="robo-run-status" role="status"><span class="robo-run-icon" aria-hidden="true"></span><strong></strong></div><div class="robo-command"><p></p><small></small></div><div class="robo-metrics"><span><strong></strong> 已用时长</span><span><b></b>/${maxRoboTurns} 调用步数</span></div><div class="robo-run-controls"><div class="robo-progress" role="progressbar" aria-label="模型调用步数" aria-valuemin="0" aria-valuemax="${maxRoboTurns}">${'<span></span>'.repeat(maxRoboTurns)}</div>${sendButton(true, '', '停止动作')}</div><p class="studio-api-status" data-stop-reason></p></section></div>`);
      camera = execution.querySelector('.robo-camera-frame');
      simulation.canvas.classList.add('robo-camera'); simulation.canvas.setAttribute('role', 'img'); simulation.canvas.setAttribute('aria-label', '实时腕部相机');
      camera.prepend(simulation.canvas);
      details = execution.querySelector('.robo-execution-card'); runStatus = details.querySelector('.robo-run-status strong');
      runIcon = details.querySelector('.robo-run-icon');
      backToTask = execution.querySelector('[data-studio="back"]'); backToTask.addEventListener('click', showNewTask);
      stop = execution.querySelector('[data-studio="stop"]'); stop.addEventListener('click', stopTask);
      englishText = details.querySelector('.robo-command p'); originalText = details.querySelector('.robo-command small');
      elapsed = details.querySelector('.robo-metrics strong'); calls = details.querySelector('.robo-metrics b');
      progress = details.querySelector('.robo-progress'); stopReason = details.querySelector('[data-stop-reason]');
      conditionBox = execution.querySelector('.robo-condition'); notice = execution.querySelector('.robo-notice'); warning = notice.querySelector('[data-warning]');
      document.addEventListener('visibilitychange', onVisibility);
      detail.hidden = false; detail.classList.add('is-agent', 'is-empty-chat'); currentPage = work; detail.replaceChildren(work); sidebarLayout.resizeComposer(); renderLibrary();
    },
    activate() { ready = true; refresh(); },
    dispose({ preserveUI = false } = {}) {
      disposed = true; clearFlash(); clearInterval(clock);
      document.removeEventListener('visibilitychange', onVisibility);
      demoLoad?.abort(); sidebarLayout?.dispose(); settings?.dispose(); forceInput.dispose(); player?.close(); task?.abort(); simulation.dispose();
      const release = () => { library?.remove(); solver?.remove(); dragHint?.remove(); reset?.remove(); };
      if (preserveUI) return release;
      release();
    },
  };
}
