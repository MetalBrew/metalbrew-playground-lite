"""Fixed-base walk-to-run arm swing for Semi-LV1."""

import numpy as np

DURATION = 59.4


def _ease(value):
    """Quintic blend with zero velocity and acceleration at both ends."""
    x = np.clip(value, 0.0, 1.0)
    return x**3 * (10.0 + x * (-15.0 + 6.0 * x))


def generate(robot, fps=100):
    """Build a mirrored arm swing and stabilize the forward gaze."""
    time = np.arange(round(DURATION * fps) + 1) / fps
    names = {name: index for index, name in enumerate(robot["joint_names"])}
    home = np.asarray(robot["home"], dtype=float)
    joint_pos = np.tile(home, (time.size, 1))

    def move(name, offset):
        index = names[f"{name}_joint"]
        joint_pos[:, index] = home[index] + offset

    entry = _ease((time - 0.18) / 2.5)
    exit_blend = _ease((DURATION - time - 0.18) / 2.5)
    envelope = entry * exit_blend
    effort = _ease((time - 5.5) / 21.0) * _ease((54.2 - time) / 21.0)
    pulse = np.sin(2.0 * np.pi * time / 9.7)
    cadence = 0.68 + 0.81 * effort + 0.016 * pulse

    phase = np.pi * np.concatenate(([0.0], np.cumsum(cadence[1:] + cadence[:-1])))
    phase /= fps
    swing_size = (0.135 + 0.165 * effort) * (1.0 + 0.025 * pulse)

    for side, mirror, offset in (("right", -1.0, 0.0), ("left", 1.0, np.pi)):
        cycle = phase + offset
        forward = np.sin(cycle)
        shoulder = -0.020 - 0.040 * effort - swing_size * forward
        shoulder += 0.010 * effort * np.cos(2.0 * cycle - 0.35)

        elbow = -0.115 - 0.380 * effort
        elbow -= (0.057 + 0.083 * effort) * np.sin(cycle - 0.38)
        roll = mirror * (0.088 + 0.046 * effort + 0.016 * np.sin(cycle - 0.5))
        move(f"{side}_shoulder_pitch", envelope * shoulder)
        move(f"{side}_shoulder_roll", envelope * roll)
        move(f"{side}_elbow", envelope * elbow)

    yaw = envelope * (0.030 + 0.027 * effort) * np.sin(phase - 0.23)
    roll = -envelope * (0.009 + 0.006 * effort) * np.sin(phase - 0.7)
    pitch = envelope * (
        0.009 + 0.030 * effort + (0.003 + 0.003 * effort) * np.cos(2.0 * phase)
    )
    move("waist_yaw", yaw)
    move("waist_roll", roll)
    move("waist_pitch", pitch)

    lateral = -np.sin(yaw) * np.cos(roll)
    vertical = np.sin(yaw) * np.sin(roll)
    forward = np.cos(pitch) * np.cos(yaw) - np.sin(pitch) * vertical
    up = np.sin(pitch) * np.cos(yaw) + np.cos(pitch) * vertical
    move("head_yaw", np.arctan2(lateral, forward))
    move("head_pitch", -np.arctan2(up, np.hypot(forward, lateral)))

    return {"joint_pos": joint_pos, "loop": True}
