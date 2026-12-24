export function initialize(scene) {
  const parcels = [];
  scene.traverse((object) => {
    if (object.userData.name?.startsWith('objects/parcel_') || /^skin_\d+$/.test(object.name))
      parcels.push(object);
  });
  return ({ status }) => {
    if (!status?.parkedParcels) return;
    for (const parcel of parcels) {
      const visible = !status.parkedParcels.includes(parcel.name);
      parcel.visible = visible;
      parcel.scale.setScalar(visible ? 1 : 0);
    }
  };
}
