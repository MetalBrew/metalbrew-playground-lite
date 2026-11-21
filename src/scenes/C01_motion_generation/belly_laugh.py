import numpy as np
from studio_motion import keyframes


def generate(robot, fps=100):
    names = robot["joint_names"]
    home = np.asarray(robot["home"], dtype=float)

    def j(name):
        return names.index(name + "_joint")

    def pose(changes, base=home):
        p = base.copy()
        for name, angle in changes.items():
            p[j(name)] = angle
        return p

    catch = pose(
        {
            "waist_pitch": -0.025,
            "head_pitch": -0.115,
            "head_yaw": 0.035,
            "right_shoulder_pitch": -0.066,
            "right_elbow": -0.156,
            "right_shoulder_roll": -0.062,
            "left_shoulder_roll": 0.042,
            "left_shoulder_pitch": -0.030,
            "left_elbow": -0.075,
        }
    )
    inhale = pose(
        {
            "waist_pitch": -0.065,
            "head_pitch": -0.16,
            "head_yaw": 0.048,
            "right_shoulder_pitch": -0.107,
            "left_shoulder_pitch": -0.075,
            "right_shoulder_roll": -0.097,
            "left_shoulder_roll": 0.108,
            "right_elbow": -0.233,
            "left_elbow": -0.17,
            "right_wrist_roll": -0.075,
            "left_wrist_roll": 0.06,
        },
        catch,
    )
    cradle = pose(
        {
            "waist_pitch": 0.255,
            "waist_roll": 0.035,
            "waist_yaw": -0.013,
            "head_pitch": 0.11,
            "head_yaw": -0.028,
            "right_shoulder_pitch": 0.35,
            "left_shoulder_pitch": 0.27,
            "right_shoulder_roll": -0.065,
            "left_shoulder_roll": 0.075,
            "right_shoulder_yaw": 0.39,
            "left_shoulder_yaw": -0.35,
            "right_elbow": -0.48,
            "left_elbow": -0.43,
            "right_wrist_roll": -0.18,
            "left_wrist_roll": 0.15,
            "right_wrist_yaw": 0.24,
            "left_wrist_yaw": -0.21,
            "right_wrist_pitch": -0.10,
            "left_wrist_pitch": -0.18,
        }
    )
    q = keyframes(
        [0, 0.13, 0.50, 0.91, 1.80, 7.65],
        [home, home, catch, inhale, cradle, cradle],
        fps,
    )
    t = np.arange(len(q)) / fps

    def ease(a, b):
        u = np.clip((t - a) / (b - a), 0.0, 1.0)
        return u**3 * (10.0 + u * (-15.0 + 6.0 * u))

    def pulse(start, duration):
        return np.sin(np.pi * np.clip((t - start) / duration, 0.0, 1.0)) ** 4

    # Three uneven laughs, with the third rolling straight into the collapse.
    accents = [(1.80, 0.74, 0.77), (2.26, 0.67, 0.93), (2.76, 0.78, 1.0)]

    def laughs(delay):
        return sum(g * pulse(a + delay, w) for a, w, g in accents)

    for name, amp, delay in [
        ("waist_pitch", 0.091, 0.0),
        ("waist_roll", 0.024, 0.020),
        ("waist_yaw", -0.030, 0.046),
        ("head_pitch", 0.068, 0.063),
        ("head_yaw", -0.041, 0.083),
        ("right_shoulder_pitch", -0.102, 0.018),
        ("left_shoulder_pitch", -0.077, 0.063),
        ("right_shoulder_roll", -0.035, 0.035),
        ("left_shoulder_roll", 0.023, 0.080),
        ("right_elbow", 0.094, 0.041),
        ("left_elbow", 0.071, 0.089),
        ("right_wrist_pitch", -0.049, 0.105),
        ("left_wrist_pitch", -0.042, 0.143),
        ("right_wrist_roll", 0.057, 0.120),
        ("left_wrist_roll", -0.040, 0.151),
    ]:
        q[:, j(name)] += amp * laughs(delay)

    # Peel off to the right; torso, arms, and head have independent timing.
    fall = {
        "waist_pitch": (0.438, 2.95, 4.70),
        "waist_roll": (0.303, 3.05, 4.74),
        "waist_yaw": (-0.126, 3.15, 4.82),
        "head_pitch": (0.486, 3.36, 4.96),
        "head_yaw": (-0.180, 3.25, 5.12),
        "right_shoulder_pitch": (0.053, 3.18, 4.63),
        "left_shoulder_pitch": (0.088, 3.45, 4.91),
        "right_shoulder_roll": (-0.20, 3.13, 4.51),
        "left_shoulder_roll": (0.16, 3.41, 4.80),
        "right_shoulder_yaw": (0.040, 3.19, 4.53),
        "left_shoulder_yaw": (-0.068, 3.49, 4.88),
        "right_elbow": (0.94, 3.25, 4.64),
        "left_elbow": (0.86, 3.51, 4.95),
        "right_wrist_roll": (0.105, 3.53, 4.94),
        "left_wrist_roll": (-0.090, 3.76, 5.14),
        "right_wrist_yaw": (0.082, 3.49, 4.88),
        "left_wrist_yaw": (-0.077, 3.71, 5.07),
        "right_wrist_pitch": (0.50, 3.48, 4.91),
        "left_wrist_pitch": (0.44, 3.76, 5.19),
    }
    for name, (angle, a, b) in fall.items():
        k = j(name)
        q[:, k] += (angle - cradle[k]) * ease(a, b)

    # Small inertial follow-through, then a final shallow breath while still slumped.
    for name, amp, a, w in [
        ("right_shoulder_roll", -0.052, 3.83, 1.27),
        ("left_shoulder_roll", 0.033, 4.03, 1.28),
        ("right_wrist_pitch", 0.102, 4.04, 1.18),
        ("left_wrist_pitch", 0.085, 4.26, 1.23),
        ("right_wrist_roll", 0.070, 4.15, 1.18),
        ("left_wrist_roll", -0.048, 4.32, 1.19),
        ("head_pitch", 0.025, 4.55, 1.22),
        ("head_yaw", -0.033, 4.50, 1.24),
        ("waist_pitch", 0.013, 5.26, 1.38),
        ("head_pitch", 0.013, 5.37, 1.34),
        ("right_elbow", 0.025, 5.05, 0.82),
        ("left_wrist_pitch", 0.028, 5.22, 0.85),
    ]:
        q[:, j(name)] += amp * pulse(a, w)
    return {"joint_pos": q, "loop": False}
