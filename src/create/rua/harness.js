import { evidenceStore } from './evidence.js';
import { turnCapabilities } from '../../workspace/rua-capabilities.js';
import { locale, msg } from '../../locales/index.js';
import { replyBuffers } from '../../notebook/frame-buffers.js';
import { outcomeGuide } from './outcome.js';
import { monitor } from './monitor.js';
import { recordingSeconds } from './video.js';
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
    handledGrip,
    launched = false;
  let skills = Object.values(item.skills ?? {})
    .map(({ source }) => '@skill\n' + source)
    .join('\n');
  const worker = live.prepareRua();
  const lifetime = new AbortController();
  evidence ??= evidenceStore([item], item);
  const sensors = monitor(live, binding, item.debug, lifetime.signal, options, evidence, target);
  const recorded = sensors.recording?.cameras;
  const mailbox = options.team
    ? teams[backend].connect(binding, lifetime.signal, live.ruaSession, item)
    : undefined;
  let activityAction,
    frames = [],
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
    if (closed || (!pending && !data.background && data.type !== 'vision')) return;
    if (data.activity) {
      const step = data.activity;
      step[step.done ? 'end' : 'start'] = sensors.clock.now();
      // A concurrent read or join does not own the policy's next action.
      if (!step.done) activityAction = sensors.pending ? null : evidence.current;
      else if (activityAction !== null && activityAction !== evidence.current) {
        const action = evidence.current;
        step.action = action.id;
        if (action.start != null) step.start = action.start;
        if (action.end != null) step.end = action.end;
      }
      const { failed, error, result } = step;
      if (failed && error?.includes('Self-collision')) {
        if (error.includes('rejected before motion')) collision = true;
        else rejectedPaths++;
      } else if (result?.ok) rejectedPaths = 0;
      const change = sensors.gripChange;
      if (
        change &&
        result?.shown &&
        Object.values(result.coverage).some(
          (view) => view.selected > 0 && view.selected_first <= change.time && change.time <= view.selected_last,
        )
      )
        handledGrip = change;
      if (step.method && sensors.running) step.concurrent = true;
      return pending.progress?.(step);
    }
    if (data.planned) return pending.progress?.reserve?.(data.planned);
    if (data.frame) {
      evidence.frame(data.frame, sensors.clock.now());
      frames.push(data.frame);
      pending.progress?.frame?.(data.frame);
      return;
    }
    if (data.result) {
      if (data.skills) item.skills = { ...item.skills, ...data.skills };
      if (data.compact) item.compactRequested = true;
      const status = live.status();
      if (status.switching || status.backend !== backend) return close(Error('Robot changed'));
      failures = data.result.success ? 0 : failures + 1;
      if (!failures) stalled = false;
      const result = data.result;
      const changes = evidence.changes(!result.success);
      const anchor = sensors.clock.result();
      result.output = [
        'result t=' + anchor,
        changes,
        !result.success && 'Cell stopped at error. Following statements did not run. Earlier effects persist.',
        result.output,
      ].filter(Boolean).join('\n');
      pending.resolve({ ...result, framesForChat: frames });
      frames = [];
      pending = null;
      return;
    }
    if (data.type !== 'vision' && typeof data.payload !== 'string')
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
                recording: sensors.recording?.status(),
                marks: evidence.marks(),
                skills: skillList(),
              }
            : evidence.read(request, (frame) => {
                frames.push(frame);
                pending.progress?.frame?.({ ...frame.recalled.info, data: frame.recalled.data });
              });
        reply = { json: JSON.stringify(value) };
      } else if (views || data.type === 'environment')
        reply = sensors.clock.frames(await live.cameraNodes.rua(JSON.parse(data.payload), binding.id, options));
      else if (data.type === 'recording') {
        if (!sensors.recording) throw Error('Unknown robot operation');
        reply = await sensors.recording.request(JSON.parse(data.payload));
      } else if (data.type === 'monitor')
        reply = { json: JSON.stringify(await sensors.request(JSON.parse(data.payload))) };
      else if (data.type === 'launch') {
        reply = { json: JSON.stringify(sensors.launch(data.payload)) };
        launched = true;
        pending.progress?.motion?.(sensors.outcome);
      } else if (robot) {
        if (operating || (sensors.pending && !data.background))
          throw Object.assign(
            Error(
              'Use robot.join() or robot.interrupt() before SDK access, or use robot.look("all", live=True) for RGB',
            ),
            { submitted: false },
          );
        operating = true;
        try {
          reply = await sensors.execute(data.payload);
        } finally {
          operating = false;
        }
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
      if (!closed) worker.postMessage({ reply, id: data.id }, replyBuffers(reply));
    } catch (error) {
      const reply = { error: error.message, submitted: error.submitted };
      item.debug?.record('rua.reply', { operation, ...reply });
      if (!closed) worker.postMessage({ reply, id: data.id });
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
    message.ik = options.ik;
    message.autoObserve = options.autoObserve;
    message.recording = !!sensors.recording;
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
          (options.ik !== 'off'
            ? 'robot.goto(..., dry_run=True) 可比较候选位姿。'
            : 'robot.write(..., dry_run=True) 可预演候选关节运动。'),
      );
    }
    const change = sensors.gripChange;
    if (change && change !== handledGrip) {
      handledGrip = change;
      const { id, time, key, side, alert } = change;
      const review = recorded?.length && sensors.clock.now() - time < recordingSeconds;
      const wrist = side ?? key?.split('.')[1];
      const cam = recorded?.includes(wrist) ? wrist : recorded?.includes('head') ? 'head' : recorded?.[0];
      notes.push(
        `${id} ${key ?? side} 出现 ${alert}，仅凭这项反馈无法确认物体是否滑脱。` +
          (review
            ? `可用 robot.review(event="${id}",cam=${JSON.stringify(cam)}) 查看事件前后的相对运动。若开头已发生变化，可沿时间轴向前查。`
            : '可对照物体与指尖的相对运动。'),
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
    ik: options.ik,
    gripDetection: options.gripDetection,
    recording: recorded,
    model: target.model,
    tools: target.tools,
    project: live.project.id,
    cameras,
    models: options.descriptions,
  };
  return {
    options,
    recorded,
    python,
    stream,
    close,
    sensors: sensors.receive,
    compactDelay: () =>
      sensors.gripChange !== handledGrip || collision || rejectedPaths >= 2 || (failures && !stalled)
        ? 'feedback'
        : sensors.compactDelay(),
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
    'Python 按行流式执行。单元报错时可对照动作编号、回执和当前状态判断从哪里继续。completed 表示指令执行结束，实际效果看反馈。',
    '重复微调可在本地闭环，短循环用 r=control(policy,steps=4,cam=None)，后台用 robot.launch("control",policy,steps=4,cam=None)，稍后用 r=robot.join().result 取结果。policy(obs,last) 按新 obs.s、obs.hands、可选单路 obs.views[cam] 和上次 last.result（首次 last=None）返回 (动作名,关键字参数字典) 或 None 停止。中间快照不进 history。检查 r.reason、steps、last，耗尽步数不代表成功。',
    '普通动作直接同步调用。较长动作优先用 robot.launch 异步执行。需要在运动中观测、计算或根据反馈中断时也用异步。持物搬运或大幅换姿前，用 dry_run=True 预演支持的动作。成功后检查 .duration 和 .posture。耗时异常时可先结束单元，比较其他姿态、途经点或关节方案再执行。推理时环境仍在变化，抓取前可先规划后续动作。',
    '异步运动期间可用 robot.monitor(timeout=.25,history=True) 查传感器和事件、用 robot.onboard(name)、robot.external(id) 或 robot.look("all",live=True,tile=True) 取实时 RGB，也可结束单元并行推理。读取 SDK 状态、observe() 或下一动作前用 robot.join() 收取结果，或 robot.interrupt() 请求中断并收取。',
    '试提和持物搬运前核对反馈。单个动作和闭环都可在 robot.launch(...,stop_if=predicate) 时开始本地监测，推理期间仍生效。也可稍后在 robot.join(stop_if=predicate) 开始。predicate(m) 只读当前快照和后续传感器更新，返回 True 请求中断。留意 age_ms、缺测和错误，收取后检查 motion、误差和告警。',
    session.recorded?.length &&
      '怀疑打滑、结果不明或多次尝试未成功时，即使没有告警，也在重试前尽早回看。先用 robot.review(action=-1) 看动作全程及前后，或按事件看较宽时段。画面在单元结束后送达。证据足够就继续。若没看到关键变化，下一单元趁录像还在，按帧时间前移、后移或扩大区间。若变化发生在两帧之间，缩窗用单路取满 12 帧。遮挡或细节不清可换视角，或复用 look 的 crop、rotate、raw。',
    '本轮保留 robot、np、math、display(rgb_array) 和自定义函数。只按需导入 cv2、numpy、math、itertools、statistics、random、collections、io（StringIO、BytesIO）、contextlib（redirect_stdout、redirect_stderr）。',
    'observe 首次显示完整摘要，此后按变化报告。detail="full" 可重看完整摘要。observe(None) 只刷新状态 s 和末端反馈，清空 views 和 f。observe(None,detail="silent") 静默更新，按需自行提取数据。s.posture 含肘位、双臂灵活度和限位余量，进入近限或低灵活度区域时另有事件。',
    autoObserve
      ? '运动单元结束时自动观测，最后一次移动后显式 observe 会替代自动观测。'
      : '自动观测已关闭。按需调用 observe() 获取初始状态和动作反馈。',
    'observe() 还刷新按相机名索引的 views 和首帧 f。展示已有帧可用 robot.look(f,resized=480)，局部用 crop=(x,y,w,h)，保留相机、时间和像素映射。display() 适合展示自行处理的数组。',
    '图注的尺寸为原图→模型图。网格、裁剪和定位使用原帧像素。robot.source_pixel("I1.2",(u,v)) 将最近一次显示的模型图像素换算成 camera 和 xy，含拼图和裁剪偏移。observe、robot.look、display、robot.recall 可用 resized=False 查看原尺寸或用正整数指定发送长边。',
    'observe() 和 robot.look("all") 包含每个机载通道一个视图及可用的外部相机 external/<id>，各帧不同步。根据 s.cameras 和实际帧选择视角与深度来源。robot.camera(name) 和 robot.onboard(name) 返回 CameraFrame，取数组用 .rgb。可传 left、right、head 或对应镜头全名。robot.external_cameras() 列出 ID、备注和已知垂直视场角。robot.external(id) 取单帧，反复查看局部时传原图像素 crop=(x,y,w,h)。附加镜头和外部相机初始无外参和深度，几何未知时匹配结果仅为像素。',
    '本轮共用从 0 开始的会话秒。result t 是本次单元结果的时间，推理期间时间可能继续推进。s.time、帧 t、动作 A轮.序号 的起止和事件 E轮.序号 均在同一时间轴。图 I轮.序号 的 +秒相对关联动作开始，历史图沿用原时间。robot.monitor() 返回当前 time 和上次结果 anchor。只为关键证据调用 robot.mark("I1.2","标签")。robot.marks() 列出标记，robot.recall("标签") 或传图号重新显示历史图，最终回复可用 [image:标签] 引用。历史图不代表当前状态。',
    '需要细查时 robot.recall("A1.2") 查看动作和关联图号，传 section="input"、"result"、"states" 或 "samples" 读取详情。长输出用 robot.recall("O1.2",offset=0) 分页，按 next 继续。通常依据变化反馈决策，必要时用 s、robot.state() 或 robot.environment() 核实当前环境。',
    'Result 可用 .keys() 查看字段、.get() 读取可选值。start、before、history[-1] 分别为首次、上次和最近一次观测快照，含 .s、.views、.hands，如 start.s.arms[side]。history 保留最近 10 次。',
    '用 robot.watch_joints(names) 订阅关节，或用 robot.track(cam,(x,y,w,h)) 跟踪当前原始全图中的纹理区域。m["sensors"]["joints"]["joints"][name] 与 s.joints[name] 格式相同，m["sensors"]["track."+cam] 含原图框、score 和 lost，需考虑相机运动。用 robot.watch_joints() 或将跟踪框设为 None 取消。',
    skill,
  ]
    .filter(Boolean)
    .join('\n');
  return { ...session, tools, initialCode, instructions };
}
