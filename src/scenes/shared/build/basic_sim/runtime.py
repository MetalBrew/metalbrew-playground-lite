from contextlib import contextmanager
from time import monotonic
from types import SimpleNamespace

import mujoco
import numpy as np

from core.motor_config import get_robot
from visualization.mujoco import load_model
from visualization.web import simulation_viewer


@contextmanager
def arm_simulation(session=None):
    model = (
        session.model
        if session is not None
        else load_model(get_robot().SCENE_XML, joint_prefix="right_")
    )
    data = mujoco.MjData(model)
    gravity = mujoco.MjData(model)
    joints = model.actuator_trnid[:, 0]
    qids, vids = model.jnt_qposadr[joints], model.jnt_dofadr[joints]
    limits = model.actuator_forcerange.copy()
    model.actuator_gainprm[:] = 0
    model.actuator_gainprm[:, 0] = 1
    model.actuator_biasprm[:] = 0
    model.actuator_biastype[:] = mujoco.mjtBias.mjBIAS_NONE
    model.actuator_ctrlrange[:] = limits
    data.joint("right_shoulder_pitch_joint").qpos[0] = -0.4
    data.joint("right_elbow_joint").qpos[0] = 0.8
    mujoco.mj_forward(model, data)
    with simulation_viewer(
        model, data, viewer=session, camera={"lookat": (0, 0, 0.3), "distance": 1.4}
    ) as viewer:
        viewer.log("纯仿真，右臂以外关节已固定；Ctrl+C 退出。")
        try:
            yield SimpleNamespace(
                model=model,
                data=data,
                gravity=gravity,
                qids=qids,
                vids=vids,
                limits=limits,
                tau=np.zeros(model.nu),
                viewer=viewer,
            )
        except KeyboardInterrupt:
            pass
        finally:
            data.ctrl.fill(0)
            data.qfrc_applied.fill(0)


def steps(sim):
    model, data = sim.model, sim.data
    deadline = monotonic()
    tick = 0
    while sim.viewer.is_running():
        np.copyto(sim.gravity.qpos, data.qpos)
        mujoco.mj_forward(model, sim.gravity)
        yield tick
        np.clip(sim.tau, sim.limits[:, 0], sim.limits[:, 1], out=data.ctrl)
        mujoco.mj_step(model, data)
        if tick % 10 == 0:
            sim.viewer.publish()
        tick += 1
        deadline += model.opt.timestep
        sim.viewer.wait(max(0.0, deadline - monotonic()))
