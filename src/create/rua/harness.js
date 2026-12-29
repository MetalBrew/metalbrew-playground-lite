import { cameraEnabled, turnCapabilities } from '../../workspace/rua-capabilities.js';
import { locale, msg } from '../../locales/index.js';
import { replyBuffers } from '../../notebook/frame-buffers.js';
import { outcomeGuide } from './outcome.js';
import { monitor } from './monitor.js';
import { teams } from '../storage.js';

export function createHarness(live, signal, binding, item, evidence) {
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
  let lastCameras;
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
  const sensors = monitor(live, binding, item.debug, lifetime.signal, options, evidence);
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
      evidence?.frame(data.frame);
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
      const result = data.result;
      const changes = evidence?.changes();
      if (changes) result.output = changes + '\n' + result.output;
      pending.resolve({ ...result, framesForChat: frames });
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
      if (data.type === 'context') {
        const request = JSON.parse(data.payload);
        const value =
          request.op === 'environment'
            ? {
                ...card,
                external: environment(),
                peers: mailbox && teams[backend].peers(binding),
                action: evidence.current?.id,
                lastFeedback: sensors.lastFeedback,
                monitor: sensors.snapshot(),
                marks: evidence.marks(),
                skills: skillList(),
              }
            : evidence.read(request, (frame) => {
                frames.push(frame);
                pending.progress?.frame?.({ ...frame.recalled.info, data: frame.recalled.data });
              });
        reply = { json: JSON.stringify(value) };
      } else if (views || data.type === 'environment')
        reply = await live.cameraNodes.rua(JSON.parse(data.payload), binding.id, options);
      else if (data.type === 'recording') {
        const input = JSON.parse(data.payload);
        if (input.op === 'record' && !cameraEnabled(options, input.cam)) throw Error('Camera disabled');
        reply = await sensors.recording.request(input, sensors.pending);
      } else if (data.type === 'monitor')
        reply = { json: JSON.stringify(await sensors.request(JSON.parse(data.payload))) };
      else if (data.type === 'launch') {
        reply = { json: JSON.stringify(sensors.launch(data.payload)) };
        launched = true;
        pending.progress?.motion?.(sensors.outcome);
      } else if (robot) {
        if (sensors.pending)
          throw Object.assign(
            Error(
              'Use robot.join() or robot.interrupt() before SDK access, or use robot.look("all", live=True) for RGB',
            ),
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
    if (lastCameras === undefined || compacted) {
      const peers = mailbox && teams[backend].peers(binding);
      if (peers?.length) notes.push('当前协作伙伴：' + JSON.stringify(peers));
      const available = skillList();
      if (available.length) notes.push('可用 Python 技能：' + JSON.stringify(available));
      const marks = evidence?.marks();
      if (marks && Object.keys(marks).length) notes.push('已标记图片：' + JSON.stringify(marks));
    }
    if (compacted) {
      notes.push(`已整理 ${binding.id} 的历史，Python 会话和变量仍在。下列反馈是最近一次采样。`);
      if (evidence) {
        const action = evidence.current;
        notes.push(
          JSON.stringify({
            action: action?.id,
            images: action?.images.slice(-8),
            pending: sensors.pending,
            motion: sensors.snapshot().motion,
            lastFeedback: sensors.lastFeedback,
          }),
        );
      }
    }
    if (sensors.pending && (launched || compacted))
      notes.push(
        '异步动作状态为 ' +
          sensors.snapshot().motion +
          '，结果尚未收取。可读取实时 RGB 和传感器。robot.join() 收取结果，robot.interrupt() 可请求中断。',
      );
    launched = false;
    if (collision || rejectedPaths >= 2) {
      collision = false;
      rejectedPaths = 0;
      notes.push(
        '自碰撞检查报告了路径冲突。robot.measure_pose() 可用于定位干涉，' +
          (options.keyik
            ? 'robot.goto(..., dry_run=True) 可比较候选位姿。'
            : 'robot.write(..., dry_run=True) 可预演候选关节运动。'),
      );
    }
    if (slip) {
      slip = false;
      notes.push(
        '夹爪反馈出现 possible_slip。开度变化本身不能确认物体滑脱，可对照物体与指尖的相对运动，已有录像可用 robot.review() 查看。',
      );
    }
    if (failures >= 2 && !stalled) {
      notes.push('Python 已连续报错。报错前的语句可能已执行，可根据回执或当前状态判断进度。');
      stalled = true;
    }
    const cameras = JSON.stringify(environment());
    if (compacted || (cameras !== lastCameras && (lastCameras || cameras !== '[]')))
      notes.push('当前外部相机（按 ID 调用）：' + cameras);
    lastCameras = cameras;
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
    models: options.descriptions,
  };
  return {
    options,
    python,
    stream,
    close,
    sensors: sensors.receive,
    compactDelay: () =>
      slip || collision || rejectedPaths >= 2 || (failures && !stalled) ? 'feedback' : sensors.compactDelay(),
    settleForCompaction: sensors.settleForCompaction,
    reminders,
    settle: sensors.settle,
    receive: mailbox?.receive,
    card: JSON.stringify(card),
  };
}

export function episode(live, signal, action, schema, skill, binding, item, evidence) {
  const session = createHarness(live, signal, binding, item, evidence);
  const tools = Object.fromEntries([
    action(
      'python',
      '执行一个 Python 单元，返回打印输出、末值、请求的图像和错误。',
      { code: schema },
      session.python,
    ),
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
    '参考图和视频按附件顺序编号 reference.number（从 1 开始）。结合标注和备注与当前观测匹配目标。点 [x,y]、框 [x,y,width,height] 以原图左上角为像素原点，seconds 是视频时间。通过相机标定和当前视角将像素定位到机器人坐标系。',
    'Python 单元按行流式执行。每行一条语句有利于尽早开始执行，条件分支可用于根据反馈调整动作。执行中断时，之前的语句可能已生效。',
    '本轮保留 robot、np、math、display(rgb_array) 和自定义函数。只按需导入 cv2、numpy、math、itertools、statistics、random、collections、io（StringIO、BytesIO）、contextlib（redirect_stdout、redirect_stderr）。',
    '按用户指定顺序感知。observe(None) 刷新状态 s 和末端反馈，清空当前 views 和 f。完整反馈时 FK 摘要含左右肘位置、双臂灵活度和限位余量。',
    autoObserve
      ? '运动单元结束时自动观测，最后一次移动后显式 observe 会替代自动观测。'
      : '自动观测已关闭。按需调用 observe() 获取初始状态和动作反馈。',
    'observe() 还刷新按相机名索引的 views 和首帧 f。observe(cam,crop=(x,y,w,h)) 只发送选区并保留完整帧。',
    '图注的尺寸为原图→模型图。网格、裁剪和定位使用原帧像素。robot.source_pixel("I1.2",(u,v)) 将最近一次显示的模型图像素换算成 camera 和 xy，含拼图和裁剪偏移。observe、robot.look、display、robot.recall 可用 resized=False 查看原尺寸或用正整数指定发送长边。',
    'observe() 和 robot.look("all") 包含每个机载通道一个视图及可用的外部相机 external/<id>，各帧不同步。根据 s.cameras 和实际帧选择视角与深度来源。robot.onboard(name) 按机器人信息 cameras 中的名称读取 RGB。robot.external_cameras() 列出 ID、备注和已知垂直视场角。robot.external(id) 取单帧，反复查看局部时传原图像素 crop=(x,y,w,h)。附加镜头和外部相机初始无外参和深度，几何未知时匹配结果仅为像素。',
    '观测图 I轮.序号 关联动作 A轮.序号，+秒是动作开始或本轮开始到图像发布的时间，t 是采集时钟。只为关键证据调用 robot.mark("I1.2","标签")。robot.marks() 列出标记，robot.recall("标签") 或传图号重新显示历史图，最终回复可用 [image:标签] 引用。历史图不代表当前状态。',
    '需要细查时 robot.recall("A1.2") 查看动作和关联图号，传 section="input"、"result"、"states" 或 "samples" 读取详情。长输出用 robot.recall("O1.2",offset=0) 分页，按 next 继续。通常依据变化反馈决策，必要时用 s、robot.state() 或 robot.environment() 核实当前环境。',
    'history 按时间保留最近 10 次观测，start 和 before 分别为初始和上次快照。对比 s.time 和帧序号判断时效。',
    '用 robot.watch_joints(names) 订阅关节，或用 robot.track(cam,(x,y,w,h)) 跟踪当前原始全图中的纹理区域。m["sensors"]["joints"]["joints"][name] 与 s.joints[name] 格式相同，m["sensors"]["track."+cam] 含原图框、score 和 lost，需考虑相机运动。用 robot.watch_joints() 或将跟踪框设为 None 取消。',
    '异步动作如 robot.launch("write", joints, duration=1.)。用 robot.join(stop_if=predicate) 在每次更新时本地执行纯函数 predicate(m)，检查 age_ms、缺失读数和错误。返回 True 中断动作，随后检查 .motion 并重新观测。也可用 m=robot.monitor(timeout=.25,history=True) 读取传感器和事件。动作期间可并行计算，用 robot.onboard(name)、robot.external(id) 或 robot.look("all",live=True,tile=True) 读取无深度和外参的 RGB，也可先结束单元继续推理。异步结果未收取时，状态读取、observe() 和下一次运动不可用。robot.join() 或 robot.interrupt() 可收取结果。',
    skill,
  ]
    .filter(Boolean)
    .join('\n');
  return { ...session, tools, initialCode, instructions };
}
