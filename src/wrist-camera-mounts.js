export function wristCameraMounts(mj, model, meta) {
  return ['left', 'right'].map((side) => {
    const cameraName = `${side}_wrist_camera`;
    const cameraType = mj.mjtObj.mjOBJ_CAMERA.value;
    let camera = mj.mj_name2id(model, cameraType, `${side}/${cameraName}`);
    if (camera < 0) camera = mj.mj_name2id(model, cameraType, cameraName);
    if (camera >= 0) {
      const body = model.cam_bodyid[camera];
      return {
        body: meta.render_bodies?.[body] ?? body,
        position: Array.from(model.cam_pos.subarray(camera * 3, camera * 3 + 3)),
        quaternion: Array.from(model.cam_quat.subarray(camera * 4, camera * 4 + 4)),
        fov: model.cam_fovy[camera],
      };
    }
    const body = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, `${side}/dm_${side}_gripper_base`);
    if (body < 0) return null;
    return {
      body: meta.render_bodies?.[body] ?? body,
      position: [0.1034313514828682, side === 'left' ? 0.023001 : -0.023001, 0.03892825171351433],
      quaternion: [0.579227965339626, 0.4055797876725578, -0.4055797876725578, -0.579227965339626],
      fov: 100,
    };
  });
}
