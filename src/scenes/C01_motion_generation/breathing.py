"""Generate a seamless three-breath cycle for Semi-LV1."""

import numpy as np

DURATION = 12.0
BREATHS = 3


def generate(robot, fps=100):
    """Return the breathing trajectory in the robot's joint order."""
    frame_count = round(DURATION * fps) + 1
    phase = np.linspace(0.0, 2.0 * np.pi * BREATHS, frame_count)
    breath = 0.5 * (1.0 - np.cos(phase))

    shoulders = breath * (1.0 - 0.08 * np.sin(phase))
    elbows = breath * (1.0 - 0.16 * np.sin(phase))
    head = breath * (1.0 - 0.10 * np.sin(phase))

    names = robot["joint_names"]
    home = np.asarray(robot["home"], dtype=float)
    joint_pos = np.tile(home, (frame_count, 1))

    joint_pos[:, names.index("waist_pitch_joint")] -= 0.039 * breath
    joint_pos[:, names.index("head_pitch_joint")] += 0.022 * head

    for side, outward in (("right", -1.0), ("left", 1.0)):
        joint_pos[:, names.index(f"{side}_shoulder_pitch_joint")] -= 0.021 * shoulders
        joint_pos[:, names.index(f"{side}_shoulder_roll_joint")] += (
            outward * 0.023 * shoulders
        )
        joint_pos[:, names.index(f"{side}_elbow_joint")] -= 0.032 * elbows

    joint_pos[0] = home
    joint_pos[-1] = home
    return {"joint_pos": joint_pos, "loop": True}
