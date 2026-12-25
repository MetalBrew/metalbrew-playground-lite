import { drawCamera, watchVideo } from '../sim2real/browser-camera.js';
import { realCameraKey } from '../sim2real/devices.js';
import { streamCamera } from '../sim2real/camera-preview.js';
import { cameraLayout, cameraChannels } from '../workspace/cameras.js';
import { sceneManifest } from '../workspace/scene.js';
import { virtualCamera } from '../workspace/observation.js';
import {
  cameraEvents,
  realCameras,
  removeCamera,
  pairCameras,
  setCameraNote,
} from '../sim2real/camera-nodes.js';

function pixels(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d');
}
function draw({ width, height, rgb }, ctx = pixels(width, height)) {
  if (ctx.canvas.width !== width) ctx.canvas.width = width;
  if (ctx.canvas.height !== height) ctx.canvas.height = height;
  const image = ctx.createImageData(width, height);
  for (let i = 0, j = 0; i < rgb.length;) {
    image.data[j++] = rgb[i++];
    image.data[j++] = rgb[i++];
    image.data[j++] = rgb[i++];
    image.data[j++] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}
function region(width, height, crop) {
  const [x, y, w, h] = crop;
  if (
    crop.length !== 4 ||
    !crop.every(Number.isInteger) ||
    x < 0 ||
    y < 0 ||
    w <= 0 ||
    h <= 0 ||
    x + w > width ||
    y + h > height
  )
    throw Error('Crop outside frame');
  return { width: w, height: h, principal: [(width - 1) / 2 - x, (height - 1) / 2 - y], fullHeight: height };
}

async function readReal(camera, crop) {
  const { connection, name, video } = camera;
  let ctx, sequence;
  if (video) {
    await camera.ready;
    if (video.readyState < 2 || !video.srcObject?.active || video.srcObject.getVideoTracks()[0].muted)
      throw Error('Camera offline');
    ctx = pixels(video.videoWidth, video.videoHeight);
    drawCamera(camera, ctx);
    sequence = video.getVideoPlaybackQuality().totalVideoFrames;
  } else {
    const frame = await connection.request('camera', { name, preview: true });
    if (!frame) throw Error(name + ': no new camera frame');
    const bitmap = await createImageBitmap(new Blob([frame.jpeg], { type: 'image/jpeg' }));
    ctx = pixels(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    sequence = frame.sequence;
  }
  const view = crop && region(ctx.canvas.width, ctx.canvas.height, crop);
  const { width, height } = view || ctx.canvas;
  const data = ctx.getImageData(crop?.[0] ?? 0, crop?.[1] ?? 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < data.length;) {
    rgb[j++] = data[i++];
    rgb[j++] = data[i++];
    rgb[j++] = data[i++];
    i++;
  }
  return { ...view, width, height, rgb, sequence };
}

export function createCameraNodes({ project, entry, stage, lab, state, changed }) {
  const events = new EventTarget();
  let draft;
  const sim = () => cameraLayout(entry.config);
  const backend = () => {
    const { mode, switching } = state();
    if (disposed || switching) throw Error('Camera environment changed');
    return mode;
  };
  let disposed = false,
    revision = 0;
  function refresh() {
    revision++;
    events.dispatchEvent(new Event('change'));
    changed();
  }
  cameraEvents.addEventListener('change', refresh);
  function list(mode = backend()) {
    if (mode === 'sim') return sim();
    return realCameras().map(({ id, label, note, fov, nodeName }) => ({ id, label, note, fov, nodeName }));
  }
  function instances(mode) {
    const { robots, devices } = state();
    return mode === 'real' ? devices : robots;
  }
  function mounted(mode = backend()) {
    const real = mode === 'real';
    return instances(mode).flatMap((robot) => {
      const names = real ? Object.keys(robot.info.cameras) : robot.cameras;
      return cameraChannels(names, real ? realCameraKey : undefined).map((channel) => ({
        ...channel,
        id: robot.id + '/' + channel.key,
        robot: robot.id,
        connection: robot.connection,
      }));
    });
  }
  function previews(mode) {
    return mounted(mode).flatMap((channel) =>
      [channel.name, ...channel.lenses.filter((name) => name !== channel.name)].map((name, i) => ({
        ...channel,
        name,
        id: i ? channel.robot + '/' + name : channel.id,
        lens: mode === 'real' ? realCameraKey(name) : name,
      })),
    );
  }
  function onboard(robot) {
    return mounted()
      .filter((c) => c.robot === robot)
      .map((c) => c.key);
  }
  function allowed(camera, robot, mode) {
    return mode === 'sim'
      ? camera.robots.includes(robot)
      : !realCameras()
          .find((c) => c.id === camera.id)
          .excluded.has(robot);
  }
  function access(robot, mode = backend()) {
    return list(mode).map((c) => ({ id: c.id, note: c.note, fov: c.fov, enabled: allowed(c, robot, mode) }));
  }
  function visible(robot) {
    return access(robot)
      .filter((c) => c.enabled)
      .map(({ id, note, fov }) => ({ id, note, fov }));
  }
  function edit({ action, id, robot, enabled, position, target, fov, note, name }, source = 'user') {
    const mode = backend();
    const settings = mode === 'sim' ? JSON.parse(project.files.get(sceneManifest)) : null;
    const nodes = mode === 'sim' ? cameraLayout(settings) : realCameras();
    const node = nodes.find((c) => c.id === id);
    if (action !== 'add' && !node) throw Error('Unknown camera: ' + id);
    if (action === 'access') {
      if (!instances(mode).some((r) => r.id === robot) || typeof enabled !== 'boolean')
        throw Error('Expected robot and enabled');
      if (mode === 'real') {
        const { excluded } = node;
        if (enabled) excluded.delete(robot);
        else excluded.add(robot);
      } else node.robots = enabled ? [...node.robots, robot] : node.robots.filter((r) => r !== robot);
    } else if (action === 'remove') {
      if (mode === 'real') return removeCamera(id);
      nodes.splice(nodes.indexOf(node), 1);
    } else if (mode === 'real') {
      if (action !== 'edit' || name != null || position || target)
        throw Error('Pair REAL cameras via the camera panel');
      if (fov != null) {
        if (!Number.isFinite(fov) || fov < 1 || fov > 179) throw Error('Invalid vertical FOV');
        node.fov = fov;
      }
      if (note != null) setCameraNote(node, note);
    } else if (action === 'add') nodes.push({ id, position, target, fov, note });
    else if (action === 'edit') {
      Object.assign(node, {
        id: name ?? id,
        position: position ?? node.position,
        target: target ?? node.target,
        fov: fov ?? node.fov,
        note: note ?? node.note,
      });
    } else throw Error('Unknown camera action');
    if (mode === 'sim') {
      const cameras = cameraLayout({ cameras: nodes });
      project.write(sceneManifest, JSON.stringify({ ...settings, cameras }, null, 2), source);
      entry.config = { ...entry.config, cameras };
      refresh();
    } else cameraEvents.dispatchEvent(new Event('change'));
  }
  async function read(id, robot, preview = false, crop) {
    const mode = backend(),
      version = revision;
    const node = (mode === 'sim' ? sim() : realCameras()).find((c) => c.id === id);
    const body =
      !node &&
      (preview || robot ? previews(mode) : mounted(mode)).find(
        (c) => c.id === id && (!robot || c.robot === robot),
      );
    if (!body && (!node || (robot && !allowed(node, robot, mode)))) throw Error('Camera unavailable: ' + id);
    let frame;
    if (mode === 'sim') {
      const pose = body
        ? await lab({ action: 'camera', camera: body.robot + '/' + body.name })
        : virtualCamera(preview && draft?.id === id ? draft : node);
      frame = await stage.captureCamera(pose.resolution || preview ? pose : { ...pose, resolution: [640, 480] });
      if (crop) {
        const { width, height, rgb } = frame;
        const view = region(width, height, crop);
        const pixels = new Uint8Array(view.width * view.height * 3);
        for (let i = 0; i < view.height; i++) {
          const start = ((crop[1] + i) * width + crop[0]) * 3;
          pixels.set(rgb.subarray(start, start + view.width * 3), i * view.width * 3);
        }
        frame = { ...frame, ...view, rgb: pixels };
      }
    } else frame = await readReal(body || node, crop);
    if (backend() !== mode || (!preview && revision !== version)) throw Error('Camera changed');
    const { rgb, width, height, sequence, principal, fullHeight } = frame;
    return { rgb, width, height, sequence, principal, fullHeight, fov: node?.fov ?? frame.fov, fisheye: frame.fisheye };
  }
  async function rua({ op, id, crop }, robot) {
    if (op === 'list') return { json: JSON.stringify(visible(robot)) };
    if (op === 'views') {
      const sources = [];
      for (const node of visible(robot)) sources.push(['external/' + node.id, node.id, 'external']);
      const entries = await Promise.all(
        sources.map(async ([key, source, sync]) => {
          try {
            return [key, await cameraFrame(source, robot, sync)];
          } catch (error) {
            return [key, { error: error.message }];
          }
        }),
      );
      return { views: Object.fromEntries(entries) };
    }
    if (op === 'onboard') {
      const match = previews(backend()).find((c) => c.robot === robot && (c.key === id || c.lens === id));
      if (!match) throw Error('Unknown onboard camera');
      id = match.id;
    } else if (op !== 'read' || typeof id !== 'string' || id.includes('/'))
      throw Error('Unknown camera operation');
    return cameraFrame(id, robot, op === 'onboard' ? 'onboard' : 'external', crop);
  }
  async function cameraFrame(id, robot, sync, crop) {
    const { width, height, rgb, sequence, fov, principal, fullHeight, fisheye } = await read(id, robot, false, crop);
    const focal = fov ? (fullHeight ?? height) / (2 * Math.tan((fov * Math.PI) / 360)) : null;
    return {
      rgb,
      frame: JSON.stringify({
        camera: fisheye ? 'head_camera' : id,
        principal,
        shape: [height, width, 3],
        position: null,
        rotation: null,
        focal,
        sequence,
        sync: fisheye ? 'raw' : sync,
        calibration: fisheye && !crop ? [sync, null, null, fisheye] : null,
      }),
    };
  }
  async function agent(input, signal) {
    if (input.action === 'pair') {
      signal.throwIfAborted();
      if (!state().real || !/^[A-Z0-9]{4}$/i.test(input.code ?? ''))
        throw Error('Expected a camera pairing code in a REAL-enabled workspace');
      await pairCameras(input.code, signal);
      return { paired: list('real') };
    }
    if (input.action === 'read') {
      const frame = await read(input.id);
      return {
        image: draw(frame).toDataURL('image/jpeg', 0.88),
        width: frame.width,
        height: frame.height,
        fov: frame.fov,
        horizontalFov: frame.fisheye && (frame.fisheye * 180) / Math.PI,
      };
    }
    if (input.action !== 'list') edit(input, 'agent');
    if (input.action === 'remove') return { removed: input.id };
    const mode = backend(),
      robots = instances(mode);
    return {
      backend: mode,
      mounted: mounted(mode).map((c) => c.id),
      nodes: list(mode).map((c) => ({
        ...c,
        robots: robots.filter((r) => allowed(c, r.id, mode)).map((r) => r.id),
      })),
    };
  }
  function stream(id, canvas, onError, painted) {
    if (backend() === 'real') {
      const camera = [...realCameras(), ...previews('real')].find((c) => c.id === id);
      if (!camera) throw Error('Camera unavailable');
      if (camera.video) {
        const context = canvas.getContext('2d');
        return watchVideo(camera.video, () => {
          drawCamera(camera, context);
          painted?.();
        });
      }
      return streamCamera(camera.connection, camera.name, canvas, onError, painted);
    }
    let stopped = false,
      timer;
    async function tick() {
      if (stopped) return;

      if (!document.hidden && !state().switching)
        try {
          const frame = await read(id, null, true);
          if (!stopped) {
            draw(frame, canvas.getContext('2d'));
            painted?.();
          }
        } catch (e) {
          if (stopped) return;
          if (!state().switching) return onError(e);
        }
      if (!stopped) timer = setTimeout(tick, 85);
    }
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
  return {
    events,
    list,
    mounted,
    previews,
    previewPose(value) {
      draft = value;
    },
    onboard,
    edit,
    access,
    visible,
    async snapshot(id, robot) {
      return createImageBitmap(draw(await read(id, robot)));
    },
    agent,
    rua,
    stream,
    refresh,
    dispose() {
      disposed = true;
      cameraEvents.removeEventListener('change', refresh);
    },
  };
}
