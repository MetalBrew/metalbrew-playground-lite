export function initialize(scene) {
  let indicator;
  let powered = false;
  return ({ status }) => {
    if (!status?.plugInsertion || status.plugInsertion.powered === powered) return;
    powered = status.plugInsertion.powered;
    indicator ??= scene.getObjectByName(`geom_${status.plugInsertion.lamp}`);
    if (indicator) {
      indicator.material.emissive.copy(indicator.material.color);
      indicator.material.emissiveIntensity = powered ? 1.25 : 0;
    }
  };
}
