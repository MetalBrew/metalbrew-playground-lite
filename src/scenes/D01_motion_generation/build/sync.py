import json
from pathlib import Path
from shutil import copyfile

import mujoco
import numpy as np
from scipy.interpolate import PchipInterpolator

from core.robots import semi_lv1
from core.robots.eef import EEF_SPECS, END_EFFECTOR_MODELS
from core.state_machine.idle.idle_breathing import ASSETS


def keyframes(values, tolerance):
    frames = np.arange(len(values))
    delta = np.diff(values)
    moving = np.flatnonzero(delta)
    keys = [0, len(values) - 1]
    if moving.size:
        turns = moving[:-1][np.diff(np.sign(delta[moving])) != 0]
        keys = np.unique(np.r_[keys, moving[0], turns + 1, moving[-1] + 1])
        while True:
            error = abs(PchipInterpolator(keys, values[keys])(frames) - values)
            peaks = (error[1:-1] >= error[:-2]) & (error[1:-1] > error[2:])
            extra = np.flatnonzero(peaks & (error[1:-1] > tolerance)) + 1
            if not extra.size:
                break
            keys = np.union1d(keys, extra)
    return [[int(i) / 100, round(float(values[i]), 6) or 0] for i in keys]


def main():
    scene = Path(__file__).resolve().parents[1]
    source = scene / "build/motions.json"
    motions = json.loads(source.read_text())
    names = json.loads((scene / "runtime/physics.json").read_text())["robot"][
        "joint_names"
    ]
    joints = {
        drive.name: f"{side}/{drive.target}"
        for side, path in END_EFFECTOR_MODELS["wuji_hand2"].items()
        for drive in mujoco.MjSpec.from_file(str(path)).actuators
    }
    fingers = [joints[name] for name in EEF_SPECS["wuji_hand2"].joint_names]
    idle = ASSETS[semi_lv1]

    def asset(action):
        return idle.with_name(idle.name.replace("breathing_desk", action))

    def add(name, action, *, loop=False, side=None, half=None):
        with np.load(asset(action)) as data:
            if data["fps"].item() != 100:
                raise ValueError(f"{action} 需要 100 Hz 轨迹")
            body = data["joint_names"].tolist()
            prefix = side + "_" if side and side != data["primary_side"].item() else ""
            q = data[prefix + "joint_pos"]
            hand = data[prefix + "hand_pos"]
            rows = slice(None)
            breathing = "loop_start" in data
            if breathing:
                rows = slice(int(data["loop_start"]), int(data["loop_end"]) + 1)
            elif half:
                left = q[:, body.index("left_shoulder_pitch_joint")]
                split = np.flatnonzero(left != left[0])[0]
                rows = slice(split + 1) if half == 1 else slice(split, None)
            tracks = dict(zip(body, q[rows].T, strict=True))
            tracks.update(zip(fingers, hand[rows].T, strict=True))
            tolerance = 0.00016 if breathing else 0.00065
            motions[name] = {
                "duration": (len(q[rows]) - 1) / 100,
                "loop": loop or breathing,
                "tracks": {n: keyframes(tracks[n], tolerance) for n in names},
            }

    add("relaxed-idle", "breathing")
    add("breathing-clamp", "breathing_clamp")
    add("breathing-desk", "breathing_desk")
    for name in ("cheer", "peekaboo", "sneeze", "stretch"):
        add(name, name)
    add("sway", "sway", loop=True)
    add("walk-to-sprint", "walk_to_sprint", loop=True)
    for side, suffix in (("right", ""), ("left", "-left")):
        add("greeting" + suffix, "greeting", side=side)
        add("waist-circle" + suffix, "waist_circle", side=side, loop=True)
    add("stand-up", "standup_front")
    for side in ("back", "left", "right"):
        add("stand-up-" + side, "standup_" + side)
    add("joint-limits", "joint_limits", half=1)
    add("joint-limits-left", "joint_limits", half=2)

    items = []
    for name, motion in motions.items():
        tracks = motion.pop("tracks")
        lines = ",\n".join(
            f'    "{joint}": ' + json.dumps(samples, separators=(",", ":"))
            for joint, samples in tracks.items()
        )
        items.append(
            f'  "{name}": '
            + json.dumps(motion)[:-1]
            + ', "tracks": {\n'
            + lines
            + "\n  }}"
        )
    source.write_text("{\n" + ",\n".join(items) + "\n}\n")
    copyfile(idle, scene.parents[1] / "simulation/idle.npz")


if __name__ == "__main__":
    main()
