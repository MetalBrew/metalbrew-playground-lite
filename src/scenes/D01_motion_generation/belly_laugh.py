"""Four bursts of non-contact belly laughter for Semi-LV1."""

import numpy as np

DURATION = 8.0
BURSTS = (
    (1.26, 1.08, 2, 0.74),
    (2.48, 1.30, 3, 1.00),
    (3.94, 1.23, 3, 0.93),
    (5.35, 1.10, 2, 0.64),
)


def _ease(t, start, end):
    u = np.clip((t - start) / (end - start), 0.0, 1.0)
    return u**3 * (10.0 + u * (-15.0 + 6.0 * u))


def _laugh(t, delay=0.0):
    breath = np.zeros_like(t)
    beats = np.zeros_like(t)
    for start, length, count, weight in BURSTS:
        u = np.clip((t - start - delay) / length, 0.0, 1.0)
        envelope = np.sin(np.pi * u) ** 4
        phase = 2.0 * np.pi * count * (u - 0.10)
        breath += weight * envelope
        beats += weight * envelope * np.cos(phase)
    return breath, beats


def generate(robot, fps=100):
    t = np.arange(round(DURATION * fps) + 1, dtype=float) / fps
    indices = {name: i for i, name in enumerate(robot["joint_names"])}
    home = np.asarray(robot["home"], dtype=float)
    lower = np.asarray(robot["lower"], dtype=float)
    upper = np.asarray(robot["upper"], dtype=float)
    joint_pos = np.broadcast_to(home, (t.size, home.size)).copy()

    def set_joint(name, offset):
        i = indices[f"{name}_joint"]

        up = np.max(offset)
        down = -np.min(offset)
        scale = min(
            1.0,
            0.95 * (upper[i] - home[i]) / up if up > 0.0 else 1.0,
            0.95 * (home[i] - lower[i]) / down if down > 0.0 else 1.0,
        )
        joint_pos[:, i] = home[i] + scale * offset

    lean = _ease(t, 0.15, 1.86) * (1.0 - _ease(t, 6.14, 7.90))
    breath, beats = _laugh(t)
    head_breath, head_beats = _laugh(t, delay=0.065)
    sway = lean * np.sin(2.0 * np.pi * (t - 0.7) / 4.6)
    set_joint("waist_pitch", 0.096 * lean + 0.029 * breath + 0.028 * beats)
    set_joint("waist_roll", 0.018 * sway + 0.006 * beats)
    set_joint("waist_yaw", 0.024 * sway)
    set_joint("head_pitch", 0.028 * lean + 0.024 * head_breath + 0.017 * head_beats)
    set_joint("head_yaw", -0.012 * sway + 0.006 * head_beats)

    for side, sign, delay in (("right", 1.0, 0.0), ("left", -1.0, 0.10)):
        gather = _ease(t, 0.22 + delay, 1.51 + delay) * (
            1.0 - _ease(t, 6.30 + delay, 7.90 + delay)
        )
        arm_breath, arm_beats = _laugh(t, delay=0.04 + delay * 0.35)
        shoulder = 0.016 * arm_breath + 0.031 * arm_beats
        set_joint(f"{side}_shoulder_pitch", -0.14 * gather - shoulder)
        set_joint(f"{side}_shoulder_roll", -sign * (0.085 * gather + 0.009 * arm_beats))
        set_joint(f"{side}_shoulder_yaw", sign * 0.33 * gather)
        set_joint(f"{side}_elbow", -(0.23 + 0.026 * sign) * gather - 0.018 * arm_beats)
        set_joint(f"{side}_wrist_roll", sign * 0.12 * gather)
        set_joint(f"{side}_wrist_yaw", sign * 0.09 * gather)
        set_joint(f"{side}_wrist_pitch", 0.09 * gather)

    joint_pos[[0, -1]] = home
    return {"joint_pos": joint_pos, "loop": False}
