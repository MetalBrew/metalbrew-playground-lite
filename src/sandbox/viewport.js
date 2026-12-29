import { PerspectiveCamera } from 'three';
import { cameraResolution } from '../simulation/wrist-camera-mounts.js';
import { createCameraOutput } from '../rendering/camera-output.js';
import { emissionLayer } from '../rendering/render-state.js';
import { createStage } from '../rendering/stage.js';
import { createCameraCapture } from '../notebook/camera.js';
import { buildLayer } from '../rendering/layer.js';
import { renderEnvironment } from '../notebook/environment-view.js';
import { sceneModules } from '../workspace/modules.js';
import { Downloads } from '../scenes/downloads.js';
import { setHolidayDecorations, setThemeMode } from '../ui/theme.js';
import { setPerformanceMode } from '../ui/performance-mode.js';

function preferences({ theme, performanceMode, holidayDecorations }) {
  if (document.documentElement.dataset.themeMode !== theme) setThemeMode(theme);
  setPerformanceMode(performanceMode);
  setHolidayDecorations(holidayDecorations);
}

export async function start(port, input) {
  const { key, gltf, urls, files, assets } = input;
  self.exampleAsset = (name) =>
    new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }) => {
        if (data.downloading) return;
        port1.close();
        if (data.error) reject(Error(data.error));
        else resolve(data.bytes);
      };
      assets.postMessage(name, [port2]);
    });
  preferences(input.preferences);
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%';
  document.body.append(canvas);
  const stage = createStage(canvas, { deferred: true });
  const capture = createCameraCapture(stage);
  window.addEventListener('pagehide', () => stage.renderer.forceContextLoss(), { once: true });
  const extension = await sceneModules(files).load('scene/scripts/visual.js');
  const model = await stage.loadModel(key, new Downloads(() => {}), undefined, {
    gltf,
    urls,
    extension,
  });
  stage.setModel(model.scene, { frameCamera: false });
  let meta, environment, latest, wrist, layer, preview, placement;
  let layerReady = Promise.resolve();
  const added = new Map();
  const [width, height] = cameraResolution;
  const camera = new PerspectiveCamera(100, width / height, 0.005, 100);
  camera.layers.enable(emissionLayer);
  const methods = new Map(
    Object.entries({
      preferences,
      robots: (robots) => model.prepareRobots(robots),
      layout(value) {
        meta = value;
        model.applyLayout(meta);
        layer?.bind(model);
      },
      environment(render) {
        environment?.dispose();
        environment = renderEnvironment(model, render);
        added.clear();
        for (const body of environment.bodies) added.set(Number(body.name.slice(5)), body);
      },
      ghost: (value) => model.setEnvironmentGhosted(value, [model.scene, layer?.root]),
      layer(input) {
        layerReady = layerReady
          .catch(() => {})
          .then(async () => {
            layer?.show(model, false);
            layer?.dispose();
            layer = undefined;
            if (input) {
              layer = await buildLayer(input);
              stage.scene.add(layer.root);
              layer.show(model, true);
              if (latest) layer.update(latest.poses);
            }
            stage.update();
          });
        return layerReady;
      },
      preview(input) {
        preview?.dispose();
        preview = undefined;
        if (input) {
          preview = renderEnvironment(model, input.render);
          preview.update(input.poses);
        }
        stage.update();
      },
      placeRobot(input) {
        if (!input) {
          placement?.dispose();
          placement = undefined;
        } else {
          placement ??= environment.placement(input.id, latest.poses);
          placement.position.fromArray(input.position);
          placement.quaternion.fromArray(input.quaternion);
          placement.change();
        }
        stage.update();
      },
      placeObject(parts) {
        for (const { id, extra, position, quaternion } of parts) {
          const part = extra ? added.get(id) : model.bodies[id];
          part.position.fromArray(position);
          part.quaternion.fromArray(quaternion);
          part.updateMatrix();
        }
        model.syncTransforms();
        stage.update();
      },
      view({ position, target, insets, limit, preview }) {
        stage.setPixelRatioLimit(limit);
        stage.setViewInsets(insets);
        stage.setPreviewing(preview);
        model.setPreviewing(preview);
        stage.setCamera({ position, target });
      },
      frame(snapshot) {
        latest = snapshot;
        model.update(snapshot, false, meta?.visualBodies);
        environment?.update(snapshot.poses);
        layer?.update(snapshot.poses);
        stage.update();
      },
      async wrist({ position, quaternion, near, fov, fisheye }) {
        wrist ??= createCameraOutput(stage, camera, width, height);
        camera.position.fromArray(position);
        camera.quaternion.fromArray(quaternion);
        camera.near = near;
        camera.fov = fov;
        camera.updateProjectionMatrix();
        const pixels = new Uint8Array(width * height * 4);
        await stage.withCameraScene(() =>
          stage.renderer.readRenderTargetPixelsAsync(
            wrist.render(fisheye, true),
            0,
            0,
            width,
            height,
            pixels,
          ),
        );
        return pixels;
      },
      camera: capture,
      batch: ({ poses, partial }) => capture.batch(poses, partial),
      jpeg: capture.jpeg,
      record: capture.record,
      present: () => stage.present(),
      screenshot: () => stage.screenshot(),
    }),
  );
  const send = port.postMessage.bind(port);
  port.onmessage = async ({ data: { id, method, args } }) => {
    try {
      if (id) await layerReady;
      const value = await methods.get(method)(args);
      if (id) {
        const transfer = [];
        if (value instanceof ImageBitmap) transfer.push(value);
        else if (ArrayBuffer.isView(value)) transfer.push(value.buffer);
        else
          for (const item of [].concat(value ?? [])) {
            const result = item?.status === 'fulfilled' ? item.value : item;
            if (result?.rgb) transfer.push(result.rgb.buffer);
            if (result?.depth) transfer.push(result.depth.buffer);
          }
        send({ id, value }, transfer);
      }
    } catch (error) {
      send({ id, error: String(error.message || error) });
    }
  };
  send({ id: 0, value: true });
}
