"""Generate a single seven-second right-hand greeting for Semi-LV1."""

import numpy as np


def _ease(progress):
    """Blend with zero velocity and acceleration at both ends."""
    u = np.clip(progress, 0.0, 1.0)
    return u**3 * (10.0 + u * (-15.0 + 6.0 * u))


def _hold(t, start, ready, release, end):
    enter = _ease((t - start) / (ready - start))
    leave = _ease((end - t) / (end - release))
    return enter * leave


def generate(robot, fps=100):
    duration = 7.0
    time = np.arange(round(duration * fps) + 1) / fps
    home = np.asarray(robot["home"], dtype=float)
    positions = np.tile(home, (time.size, 1))
    index = {name: i for i, name in enumerate(robot["joint_names"])}

    arm = _hold(time, 0.12, 1.88, 5.13, 6.82)
    open_shoulder = _hold(time, 0.08, 1.70, 5.24, 6.88)
    palm = _hold(time, 0.38, 1.98, 5.08, 6.64)
    head = _hold(time, 0.28, 1.76, 4.96, 6.62)
    for name, angle, blend in (
        ("right_shoulder_pitch_joint", -0.72, arm),
        ("right_shoulder_roll_joint", -0.56, open_shoulder),
        ("right_shoulder_yaw_joint", -0.65, arm),
        ("right_elbow_joint", -0.90, arm),
        ("right_wrist_roll_joint", -0.84, palm),
        ("right_wrist_yaw_joint", 0.10, palm),
        ("right_wrist_pitch_joint", -0.19, palm),
        ("head_yaw_joint", -0.29, head),
        ("head_pitch_joint", -0.045, head),
    ):
        column = index[name]
        positions[:, column] += (angle - home[column]) * blend

    start, end = 2.00, 5.12
    phase = 6.0 * np.pi * (time - start) / (end - start)
    envelope = _hold(time, start, start + 0.25, end - 0.25, end)
    for name, amplitude, lag in (
        ("right_wrist_yaw_joint", 0.24, 0.0),
        ("right_shoulder_roll_joint", -0.038, 0.24),
        ("right_elbow_joint", 0.025, 0.38),
    ):
        positions[:, index[name]] += amplitude * envelope * np.sin(phase - lag)

    fingers = _hold(time, 0.20, 0.95, 1.22, 2.06) + _hold(time, 5.16, 5.68, 5.92, 6.86)
    for name in ("index_finger", "middle_finger", "ring_finger", "pinky"):
        positions[:, index[f"right/r_{name}_mcp_flex"]] += 0.25 * fingers
        positions[:, index[f"right/r_{name}_pip"]] += 0.20 * fingers

    return {"joint_pos": positions, "loop": False}
