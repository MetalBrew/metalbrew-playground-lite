"""Offline checks of the published desk and the articulated LV1 Lift."""

import json
import subprocess
from functools import cache
from pathlib import Path

import mujoco as mj
import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation

from playground_lite.resources.models.export import SPECS
from playground_lite.resources.notebook.model import create_model

from .objects import TARGETS
from .scene import SURFACE

ROOT = Path(__file__).resolve().parents[1]
# Height of TCP above support and jaw opening before closing (millimetres).
GRASP = {
    "journal_1": (25, 70),
    "journal_2": (25, 70),
    "journal_3": (25, 70),
    "stapler": (40, 44),
    "earbuds": (29, 51),
    "tape": (29, 70),
    "stamp": (57, 46),
    "flask": (146, 68),
    "coffee": (100, 80),
}


def layouts(seeds):
    code = """import { scatter } from './scripts/layout.js';
    console.log(JSON.stringify(JSON.parse(process.argv[1]).map(scatter)));"""
    return json.loads(
        subprocess.check_output(
            ["node", "--input-type=module", "-e", code, json.dumps(seeds)], cwd=ROOT
        )
    )


@cache
def jaw_pose(width):
    # Resolve the same parallel linkage as the SIM controller, including both rods.
    code = """import { jawGeometry } from '../../simulation/robot.js';
    let lo = 0, hi = 2.529;
    const width = Number(process.argv[1]);
    for(let i=0; i<36; i++) {
      const mid=(lo+hi)/2;
      if(105-2000*jawGeometry(mid).travel>width)lo=mid;
      else hi=mid;
    }
    console.log(JSON.stringify([lo,jawGeometry(lo).rod-lo-jawGeometry(0).rod]));"""
    return json.loads(
        subprocess.check_output(
            ["node", "--input-type=module", "-e", code, str(width)], cwd=ROOT
        )
    )


def robot_model():
    robot, _ = create_model()
    spec = SPECS[id(robot)].copy()
    config = json.loads((ROOT / "playground.json").read_text())
    spec.body("lift_mast").pos = config["robots"][0]["pos"]
    world = mj.MjSpec.from_file(str(ROOT / "models/world.xml"))
    spec.option.jacobian = world.option.jacobian
    world.option = spec.option
    spec.attach(world, frame=spec.worldbody.add_frame(), prefix="desk/")
    return spec.compile()


def reach(m, d, name, xyz, angle, side):
    sign = 1 if side == "left" else -1
    arm = m.joint(side + "_shoulder_pitch_joint").id
    ids = np.r_[0:4, arm : arm + 7]
    indices = m.jnt_qposadr[ids]
    low, high = m.jnt_range[ids].T
    h, opening = GRASP[name]
    goal = xyz + np.array([0, 0, h / 1000])
    tcp = d.site(side + "_tcp")
    d.qpos[m.jnt_qposadr[m.jnt_type != mj.mjtJoint.mjJNT_FREE]] = 0
    for other in ("left", "right"):
        d.joint(other + "_shoulder_pitch_joint").qpos[0] = -0.9
        d.joint(other + "_shoulder_roll_joint").qpos[0] = (
            0.6 if other == "left" else -0.6
        )
        d.joint(other + "_elbow_joint").qpos[0] = 1.1
    drive, rod = jaw_pose(opening)
    d.joint(f"{side}/dm_{side}_gripper_drive_joint").qpos[0] = drive
    for finger in ("left", "right"):
        d.joint(f"{side}/dm_{side}_gripper_{finger}_rod_joint").qpos[0] = sign * rod
        d.joint(f"{side}/dm_{side}_gripper_{finger}_finger_joint").qpos[0] = (
            sign * (105 - opening) / 2000
        )
    approach = np.array(
        [
            0.12,
            np.arctan2(xyz[1] - sign * 0.15, xyz[0]),
            0,
            0.12,
            -0.6,
            sign * 0.3,
            0,
            0.65,
            0,
            0,
            1.16,
        ]
    )

    def error(q, start, rotation):
        d.qpos[indices] = q
        mj.mj_kinematics(m, d)
        mj.mj_camlight(m, d)
        return np.r_[tcp.xpos - goal, (tcp.xmat - rotation) * 0.1, (q - start) * 0.0005]

    wide = approach.copy()
    wide[4:] = [-0.2, sign * 0.8, sign * 0.65, 0.1, sign * 0.8, 0.4, 0.95]
    bent = approach.copy()
    bent[4:] = [-0.65, sign * 1.0, -sign * 0.6, 0.7, sign * 0.4, 0.1, 1.1]
    bent[1] = sign * 0.3
    for start, offset in (
        (approach, 0),
        (wide, np.pi),
        (wide, 0),
        (bent, 0),
        (bent, np.pi),
    ):
        rotation = (
            Rotation.from_euler("ZY", [angle + offset, np.pi / 2]).as_matrix().ravel()
        )
        result = least_squares(
            error,
            start,
            args=(start, rotation),
            bounds=(low + 0.001, high - 0.001),
            max_nfev=70,
            gtol=1e-9,
        )
        dist = np.linalg.norm(result.fun[:12])
        if dist < 0.001:
            mj.mj_forward(m, d)
            collisions = False
            for c in d.contact:
                a, b = [m.body(m.geom_bodyid[g]).name for g in c.geom]
                if (
                    not (a.startswith("desk/") and b.startswith("desk/"))
                    and c.dist < -1e-5
                ):
                    collisions = True
                    break
            if not collisions:
                return dist
    return None


def check(seeds):
    model = robot_model()
    failures = []
    errors = []
    order = [
        "flask",
        "coffee",
        "journal_1",
        "journal_2",
        "journal_3",
        "tape",
        "earbuds",
        "stapler",
        "stamp",
    ]
    for seed, layout in zip(seeds, layouts(seeds), strict=True):
        data = mj.MjData(model)
        for name, (x, y, angle) in layout.items():
            joint = data.joint("desk/objects/" + name)
            joint.qpos[:] = [
                x,
                y,
                SURFACE + 0.0001,
                np.cos(angle / 2),
                0,
                0,
                np.sin(angle / 2),
            ]
        for name in order:
            pose = data.joint("desk/objects/" + name).qpos
            start = pose.copy()
            goal = np.array(TARGETS[name]) * 0.001 + [0, 0, SURFACE + 0.0001]
            side = "left" if goal[1] > 0 else "right"
            angle = layout[name][2]
            for arm in (side, "left" if side == "right" else "right"):
                pose[:] = start
                pick = reach(model, data, name, pose[:3], angle, arm)
                pose[:] = [*goal, 1, 0, 0, 0]
                place = reach(model, data, name, pose[:3], 0, arm)
                if pick is not None and place is not None:
                    break
            else:
                failures.append((seed, name))
                print("Unresolved", seed, name, flush=True)
                continue
            errors.extend([pick, place])
    assert not failures, failures
    print(
        f"{len(errors)} endpoints checked, max weighted pose residual {max(errors) * 1000:.3f} mm"
    )


if __name__ == "__main__":
    check([1729, 42, 999999, *range(32)])
