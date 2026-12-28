export function initialize(root) {
  const textures = new Set(),
    turntables = new Set();
  root.traverse((object) => {
    const material = object.material;
    if (material?.name.endsWith('/conveyor_belt') && material.map) textures.add(material.map);
    if (material?.name.endsWith('/conveyor_turntable') && material.map) {
      material.map.center.set(0.5, 0.5);
      turntables.add(material.map);
    }
  });
  return ({ status }) => {
    const offset = status?.beltOffset;
    if (Number.isFinite(offset)) for (const texture of textures) texture.offset.x = -offset;
    const angle = status?.beltAngle;
    if (Number.isFinite(angle)) for (const texture of turntables) texture.rotation = angle;
  };
}
