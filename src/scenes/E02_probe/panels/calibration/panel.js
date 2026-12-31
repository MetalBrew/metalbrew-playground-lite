const zh = document.documentElement.lang === 'zh';
const t = (cn, en) => (zh ? cn : en);
const get = (id) => document.getElementById(id);
const total = 37;
const bar = document.querySelector('progress');
const menu = document.querySelector('details');
let device, busy, batch, mounted, guided, candidate, completed, hint, stream;
let side, loose, removing, photo;
if (!zh) for (const node of document.querySelectorAll('[data-en]')) node.textContent = node.dataset.en;
bar.max = total;

function message(text = '', error = false) {
  get('message').classList.toggle('error', error);
  get('message').textContent = text;
}
function clear() {
  batch = candidate = null;
  completed = 0;
  mounted = guided = loose = removing = photo = false;
  side = 'right';
  hint = '';
  get('report').hidden = true;
  message();
}

function stage() {
  if (!batch)
    return [
      0,
      t('载入记录', 'Load records'),
      t(
        '首次用第 1 组。继续采集选原组，重新装夹请换新组。',
        'Resume the same batch or choose a new number after remounting.',
      ),
      'load',
      t('载入并开始', 'Load batch'),
    ];
  if (guided && (!mounted || removing))
    return [
      1,
      t('扶稳手臂', 'Support the arm'),
      t('装夹前请恢复位置控制。', 'Restore position control before mounting.'),
      'hold',
      holdLabel,
    ];
  if (removing)
    return [
      1,
      t('取下套件', 'Remove tool'),
      t('先托住套件，松开后再取下。', 'Support the tool before releasing it.'),
      'release',
      releaseLabel(),
    ];
  if (completed === total) {
    if (guided)
      return [
        3,
        t('采集完成', 'Capture complete'),
        t(
          '扶稳手臂，恢复位置控制后再验证。',
          'Support the arm and restore position control before verification.',
        ),
        'hold',
        holdLabel,
      ];
    if (candidate)
      return [
        3,
        t('已保存候选外参', 'Candidate saved'),
        t('请换组独立复测。参数只保存在工作区。', 'Repeat independently. The result stays in the workspace.'),
        'result',
        t('打开结果', 'Open result'),
      ];
    if (mounted)
      return [
        3,
        t('验证外参', 'Verify extrinsics'),
        t('用留出的记录检查修正前后的误差。', 'Compare held-out errors before and after correction.'),
        'solve',
        t('计算并验证', 'Solve and verify'),
      ];
  }

  function releaseLabel() {
    return t('松开右爪', 'Release right jaw');
  }
  if (!mounted)
    return loose
      ? [
          1,
          t('放入探针', 'Insert the probe'),
          t(
            '握柄沿指尖滑入，挡肩贴紧指尖。手指离开夹缝后夹紧。',
            'Slide the grip in to the shoulder. Clear your fingers before clamping.',
          ),
          'clamp',
          t('夹紧探针', 'Clamp probe'),
        ]
      : [
          1,
          t('右爪装探针', 'Fit the probe'),
          t('托住探针，先让右爪张开。', 'Support the probe while opening the jaw.'),
          'release',
          releaseLabel(),
        ];
  if (!guided)
    return [
      2,
      t('扶稳右臂', 'Support the right arm'),
      t('开启后持续扶稳，手动调整拍摄角度。', 'Keep supporting the arm as you guide it to each view.'),
      'guideRight',
      t('开启重力补偿', 'Enable gravity compensation'),
    ];
  if (completed < 16)
    return [
      2,
      hint,
      t(
        '扶稳右臂。20 号朝左上，21 号朝右上。换个角度，停稳再拍。',
        'Support the arm. Keep 20 at top left and 21 at top right. Change angle and hold still.',
      ),
      'photo',
      t('拍照', 'Capture'),
    ];
  return [
    2,
    hint,
    completed < 25
      ? t('扶稳右臂，球心不动，只改变手腕倾角。', 'Keep the tip seated. Support and tilt the wrist.')
      : t(
          '扶稳右臂，抬起探针移到亮点，轻触落稳。',
          'Support the arm. Lift the tip and seat it gently at the highlighted point.',
        ),
    'seat',
    t('确认落窝并记录', 'Record seated tip'),
  ];
}

