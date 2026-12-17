import argparse

import numpy as np

from playground_lite.resources.scenes.shared.basic_sim.runtime import (
    arm_simulation,
    steps,
)


def main(session=None, argv=None):
    parser = argparse.ArgumentParser(description="右臂关节控制仿真")
    gains = {
        "position": (40, 5),
        "velocity": (40, 5),
        "torque": (20, 4),
        "state": (40, 5),
        "gravity": (0, 0.5),
        "impedance": (20, 4),
        "admittance": (80, 12),
    }
    parser.add_argument("--mode", choices=gains, default="position")
    mode = parser.parse_args(argv).mode
    kp, kd = gains[mode]
    with arm_simulation(session) as sim:
        model, data = sim.model, sim.data
        qids, vids = sim.qids, sim.vids
        dt = model.opt.timestep
        home = data.qpos[qids].copy()
        target = home.copy()
        velocity = np.zeros(model.nu)
        offset = np.zeros(model.nu)
        external = np.zeros(model.nu)
        position = np.empty(model.nu)
        speed = np.empty(model.nu)
        error = np.empty(model.nu)
        damping = np.empty(model.nu)
        bias = np.empty(model.nu)
        motor = model.actuator("right_elbow_joint").id
        joint_limits = model.jnt_range[model.actuator_trnid[:, 0]]
        if mode == "impedance":
            sim.viewer.log("右肘施加 0.5 N·m 正弦外力矩，关节刚度 20 N·m/rad。")
        elif mode == "admittance":
            sim.viewer.log("虚拟惯量 1、阻尼 8、刚度 20；输入为已知仿真外力矩。")
        elif mode == "gravity":
            sim.viewer.log("右臂重力前馈 + 轻微速度阻尼。")
        for tick in steps(sim):
            sine = np.sin(data.time)
            if mode in ("position", "velocity"):
                target[motor] = home[motor] + 0.15 * (1 - np.cos(data.time))
                if mode == "velocity":
                    velocity[motor] = 0.15 * sine
            elif mode == "state":
                target[motor] = home[motor] + 0.1 * sine
            elif mode in ("impedance", "admittance"):
                external[motor] = 0.5 * sine
                data.qfrc_applied[vids] = external
                if mode == "admittance":
                    np.multiply(velocity, -8, out=error)
                    np.multiply(offset, 20, out=damping)
                    error -= damping
                    error += external
                    error *= dt
                    velocity += error
                    np.multiply(velocity, dt, out=error)
                    offset += error
                    np.add(home, offset, out=target)
                    np.clip(target, joint_limits[:, 0], joint_limits[:, 1], out=target)
            np.take(data.qpos, qids, out=position)
            np.take(data.qvel, vids, out=speed)
            np.subtract(target, position, out=error)
            error *= kp
            np.subtract(velocity, speed, out=damping)
            damping *= kd
            np.take(sim.gravity.qfrc_bias, vids, out=bias)
            np.add(bias, error, out=sim.tau)
            sim.tau += damping
            if mode == "torque":
                sim.tau[motor] += 0.5 * sine
            if mode == "state" and tick % 50 == 0:
                sim.viewer.log(
                    f"t={data.time:.2f} q[rad]={position.round(3)} v[rad/s]={speed.round(3)} τ[N·m]={data.actuator_force.round(3)}"
                )


if __name__ == "__main__":
    main()
