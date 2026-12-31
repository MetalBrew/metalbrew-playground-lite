import { onboardIntrinsics } from '../sim2real/intrinsics.js';
import { drawRectified } from '../sim2real/rectify.js';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { wallTime } from '../create/rua/clock.js';
import { cameraResolution, recordingSize } from '../simulation/wrist-camera-mounts.js';
import { msg } from '../locales/index.js';
import { cameraEnabled, ruaCapabilities } from '../workspace/rua-capabilities.js';
import { drawCamera } from '../sim2real/browser-camera.js';
import { realCameraKey } from '../sim2real/devices.js';
import { streamCamera } from '../sim2real/camera-preview.js';
import { cameraLayout, cameraChannels, cameraSide } from '../workspace/cameras.js';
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
function draw({ width, height, rgb }) {
  const ctx = pixels(width, height);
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

function streaming(video) {
  return video.readyState >= 2 && video.srcObject?.active && !video.srcObject.getVideoTracks()[0].muted;
}

async function readReal(camera, crop) {
  const { connection, name, video } = camera;
  let ctx, sequence, time, corrected;
  if (video) {
    await camera.ready;
    if (!streaming(video)) throw Error('Camera offline');
    ctx = pixels(video.videoWidth, video.videoHeight);
    time = wallTime();
    drawCamera(camera, ctx);
    sequence = video.getVideoPlaybackQuality().totalVideoFrames;
  } else {
    const frame = await connection.request('camera', { name, preview: true });
    if (!frame) throw Error(name + ': no camera frame');
    time = wallTime();
    const bitmap = await createImageBitmap(new Blob([frame.jpeg], { type: 'image/jpeg' }));
    ctx = pixels(bitmap.width, bitmap.height);
    try {
      corrected = drawRectified(ctx, bitmap, camera.intrinsics);
    } finally {
      bitmap.close();
    }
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
  const result = { ...view, width, height, rgb, sequence, time, fov: camera.fov };
  if (corrected) {
    result.focal = corrected.focal;
    result.principal = corrected.principal.map((v, i) => v - (crop?.[i] ?? 0));
  }
  return result;
}

export function createCameraNodes({ project, entry, stage, lab, state, changed }) {
  const events = new EventTarget();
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
        depth: !real && !robot.cameraMounts?.[channel.side]?.fisheye,
        lens: real ? realCameraKey(channel.name) : channel.name,
        id: robot.id + '/' + channel.key,
        robot: robot.id,
        connection: robot.connection,
        get intrinsics() {
          return real ? onboardIntrinsics(robot.info.id, channel.name) : undefined;
        },
      }));
    });
  }
  function onboard(robot, options = ruaCapabilities(entry.config, robot)) {
    return mounted()
      .filter((c) => c.robot === robot && cameraEnabled(options, cameraSide(c.key)))
      .map((c) => c.key);
  }
  function allowed(camera, robot, mode, options) {
    if (options?.external) return options.external.includes(camera.id);
    return mode === 'sim'
      ? camera.robots.includes(robot)
      : !realCameras()
          .find((c) => c.id === camera.id)
          .excluded.has(robot);
  }
  function access(robot, options) {
    const mode = backend();
    const nodes = mode === 'sim' ? sim() : realCameras();
    return nodes.map((c) => ({
      id: c.id,
      note: c.note,
      fov: c.fov,
      enabled: allowed(c, robot, mode, options),
      available: mode === 'sim' || streaming(c.video),
    }));
  }
  function visible(robot, options) {
    return access(robot, options)
      .filter((c) => c.enabled && c.available)
      .map(({ id, note, fov }) => ({ id, note, fov }));
  }
  function edit({ action, id, robot, enabled, position, target, fov, note, name }, source = 'user') {
    const mode = backend();
    const settings = mode === 'sim' ? JSON.parse(project.files.get(sceneManifest)) : null;
    const nodes = mode === 'sim' ? cameraLayout(settings) : realCameras();
    const node = nodes.find((c) => c.id === id);
    if (action !== 'add' && !node) throw Error('Unknown camera: ' + id);
    if (action === 'remove' || (action === 'access' && !enabled)) {
      for (const { id: owner } of instances(mode)) {
        if (action === 'access' && robot !== owner) continue;
        if (allowed(node, owner, mode) && !onboard(owner).length && !visible(owner).some((c) => c.id !== id))
          throw Error(msg.createMode.capNeedCamera);
      }
    }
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
    }
    if (action === 'access') {
      events.dispatchEvent(new Event('change'));
      changed();
    } else if (mode === 'sim') refresh();
    else cameraEvents.dispatchEvent(new Event('change'));
  }
  function recordingSource(robot, cam, options, clock) {
    const mode = backend();
    const channel = mounted(mode).find((c) => c.robot === robot && cameraSide(c.key) === cam);
    const id = cam.startsWith('external/') && cam.slice(9);
    if (channel ? !cameraEnabled(options, cam) : !id || !options.external?.includes(id))
      throw Error('Camera unavailable: ' + cam);
    const [w, h] = recordingSize;
    if (mode === 'sim') {
      const mount = channel && instances(mode).find((r) => r.id === robot).cameraMounts[channel.side];
      const node = !channel && sim().find((c) => c.id === id);
      if (!mount && !node) throw Error('Camera unavailable: ' + cam);
      const pose = node ? virtualCamera(node) : { name: cam, fov: mount.fov, fisheye: mount.fisheye };
      const matrix = new Matrix4(), q = new Quaternion(), p = new Vector3();
      const local = mount && new Matrix4()
        .makeRotationFromQuaternion(q.set(...mount.quaternion.slice(1), mount.quaternion[0]))
        .setPosition(...mount.position);
      const read = async (timestamp) => {
        if (backend() !== mode) throw Error('Camera environment changed');
        if (mount) {
          const { poses } = state().snapshot;
          const i = mount.body * 7;
          q.set(poses[i + 4], poses[i + 5], poses[i + 6], poses[i + 3]);
          matrix.makeRotationFromQuaternion(q).setPosition(p.fromArray(poses, i)).multiply(local);
          const m = matrix.elements;
          pose.position = [m[12], m[13], m[14]];
          pose.rotation = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
        }
        const rgb = await stage.captureCamera.record(pose);
        return new VideoFrame(rgb, {
          format: 'RGBX', codedWidth: w, codedHeight: h, timestamp, transfer: [rgb.buffer],
        });
      };
      read.geometry = { resolution: cameraResolution, fisheye: pose.fisheye };
      return read;
    }
    if (channel?.connection.video) {
      const { codec, subscribe } = channel.connection.video;
      return {
        codec,
        geometry: {
          resolution: instances(mode).find((r) => r.id === robot).info.cameras[channel.name],
          get intrinsics() { return channel.intrinsics; },
        },
        subscribe: (output, error) => subscribe(channel.name, h, output, error),
      };
    }
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { alpha: false });
    let sequence;
    const read = async (timestamp) => {
      if (backend() !== mode) throw Error('Camera environment changed');
      let source, width, height, angle = 0;
      if (channel) {
        const frame = await channel.connection.request('camera', { name: channel.name, preview: true });
        if (!frame) throw Error('Camera offline');
        if (frame.sequence != null && sequence === frame.sequence) return;
        sequence = frame.sequence;
        timestamp = Math.round(clock.now() * 1e6);
        source = await createImageBitmap(new Blob([frame.jpeg], { type: 'image/jpeg' }));
        ({ width, height } = source);
      } else {
        const camera = realCameras().find((c) => c.id === id);
        if (!camera || !streaming(camera.video)) throw Error('Camera offline');
        source = camera.video;
        const stamp = source.getVideoPlaybackQuality().totalVideoFrames;
        if (stamp === sequence) return;
        sequence = stamp;
        width = source.videoWidth;
        height = source.videoHeight;
        angle = camera.rotation || 0;
      }
      try {
        read.geometry = {
          resolution: angle % 180 ? [height, width] : [width, height],
          get intrinsics() { return channel?.intrinsics; },
        };
        const scale = angle % 180 ? Math.min(w / height, h / width) : Math.min(w / width, h / height);
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.rotate(angle * Math.PI / 180);
        ctx.scale(scale, scale);
        ctx.drawImage(source, -width / 2, -height / 2);
        return new VideoFrame(canvas, { timestamp });
      } finally {
        ctx.restore();
        source.close?.();
      }
    };
    return read;
  }
  async function read(id, robot, crop, options) {
    const mode = backend(),
      version = revision;
    const node = (mode === 'sim' ? sim() : realCameras()).find((c) => c.id === id);
    const body = !node && mounted(mode).find((c) => c.id === id && (!robot || c.robot === robot));
    if (!body && (!node || (robot && !allowed(node, robot, mode, options))))
      throw Error('Camera unavailable: ' + id);
    let frame;
    if (mode === 'sim') {
      const pose = body
        ? await lab({ action: 'camera', camera: body.robot + '/' + body.name })
        : virtualCamera(node);
      pose.time ??= state().snapshot.status.time;
      frame = await stage.captureCamera(pose);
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
    if (backend() !== mode || revision !== version) throw Error('Camera changed');
    const { rgb, width, height, sequence, principal, fullHeight } = frame;
    return { rgb, width, height, sequence, time: frame.time, principal, fullHeight, focal: frame.focal, fov: node?.fov ?? frame.fov, fisheye: frame.fisheye };
  }
  async function rua({ op, id, crop, live }, robot, options) {
    if (op === 'list') return { json: JSON.stringify(visible(robot, options)) };
    if (op === 'views') {
      const mode = backend(),
        version = revision;
      const sources = live
        ? mounted(mode).filter((c) => c.robot === robot && cameraEnabled(options, cameraSide(c.key)))
        : [];
      for (const node of mode === 'sim' ? sim() : realCameras())
        if (allowed(node, robot, mode, options)) sources.push(node);
      if (!sources.length) return { views: {} };
      let frames;
      if (mode === 'sim') {
        const poses = await Promise.allSettled(
          sources.map(async (c) =>
            c.robot ? lab({ action: 'camera', camera: c.robot + '/' + c.name }) : { ...virtualCamera(c), time: state().snapshot.status.time },
          ),
        );
        const ready = poses.filter((p) => p.status === 'fulfilled').map((p) => p.value);
        const rendered = [];
        for (let i = 0; i < ready.length; i += 3)
          rendered.push(...await stage.captureCamera.batch(ready.slice(i, i + 3), true));
        let i = 0;
        frames = poses.map((p) => (p.status === 'fulfilled' ? rendered[i++] : p));
      } else {
        frames = await Promise.allSettled(sources.map((c) => readReal(c)));
      }
      const changed = backend() !== mode || revision !== version;
      const views = {};
      sources.forEach((c, i) => {
        const { status, value, reason } = frames[i];
        const key = c.robot ? c.key : 'external/' + c.id;
        if (changed) views[key] = { error: 'Camera changed' };
        else if (status === 'rejected') views[key] = { error: reason.message };
        else views[key] = cameraFrame(c.id, c.robot ? 'onboard' : 'external', value);
      });
      return { views };
    }
    if (op === 'onboard') {
      const available = mounted().filter((c) => c.robot === robot && cameraEnabled(options, cameraSide(c.key)));
      const exact = available.find((c) => c.key === id || c.lens === id || c.id === id);
      const matches = exact ? [exact] : available.filter((c) => cameraSide(c.key) === id);
      if (matches.length !== 1) {
        const names = available.map((c) => cameraSide(c.key) + ' (' + c.lens + ')').join(', ');
        const reason = matches.length ? 'Ambiguous' : 'Unknown';
        throw Error(
          `${reason} onboard camera ${JSON.stringify(id)}. Available: ${names || 'none'}. ` +
            'robot.onboard(name) returns CameraFrame. Use frame.rgb for pixels.',
        );
      }
      id = matches[0].id;
    } else if (op !== 'read' || typeof id !== 'string' || id.includes('/'))
      throw Error('Unknown camera operation');
    return cameraFrame(id, op === 'onboard' ? 'onboard' : 'external', await read(id, robot, crop, options), crop);
  }
  function cameraFrame(id, sync, frame, crop) {
    const { width, height, rgb, sequence, fov, principal, fullHeight, fisheye } = frame;
    const focal = fov ? (fullHeight ?? height) / (2 * Math.tan((fov * Math.PI) / 360)) : null;
    return {
      rgb,
      frame: JSON.stringify({
        camera: fisheye ? 'head_camera' : id,
        principal,
        shape: [height, width, 3],
        position: null,
        rotation: null,
        focal: frame.focal ?? focal,
        sequence,
        time: frame.time,
        sync: fisheye ? 'raw' : sync,
        calibration: fisheye && !crop ? [sync, null, null, fisheye] : null,
      }),
    };
  }
  async function agent(input, signal) {
    if (input.action === 'pair') {
      signal.throwIfAborted();
      if (!state().real || !/^\d{4}$/.test(input.code ?? ''))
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
  return {
    events,
    list,
    mounted,
    onboard,
    recordingSource,
    get simulationTime() {
      return state().snapshot?.status.time;
    },
    edit,
    access,
    visible,
    async snapshot(id, robot) {
      return createImageBitmap(draw(await read(id, robot)));
    },
    agent,
    rua,
    stream(id, canvas, onError, painted) {
      const channel = mounted('real').find((c) => c.id === id);
      return streamCamera(channel, canvas, onError, painted);
    },
    refresh,
    dispose() {
      disposed = true;
      cameraEvents.removeEventListener('change', refresh);
    },
  };
}
