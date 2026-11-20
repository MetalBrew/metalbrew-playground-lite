import numpy as np
from studio_motion import smoothstep


def generate(robot, fps=100):
    period = 4
    duration = period * 3 + 8
    t = np.arange(round(duration * fps) + 1) / fps
    names = robot["joint_names"]
    q = np.tile(np.asarray(robot["home"], dtype=float), (len(t), 1))
    center = smoothstep(t / 4) * smoothstep((duration - t) / 4)
    phase_time = np.clip(t - 4, 0, period * 3)
    envelope = smoothstep(phase_time / 4) * smoothstep((period * 3 - phase_time) / 4)
    phase = 2 * np.pi * phase_time / period
    wave, orbit = envelope * np.sin(phase), envelope * np.cos(phase)

    def set_joint(name, value, offset):
        q[:, names.index(name)] = center * value + offset

    set_joint("waist_pitch_joint", 0.02, 0.078 * wave)
    set_joint("waist_yaw_joint", 0.0, 0.014 * (wave - 0.22 * orbit))
    for side, sign, gain, lag in (("left", 1, 1.0, 0.19), ("right", -1, 0.94, 0.30)):
        follow = wave - lag * orbit
        flex = -gain * 0.08 * (wave - (lag + 0.24) * orbit)
        set_joint(f"{side}_shoulder_pitch_joint", -0.25, -gain * 0.20 * follow)
        set_joint(f"{side}_shoulder_roll_joint", sign * 0.10, sign * 0.025 * follow)
        set_joint(f"{side}_elbow_joint", -0.17, flex)

    yaw = q[:, names.index("waist_yaw_joint")]
    roll = q[:, names.index("waist_roll_joint")]
    pitch = q[:, names.index("waist_pitch_joint")]
    tilt = np.sin(yaw) * np.sin(roll)
    forward = np.cos(yaw) * np.cos(pitch) - tilt * np.sin(pitch)
    lateral = -np.sin(yaw) * np.cos(roll)
    vertical = np.cos(yaw) * np.sin(pitch) + tilt * np.cos(pitch)
    q[:, names.index("head_yaw_joint")] = np.arctan2(lateral, forward)
    q[:, names.index("head_pitch_joint")] = -np.arctan2(
        vertical, np.hypot(forward, lateral)
    )
    return {"joint_pos": q, "loop": True}
