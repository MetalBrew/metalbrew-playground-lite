import { connect } from '../sandbox/project.js';
import { serveAssets } from '../sandbox/assets.js';
import { manifest } from '../scenes/downloads.js';
import { scenes } from '../scenes/resources.js';
import { currentTheme, holidayDecorations, observeTheme, observeHolidayDecorations } from '../ui/theme.js';
import { performanceMode, observePerformanceMode } from '../ui/performance-mode.js';

export function openViewport(parent, key, { gltf, urls }, files) {
  const assets = new MessageChannel();
  const release = serveAssets(assets);
  const preferences = () => ({ theme: currentTheme(), holidayDecorations, performanceMode });
  const endpoint = connect(
    files,
    {
      key,
      gltf,
      urls,
      manifest,
      scenes,
      assets: assets.port2,
      preferences: preferences(),
    },
    parent,
    () => {},
    null,
    'viewport',
    [assets.port2],
  );
  const { frame, call, send, loaded } = endpoint;
  frame.className = 'private-viewport';
  frame.inert = true;
  frame.style.visibility = 'hidden';
  loaded.catch(() => {});
  const settings = () => send('preferences', preferences());
  const unsubscribe = [
    observeTheme(settings),
    observePerformanceMode(settings),
    observeHolidayDecorations(settings),
  ];
  let previous,
    disposed = false;
  return {
    loaded,
    call,
    send,
    show(visible) {
      frame.style.visibility = visible ? '' : 'hidden';
    },
    view(camera, controls, insets, limit, preview) {
      const { position } = camera;
      const { target } = controls;
      if (
        previous &&
        previous.insets === insets &&
        previous.limit === limit &&
        previous.preview === preview &&
        previous.position.equals(position) &&
        previous.target.equals(target)
      )
        return;
      previous ??= { position: position.clone(), target: target.clone() };
      previous.position.copy(position);
      previous.target.copy(target);
      Object.assign(previous, { insets, limit, preview });
      send('view', { position: position.toArray(), target: target.toArray(), insets, limit, preview });
    },
    update({ poses, status, skins, field, sceneRevision, reset }) {
      const frame = { poses, status, skins, field, sceneRevision, reset };
      if (reset) return call('frame', frame);
      send('frame', frame);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const stop of unsubscribe) stop();
      release();
      endpoint.dispose();
    },
  };
}
