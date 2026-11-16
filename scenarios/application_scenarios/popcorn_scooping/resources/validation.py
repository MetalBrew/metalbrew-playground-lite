import argparse
import json
from time import perf_counter

import mujoco
import numpy as np
from scipy.spatial.transform import Rotation

from playground_lite.scenarios.application_scenarios.basic_operation.controllers import (
    RelativeHands,
)
from playground_lite.scenarios.application_scenarios.popcorn_scooping.scene import (
    FLOOR,
    KERNEL_COUNT,
    WARP_KERNEL_COUNT,
    PopcornScene,
    popcorn_spec,
)


def robot_validation(seed, physics, device):
    scene = PopcornScene(seed, particle_physics=physics, particle_device=device)
    model, data = scene.model, scene.data
    inputs = RelativeHands(scene)
    targets = scene.ik_targets.copy()
    home = targets[1].copy()
    attachment = model.body_pos[scene.scoop]
    mounted = Rotation.from_quat(model.body_quat[scene.scoop][[1, 2, 3, 0]])
    keys = np.array((0, 2, 5, 8, 11, 14, 16, 18, 21, 26))
    path = np.array(
        (
            (0.23, -0.30, 1.03),
            (0.23, -0.30, 1.03),
            (0.23, -0.30, 1.03),
            (0.23, 0, 1.03),
            (0.43, 0, FLOOR + 0.060),
            (0.56, 0, FLOOR + 0.060),
            (0.56, 0, 0.925),
            (0.43, 0, 0.925),
            (0.35, -0.30, 1.03),
            (0.35, -0.30, 1.03),
        )
    )
    angles = np.array((-25, -25, -25, -25, -25, -25, 20, 20, 20, 20))
    first_rotation = (
        Rotation.from_euler("z", np.pi)
        * Rotation.from_euler("y", -25, degrees=True)
        * mounted.inv()
    ).as_matrix()
    first_position = path[0] - first_rotation @ attachment
    initial = Rotation.from_matrix(home[:3, :3])
    delta = (Rotation.from_matrix(first_rotation) * initial.inv()).as_rotvec()
    maximum = loaded = 0
    peak_up = robot_peak = hold_speed = 0.0
    started = perf_counter()
    for tick in range(round(26 / model.opt.timestep)):
        time = data.time
        if time < 5:
            fraction = np.clip((time - 2) / 3, 0, 1)
            targets[1, :3, 3] = home[:3, 3] + fraction * (first_position - home[:3, 3])
            targets[1, :3, :3] = (
                Rotation.from_rotvec(delta * fraction) * initial
            ).as_matrix()
        else:
            key = min(np.searchsorted(keys, time, side="right") - 1, len(keys) - 2)
            fraction = (time - keys[key]) / (keys[key + 1] - keys[key])
            fraction = fraction**2 * (3 - 2 * fraction)
            point = (1 - fraction) * path[key] + fraction * path[key + 1]
            angle = (1 - fraction) * angles[key] + fraction * angles[key + 1]
            rotation = (
                Rotation.from_euler("z", np.pi)
                * Rotation.from_euler("y", angle, degrees=True)
                * mounted.inv()
            ).as_matrix()
            targets[1, :3, :3] = rotation
            targets[1, :3, 3] = point - rotation @ attachment
        if tick % scene.control_steps == 0:
            scene.control(targets, (False, True), inputs.points, inputs.controls)
        scene.step()
        local = (data.xpos[scene.popcorn] - data.xpos[scene.scoop]) @ data.xmat[
            scene.scoop
        ].reshape(3, 3)
        inside = (
            (local[:, 0] > -0.119)
            & (local[:, 0] < 0.023)
            & (abs(local[:, 1]) < 0.036)
            & (local[:, 2] > 0.012)
            & (local[:, 2] < 0.10)
        )
        loaded = int(inside.sum())
        maximum = max(maximum, loaded)
        speed = data.qvel[scene.particle_v[:, :3]]
        peak_up = max(peak_up, float(speed[:, 2].max()))
        robot_peak = max(robot_peak, float(abs(data.qvel[scene.controlled_v]).max()))
        if time >= 23:
            hold_speed = max(
                hold_speed, float(np.linalg.norm(speed[inside], axis=1).max(initial=0))
            )
    elapsed = perf_counter() - started
    print(
        json.dumps(
            {
                "mode": "robot",
                "seed": seed,
                "device": str(scene.grains.device)
                if scene.grains is not None
                else "mujoco",
                "loaded_max": maximum,
                "retained": loaded,
                "peak_up_m_s": peak_up,
                "hold_speed_m_s": hold_speed,
                "robot_peak_rad_s": robot_peak,
                "warnings": data.warning.number.tolist(),
                "simulation_seconds": 26,
                "wall_seconds": elapsed,
                "realtime": 26 / elapsed,
            },
            indent=2,
        )
    )


def main(argv=None):
    parser = argparse.ArgumentParser(description="直接驱动铲子的颗粒接触验证")
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--device")
    parser.add_argument("--physics", choices=("mujoco", "warp"), default="mujoco")
    parser.add_argument("--robot", action="store_true")
    args = parser.parse_args(argv)
    if args.robot:
        robot_validation(args.seed, args.physics, args.device)
    else:
        tool_validation(args.seed, args.physics, args.device)


