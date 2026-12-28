import { DataTexture, LinearFilter, Mesh, PlaneGeometry, RedFormat } from 'three';
import { waterMaterial } from './flow-visual.js';
import { puddleHeight, puddleWidth } from './puddle.js';

export function puddleVisual(options) {
  const texture = new DataTexture(
    new Uint8Array(puddleWidth * puddleHeight),
    puddleWidth,
    puddleHeight,
    RedFormat,
  );
  texture.minFilter = texture.magFilter = LinearFilter;
  const material = waterMaterial({
    alphaMap: texture,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    ...options,
  });
  const mesh = new Mesh(new PlaneGeometry(1, 1), material);
  mesh.visible = false;
  let previous;
  return {
    mesh,
    update(puddle, desk, reset) {
      if (reset) previous = undefined;
      mesh.visible = Boolean(puddle.pixels);
      if (!mesh.visible || puddle.version === previous) return;
      previous = puddle.version;
      const { x, y, z } = desk;
      mesh.position.set((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, z + 0.0007);
      mesh.scale.set(x[1] - x[0], y[1] - y[0], 1);
      texture.image.data.set(puddle.pixels);
      texture.needsUpdate = true;
    },
  };
}
