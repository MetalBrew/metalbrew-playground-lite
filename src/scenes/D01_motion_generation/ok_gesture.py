import numpy as np
from studio_motion import smoothstep

BODY = {
    "right_shoulder_pitch_joint": 0.0256,
    "right_shoulder_roll_joint": -0.4959,
    "right_shoulder_yaw_joint": -0.662,
    "right_elbow_joint": -0.7086,
    "right_wrist_roll_joint": -1.7883,
    "right_wrist_yaw_joint": -0.2622,
    "right_wrist_pitch_joint": 0.5722,
    "waist_yaw_joint": -0.075,
    "waist_roll_joint": 0.024,
    "head_yaw_joint": -0.15,
    "head_pitch_joint": 0.035,
}
RING = {
    "index_finger_mcp_flex": 0.1054,
    "index_finger_mcp_abd": -0.10,
    "index_finger_pip": 1.1431,
    "index_finger_dip": 0.7416,
    "thumb_cmc_flex": 0.95,
    "thumb_cmc_abd": -0.0875,
    "thumb_mcp": 0.2384,
    "thumb_ip": 0.0939,
}
FAN = {
    "middle_finger_mcp_abd": -0.15,
    "ring_finger_mcp_abd": 0.14,
    "pinky_mcp_abd": 0.36,
}


def ease(t, a, b):
    return smoothstep(np.clip((t - a) / (b - a), 0.0, 1.0))


def beat(t, a, b):
    u = np.clip((t - a) / (b - a), 0.0, 1.0)
    return (8.0 / (3 * np.sqrt(3))) * np.sin(np.pi * u) ** 2 * np.sin(2 * np.pi * u)


def generate(robot, fps=100):
    t = np.linspace(0, 5, 5 * fps + 1)
    home = np.asarray(robot["home"], dtype=float)
    q = np.tile(home, (len(t), 1))
    idx = {name: i for i, name in enumerate(robot["joint_names"])}
    for goals, w, prefix in (
        (BODY, ease(t, 0.12, 1.76) * (1 - ease(t, 3.52, 4.96)), ""),
        (RING, ease(t, 0.76, 1.93) * (1 - ease(t, 3.24, 4.44)), "right/r_"),
        (FAN, ease(t, 1.12, 1.98) * (1 - ease(t, 3.24, 4.44)), "right/r_"),
    ):
        for name, value in goals.items():
            j = idx[prefix + name]
            q[:, j] += w * (value - home[j])
    q[:, idx["right_wrist_yaw_joint"]] -= 0.19 * beat(t, 2.02, 2.94)
    return {"joint_pos": q, "loop": False}
