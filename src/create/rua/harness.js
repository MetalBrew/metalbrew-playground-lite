import { cameraEnabled, turnCapabilities } from '../../workspace/rua-capabilities.js';
import { locale, msg } from '../../locales/index.js';
import { replyBuffers } from '../../notebook/frame-buffers.js';
import { outcomeGuide } from './outcome.js';
import { monitor } from './monitor.js';
import { teams } from '../storage.js';

export function createHarness(live, signal, binding, item) {
  signal.throwIfAborted();
  const { backend, robots, switching, config } = live.status();
  const current = (r) => r.id === binding.id && r.identity === binding.identity;
  const target = robots.find(current);
  if (switching || binding.backend !== backend || binding.project !== live.project.id || !target)
    throw Error('Robot changed');
  const options = item.capabilities ?? turnCapabilities(config, binding.id, live.cameraNodes);
  const environment = () => live.cameraNodes?.visible(binding.id, options) ?? [];
  const external = environment();
  const cameras = live.cameraNodes?.onboard(binding.id, options) ?? target.cameras;
  if (live.cameraNodes && !cameras.length && !external.length) throw Error(msg.createMode.capNeedCamera);
  let lastCameras = JSON.stringify(external);
  let failures = 0,
    stalled = false,
    collision = false,
    rejectedPaths = 0,
    slip = false,
    launched = false;
  let skills = Object.values(item.skills ?? {})
    .map(({ source }) => '@skill\n' + source)
    .join('\n');
  const worker = live.prepareRua();
  const lifetime = new AbortController();
  const sensors = monitor(live, binding, item.debug, lifetime.signal, options);
  const mailbox = options.team
    ? teams[backend].connect(binding, lifetime.signal, live.ruaSession, item)
    : undefined;
  let frames = [],
    pending,
    closed,
    operating = false;
  function close(reason) {
    if (closed) return;
    closed = reason ?? Error('RUA session ended');
    lifetime.abort(closed);
    worker.terminate();
    if ((operating || sensors.running) && live.execution.owner === 'rua') live.stop();
    signal.removeEventListener('abort', abort);
    pending?.reject?.(closed);
    pending = null;
  }
  const abort = () => close(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  worker.onerror = (e) => close(Error(e.message || 'RUA Worker failed'));
  worker.onmessage = async ({ data }) => {
    if (data.error) return close(Error(data.error));
    if (!pending || closed) return;
    if (data.activity) {
      const { failed, error, result } = data.activity;
      if (failed && error?.includes('Self-collision')) {
        if (error.includes('rejected before motion')) collision = true;
        else rejectedPaths++;
      } else if (result?.ok) rejectedPaths = 0;
      if (result?.warning?.includes('possible_slip')) slip = true;
      if (data.activity.method && sensors.running) data.activity.concurrent = true;
      return pending.progress?.(data.activity);
    }
    if (data.planned) return pending.progress?.reserve?.(data.planned);
    if (data.frame) {
      frames.push(data.frame);
      pending.progress?.frame?.(data.frame);
      return;
    }
    if (data.result) {
      if (data.skills) item.skills = { ...item.skills, ...data.skills };
      const status = live.status();
      if (status.switching || status.backend !== backend) return close(Error('Robot changed'));
      failures = data.result.success ? 0 : failures + 1;
      if (!failures) stalled = false;
      pending.resolve({ ...data.result, framesForChat: frames });
      frames = [];
      pending = null;
      return;
    }
    if ((data.type !== 'vision' && typeof data.payload !== 'string') || operating)
      return close(Error('Invalid robot request'));
    const status = live.status();
    if (
      status.switching ||
      status.backend !== backend ||
      !status.robots.some(current) ||
      binding.project !== live.project.id
    )
      return close(Error('Robot changed'));
    if (data.type === 'vision') {
      item.debug?.vision(data.input);
      return live.vision.request(data, true, options);
    }
    const operation = item.debug?.record('rua.request', {
      channel: data.type || 'robot',
      payload: data.payload,
    });
    const views = data.type === 'views';
    const robot = !data.type;
    if (robot) operating = true;
    try {
      let reply;
      if (views || data.type === 'environment')
        reply = await live.cameraNodes.rua(JSON.parse(data.payload), binding.id, options);
      else if (data.type === 'recording') {
        const input = JSON.parse(data.payload);
        if (input.op === 'record' && !cameraEnabled(options, input.cam)) throw Error('Camera disabled');
        reply = sensors.recording.request(input);
      } else if (data.type === 'monitor')
        reply = { json: JSON.stringify(await sensors.request(JSON.parse(data.payload))) };
      else if (data.type === 'launch') {
        reply = { json: JSON.stringify(sensors.launch(data.payload)) };
        launched = true;
        pending.progress?.motion?.(sensors.outcome);
      } else if (robot) {
        if (sensors.pending)
          throw Object.assign(
            Error('Use robot.join() or robot.interrupt() before SDK access, or use robot.look("all", live=True) for RGB'),
            { submitted: false },
          );
        reply = await sensors.execute(data.payload);
      } else {
        const request = JSON.parse(data.payload);
        if (!options.team || binding.team === false) throw Error('RUA team disabled');
        if (request.op === 'sleep') reply = { json: JSON.stringify(await live.sleep()) };
        else {
          if (!mailbox || status.robots.length < 2) throw Error('RUA team unavailable');
          reply = { json: JSON.stringify(await mailbox.request(request)) };
        }
      }
      item.debug?.ruaReply(operation, reply);
      if (!closed) worker.postMessage({ reply, views }, replyBuffers(reply));
    } catch (error) {
      const reply = { error: error.message, submitted: error.submitted };
      item.debug?.record('rua.reply', { operation, ...reply });
      if (!closed) worker.postMessage({ reply, views });
    } finally {
      if (robot) operating = false;
    }
  };
  function submit(message, job) {
    signal.throwIfAborted();
    if (closed) throw closed;
    if (pending?.resolve) throw Error('RUA session busy');
    pending = job;
    if (skills) {
      item.debug?.record('rua.skills', { code: skills });
      message.skills = skills;
      skills = '';
    }
    message.keyik = options.keyik;
    message.autoObserve = options.autoObserve;
    message.team = options.team;
    worker.postMessage(message);
  }
  function stream(code, progress) {
    submit({ code, partial: true }, { progress });
  }
  function python({ code }, progress) {
    return new Promise((resolve, reject) => submit({ code }, { resolve, reject, progress }));
  }
  function skillList() {
    return Object.values(item.skills ?? {}).map(({ signature, purpose }) =>
      [signature, purpose].filter(Boolean).join(' '),
    );
  }
  function reminders(compacted) {
    const notes = [];
    if (compacted) {
      notes.push(`已恢复 ${binding.id} 的上下文，Python 会话仍有效。结合最新反馈确认已执行的步骤。`);
      const available = skillList();
      if (available.length) notes.push('可用 Python 技能：' + JSON.stringify(available));
    }
    if (sensors.pending && (launched || compacted))
      notes.push(
        '动作尚未结束，可读取实时 RGB 和监测传感器。读取状态、调用 observe()、再次运动或结束回复前，先调用 robot.join() 或 robot.interrupt()。',
      );
    launched = false;
    if (collision || rejectedPaths >= 2) {
      collision = false;
      rejectedPaths = 0;
      notes.push(
        '自碰撞路径被拒。用 robot.measure_pose() 检查腰肘腕，确认已执行到哪一步。肩腰干涉时先向外展肘，配合腰转向，重新预演整段路径。' +
          (options.keyik
            ? '用 robot.goto(..., yaw=[...], pitch=[...], dry_run=True) 预演可接受的朝向，先判断 .ok 再读取角度。'
            : '调整腰臂组合，用 robot.write(..., dry_run=True) 检查 .ok 和 .get("why")。'),
      );
    }
    if (slip) {
      slip = false;
      notes.push('疑似滑脱，暂停转移并确认支撑。若已录制用 robot.review() 对照物体和指尖。有滑动时改抓点、方向或先调姿。');
    }
    if (failures >= 2 && !stalled) {
      notes.push('Python 连续执行失败，前面的语句可能已生效。核对当前状态，从失败步骤调整方案。');
      stalled = true;
    }
    const cameras = JSON.stringify(environment());
    if (compacted || cameras !== lastCameras) {
      notes.push('当前外部相机（按 ID 调用）：' + cameras);
      lastCameras = cameras;
    }
    if (notes.length) return notes.map((note, i) => `${i + 1}. ${note}`).join('\n');
  }
  const card = {
    instance: binding.id,
    keyik: options.keyik,
    gripDetection: options.gripDetection,
    model: target.model,
    tools: target.tools,
    project: live.project.id,
    cameras,
    external,
    models: options.descriptions,
    skills: skillList(),
    peers: mailbox && teams[backend].peers(binding),
  };
  return {
    options,
    python,
    stream,
    close,
    sensors: sensors.receive,
    reminders,
    settle: sensors.settle,
    receive: mailbox?.receive,
    card: JSON.stringify(card),
  };
}

export function episode(live, signal, action, schema, skill, binding, item) {
  const session = createHarness(live, signal, binding, item);
  const tools = Object.fromEntries([
    action('python', '执行一个 Python 单元，返回打印输出、末值、请求的图像和错误。', { code: schema }, session.python),
  ]);
  const { autoObserve } = session.options;
  const initialCode = autoObserve ? (binding.backend === 'real' ? 'observe(None)' : 'observe()') : null;
  const instructions = [
    locale === 'en'
      ? 'Speak in the first person as the current robot. Communicate in English.'
      : '你是当前机器人。用第一人称，以中文交流。',
    '自主规划并完成用户的任务，通过 python(code) 感知、计算和控制。',
    session.receive && '可与其他机器人按能力分工。',
    outcomeGuide,
    item.references?.some(a => a.frame || a.video) &&
      '参考图和视频按附件顺序编号 reference.number（从 1 开始）。结合标注和备注与当前观测匹配目标。点 [x,y]、框 [x,y,width,height] 以原图左上角为像素原点，seconds 是视频时间。通过相机标定和当前视角将像素定位到机器人坐标系。',
    '每次决策写一个 Python 单元，每行一条语句，写入时即可执行。用条件分支处理反馈。规划被拒、观测缺失、动作中断或工具报错时，核对已执行的步骤，从当前状态调整路径、视角或代码。',
    '本轮保留 robot、np、math、display(rgb_array) 和自定义函数。只按需导入 cv2、numpy、math、itertools、statistics、random、collections、io（StringIO、BytesIO）、contextlib（redirect_stdout、redirect_stderr）。',
    '按用户指定顺序感知。observe(None) 刷新状态 s 和末端反馈，清空当前 views 和 f。完整反馈时 FK 摘要含左右肘位置、双臂灵活度和限位余量。',
    autoObserve
      ? '运动单元结束时自动观测，最后一次移动后显式 observe 会替代自动观测。'
      : '自动观测已关闭。按需调用 observe() 获取初始状态和动作反馈。',
    'observe() 还刷新按相机名索引的 views 和首帧 f。observe(cam,crop=(x,y,w,h)) 只发送选区并保留完整帧。',
    'observe() 和 robot.look("all") 包含每个机载通道一个视图及可用的外部相机 external/<id>，各帧不同步。根据 s.cameras 和实际帧选择视角与深度来源。robot.onboard(name) 按机器人信息 cameras 中的名称读取 RGB。robot.external_cameras() 列出 ID、备注和已知垂直视场角。robot.external(id) 取单帧，反复查看局部时传原图像素 crop=(x,y,w,h)。附加镜头和外部相机初始无外参和深度，几何未知时匹配结果仅为像素。',
    'history 按时间保留最近 10 次观测，start 和 before 分别为初始和上次快照。对比 s.time 和帧序号判断时效。',
    '用 robot.watch_joints(names) 订阅关节，或用 robot.track(cam,(x,y,w,h)) 跟踪当前原始全图中的纹理区域。m["sensors"]["joints"]["joints"][name] 与 s.joints[name] 格式相同，m["sensors"]["track."+cam] 含原图框、score 和 lost，需考虑相机运动。用 robot.watch_joints() 或将跟踪框设为 None 取消。',
    '异步动作如 robot.launch("write", joints, duration=1.)。用 robot.join(stop_if=predicate) 在每次更新时本地执行纯函数 predicate(m)，检查 age_ms、缺失读数和错误。返回 True 中断动作，随后检查 .motion 并重新观测。也可用 m=robot.monitor(timeout=.25,history=True) 读取传感器和事件。动作期间可并行计算，用 robot.onboard(name)、robot.external(id) 或 robot.look("all",live=True,tile=True) 读取无深度和外参的 RGB，也可先结束单元继续推理。读状态、observe()、下次运动或最终回复前先 robot.join() 或 robot.interrupt()，用动作后的新观测核实结果。',
    skill,
  ]
    .filter(Boolean)
    .join('\n');
  return { ...session, tools, initialCode, instructions };
}
