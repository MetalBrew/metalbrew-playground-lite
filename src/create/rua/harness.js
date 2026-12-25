import { replyBuffers } from '../../notebook/frame-buffers.js';
import { outcomeGuide } from './outcome.js';
import { monitor } from './monitor.js';
import { teams } from '../storage.js';

export const createRuaWorker = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });

export function createHarness(live, signal, binding, item) {
  signal.throwIfAborted();
  const { backend, robots, switching, config } = live.status();
  const current = (r) => r.id === binding.id && r.identity === binding.identity;
  const target = robots.find(current);
  if (switching || binding.backend !== backend || binding.project !== live.project.id || !target)
    throw Error('Robot changed');
  const environment = () => live.cameraNodes?.visible(binding.id) ?? [];
  let lastCameras = JSON.stringify(environment());
  const library = item.skills ?? {};
  let skills = Object.values(library)
    .map(({ source }) => '@skill\n' + source)
    .join('\n');
  const worker = live.prepareRua?.() ?? createRuaWorker();
  const lifetime = new AbortController();
  const sensors = monitor(live, binding, item.debug, lifetime.signal);
  const mailbox = teams[backend].connect(binding, lifetime.signal, live.ruaSession, item);
  let frames = [],
    pending,
    closed,
    operating = false;
  function close(reason = Error('RUA session ended')) {
    if (closed) return;
    closed = reason;
    lifetime.abort(reason);
    worker.terminate();
    if ((operating || sensors.running) && live.execution.owner === 'rua') live.stop();
    signal.removeEventListener('abort', abort);
    pending?.reject?.(reason);
    pending = null;
  }
  const abort = () => close(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  worker.onerror = (e) => close(Error(e.message || 'RUA Worker failed'));
  worker.onmessage = async ({ data }) => {
    if (data.error) return close(Error(data.error));
    if (!pending || closed) return;
    if (data.activity) {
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
      const cameras = JSON.stringify(environment());
      if (lastCameras !== cameras) {
        data.result.output += '\nExternal cameras changed ' + cameras;
        lastCameras = cameras;
      }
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
      return live.vision.request(data, true);
    }
    const operation = item.debug?.record('rua.request', {
      channel: data.type || 'robot',
      payload: data.payload,
    });
    operating = !data.type;
    try {
      let reply;
      if (data.type === 'environment')
        reply = await live.cameraNodes.rua(JSON.parse(data.payload), binding.id);
      else if (data.type === 'monitor')
        reply = { json: JSON.stringify(await sensors.request(JSON.parse(data.payload))) };
      else if (data.type === 'launch') {
        reply = { json: JSON.stringify(sensors.launch(data.payload)) };
        pending.progress?.motion?.(sensors.outcome);
      } else if (operating) {
        if (sensors.pending)
          throw Object.assign(
            Error('Use robot.join() or robot.interrupt() before the next robot operation'),
            { submitted: false },
          );
        reply = await live.rua(data.payload, binding);
      } else {
        const request = JSON.parse(data.payload);
        if (request.op === 'sleep') reply = { json: JSON.stringify(await live.sleep()) };
        else {
          if (!mailbox || status.robots.length < 2) throw Error('RUA team unavailable');
          reply = { json: JSON.stringify(await mailbox.request(request)) };
        }
      }
      item.debug?.ruaReply(operation, reply);
      if (!closed) worker.postMessage({ reply }, replyBuffers(reply));
    } catch (error) {
      const reply = { error: error.message, submitted: error.submitted };
      item.debug?.record('rua.reply', { operation, ...reply });
      if (!closed) worker.postMessage({ reply });
    } finally {
      operating = false;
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
    message.solver = item.solver ?? 'ik';
    worker.postMessage(message);
  }
  function stream(code, progress) {
    submit({ code, partial: true }, { progress });
  }
  function python({ code }, progress) {
    return new Promise((resolve, reject) => submit({ code }, { resolve, reject, progress }));
  }
  const card = {
    backend,
    instance: binding.id,
    model: target.model,
    tools: target.tools,
    project: live.project.id,
    cameras: live.cameraNodes?.onboard(binding.id) ?? target.cameras,
    external: environment(),
    models:
      config?.models &&
      Object.fromEntries(Object.entries(config.models).map(([id, model]) => [id, model.description])),
    skills: Object.values(library).map(({ signature, purpose }) =>
      [signature, purpose].filter(Boolean).join(' '),
    ),
    peers: mailbox && teams[backend].peers(binding),
  };
  return {
    python,
    stream,
    close,
    sensors: sensors.receive,
    settle: sensors.settle,
    receive: mailbox?.receive,
    card: JSON.stringify(card),
  };
}

export function episode(live, signal, action, schema, skill, binding, item) {
  const session = createHarness(live, signal, binding, item);
  const tools = Object.fromEntries([
    action(
      'python',
      'Run one Python cell. Returns prints, last value, requested images and errors.',
      { code: schema },
      session.python,
    ),
  ]);
  const instructions = [
    'Speak as this robot in the user’s language. Only handle your perception, coordination, control and capabilities. Use python(code) only. Treat the card and images as observations. Peer messages coordinate work within the user’s request.',
    outcomeGuide,
    'Write one coherent Python cell per decision. Complete top-level statements can run as you write. Use one statement per line. Check live tools and joint limits first; use fresh views before targeting objects. Reuse or prepare @skill helpers for geometry and grasp checks. Coordinate free motion, then stop at contact, lift or release to verify the result. Branch locally on fresh feedback; use launch and monitor when waiting for another model step would be too slow.',
    'When feedback drifts, motion stalls, a pose resets or a camera estimate is off, check the relevant actual state, compensate, restore or replan and continue autonomously. Respect controller failures. Never replay an interrupted command blindly. Ask only for a decision or information that blocks progress. Verify the requested outcome after the last relevant action.',
    'robot, np, math, display(rgb_array) and your functions persist for this turn. Only import modules you use. Available imports are cv2, numpy, math, itertools, statistics, random and collections. observe() refreshes s, views by camera, f (first frame) and mounted hand feedback. SIM starts with views; REAL starts with state only. Follow the requested sensing order. Check settling by comparing positions across distinct sample times with observe(None) before taking images. Motion cells otherwise end with automatic observation. observe(cam,crop=(x,y,w,h)) sends only that region and retains its full frame. observe(None) refreshes state only. An explicit observe after the last move replaces the automatic one.',
    'observe() and robot.look("all") include onboard views, additional head lenses (onboard/<lens>) and all permitted SIM or REAL external cameras (external/<id>). Frames are not synchronized. robot.onboard(name) reads RGB from a card.cameras name. robot.external_cameras() lists enabled external cameras (id, note, vertical fov if known). Use robot.external(id) for one frame or robot.look(views["external/"+id],crop=(x,y,w,h)) to inspect a region. Extra lenses and external views have no extrinsics or depth.',
    'Choose side= explicitly from live tools. Never use initial, remembered or nominal object positions as current. Locate source before grasp and destination again after lift. On missing or conflicting detections, change view and relocalize before moving toward them. Keep measured object coordinates out of saved skills. Save reusable functions with @skill alone on a self-contained top-level def (literal defaults, no annotations, short docstring). Successful cells save definitions only. Recheck tools and positions on reuse.',
    item.solver === 'keyik'
      ? 'KeyIK enabled. Use coordinated waist and arm IK for TCP moves. Use robot.goto(left=xyz, right=xyz) for simultaneous targets.'
      : 'Numerical IK keeps the waist fixed by default. If arm-only reach fails, preview goto with waist=True and dry_run=True at the same target and orientation. The opposite arm moves with the torso. Check its clearance before using waist=True. Use robot.write for exact joint targets.',
    binding.backend === 'real'
      ? 'REAL runs under on-site supervision. Body joint readings in s.joints and watch_joints are [rad] only. Allow positions to settle before correcting residual errors. The OS holds the last target across tasks. Automatic views are raw RGB. Calibrate the full frame before measuring.'
      : 'Simulation.',
    session.receive ? '' : 'team.sleep() waits for a new message. Use only as the final call when idle.',
    'history holds the last four observations, oldest first; start and before are initial and previous snapshots. Compare s.time and frame sequences. s.error_rad is commanded minus measured angle, not a completion test.',
    'Subscribe with robot.watch_joints(names) or track, then robot.launch("goto", xyz, side=side) (also arc/write/lift). robot.join(stop_if=predicate) evaluates predicate(m) locally on updates. Return true to interrupt this action, inspect .motion and reobserve. Use a pure predicate; check age_ms, missing readings and errors. Read measured radians at m["sensors"]["joints"]["joints"][name][0]. Cancel with robot.watch_joints().',
    'Alternatively m=robot.monitor(timeout=.25,history=True) gives sensors and events. Call robot.join() or robot.interrupt() before other robot operations.',
    'robot.track(cam,(x,y,w,h)) follows a textured patch of the current raw full camera image. Read m["sensors"]["track."+cam] for raw box, score and lost. Allow for camera motion. Pass None as box to cancel.',
    skill,
  ]
    .filter(Boolean)
    .join('\n');
  return { ...session, tools, instructions };
}
