export function initialize(scene) {
  const textures = new Set(),
    turntables = new Set();
  scene.traverse((object) => {
    const material = object.material;
    if (material?.name.endsWith('/conveyor_belt') && material.map) textures.add(material.map);
    if (material?.name.endsWith('/conveyor_turntable') && material.map) {
      material.map.center.set(0.5, 0.5);
      turntables.add(material.map);
    }
  });
  return (snapshot) => {
    const offset = snapshot.status?.beltOffset;
    if (!Number.isFinite(offset)) return;
    for (const texture of textures) texture.offset.x = -offset;
    const angle = snapshot.status?.beltAngle;
    if (Number.isFinite(angle)) for (const texture of turntables) texture.rotation = angle;
  };
}
