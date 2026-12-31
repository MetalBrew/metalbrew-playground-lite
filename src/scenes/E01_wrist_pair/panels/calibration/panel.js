const zh = document.documentElement.lang === 'zh';
const t = (cn, en) => (zh ? cn : en);
const get = (id) => document.getElementById(id);
const total = 40;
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
  side = 'left';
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

  const hand = side === 'left' ? t('左爪', 'left jaw') : t('右爪', 'right jaw');
  function releaseLabel() {
    return side === 'left' ? t('松开左爪', 'Release left jaw') : t('松开右爪', 'Release right jaw');
  }
  if (!mounted) {
    const tag = side === 'left' ? 'L10' : 'R11';
    const title = t(hand + '装 ' + tag, 'Fit ' + tag + ' to the ' + hand);
    if (!loose)
      return [
        1,
        title,
        t('托住腕牌，先让夹爪张开。', 'Support the tag while opening the jaw.'),
        'release',
        releaseLabel(),
      ];
    return [
      1,
      title,
      t(
        '箭头朝腕部相机，挡肩贴紧指尖。手指离开夹缝后夹紧。',
        'Point the arrow toward the wrist camera. Seat the shoulder against the fingertips. Clear your fingers.',
      ),
      'clamp',
      t('夹紧' + hand, 'Clamp ' + hand),
    ];
  }
  if (guided)
    return [
      2,
      t('重力补偿中', 'Gravity compensation active'),
      t(
        '扶稳手臂，调整好再恢复位置控制。',
        'Support the arm while adjusting. Restore position control before capture.',
      ),
      'hold',
      holdLabel,
    ];
  const auto = get('mode').value === 'auto';
  return [
    2,
    hint,
    t(
      '清空双臂活动范围，确认急停可用。拍摄会移动双臂。',
      'Clear both arms and check the emergency stop. Capture moves both arms.',
    ),
    auto ? 'auto' : 'step',
    auto
      ? t('自动拍完并验证', 'Capture remaining views and verify')
      : t('移动并拍一张', 'Move and capture one'),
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
  get('method').hidden = step !== 2 || guided;
  get('mode').disabled = locked;
  const active = step === 1 ? side : step === 2 ? (completed < 20 ? 'left' : 'right') : null;
  for (const hand of ['left', 'right']) get(hand).style.color = active === hand ? 'var(--accent-ink)' : '';
  get('mode').onchange = render;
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
  if (mounted && completed < 40 && !removing) add('preview', t('预览相机', 'Preview camera'));
  if (!guided && !batch) add('hold', holdLabel);
  add('read', t('读取夹爪开度', 'Read jaw width'));
  if (mounted && !guided && !removing) {
    add('guideLeft', t('左臂重力补偿', 'Guide left arm'));
    add('guideRight', t('右臂重力补偿', 'Guide right arm'));
  }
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
    side = 'left';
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
    guideLeft: "enable_gravity('left')",
    guideRight: "enable_gravity('right')",
    auto: 'pair_cycle()',
    step: 'pair_cycle(single=True)',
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
    if (side === 'left') {
      side = 'right';
      message(t('确认左爪张开后取下 L10。', 'Check the left jaw is open before removing L10.'));
      return;
    }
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
  if (id === 'undo' || id === 'auto') photo = false;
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
