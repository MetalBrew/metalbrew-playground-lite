function validShippingState(state, vector) {
  if (
    !state ||
    !/^\d+:\d+$/.test(state.revision) ||
    !Number.isFinite(state.spring) ||
    !Number.isInteger(state.springGeom) ||
    !Array.isArray(state.springEnds) ||
    state.springEnds.length !== 2 ||
    !state.springEnds.every((end) => vector(end, 3)) ||
    !vector(state.laser, state.laser?.length) ||
    state.laser.length % 6 ||
    !Array.isArray(state.pieces) ||
    !state.pieces.length
  )
    return false;
  return state.pieces.every((piece) => {
    const count = piece.positions?.length / 3;
    return (
      Number.isInteger(count) &&
      count >= 4 &&
      Number.isInteger(piece.id) &&
      Number.isInteger(piece.meshVersion) &&
      typeof piece.printed === 'boolean' &&
      Number.isFinite(piece.radius) &&
      piece.radius > 0 &&
      vector(piece.positions, count * 3) &&
      vector(piece.normals, count * 3) &&
      vector(piece.uv, count * 2) &&
      vector(piece.index, piece.index?.length) &&
      piece.index.length > 0 &&
      piece.index.length % 3 === 0 &&
      piece.index.every((index) => Number.isInteger(index) && index >= 0 && index < count)
    );
  });
}

export default {
  validate(recording, { assetVersion, vector, msg }) {
    const { metadata, metadataVersion, physicsVersion, teleop } = recording.sceneParameters ?? {};
    const paper = metadata?.shipping?.paper;
    if (
      !assetVersion(metadataVersion) ||
      !assetVersion(physicsVersion) ||
      !vector(paper?.position, 3) ||
      !vector(paper?.size, 2) ||
      !Number.isFinite(paper?.yaw) ||
      !['relative', 'absolute'].includes(teleop?.mode) ||
      !Number.isFinite(teleop.scale)
    )
      throw new Error(msg.trajectory.parameters);
  },
  validateFrame({ status }, { msg, vector }) {
    if (!validShippingState(status.shipping, vector)) throw new Error(msg.trajectory.labels);
  },
  prepareReplay({ status }) {
    status.shipping.revision = `recorded-${status.shipping.revision}`;
  },
  captureParameters({ metadata, xr }, modelId, versionOf) {
    const directory = `scenes/${modelId}`,
      mode = xr.mapping;
    return {
      metadata: structuredClone(metadata),
      metadataVersion: versionOf(`${directory}/physics.json`),
      physicsVersion: versionOf(`${directory}/physics.mjb`),
      teleop: { mode, scale: mode === 'relative' ? 1 : xr.scale },
    };
  },
  validateVersions({ sceneParameters }, metadataVersion, physicsVersion) {
    if (
      sceneParameters.metadataVersion !== metadataVersion ||
      sceneParameters.physicsVersion !== physicsVersion
    ) {
      throw new Error('制作快递标签的场景参数或物理模型版本已变化，请重新录制。');
    }
  },
};
