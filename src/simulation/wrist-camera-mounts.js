export const cameraResolution = [1920, 1080];
export const recordingSize = [1280, 720];
export const cameraPeriod = 1000 / 30;

export function cameraOptics(model, id) {
  const resolution = cameraResolution;
  return model.cam_projection[id] === 2
    ? { resolution, fisheye: model.cam_sensorsize[2 * id] / model.cam_intrinsic[4 * id] }
    : { resolution, fov: model.cam_fovy[id] };
}

function cameraMount(model, meta, camera) {
  const body = model.cam_bodyid[camera];
  return {
    body: meta.render_bodies?.[body] ?? body,
    position: Array.from(model.cam_pos.subarray(camera * 3, camera * 3 + 3)),
    quaternion: Array.from(model.cam_quat.subarray(camera * 4, camera * 4 + 4)),
    ...cameraOptics(model, camera),
  };
}

export function notebookCameraMounts(mj, model, meta) {
  const camera = meta.cameras.head_camera;
  const head = camera && { ...cameraMount(model, meta, camera.id), near: 0.05 };
  return [...wristCameraMounts(mj, model, meta), head];
}

export function wristCameraMounts(mj, model, meta) {
  return ['left', 'right'].map((side) => {
    const cameraName = `${side}_wrist_camera`;
    const cameraType = mj.mjtObj.mjOBJ_CAMERA.value;
    let camera =
      meta.cameras?.[`${side}/${cameraName}`]?.id ??
      meta.cameras?.[cameraName]?.id ??
      mj.mj_name2id(model, cameraType, `${side}/${cameraName}`);
    if (camera < 0) camera = mj.mj_name2id(model, cameraType, cameraName);
    return camera < 0 ? null : cameraMount(model, meta, camera);
  });
}
