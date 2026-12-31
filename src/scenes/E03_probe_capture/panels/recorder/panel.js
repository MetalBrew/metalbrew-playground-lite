const zh = document.documentElement.lang === 'zh';
const t = (cn, en) => (zh ? cn : en);
const get = (id) => document.getElementById(id);
if (!zh) for (const node of document.querySelectorAll('[data-en]')) node.textContent = node.dataset.en;
const note = get('note'),
  side = get('side');
note.placeholder = t('本次标记备注（可选）', 'Note for this mark (optional)');
note.ariaLabel = note.placeholder;
const cameras = [...document.querySelectorAll('[data-camera]')];
const lensNames = Object.fromEntries(cameras.map((el) => [el.dataset.camera, el.textContent]));
const commands = [...document.querySelectorAll('[data-command]')];
const labels = new Map(commands.map((el) => [el, el.textContent]));
const armName = (arm) => (arm === 'left' ? t('左臂', 'Left arm') : t('右臂', 'Right arm'));
let target,
  active,
  batch,
  lastPhoto,
  count = 0;

function message(id, text = '', error = false) {
  get(id).textContent = text;
  get(id).classList.toggle('error', error);
}
function resetGroup() {
  batch = null;
  count = 0;
  note.value = '';
  message('status');
  document.querySelector('figure').hidden = true;
  if (lastPhoto) URL.revokeObjectURL(lastPhoto);
  lastPhoto = null;
}
function render() {
  const { backend, selected, ready, busy } = lite.status;
  const device = [backend.toUpperCase(), selected].filter(Boolean).join(' · ');
  if (target !== device) {
    target = device;
    get('device').textContent = target;
    resetGroup();
    message('feedback');
  }
  const disabled = !ready || !selected || (busy && !active) || !!active?.stopping;
  for (const button of cameras) {
    button.disabled = disabled;
    button.setAttribute('aria-pressed', String(button.dataset.camera === active?.lens));
  }
  get('count').textContent = count;
  get('new').hidden = !batch;
  get('new').disabled = active?.command === 'mark';
  note.disabled = active?.command === 'mark';
  for (const button of commands) {
    const name = button.dataset.command;
    const running = name === active?.command && (name === 'mark' || active.arm === side.value);
    button.disabled = disabled;
    button.classList.toggle('danger-action', running);
    button.textContent = running ? t('取消', 'Cancel') : labels.get(button);
  }
}
async function saved(result) {
  batch = result.batch;
  count++;
  note.value = '';
  const warnings = [];
  if (result.missing.length)
    warnings.push(
      t('缺少照片 · ', 'Missing photos · ') + result.missing.map((key) => lensNames[key]).join(', '),
    );
  if (result.missingJoints.length)
    warnings.push(
      t('关节反馈不全，请勿用于全身标定', 'Incomplete joint data. Exclude from full-body calibration.'),
    );
  message('status', [t('已保存', 'Saved'), ...warnings].join(' · '), !!warnings.length);
  get('export').hidden = false;
  get('last').textContent = lensNames[result.primary] + ' · ' + result.path.split('/').at(-1);
  get('last').title = result.path;
  get('last').onclick = (event) => {
    event.preventDefault();
    lite.open(result.path);
  };
  get('last-note').textContent = result.note ? ' · ' + result.note : '';
  const bytes = await lite.asset(result.photo);
  if (batch !== result.batch) return;
  if (lastPhoto) URL.revokeObjectURL(lastPhoto);
  lastPhoto = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  get('photo').src = lastPhoto;
  document.querySelector('figure').hidden = false;
}

window.addEventListener('lite-output', ({ detail: { frame } }) => {
  if (!frame || !active?.lens || active.stopping || active.device !== target) return;
  get('live').src = 'data:' + frame.mediaType + ';base64,' + frame.data;
  get('live').hidden = false;
  message('state', lensNames[active.lens] + ' · ' + t('实时', 'Live'));
});

async function watch(lens) {
  get('live').hidden = true;
  get('view').hidden = false;
  message('state', t('正在打开相机…', 'Opening camera…'));
  try {
    const { output } = await lite.python(
      'from viewfinder import stream\nawait stream(' + JSON.stringify(lens) + ')',
    );
    if (output.trim() === 'offline') message('camera-error', lensNames[lens] + t('未连接', ' offline'), true);
  } finally {
    get('view').hidden = true;
    get('live').removeAttribute('src');
  }
}

async function control({ arm, command, label }) {
  message('feedback', armName(arm) + ' · ' + label + '…');
  const { result } = await lite.script('tasks/control.js', { side: arm, action: command, zh });
  if (active.device !== target) return;
  let text =
    command === 'guide'
      ? t('已开启重力补偿', 'Gravity compensation on')
      : t('正在恢复位置控制，请扶稳手臂 0.5 秒', 'Restoring position control. Support the arm for 0.5 s');
  if (result) {
    const hint =
      command === 'clamp'
        ? t('已发送夹紧指令，请确认稳固', 'Clamp commanded. Check seating')
        : t('已发送松开指令，请确认间隙', 'Release commanded. Check clearance');
    text = result.mm == null ? hint : result.mm + ' mm · ' + hint;
  }
  message('feedback', armName(arm) + ' · ' + text);
}

async function execute(task) {
  const { arm, command, device, lens } = task;
  const mark = command === 'mark';
  try {
    if (lens) return await watch(lens);
    if (mark) {
      message('status', t('拍摄中，请保持不动…', 'Capturing, hold still…'));
      const { result } = await lite.script('tasks/capture.js', {
        side: arm,
        batch,
        index: count + 1,
        note: note.value,
        zh,
      });
      if (device === target) await saved(result);
    } else await control(task);
  } catch (error) {
    if (device !== target) return;
    const stopped = task.stopping || error.message === 'Stopped';
    if (lens) {
      if (!stopped)
        message('camera-error', t('无法打开画面，请检查相机', 'Preview unavailable. Check camera.'), true);
    } else {
      message(mark ? 'status' : 'feedback', stopped ? t('已取消', 'Cancelled') : error.message, !stopped);
    }
    return;
  } finally {
    active = null;
    render();
  }
  if (
    !task.stopping &&
    task.resume &&
    device === target &&
    navigator.userActivation.isActive &&
    !document.hidden
  )
    start({ lens: task.resume, device });
}

function start(task) {
  active = task;
  message('camera-error');
  render();
  task.done = execute(task);
}
async function run(button) {
  const { command, camera: lens } = button.dataset;
  const arm = side.value,
    device = target;
  const previous = active;
  if (previous) {
    previous.stopping = true;
    render();
    await lite.stop();
    await previous.done;
    if (
      lens
        ? previous.lens === lens
        : previous.command === command && (command === 'mark' || previous.arm === arm)
    )
      return;
    if (device !== target || arm !== side.value || active || !lite.status.ready) return;
  }
  start({
    command,
    arm,
    device,
    lens,
    resume: previous?.lens ?? previous?.resume,
    label: labels.get(button),
  });
}
for (const button of [...commands, ...cameras]) button.onclick = () => run(button);
side.onchange = render;
get('new').onclick = () => {
  resetGroup();
  render();
};
window.addEventListener('lite-status', render);
function stopPreview() {
  if (active?.lens) lite.stop();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopPreview();
});
new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) stopPreview();
}).observe(document.body);
render();