const holdLabel = t('恢复位置控制', 'Restore position control');
function render() {
  const state = lite.status;
  const name = [state.backend.toUpperCase(), state.selected].filter(Boolean).join(' · ');
  if (device !== name) {
    device = name;
    clear();
  }
  const locked = !state.ready || state.busy || !!busy;
  const [step, title, help, action, label] = stage();
  get('device').textContent = device;
  document.querySelectorAll('li').forEach((item, i) => {
    item.classList.toggle('done', i < step);
    if (i === step) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
  get('next').textContent = title;
  get('hint').textContent = help;
  if (step === 1 && !removing && state.backend === 'sim' && action === 'clamp')
    get('hint').textContent = t(
      '用三轴移动工具将桌上的握柄移到夹爪中间。',
      'Use the three axes to place the grip between the fingers.',
    );
  get('setup').hidden = step !== 0;
  get('batch').disabled = locked;
  get('action').textContent = label;
  get('action').dataset.command = action;
  get('action').disabled = locked;
  get('action').hidden = !!busy;
  get('stop').hidden = !busy;
  get('hold').hidden = !guided || !!busy || action === 'hold';
  get('hold').disabled = locked;
  get('meter').hidden = step < 2;
  bar.value = completed;
  get('count').textContent = completed + ' / ' + total;
  get('image').hidden = !photo || step !== 2;
  get('art').hidden = !get('image').hidden || step === 3;
  if (step === 2 && completed >= 16) {
    get('art').hidden = false;
    get('image').hidden = true;
  }
  const next = completed < 25 ? 6 : (completed - 25) % 6;
  get('board')
    .querySelectorAll('circle')
    .forEach((dot, i) => dot.classList.toggle('next', completed >= 16 && i === next));
  const tools = get('tools');
  tools.replaceChildren();
  menu.hidden = !!busy;
  function add(id, text) {
    const button = document.createElement('button');
    button.textContent = text;
    button.disabled = locked;
    button.onclick = () => run(id, text);
    tools.append(button);
  }
  if (mounted && completed && !removing) add('undo', t('撤销上一条', 'Undo last record'));
  if (mounted && completed < 16 && !removing) add('preview', t('预览相机', 'Preview camera'));
  if (!guided && !batch) add('hold', holdLabel);
  add('read', t('读取夹爪开度', 'Read jaw width'));

  if (batch && !guided && !removing) add('remove', t('取下套件', 'Remove tool'));
  if (batch && !guided) add('change', t('更换记录组', 'Change batch'));
}

window.addEventListener('lite-status', render);
window.addEventListener('lite-output', ({ detail: { frame, text } }) => {
  if (frame) {
    get('image').src = 'data:' + frame.mediaType + ';base64,' + frame.data;
    photo = true;
    render();
  }
  if (text) {
    stream = (stream + text).slice(-12000);
    const last = [...stream.matchAll(/^(\d+)\/(\d+)   (.+)$/gm)].at(-1);
    if (last && Number(last[2]) === total) {
      completed = Number(last[1]);
      hint = last[3];
      render();
    }
  }
});

async function feedback() {
  const { result } = await lite.script('tasks/feedback.js');
  guided = result.some((row) => row.guided);
  message(
    result
      .map(
        ({ side, width }) =>
          (side === 'left' ? t('左爪', 'Left') : t('右爪', 'Right')) +
          ' ' +
          (width == null ? '—' : (width * 1000).toFixed(1) + ' mm'),
      )
      .join(' · '),
  );
}

async function execute(id) {
  if (id === 'read') return feedback();
  if (id === 'result') return lite.open(candidate);
  if (id === 'change') {
    get('batch').value = Math.min(9999, batch + 1);
    clear();
    return;
  }
  if (id === 'remove') {
    removing = true;
    side = 'right';
    return;
  }
  const n = batch ?? get('batch').valueAsNumber;
  const actions = {
    load: 'start(' + n + ')',
    release: "clamp('" + side + "', False)",
    clamp: "clamp('" + side + "', True)",
    hold: 'hold()',
    undo: 'undo()',
    preview: 'record(preview=True)',
    solve: 'finish()',
    guideRight: "enable_gravity('right')",
    photo: 'record()',
    seat: 'record(seated=True)',
  };
  const check = ['load', 'hold'].includes(id)
    ? ''
    : `
if not kit.data or kit.data["batch"] != ${n}:
    raise ValueError("${t('请重新载入记录组', 'Reload the batch')}")`;
  const { output } = await lite.python(`
import cv2, scipy, json
import workflow as kit
kit.CHINESE = ${zh ? 'True' : 'False'}
${check}
kit.${actions[id]}
if kit.data:
    _path = kit.root / "candidate.json"
    print("@batch",json.dumps([kit.data["batch"], kit.mounted(), bool(kit.guided()), str(_path) if _path.exists() else None]))
`);
  const lines = output.trim().split('\n');
  if (lines.at(-1)?.startsWith('@batch ') && (batch || id === 'load')) {
    [batch, mounted, guided, candidate] = JSON.parse(lines.pop().slice(7));
    if (!candidate) get('report').hidden = true;
  }
  if (id === 'hold') guided = false;
  if (id === 'release' && removing) {
    clear();
    message(t('确认夹爪张开后取下套件。', 'Check the jaw is open before removing the tool.'));
    return;
  }
  if (id === 'load' && mounted)
    message(t('请确认工装仍固定在原位。', 'Check that the original mounting is unchanged.'));
  if (id === 'release' || id === 'clamp') {
    loose = id === 'release';
    if (!loose) side = 'right';
    message(lines.at(-1));
  }
  if (id === 'undo') photo = false;
  if (candidate && output.includes('candidate.json')) {
    get('report').textContent = lines
      .filter((line) => !/^\d+\/\d+   /.test(line) && !line.includes('candidate.json'))
      .join('\n')
      .trim();
    get('report').hidden = false;
  }
}

async function run(id, label) {
  if (busy) return;
  if (id === 'load' && !get('batch').reportValidity()) return;
  menu.open = false;
  busy = id;
  stream = '';
  const target = device;
  message(label + '…');
  render();
  try {
    await execute(id);
    if (get('message').textContent === label + '…') message();
  } catch (error) {
    const detail = stream.trim().split('\n').at(-1);
    const text = detail && !/^\d+\//.test(detail) ? detail : error.message;
    message(text.replace(/^(ValueError|RuntimeError): /, ''), true);
  } finally {
    if (device !== target) clear();
    busy = null;
    render();
  }
}
get('action').onclick = () => run(get('action').dataset.command, get('action').textContent);
get('hold').onclick = () => run('hold', holdLabel);
get('stop').onclick = () => lite.stop();
render();
