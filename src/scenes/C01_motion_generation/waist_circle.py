"""Generate a 32-second loop with three steady waist circles."""

import numpy as np

RAMP_SECONDS = 4.0
CIRCLE_SECONDS = 8.0
CIRCLE_COUNT = 3


def _ease(u):
    """Quintic blend with zero velocity and acceleration at both ends."""
    return u**3 * (10.0 + u * (-15.0 + 6.0 * u))


def _ease_integral(u):
    """Integral of the quintic blend from zero to u."""
    return u**4 * (2.5 + u * (-3.0 + u))


def generate(robot, fps=100):
    """Return joint references in model order and mark them as a loop."""
    steady_seconds = CIRCLE_COUNT * CIRCLE_SECONDS
    steady_end = RAMP_SECONDS + steady_seconds
    duration = steady_end + RAMP_SECONDS
    t = np.linspace(0.0, duration, round(duration * fps) + 1)
    entry = np.clip(t / RAMP_SECONDS, 0.0, 1.0)
    exit_progress = np.clip((t - steady_end) / RAMP_SECONDS, 0.0, 1.0)
    envelope = _ease(entry) * _ease(1.0 - exit_progress)

    phase_seconds = (
        RAMP_SECONDS * (_ease_integral(entry) - 0.5)
        + np.clip(t - RAMP_SECONDS, 0.0, steady_seconds)
        + RAMP_SECONDS * (exit_progress - _ease_integral(exit_progress))
    )
    phase = (2.0 * np.pi / CIRCLE_SECONDS) * phase_seconds

    indices = {name: i for i, name in enumerate(robot["joint_names"])}
    home = np.asarray(robot["home"], dtype=float)
    lower = np.asarray(robot["lower"], dtype=float)
    upper = np.asarray(robot["upper"], dtype=float)
    joint_pos = np.tile(home, (t.size, 1))

    def set_offset(name, offset):
        i = indices[f"{name}_joint"]
        joint_pos[:, i] = home[i] + offset

    def waist_amplitude(axis, preferred):
        i = indices[f"waist_{axis}_joint"]
        room = min(home[i] - lower[i], upper[i] - home[i])
        return min(preferred, 0.75 * room)

    roll = waist_amplitude("roll", 0.150) * envelope * np.sin(phase)
    pitch = waist_amplitude("pitch", 0.145) * envelope * np.cos(phase)
    yaw = waist_amplitude("yaw", 0.032) * envelope * np.sin(phase + 0.55)
    set_offset("waist_roll", roll)
    set_offset("waist_pitch", pitch)
    set_offset("waist_yaw", yaw)

    sin_yaw = np.sin(yaw)
    cos_yaw = np.cos(yaw)
    z_after_roll = np.sin(roll) * sin_yaw
    forward_x = np.cos(pitch) * cos_yaw - np.sin(pitch) * z_after_roll
    forward_y = -np.cos(roll) * sin_yaw
    forward_z = np.sin(pitch) * cos_yaw + np.cos(pitch) * z_after_roll
    set_offset("head_yaw", np.arctan2(forward_y, forward_x))
    set_offset("head_pitch", -np.arctan2(forward_z, np.hypot(forward_x, forward_y)))

    follow_roll = envelope * np.sin(phase - 0.24)
    follow_pitch = envelope * np.cos(phase - 0.24)
    for side, outward in (("right", -1.0), ("left", 1.0)):
        shoulder_roll = outward * 0.10 * envelope - 0.025 * follow_roll
        set_offset(f"{side}_shoulder_roll", shoulder_roll)
        set_offset(f"{side}_shoulder_pitch", 0.045 * envelope - 0.035 * follow_pitch)
        set_offset(f"{side}_elbow", 0.26 * envelope + outward * 0.025 * follow_roll)

    return {"joint_pos": joint_pos, "loop": True}
