import itertools
from time import monotonic

import mink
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
    configuration = mink.Configuration(model)
    data = configuration.data
    data.joint("right_shoulder_pitch_joint").qpos[0] = -0.4
    data.joint("right_elbow_joint").qpos[0] = 0.8
    configuration.update()
    wrist = model.body("right_wrist_pitch_link").id
    site = np.flatnonzero(model.site_bodyid == wrist)[0]
    task = mink.FrameTask(model.site(site).name, "site", 1.0, 1.0, lm_damping=1.0)
    posture = mink.PostureTask(model, cost=1e-4)
    posture.set_target(data.qpos.copy())
    tasks = [task, posture]
    speeds = {model.joint(i).name: 0.8 for i in range(model.njnt)}
    limits = [mink.ConfigurationLimit(model), mink.VelocityLimit(model, speeds)]
    radius, dt = 0.03, 0.01
    center = data.site_xpos[site].copy()
    center[2] += radius
    goal = np.zeros(7)
    mujoco.mju_mat2Quat(goal[:4], data.site_xmat[site])
    marker = model.body_mocapid[model.body("right_hand_target").id]
    angles = np.linspace(0, 2 * np.pi, 33)
    circle = np.tile(center, (33, 1))
    circle[:, 1] += radius * np.sin(angles)
    circle[:, 2] -= radius * np.cos(angles)
    camera = {"lookat": center, "distance": 0.85, "azimuth": 0, "elevation": 0}
    with simulation_viewer(model, data, viewer=session, camera=camera) as viewer:
        for start, end in itertools.pairwise(circle):
            viewer.add_line(start, end, (0.2, 0.7, 1.0), width=0.001)
        tick = 0
        try:
            while viewer.is_running():
                started = monotonic()
                phase = 0.5 * (data.time + dt)
                goal[4:] = center
                goal[5] += radius * np.sin(phase)
                goal[6] -= radius * np.cos(phase)
                task.set_target(mink.SE3(goal))
                velocity = mink.solve_ik(
                    configuration, tasks, dt, "daqp", limits=limits
                )
                data.qvel[:] = velocity
                configuration.integrate_inplace(velocity, dt)
                data.time += dt
                data.mocap_pos[marker] = goal[4:]
                data.mocap_quat[marker] = goal[:4]
                if tick % 10 == 0:
                    error = task.compute_error(configuration)
                    position_error = np.linalg.norm(error[:3]) * 1000
                    angle_error = np.rad2deg(np.linalg.norm(error[3:]))
                    viewer.log(
                        f"运动学 IK · YZ 圆 · 半径 30 mm\n位置误差 {position_error:.3f} mm\n姿态误差 {angle_error:.3f}°"
                    )
                viewer.publish()
                tick += 1
                viewer.wait(max(0.0, dt - (monotonic() - started)))
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
