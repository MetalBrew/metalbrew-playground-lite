import numpy as np


def generate(robot, fps=100):
    home = np.array(robot["home"], dtype=float)
    idx = {n: i for i, n in enumerate(robot["joint_names"])}
    t = np.arange(round(7.2 * fps) + 1) / fps
    q = np.tile(home, (len(t), 1))

    def ease(x):
        x = np.clip(x, 0, 1)
        return x**3 * (10 + x * (-15 + 6 * x))

    def blend(keys):
        a = np.array(keys, float)
        k = np.clip(np.searchsorted(a[:, 0], t, side="right") - 1, 0, len(a) - 2)
        s = ease((t - a[k, 0]) / (a[k + 1, 0] - a[k, 0]))
        return a[k, 1] * (1 - s) + a[k + 1, 1] * s

    approach = blend([(0, 0), (0.25, 0), (1.56, 1), (5.06, 1), (6.94, 0), (7.2, 0)])
    offer = blend(
        [
            (0, 0),
            (1.6, 0),
            (2.63, 1),
            (2.94, 1),
            (3.38, 0.81),
            (3.94, 1),
            (4.14, 1),
            (5.52, 0),
            (7.2, 0),
        ]
    )
    fingers = ease((t - 0.52) / 0.87) * (1 - ease((t - 5.42) / 1.23))
    open_space = blend(
        [(0, 0.13), (1.38, 0.13), (1.78, 0), (4.42, 0), (5.6, 0.14), (7.2, 0.14)]
    )
    arms = [
        ("shoulder_pitch", -0.65, -1.16),
        ("shoulder_roll", 0.369, 0.231),
        ("shoulder_yaw", -0.065, -0.08),
        ("elbow", -0.58, 0.15),
        ("wrist_roll", 0.32, 0.32),
        ("wrist_yaw", -0.51, -0.50),
        ("wrist_pitch", -0.16, -0.34),
    ]
    shape = [
        (1.12, -1.06, 0.12, 0.05),
        (0.16, 0, 1.42, 0.65),
        (0.23, 0, 1.36, 0.56),
        (0.23, 0, 1.31, 0.53),
        (0.24, 0, 1.25, 0.50),
    ]
    for side, sign in [("left", 1), ("right", -1)]:
        for part, near, far in arms:
            j = idx[f"{side}_{part}_joint"]
            m = (
                sign
                if part in ("shoulder_roll", "shoulder_yaw", "wrist_roll", "wrist_yaw")
                else 1
            )
            spread = open_space if part == "shoulder_roll" else 0
            q[:, j] += approach * (m * (near + (far - near) * offer + spread) - home[j])
        for name, angles in zip(("thumb", "index", "middle", "ring", "pinky"), shape):
            for spec, value in zip(
                robot["hands"][side]["fingers"][name]["joints"], angles
            ):
                j = spec["column"]
                q[:, j] += fingers * (value - home[j])
    live = ease((t - 0.14) / 1.0) * (1 - ease((t - 4.35) / 2.55))
    swing = np.sin(2 * np.pi * (t - 0.60) / 2.75)
    q[:, idx["waist_roll_joint"]] = 0.042 * live * swing
    q[:, idx["waist_yaw_joint"]] = 0.038 * live * np.sin(2 * np.pi * (t - 0.97) / 2.75)
    pitch = 0.065 * offer - 0.028 + 0.013 * np.sin(2 * np.pi * t / 2.75)
    settle = ease((t - 4.14) / 0.92)
    q[:, idx["waist_pitch_joint"]] = live * (
        (1 - settle) * pitch + settle * 0.028 * (1 - ease((t - 5.06) / 1.7))
    )
    q[:, idx["head_yaw_joint"]] = -0.025 * live * swing
    q[:, idx["head_pitch_joint"]] = live * (
        0.08 * approach - 0.125 * offer + 0.025 * np.sin(2 * np.pi * (t - 0.2) / 2.75)
    )
    return {"joint_pos": q, "loop": False}
