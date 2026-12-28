export function initialize(root) {
  const parcels = [];
  root.traverse((object) => {
    if (object.userData.name?.startsWith('objects/parcel_') || /^skin_\d+$/.test(object.name))
      parcels.push(object);
  });
  return ({ status, reset }) => {
    if (!status?.parkedParcels) return;
    for (const parcel of parcels) {
      const visible = !status.parkedParcels.includes(parcel.name);
      if (!reset && parcel.visible === visible) continue;
      parcel.visible = visible;
      parcel.scale.setScalar(visible ? 1 : 0);
      parcel.updateMatrix();
    }
  };
}