def tool_validation(seed, physics, device):
    warp = physics == "warp"
    spec = popcorn_spec(seed, warp=warp)
    tool = spec.body("scoop")
    for joint in tuple(tool.joints):
        spec.delete(joint)
    tool.mocap = True
    tool.pos = (0.23, 0, 1.05)
    tool.quat = (0, 0, 0, 1)
    spec.option.timestep = 0.002
    spec.option.integrator = mujoco.mjtIntegrator.mjINT_DISCRETE
    spec.option.jacobian = mujoco.mjtJacobian.mjJAC_SPARSE
    spec.option.iterations = 30
    spec.option.ls_iterations = 10
    spec.option.tolerance = 1e-6
    model = spec.compile()
    data = mujoco.MjData(model)
    mujoco.mj_forward(model, data)
    bodies = np.array(
        [
            model.body(f"popcorn_{i:03}").id
            for i in range(WARP_KERNEL_COUNT if warp else KERNEL_COUNT)
        ]
    )
    grains = None
    if warp:
        from playground_lite.scenarios.application_scenarios.popcorn_scooping.granular import (
            GranularParticles,
        )

        joints = model.body_jntadr[bodies, None] + np.arange(3)
        positions = model.jnt_qposadr[joints]
        velocities = model.jnt_dofadr[joints]
        origins = model.body_pos[bodies]
        grains = GranularParticles(
            model, data, bodies, model.opt.timestep, device or "cpu"
        )
    radii = np.array(
        [model.geom(f"popcorn_{i:03}_collision").size[0] for i in range(len(bodies))]
    )
    keys = np.array((0, 2, 5, 8, 10, 12, 15, 18, 21, 24))
    path = np.array(
        (
            (0.23, 0, 1.05),
            (0.23, 0, 1.05),
            (0.43, 0, FLOOR + 0.060),
            (0.56, 0, FLOOR + 0.060),
            (0.56, 0, 0.925),
            (0.43, 0, 0.925),
            (0.26, 0, 0.99),
            (0.12434, 0.36, 1.02737),
            (0.16748, 0.36, 1.2351),
            (0.16748, 0.36, 1.2351),
        )
    )
    angles = np.array((0, 0, -25, -25, 45, 45, 45, 45, -80, -80))
    carton = model.body("carton").id
    peak_up = hold_speed = floor_penetration = 0.0
    maximum = loaded = retained = filled = 0
    started = perf_counter()
    for tick in range(round(24 / model.opt.timestep)):
        time = tick * model.opt.timestep
        key = min(np.searchsorted(keys, time, side="right") - 1, len(keys) - 2)
        fraction = (time - keys[key]) / (keys[key + 1] - keys[key])
        fraction = fraction**2 * (3 - 2 * fraction)
        target = (1 - fraction) * path[key] + fraction * path[key + 1]
        angle = (1 - fraction) * angles[key] + fraction * angles[key + 1]
        rotation = Rotation.from_euler("z", np.pi) * Rotation.from_euler(
            "y", angle, degrees=True
        )
        if time >= 18:
            target = (
                data.xpos[carton] + (0, 0, 0.38) - rotation.apply((-0.119, 0, 0.012))
            )
        data.mocap_pos[0] = target
        data.mocap_quat[0] = rotation.as_quat()[[3, 0, 1, 2]]
        if grains is None:
            mujoco.mj_step(model, data)
            points = data.xpos[bodies]
            speed = data.qvel[
                model.jnt_dofadr[model.body_jntadr[bodies, None] + np.arange(3)]
            ]
        else:
            mujoco.mj_kinematics(model, data)
            points, speed = grains.step()
            data.qpos[positions] = points - origins
            data.qvel[velocities] = speed
        if not (np.isfinite(points).all() and np.isfinite(speed).all()):
            raise RuntimeError("颗粒接触产生无效状态")
        local = (points - target) @ rotation.as_matrix()
        inside = (
            (local[:, 0] > -0.119)
            & (local[:, 0] < 0.023)
            & (abs(local[:, 1]) < 0.036)
            & (local[:, 2] > 0.012)
            & (local[:, 2] < 0.10)
        )
        loaded = int(inside.sum())
        maximum = max(maximum, loaded)
        peak_up = max(peak_up, float(speed[:, 2].max()))
        on_floor = (abs(points[:, 0] - 0.57) < 0.17) & (abs(points[:, 1]) < 0.17)
        floor_penetration = max(
            floor_penetration,
            float((FLOOR - points[on_floor, 2] + radii[on_floor]).max(initial=0)),
        )
        local_carton = (points - data.xpos[carton]) @ data.xmat[carton].reshape(3, 3)
        half_width = 0.034 + np.clip(local_carton[:, 2] / 0.1765, 0, 1) * 0.019
        filled = max(
            filled,
            int(
                np.count_nonzero(
                    (np.abs(local_carton[:, :2]) < half_width[:, None]).all(axis=1)
                    & (local_carton[:, 2] > 0.005)
                    & (local_carton[:, 2] < 0.1765)
                )
            ),
        )
        if 17 <= time < 18:
            retained = max(retained, loaded)
        if 15 <= time < 18:
            hold_speed = max(
                hold_speed, float(np.linalg.norm(speed[inside], axis=1).max(initial=0))
            )
    elapsed = perf_counter() - started
    print(
        json.dumps(
            {
                "seed": seed,
                "physics": physics,
                "device": str(grains.device) if grains is not None else "cpu",
                "particle_step_ms": (
                    grains.dt / grains.substeps
                    if grains is not None
                    else model.opt.timestep
                )
                * 1000,
                "loaded_max": maximum,
                "retained_before_pour": retained,
                "carton_max": filled,
                "remaining_in_scoop": loaded,
                "peak_up_m_s": peak_up,
                "hold_speed_m_s": hold_speed,
                "floor_penetration_mm": floor_penetration * 1000,
                "simulation_seconds": 24,
                "wall_seconds": elapsed,
                "realtime": 24 / elapsed,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
