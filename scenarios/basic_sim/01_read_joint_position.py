from time import monotonic

import mujoco
import numpy as np

from core.motor_config import get_robot
from visualization.mujoco import load_model
from visualization.web import simulation_viewer


def main(session=None):
    model = (
        session.model
        if session is not None
        else load_model(get_robot().SCENE_XML, joint_prefix="right_")
    )
    model.body_gravcomp[:] = 1
    data = mujoco.MjData(model)
    data.joint("right_shoulder_pitch_joint").qpos[0] = -0.4
    data.joint("right_elbow_joint").qpos[0] = 0.8
    data.ctrl[:] = data.qpos[model.jnt_qposadr[model.actuator_trnid[:, 0]]]
    position = data.joint("right_elbow_joint").qpos
    substeps = 10
    frame_dt = substeps * model.opt.timestep
    mujoco.mj_forward(model, data)
    with simulation_viewer(
        model, data, viewer=session, camera={"lookat": (0, 0, 0.3), "distance": 1.4}
    ) as viewer:
        viewer.log("纯仿真，读取右肘位置；Ctrl+C 退出。")
        tick = 0
        try:
            while viewer.is_running():
                started = monotonic()
                mujoco.mj_step(model, data, nstep=substeps)
                viewer.publish()
                if tick % 5 == 0:
                    viewer.log(
                        f"右肘位置：{position[0]:.6f} rad，{np.rad2deg(position[0]):.3f}°"
                    )
                tick += 1
                viewer.wait(max(0.0, frame_dt - (monotonic() - started)))
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
