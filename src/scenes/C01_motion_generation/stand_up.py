import numpy as np
from studio_motion import keyframes


def generate(robot, fps=100):
    names = robot["joint_names"]
    home = np.array(robot["home"], dtype=float)
    lowered = home.copy()
    for name, value in {
        "waist_pitch_joint": 0.22,
        "head_pitch_joint": 0.12,
        "right_shoulder_pitch_joint": -0.08,
        "left_shoulder_pitch_joint": -0.08,
        "right_shoulder_roll_joint": -0.10,
        "left_shoulder_roll_joint": 0.10,
        "right_elbow_joint": -0.12,
        "left_elbow_joint": -0.12,
        "right_wrist_pitch_joint": -0.24,
        "left_wrist_pitch_joint": -0.24,
    }.items():
        lowered[names.index(name)] = value
    recovering = lowered.copy()
    recovering[names.index("waist_pitch_joint")] = 0.05
    recovering[names.index("head_pitch_joint")] = 0.0
    for side in ("right", "left"):
        recovering[names.index(f"{side}_elbow_joint")] = 0.18
        recovering[names.index(f"{side}_wrist_pitch_joint")] = -0.12
    q = keyframes(
        [0, 3, 4, 8, 12, 14], [home, lowered, lowered, recovering, home, home], fps
    )
    return {"joint_pos": q, "loop": False}
