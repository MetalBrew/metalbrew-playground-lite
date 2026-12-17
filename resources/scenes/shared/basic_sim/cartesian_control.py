import argparse

import mujoco
import numpy as np

from playground_lite.resources.scenes.shared.basic_sim.runtime import (
    arm_simulation,
    steps,
)


def main(session=None, argv=None):
    parser = argparse.ArgumentParser(description="世界坐标系六维笛卡尔控制仿真")
    parser.add_argument(
        "--mode", choices=("impedance", "admittance"), default="impedance"
    )
    admittance = parser.parse_args(argv).mode == "admittance"
    with arm_simulation(session) as sim:
        model, data = sim.model, sim.data
        dt = model.opt.timestep
        wrist = model.body("right_wrist_pitch_link").id
        site = np.flatnonzero(model.site_bodyid == wrist)[0]
        center = data.site_xpos[site].copy()
        reference_rotation = data.site_xmat[site].reshape(3, 3).copy()
        rotation = reference_rotation.copy()
        jac = np.zeros((6, model.nv))
        error = np.zeros(6)
        wrench = np.zeros(6)
        external = np.zeros(6)
        offset = np.zeros(6)
        velocity = np.zeros(6)
        desired = center.copy()
        mass = np.array([2, 2, 2, 0.1, 0.1, 0.1])
        stiffness = np.array(
            [400, 400, 400, 20, 20, 20] if admittance else [200, 200, 200, 10, 10, 10]
        )
        damping = np.array(
            [40, 40, 40, 4, 4, 4] if admittance else [25, 25, 25, 2, 2, 2]
        )
        admittance_damping = np.array([20, 20, 20, 1, 1, 1])
        admittance_stiffness = np.array([100, 100, 100, 5, 5, 5])
        quat = np.zeros(4)
        quat_rotation = np.empty((3, 3))
        force = np.zeros(model.nv)
        twist = np.zeros(6)
        scratch = np.zeros(6)
        sim.viewer.log("世界坐标系六维控制：前三项 m/N，后三项 rad/N·m。")
        for tick in steps(sim):
            mujoco.mj_forward(model, data)
            external[2] = 2 * np.sin(data.time)
            if admittance:
                external[5] = 0.1 * np.sin(data.time)
                np.multiply(admittance_damping, velocity, out=error)
                np.subtract(external, error, out=error)
                np.multiply(admittance_stiffness, offset, out=scratch)
                error -= scratch
                error /= mass
                error *= dt
                velocity += error
                np.multiply(velocity, dt, out=error)
                offset += error
                np.add(center, offset[:3], out=desired)
                angle = np.linalg.norm(offset[3:])
                mujoco.mju_axisAngle2Quat(quat, offset[3:] / max(angle, 1e-12), angle)
                mujoco.mju_quat2Mat(quat_rotation.ravel(), quat)
                np.matmul(quat_rotation, reference_rotation, out=rotation)
            mujoco.mj_jacSite(model, data, jac[:3], jac[3:], site)
            np.subtract(desired, data.site_xpos[site], out=error[:3])
            current = data.site_xmat[site].reshape(3, 3)
            error[3:] = 0.5 * np.cross(current.T, rotation.T).sum(axis=0)
            np.matmul(jac, data.qvel, out=twist)
            np.multiply(stiffness, error, out=wrench)
            np.multiply(damping, twist, out=scratch)
            wrench -= scratch
            np.matmul(jac.T, wrench, out=force)
            force += sim.gravity.qfrc_bias
            np.take(force, sim.vids, out=sim.tau)
            data.qfrc_applied.fill(0)
            mujoco.mj_applyFT(
                model,
                data,
                external[:3],
                external[3:],
                data.site_xpos[site],
                model.site_bodyid[site],
                data.qfrc_applied,
            )
            if tick % 50 == 0:
                detail = (
                    f"导纳偏移={offset.round(3)}"
                    if admittance
                    else f"外力/力矩={external.round(3)} τ[N·m]={data.actuator_force.round(3)}"
                )
                sim.viewer.log(
                    f"t={data.time:.2f} TCP[m]={data.site_xpos[site].round(3)} {detail}"
                )


if __name__ == "__main__":
    main()
